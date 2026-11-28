import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { db, withTenant } from "@/db";
import {
  academicYears,
  admissionApplications,
  publicIntakeRateLimits,
  schools,
} from "@/db/schema";
import { and, eq, gte } from "drizzle-orm";
import { computeSearchHash, encryptData } from "@/lib/encryption";
import { checkRateLimit } from "@/lib/rateLimiter";
import {
  normalizeIndianPhone,
  PUBLIC_UPLOAD_ALLOWED_MIMES,
  PUBLIC_UPLOAD_MAX_BYTES,
  PUBLIC_UPLOAD_MAX_FILES,
  publicApplicationSchema,
  validateMagicBytes,
} from "@schoolmitra/validators";
import { checkApplicantPenDuplicate } from "@schoolmitra/backend/lib/admissionsScreeningService";

export async function POST(
  req: Request,
  { params }: { params: { schoolSlug: string } },
) {
  try {
    const forwardedFor = req.headers.get("x-forwarded-for");
    const firstHop = forwardedFor ? forwardedFor.split(",")[0] : undefined;
    const clientIp = firstHop ? firstHop.trim() : "127.0.0.1";

    const school = await db.query.schools.findFirst({
      where: eq(schools.slug, params.schoolSlug),
      columns: { id: true, name: true, slug: true },
    });
    if (!school) {
      return NextResponse.json({ error: "School not found" }, { status: 404 });
    }

    const redisAllowed = await checkRateLimit(
      `rate:public-apply:${school.id}:${clientIp}`,
      10,
      60_000,
    );
    if (!redisAllowed) {
      return NextResponse.json(
        { error: "Too many application attempts. Please wait 60 seconds." },
        { status: 429 },
      );
    }

    const oneMinuteAgo = new Date(Date.now() - 60_000);
    const recentDbHits = await withTenant(school.id, async (tx) => {
      const hits = await tx.query.publicIntakeRateLimits.findMany({
        where: and(
          eq(publicIntakeRateLimits.schoolId, school.id),
          eq(publicIntakeRateLimits.clientIp, clientIp),
          gte(publicIntakeRateLimits.createdAt, oneMinuteAgo),
        ),
        columns: { id: true },
      });
      if (hits.length < 10) {
        await tx.insert(publicIntakeRateLimits).values({
          schoolId: school.id,
          clientIp,
        });
      }
      return hits;
    });

    if (recentDbHits.length >= 10) {
      return NextResponse.json(
        { error: "Too many application attempts. Please wait 60 seconds." },
        { status: 429 },
      );
    }

    const contentType = req.headers.get("content-type") || "";
    let payloadRaw: Record<string, unknown> = {};
    const validatedUploads: Array<{ s3Key: string; mimeType: string; size: number }> = [];

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const jsonPart = formData.get("payload");
      payloadRaw =
        typeof jsonPart === "string"
          ? (JSON.parse(jsonPart) as Record<string, unknown>)
          : {};

      const files = formData
        .getAll("files")
        .filter((f): f is File => f instanceof File);
      if (files.length > PUBLIC_UPLOAD_MAX_FILES) {
        return NextResponse.json(
          { error: `Maximum ${PUBLIC_UPLOAD_MAX_FILES} files allowed.` },
          { status: 400 },
        );
      }

      for (const file of files) {
        if (
          !PUBLIC_UPLOAD_ALLOWED_MIMES.includes(
            file.type as (typeof PUBLIC_UPLOAD_ALLOWED_MIMES)[number],
          )
        ) {
          return NextResponse.json(
            { error: "Unsupported file type. Only PDF, JPEG, or PNG allowed." },
            { status: 400 },
          );
        }
        if (file.size > PUBLIC_UPLOAD_MAX_BYTES) {
          return NextResponse.json(
            { error: "File exceeds 5 MB limit." },
            { status: 400 },
          );
        }
        const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
        if (!validateMagicBytes(file.type, bytes)) {
          return NextResponse.json(
            { error: "File signature does not match declared MIME type." },
            { status: 400 },
          );
        }
        validatedUploads.push({
          s3Key: file.name,
          mimeType: file.type,
          size: file.size,
        });
      }
    } else {
      payloadRaw = (await req.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
    }

    const parsed = publicApplicationSchema.safeParse(payloadRaw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid application input or missing DPDP Section 9(1) consent.",
          issues: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const data = parsed.data;
    const normPhone = normalizeIndianPhone(data.guardianMobile);
    const guardianMobileHash = computeSearchHash(normPhone);

    // Anti-enumeration duplicate check (never leak existing student PII)
    await checkApplicantPenDuplicate(school.id, {
      penNumber: data.knownPenNumber,
      knownApaarId: data.knownApaarId,
      guardianMobile: normPhone,
      applicantName: data.applicantName,
      dateOfBirth: data.dateOfBirth,
    });

    const applicationId = crypto.randomUUID();
    const appNumber = `PUB-${new Date().getFullYear()}-${applicationId.slice(0, 6).toUpperCase()}`;
    const serverConsentTimestamp = new Date();
    const uploadKeys = validatedUploads.map(
      (u, idx) =>
        `public-intake/${school.id}/${applicationId}/${idx + 1}-${u.s3Key.replace(/[^a-zA-Z0-9._-]/g, "_")}`,
    );

    await withTenant(school.id, async (tx) => {
      const activeYear = await tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, school.id),
          eq(academicYears.isActive, true),
        ),
        columns: { id: true },
      });
      if (!activeYear) {
        throw new Error("No active academic year configured.");
      }

      await tx.insert(admissionApplications).values({
        id: applicationId,
        applicationNumber: appNumber,
        schoolId: school.id,
        academicYearId: activeYear.id,
        applicantNameEncrypted: encryptData(data.applicantName),
        dateOfBirth: new Date(`${data.dateOfBirth}T00:00:00.000Z`),
        gender: data.gender,
        category: data.category,
        gradeAppliedFor: data.gradeAppliedFor as any,
        fatherNameEncrypted: encryptData(data.fatherName),
        motherNameEncrypted: encryptData(data.motherName),
        primaryContactMobileEncrypted: encryptData(normPhone),
        primaryContactEmailEncrypted: encryptData(data.guardianEmail),
        addressEncrypted: encryptData(data.address),
        pincode: data.pincode,
        isRteApplicant: data.isRteApplicant,
        knownPenNumber: data.knownPenNumber?.trim() || null,
        knownApaarId:
          data.initialApaarConsentChoice === "OPTION_A_CONSENT"
            ? data.knownApaarId?.trim() || null
            : null,
        initialApaarConsentChoice: data.initialApaarConsentChoice,
        guardianMobileHash,
        consentRecordedAt: serverConsentTimestamp,
        dpdpConsentTimestamp: serverConsentTimestamp,
        dpdpConsentVersion: data.dpdpConsentVersion,
        dpdpConsentMeta: {
          clientIp,
          uploadedFiles: uploadKeys,
        },
        status: "APPLIED",
      });
    });

    return NextResponse.json({
      accepted: true,
      applicationNumber: appNumber,
      message:
        "Application received. The school admissions office will contact you with next steps.",
    });
  } catch (err) {
    console.error("[PublicApplyAPI] Error:", err);
    return NextResponse.json(
      { error: "Unable to process application." },
      { status: 500 },
    );
  }
}
