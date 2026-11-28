import { NextResponse } from "next/server";
import { db, withTenant } from "@/db";
import {
  schools,
  transferCertificates,
  students,
  tcVerificationLookups,
} from "@/db/schema";
import { eq, and, gte } from "drizzle-orm";
import { decryptData } from "@/lib/encryption";
import { checkRateLimit } from "@/lib/rateLimiter";
import { verifyTcLookupSchema } from "@schoolmitra/validators";

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) ?? "";
  } catch {
    return "";
  }
}

export async function POST(
  req: Request,
  { params }: { params: { schoolSlug: string } },
) {
  try {
    const forwardedFor = req.headers.get("x-forwarded-for");
    const firstHop = forwardedFor ? forwardedFor.split(",")[0] : undefined;
    const clientIp = firstHop ? firstHop.trim() : "127.0.0.1";

    // 1. Resolve schoolSlug -> schoolId server-side
    const school = await db.query.schools.findFirst({
      where: eq(schools.slug, params.schoolSlug),
      columns: { id: true, name: true, slug: true, udiseCode: true },
    });

    if (!school) {
      return NextResponse.json({ error: "School not found" }, { status: 404 });
    }

    // 2. Rate limiting (Redis primary + DB fallback: 10 requests/min/IP)
    const allowed = await checkRateLimit(`rate:verify-tc:${clientIp}`, 10, 60_000);
    if (!allowed) {
      return NextResponse.json(
        { error: "Too many verification attempts. Please wait 60 seconds." },
        { status: 429 },
      );
    }

    const oneMinuteAgo = new Date(Date.now() - 60_000);
    const recentDbLookups = await withTenant(school.id, (tx) =>
      tx.query.tcVerificationLookups.findMany({
        where: and(
          eq(tcVerificationLookups.schoolId, school.id),
          eq(tcVerificationLookups.clientIp, clientIp),
          gte(tcVerificationLookups.createdAt, oneMinuteAgo),
        ),
        columns: { id: true },
      }),
    );

    if (recentDbLookups.length >= 10) {
      return NextResponse.json(
        { error: "Too many verification attempts. Please wait 60 seconds." },
        { status: 429 },
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = verifyTcLookupSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Provide either verificationHash OR both tcNumber and admissionNumber.",
        },
        { status: 400 },
      );
    }

    const { verificationHash, tcNumber, admissionNumber } = parsed.data;
    const lookupMethod = verificationHash ? "HASH" : "TC_AND_ADMISSION";

    // 3. Query strictly inside withTenant(school.id)
    const match = await withTenant(school.id, async (tx) => {
      if (verificationHash) {
        const tc = await tx.query.transferCertificates.findFirst({
          where: and(
            eq(transferCertificates.schoolId, school.id),
            eq(transferCertificates.verificationHash, verificationHash.toLowerCase()),
            eq(transferCertificates.publicVerificationEnabled, true),
          ),
        });
        if (!tc) return null;

        const student = await tx.query.students.findFirst({
          where: and(
            eq(students.id, tc.studentId),
            eq(students.schoolId, school.id),
          ),
          columns: {
            firstNameEncrypted: true,
            middleNameEncrypted: true,
            lastNameEncrypted: true,
            admissionNumber: true,
          },
        });
        return student ? { tc, student } : null;
      }

      if (tcNumber && admissionNumber) {
        const student = await tx.query.students.findFirst({
          where: and(
            eq(students.schoolId, school.id),
            eq(students.admissionNumber, admissionNumber),
          ),
          columns: {
            id: true,
            firstNameEncrypted: true,
            middleNameEncrypted: true,
            lastNameEncrypted: true,
            admissionNumber: true,
          },
        });
        if (!student) return null;

        const tc = await tx.query.transferCertificates.findFirst({
          where: and(
            eq(transferCertificates.schoolId, school.id),
            eq(transferCertificates.studentId, student.id),
            eq(transferCertificates.tcNumber, tcNumber),
            eq(transferCertificates.publicVerificationEnabled, true),
          ),
        });
        return tc ? { tc, student } : null;
      }

      return null;
    });

    await withTenant(school.id, (tx) =>
      tx.insert(tcVerificationLookups).values({
        schoolId: school.id,
        tcNumber: match?.tc.tcNumber ?? tcNumber ?? null,
        lookupMethod,
        result: match
          ? match.tc.isRevoked
            ? "REVOKED"
            : "VERIFIED"
          : "NOT_FOUND",
        clientIp,
      }),
    );

    if (!match) {
      return NextResponse.json(
        { verified: false, status: "NOT_FOUND", message: "No matching Transfer Certificate found." },
        { status: 404 },
      );
    }

    const studentName = [
      safeDecrypt(match.student.firstNameEncrypted),
      safeDecrypt(match.student.middleNameEncrypted),
      safeDecrypt(match.student.lastNameEncrypted),
    ]
      .filter(Boolean)
      .join(" ")
      .trim();

    // DPDP strict projection: NEVER expose APAAR ID, APAAR refusal status, full Aadhaar, mobile, or email.
    return NextResponse.json({
      verified: !match.tc.isRevoked,
      status: match.tc.isRevoked ? "REVOKED" : "VALID",
      certificate: {
        tcNumber: match.tc.tcNumber,
        issueDate: match.tc.issueDate,
        academicYear: match.tc.academicYear,
        classAtLeaving: match.tc.classAtLeaving,
        duesCleared: match.tc.duesCleared,
        isDuplicate: match.tc.isDuplicate,
        isRevoked: match.tc.isRevoked,
        revokedAt: match.tc.revokedAt ? match.tc.revokedAt.toISOString().slice(0, 10) : null,
        studentName: studentName || "Student",
        schoolName: school.name,
        udiseCode: school.udiseCode || "UNKNOWN",
      },
    });
  } catch (err) {
    console.error("[verify-tc] lookup error:", err);
    return NextResponse.json(
      { error: "Unable to verify Transfer Certificate at this time." },
      { status: 500 },
    );
  }
}
