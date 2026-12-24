import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { withPlatformContext, withTenant } from "@schoolmitra/database/tenant";
import {
  certificates,
  classes,
  reportCards,
  schools,
  studentFamilyMembers,
  students,
} from "@schoolmitra/database/schema";
import { decryptData } from "@/lib/encryption";
import { requireAuth } from "@/lib/serverAuth";
import { TopperCertificate } from "@/lib/pdf/templates/TopperCertificate";

export type TopperPdfResult =
  | {
      ok: true;
      buffer: Buffer;
      contentDisposition: string;
    }
  | {
      ok: false;
      status: number;
      payload: Record<string, unknown>;
    };

export async function generateTopperCertificatePdfForActor(
  certificateId: string,
): Promise<TopperPdfResult> {
  const ctx = await requireAuth();
  const userRole = ctx.role as string;
  const isSuperAdmin = userRole === "SUPER_ADMIN";
  const userSchoolId = ctx.schoolId;

  if (!isSuperAdmin && (!userSchoolId || typeof userSchoolId !== "string")) {
    return {
      ok: false,
      status: 403,
      payload: { error: "Forbidden: tenant school scope required" },
    };
  }

  const cert = isSuperAdmin
    ? await withPlatformContext((tx) =>
        tx.query.certificates.findFirst({ where: eq(certificates.id, certificateId) }),
      )
    : await withTenant(userSchoolId!, (tx) =>
        tx.query.certificates.findFirst({
          where: and(
            eq(certificates.id, certificateId),
            eq(certificates.schoolId, userSchoolId!),
          ),
        }),
      );

  if (!cert) {
    if (!isSuperAdmin && userSchoolId) {
      const existsForeign = await withPlatformContext((tx) =>
        tx.query.certificates.findFirst({
          where: eq(certificates.id, certificateId),
          columns: { id: true, schoolId: true },
        }),
      );
      if (existsForeign && existsForeign.schoolId !== userSchoolId) {
        return {
          ok: false,
          status: 403,
          payload: { error: "Forbidden: cross-tenant access denied" },
        };
      }
    }
    return { ok: false, status: 404, payload: { error: "Certificate not found" } };
  }

  const effectiveSchoolId = cert.schoolId;

  return await withTenant(effectiveSchoolId, async (tx) => {
    const student = await tx.query.students.findFirst({
      where: and(eq(students.id, cert.studentId), eq(students.schoolId, effectiveSchoolId)),
    });

    if (!student) {
      return { ok: false, status: 404, payload: { error: "Student not found" } };
    }

    const isAdmin = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"].includes(userRole);
    let isParent = ctx.userId === student.primaryParentUserId;
    if (!isAdmin && !isParent && userRole === "PARENT") {
      const link = await tx.query.studentFamilyMembers.findFirst({
        where: and(
          eq(studentFamilyMembers.schoolId, effectiveSchoolId),
          eq(studentFamilyMembers.studentId, student.id),
          eq(studentFamilyMembers.userId, ctx.userId),
        ),
        columns: { id: true },
      });
      isParent = Boolean(link);
    }

    if (!isAdmin && !isParent) {
      return { ok: false, status: 403, payload: { error: "Forbidden" } };
    }

    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, effectiveSchoolId),
    });

    const studentClass = student.currentClassId
      ? await tx.query.classes.findFirst({
          where: and(eq(classes.id, student.currentClassId), eq(classes.schoolId, effectiveSchoolId)),
        })
      : null;

    const reportCard = await tx.query.reportCards.findFirst({
      where: and(
        eq(reportCards.schoolId, effectiveSchoolId),
        eq(reportCards.studentId, student.id),
        isNotNull(reportCards.rank),
      ),
      with: { exam: { with: { academicYear: true } } },
      orderBy: [desc(reportCards.generatedAt)],
    });

    if (!reportCard) {
      return {
        ok: false,
        status: 400,
        payload: {
          error: "No report card with rank found for this student to generate certificate",
        },
      };
    }

    const gradeData = (reportCard.gradeData as Record<string, any>) || {};
    const studentName =
      `${decryptData(student.firstNameEncrypted) || ""} ${decryptData(student.lastNameEncrypted) || ""}`.trim() ||
      "Student";

    const classSizeResult = studentClass
      ? await tx.query.students.findMany({
          where: and(
            eq(students.schoolId, effectiveSchoolId),
            eq(students.currentClassId, studentClass.id),
            eq(students.isActive, true),
          ),
          columns: { id: true },
        })
      : [];

    const payload = {
      schoolName: school?.name ?? "SchoolMitra ERP",
      studentName,
      classDisplay: studentClass?.displayName ?? "—",
      section: "A",
      academicYear: reportCard.exam?.academicYear?.label ?? "—",
      examName: reportCard.exam?.name ?? "—",
      rank: reportCard.rank ?? 1,
      totalStudents: classSizeResult.length || 30,
      totalMarks: gradeData["totalMarks"] ?? 0,
      totalMaxMarks: gradeData["totalMaxMarks"] ?? 100,
      overallPercent: gradeData["overallPercent"] ?? 0,
      overallGrade: reportCard.overallGrade ?? "A1",
      issuedDate: cert.issuedDate.toLocaleDateString("en-IN"),
      certificateNumber: cert.certificateNumber,
      ...(school?.address ? { schoolAddress: school.address } : {}),
      ...(school?.principalName ? { principalName: school.principalName } : {}),
      ...(gradeData["overallGradePoint"] ? { cgpa: gradeData["overallGradePoint"] } : {}),
    };

    const pdfBuffer = await renderToBuffer(<TopperCertificate data={payload} />);
    const safeStudentName = studentName.replace(/[^a-zA-Z0-9_]/g, "_");
    const filename = `TopperCertificate_${safeStudentName}.pdf`;

    return {
      ok: true,
      buffer: Buffer.from(pdfBuffer),
      contentDisposition: `attachment; filename="${filename}"`,
    };
  });
}
