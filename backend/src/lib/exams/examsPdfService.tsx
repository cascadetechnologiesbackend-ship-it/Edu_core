import crypto from "node:crypto";
import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { withPlatformContext, withTenant } from "@schoolmitra/database";
import {
  academicYears,
  auditLogs,
  classes,
  examAdmitCardSettings,
  examSchedules,
  exams,
  feeInvoices,
  reportCardJobs,
  reportCards,
  resultHolds,
  resultSettings,
  resultSnapshots,
  schools,
  studentFamilyMembers,
  students,
  subjects,
  users,
} from "@schoolmitra/database/schema";
import { decryptData } from "@/lib/encryption";
import { getBoardIdentityForClass } from "@/lib/boardProfileService";
import {
  logExamIsolationViolation,
  verifyExamOwnership,
} from "@/lib/examIsolation";
import { hasExamPermission } from "@/lib/examPermissions";
import { SeatingError } from "@/lib/examSeatingEngine";
import { evaluateHallTicketEligibility } from "@/lib/hallTicketEligibility";
import { assembleHallTicketPdfData } from "@/lib/hallTicketPdfData";
import { HallTicketPDF } from "@/lib/pdf/HallTicketPDF";
import {
  ReportCardPDF,
  gradeToClassGroup,
  type ReportCardData,
} from "@/lib/pdf/ReportCardPDF";
import {
  DatesheetPDF,
  type DatesheetPDFData,
} from "@/lib/pdf/generators/DatesheetPDF";
import { reportCardQueue } from "@/workers/reportCard";
import type { HttpActor } from "@/lib/fees/razorpayHttpService";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeDecrypt(val: string | null | undefined, fallback = ""): string {
  if (!val) return fallback;
  try {
    return decryptData(val) || fallback;
  } catch {
    return fallback;
  }
}

export async function generateAdmitCardPdfForActor(
  actor: HttpActor | null,
  studentId: string,
  examId: string,
): Promise<
  | {
      ok: true;
      buffer: Buffer;
      contentDisposition: string;
    }
  | { ok: false; status: number; payload: Record<string, unknown> }
> {
  const traceId = crypto.randomUUID();
  if (!actor?.id) {
    return { ok: false, status: 401, payload: { error: "Unauthorized" } };
  }
  if (!UUID_REGEX.test(studentId) || !UUID_REGEX.test(examId)) {
    return {
      ok: false,
      status: 400,
      payload: { error: "Invalid studentId or examId", code: "INVALID_PARAMS" },
    };
  }

  const userRole = String(actor.role || "");
  const userSchoolId = actor.schoolId ? String(actor.schoolId) : null;
  if (!userSchoolId) {
    return {
      ok: false,
      status: 403,
      payload: { error: "Forbidden: tenant school scope required" },
    };
  }

  const stu = await withTenant(userSchoolId, async (tx) =>
    tx.query.students.findFirst({
      where: and(
        eq(students.id, studentId),
        eq(students.schoolId, userSchoolId),
        isNull(students.deletedAt),
      ),
      columns: {
        id: true,
        schoolId: true,
        userId: true,
        primaryParentUserId: true,
        admissionNumber: true,
      },
    }),
  );

  if (!stu) {
    await logExamIsolationViolation({
      schoolId: userSchoolId,
      userId: actor.id,
      userEmail: actor.email || "user@schoolmitra.internal",
      userRole,
      action: "READ",
      tableName: "students",
      recordId: studentId,
      purposeId: "cross_tenant_hall_ticket_attempt",
      metadata: { examId, traceId },
    });
    return {
      ok: false,
      status: 403,
      payload: { error: "Forbidden or student not found in this school" },
    };
  }

  if (userRole === "STUDENT") {
    if (stu.userId !== actor.id) {
      return {
        ok: false,
        status: 403,
        payload: {
          error: "Forbidden: Students can only download their own hall ticket.",
        },
      };
    }
  } else if (userRole === "PARENT") {
    const isPrimary = stu.primaryParentUserId === actor.id;
    let isLinkedFamily = isPrimary;
    if (!isLinkedFamily) {
      const famLink = await withTenant(userSchoolId, async (tx) =>
        tx.query.studentFamilyMembers.findFirst({
          where: and(
            eq(studentFamilyMembers.schoolId, userSchoolId),
            eq(studentFamilyMembers.studentId, stu.id),
            eq(studentFamilyMembers.userId, actor.id),
          ),
          columns: { id: true },
        }),
      );
      isLinkedFamily = Boolean(famLink);
    }
    if (!isLinkedFamily) {
      return {
        ok: false,
        status: 403,
        payload: { error: "Forbidden: Student is not linked to this parent account." },
      };
    }
  } else if (!hasExamPermission(userRole, "exam.admit_card.view")) {
    return {
      ok: false,
      status: 403,
      payload: {
        error: "Forbidden: Insufficient permissions to view hall tickets.",
      },
    };
  }

  if (userRole === "STUDENT" || userRole === "PARENT") {
    const settingsRow = await withTenant(userSchoolId, async (tx) =>
      tx.query.examAdmitCardSettings.findFirst({
        where: and(
          eq(examAdmitCardSettings.schoolId, userSchoolId),
          eq(examAdmitCardSettings.examId, examId),
        ),
        columns: { isReleased: true, availableFrom: true, availableUntil: true },
      }),
    );

    const now = new Date();
    if (
      !settingsRow?.isReleased ||
      (settingsRow.availableFrom && now < new Date(settingsRow.availableFrom)) ||
      (settingsRow.availableUntil && now > new Date(settingsRow.availableUntil))
    ) {
      return {
        ok: false,
        status: 403,
        payload: {
          error: "Admit cards have not been released for this exam.",
          code: "ADMIT_CARD_NOT_RELEASED",
        },
      };
    }
  }

  const eligibility = await evaluateHallTicketEligibility(
    userSchoolId,
    studentId,
    examId,
    { persistHolds: false },
  );

  if (!eligibility.eligible) {
    return {
      ok: false,
      status: 403,
      payload: {
        error: "Hall ticket blocked by eligibility hold",
        code: "HALL_TICKET_HELD",
        blockedCategories: eligibility.blockedCategories,
        reasons: eligibility.blockedReasons,
        attendancePercentage: eligibility.attendancePercentage,
      },
    };
  }

  let pdfData;
  try {
    pdfData = await assembleHallTicketPdfData({
      schoolId: userSchoolId,
      examId,
      studentId,
      eligibility,
    });
  } catch (err) {
    if (err instanceof SeatingError && err.code === "SEATING_NOT_PUBLISHED") {
      return {
        ok: false,
        status: 409,
        payload: {
          error: err.message,
          code: "SEATING_NOT_PUBLISHED",
        },
      };
    }
    throw err;
  }

  const pdfBuffer = await renderToBuffer(
    React.createElement(HallTicketPDF, { data: pdfData }) as any,
  );

  await withTenant(userSchoolId, async (tx) => {
    await tx.insert(auditLogs).values({
      userId: actor.id,
      userEmail: actor.email || "user@schoolmitra.internal",
      userRole,
      schoolId: userSchoolId,
      action: "READ",
      tableName: "exam_seatings",
      recordId: studentId,
      purposeId: "hall_ticket_pdf_download",
      ipAddress: "0.0.0.0",
      userAgent: "HallTicketPdfApi",
      metadata: {
        examId,
        papersCount: pdfData.papers.length,
        watermarkText: pdfData.watermarkText ?? null,
      },
    });
  });

  const safeAdm = stu.admissionNumber.replace(/[^a-zA-Z0-9_-]/g, "");
  return {
    ok: true,
    buffer: Buffer.from(pdfBuffer),
    contentDisposition: `inline; filename="HallTicket_${safeAdm}.pdf"`,
  };
}

export async function generateDatesheetPdfForActor(
  actor: HttpActor | null,
  examId: string,
  classId?: string | null,
): Promise<
  | { ok: true; buffer: Buffer; contentDisposition: string }
  | { ok: false; status: number; payload: Record<string, unknown> }
> {
  if (!actor?.id) {
    return { ok: false, status: 401, payload: { error: "Unauthorized" } };
  }
  const ALLOWED_ROLES = new Set([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ]);
  if (!ALLOWED_ROLES.has(actor.role)) {
    return { ok: false, status: 403, payload: { error: "Forbidden" } };
  }
  if (!actor.schoolId) {
    return {
      ok: false,
      status: 403,
      payload: { error: "Forbidden: tenant school scope required" },
    };
  }
  if (!UUID_REGEX.test(examId)) {
    return { ok: false, status: 400, payload: { error: "Invalid examId" } };
  }

  const verification = await verifyExamOwnership(
    actor.schoolId,
    examId,
    {
      userId: actor.id,
      email: actor.email || "admin@schoolmitra.internal",
      role: actor.role,
    },
    "datesheetPdfDownload",
  );
  if (!verification.success) {
    return {
      ok: false,
      status: 403,
      payload: { error: verification.message || "Forbidden" },
    };
  }

  const pdfData = await withTenant(actor.schoolId, async (tx) => {
    const [exam, schoolRow] = await Promise.all([
      tx.query.exams.findFirst({
        where: and(eq(exams.id, examId), eq(exams.schoolId, actor.schoolId!)),
      }),
      tx.query.schools.findFirst({
        where: eq(schools.id, actor.schoolId!),
        columns: {
          id: true,
          name: true,
          address: true,
          udiseCode: true,
          board: true,
        },
      }),
    ]);

    if (!exam || !schoolRow) return null;

    const [yearRow, scheduleRows, classRows, subjectRows] = await Promise.all([
      tx.query.academicYears.findFirst({
        where: eq(academicYears.id, exam.academicYearId),
        columns: { label: true },
      }),
      tx.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.schoolId, actor.schoolId!),
          eq(examSchedules.examId, exam.id),
          ...(classId ? [eq(examSchedules.classId, classId)] : []),
        ),
        orderBy: [asc(examSchedules.examDate), asc(examSchedules.startTime)],
      }),
      tx.query.classes.findMany({
        where: eq(classes.schoolId, actor.schoolId!),
        columns: { id: true, displayName: true },
      }),
      tx.query.subjects.findMany({
        where: eq(subjects.schoolId, actor.schoolId!),
        columns: { id: true, name: true, code: true },
      }),
    ]);

    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
    const subjMap = new Map(subjectRows.map((s) => [s.id, s]));

    const targetClassName = classId
      ? classMap.get(classId) || "Class"
      : "All Classes";

    const boardIdentity = await getBoardIdentityForClass(
      actor.schoolId!,
      classId || null,
      tx,
    );

    const data: DatesheetPDFData = {
      school: {
        name: schoolRow.name,
        address: schoolRow.address,
        udiseCode:
          boardIdentity.udiseCode !== "UNKNOWN"
            ? boardIdentity.udiseCode
            : schoolRow.udiseCode?.trim() || "UNKNOWN",
        board: boardIdentity.board !== "UNKNOWN" ? boardIdentity.board : schoolRow.board,
        boardAffiliationCode: boardIdentity.affiliationCode,
      },
      exam: {
        id: exam.id,
        name: exam.name,
        examSeriesType: exam.examSeriesType,
        academicYearLabel: yearRow?.label || "",
        approvalStatus: exam.approvalStatus,
      },
      className: targetClassName,
      generatedAtIso: new Date().toISOString(),
      papers: scheduleRows.map((s) => {
        const dt = new Date(`${s.examDate}T12:00:00Z`);
        const dayName = dt.toLocaleDateString("en-US", {
          weekday: "short",
          timeZone: "UTC",
        });
        const subj = subjMap.get(s.subjectId);
        return {
          examDate: s.examDate,
          dayName,
          startTime: String(s.startTime).slice(0, 5),
          durationMinutes: s.durationMinutes,
          subjectCode: subj?.code || "SUBJ",
          subjectName: subj?.name || "Subject",
          roomNumber: s.roomNumber,
        };
      }),
    };
    return data;
  });

  if (!pdfData) {
    return { ok: false, status: 404, payload: { error: "Exam not found" } };
  }

  const buffer = await renderToBuffer(
    React.createElement(DatesheetPDF, { data: pdfData }) as any,
  );
  return {
    ok: true,
    buffer: Buffer.from(buffer),
    contentDisposition: `attachment; filename="datesheet-${examId}.pdf"`,
  };
}

export async function generateReportCardPdfForActor(
  actor: HttpActor | null,
  id: string,
): Promise<
  | { ok: true; buffer: Buffer; contentDisposition: string }
  | { ok: false; status: number; payload: Record<string, unknown> }
> {
  if (!actor?.id) {
    return { ok: false, status: 401, payload: { error: "Unauthorized" } };
  }
  const userRole = String(actor.role || "");
  const isSuperAdmin = userRole === "SUPER_ADMIN";
  const userSchoolId = actor.schoolId ? String(actor.schoolId) : null;

  if (!isSuperAdmin && !userSchoolId) {
    return {
      ok: false,
      status: 403,
      payload: { error: "Forbidden: tenant school scope required" },
    };
  }
  if (!UUID_REGEX.test(id)) {
    return { ok: false, status: 404, payload: { error: "Report card not found" } };
  }

  const isStaffReader = [
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "TEACHER",
  ].includes(userRole);

  // 1. Snapshot lookup (verify cross-tenant explicitly before tenant queries)
  const snapshotMeta = await withPlatformContext((tx) =>
    tx.query.resultSnapshots.findFirst({
      where: eq(resultSnapshots.id, id),
      with: { setup: true },
    }),
  );

  if (snapshotMeta) {
    if (!isSuperAdmin && snapshotMeta.schoolId !== userSchoolId) {
      await logExamIsolationViolation({
        schoolId: userSchoolId!,
        userId: actor.id,
        userEmail: actor.email || "user@schoolmitra.internal",
        userRole,
        action: "READ",
        tableName: "result_snapshots",
        recordId: id,
        purposeId: "cross_tenant_violation",
        metadata: {
          reason: "Cross-tenant PDF download attempted",
          attemptedSchoolId: snapshotMeta.schoolId,
        },
      });
      return {
        ok: false,
        status: 403,
        payload: { error: "Forbidden: cross-tenant access denied" },
      };
    }

    const res = await withTenant(snapshotMeta.schoolId, async (tx) => {
      const student = await tx.query.students.findFirst({
        where: eq(students.id, snapshotMeta.studentId),
      });
      if (!student) {
        return { errorStatus: 404, error: "Student not found" } as const;
      }

      let isParent = actor.id === student.primaryParentUserId;
      if (!isParent && userRole === "PARENT") {
        const famLink = await tx.query.studentFamilyMembers.findFirst({
          where: and(
            eq(studentFamilyMembers.schoolId, snapshotMeta.schoolId),
            eq(studentFamilyMembers.studentId, student.id),
            eq(studentFamilyMembers.userId, actor.id),
          ),
          columns: { id: true },
        });
        isParent = Boolean(famLink);
      }
      const isStudent = actor.id === student.userId;

      if (!isStaffReader && !isParent && !isStudent) {
        return { errorStatus: 403, error: "Forbidden" } as const;
      }

      if (!isStaffReader) {
        const [settings, hold] = await Promise.all([
          tx.query.resultSettings.findFirst({
            where: and(
              eq(resultSettings.schoolId, snapshotMeta.schoolId),
              eq(resultSettings.setupId, snapshotMeta.setupId),
            ),
          }),
          tx.query.resultHolds.findFirst({
            where: and(
              eq(resultHolds.schoolId, snapshotMeta.schoolId),
              eq(resultHolds.setupId, snapshotMeta.setupId),
              eq(resultHolds.studentId, snapshotMeta.studentId),
            ),
          }),
        ]);

        if (settings?.withholdAll) {
          return {
            errorStatus: 403,
            error: "Results withheld by administration",
          } as const;
        }
        if (settings?.releaseAt && new Date(settings.releaseAt) > new Date()) {
          return {
            errorStatus: 403,
            error: "Results scheduled for future release",
          } as const;
        }
        if (hold) {
          return {
            errorStatus: 403,
            error: `Result on hold: ${hold.reason}`,
          } as const;
        }
        if (settings?.feeLockMode === "HARD") {
          const invoices = await tx.query.feeInvoices.findMany({
            where: and(
              eq(feeInvoices.schoolId, snapshotMeta.schoolId),
              eq(feeInvoices.studentId, snapshotMeta.studentId),
              isNull(feeInvoices.deletedAt),
            ),
            columns: { balanceAmount: true },
          });
          let dueAmount = 0;
          for (const inv of invoices) {
            const bal = parseFloat(inv.balanceAmount || "0");
            if (bal > 0) dueAmount += bal;
          }
          const threshold = parseFloat(settings.feeLockThresholdAmount || "0");
          if (dueAmount > threshold) {
            return {
              errorStatus: 403,
              error: "Access locked due to outstanding tuition fees",
            } as const;
          }
        }
      }

      const [schoolRow, studentClass] = await Promise.all([
        tx.query.schools.findFirst({
          where: eq(schools.id, snapshotMeta.schoolId),
        }),
        student.currentClassId
          ? tx.query.classes.findFirst({
              where: eq(classes.id, student.currentClassId),
            })
          : Promise.resolve(undefined),
      ]);

      return { schoolRow, student, studentClass } as const;
    });

    if ("errorStatus" in res) {
      return {
        ok: false,
        status: res.errorStatus,
        payload: { error: res.error },
      };
    }

    const { schoolRow, student, studentClass } = res;
    const studentName = `${safeDecrypt(student.firstNameEncrypted, "Student")} ${safeDecrypt(student.lastNameEncrypted, "")}`.trim();
    const today = new Date().toLocaleDateString("en-IN");
    const payloadData = snapshotMeta.payload as any;
    const subjectsArr = payloadData?.subjects ?? [];
    const summary = payloadData?.summary ?? {};

    const pdfPayload: ReportCardData = {
      classGroup: "CLASS_1_5",
      data: {
        schoolName: schoolRow?.name ?? "School",
        studentName,
        admissionNumber: student.admissionNumber,
        classDisplay: studentClass?.displayName ?? "—",
        section: "A",
        academicYear: snapshotMeta.setup?.name ?? "Academic Year",
        examName: snapshotMeta.setup?.name ?? "Examination",
        subjects: subjectsArr.map((sub: any) => ({
          subjectName: sub.subjectName,
          maxMarks: sub.totalMax,
          marksObtained: sub.totalObtained,
          grade: sub.grade,
        })),
        totalMarks: summary.totalMarks ?? 0,
        totalMaxMarks: summary.totalMax ?? 0,
        overallGrade: summary.overallGrade ?? "—",
        isPassed: summary.resultStatus === "PASSED",
        isWatermarked: !isStaffReader,
        watermarkDate: today,
        ...(summary.rank ? { rank: summary.rank } : {}),
        ...(schoolRow?.principalName
          ? { principalName: schoolRow.principalName }
          : {}),
      },
    };

    const pdfBuffer = await renderToBuffer(
      React.createElement(ReportCardPDF, { payload: pdfPayload }) as any,
    );
    const safeStudentName = studentName.replace(/[^a-zA-Z0-9_]/g, "_");
    const filename = `ReportCard_${safeStudentName}_v${snapshotMeta.version}.pdf`;
    return {
      ok: true,
      buffer: Buffer.from(pdfBuffer),
      contentDisposition: `attachment; filename="${filename}"`,
    };
  }

  // 2. Legacy reportCards fallback
  const legacyCard = await withPlatformContext((tx) =>
    tx.query.reportCards.findFirst({
      where: eq(reportCards.id, id),
      with: { exam: { with: { examType: true, academicYear: true } } },
    }),
  );

  if (!legacyCard) {
    return { ok: false, status: 404, payload: { error: "Report card not found" } };
  }

  if (!isSuperAdmin && legacyCard.schoolId !== userSchoolId) {
    await logExamIsolationViolation({
      schoolId: userSchoolId!,
      userId: actor.id,
      userEmail: actor.email || "user@schoolmitra.internal",
      userRole,
      action: "READ",
      tableName: "report_cards",
      recordId: id,
      purposeId: "cross_tenant_violation",
      metadata: {
        reason: "Cross-tenant legacy PDF download attempted",
        attemptedSchoolId: legacyCard.schoolId,
      },
    });
    return {
      ok: false,
      status: 403,
      payload: { error: "Forbidden: cross-tenant access denied" },
    };
  }

  const legacyRes = await withTenant(legacyCard.schoolId, async (tx) => {
    const student = await tx.query.students.findFirst({
      where: eq(students.id, legacyCard.studentId),
    });
    if (!student) {
      return { errorStatus: 404, error: "Student not found" } as const;
    }

    let isParent = actor.id === student.primaryParentUserId;
    if (!isParent && userRole === "PARENT") {
      const famLink = await tx.query.studentFamilyMembers.findFirst({
        where: and(
          eq(studentFamilyMembers.schoolId, legacyCard.schoolId),
          eq(studentFamilyMembers.studentId, student.id),
          eq(studentFamilyMembers.userId, actor.id),
        ),
        columns: { id: true },
      });
      isParent = Boolean(famLink);
    }
    const isStudent = actor.id === student.userId;

    if (!isStaffReader && !isParent && !isStudent) {
      return { errorStatus: 403, error: "Forbidden" } as const;
    }

    if (!isStaffReader && !legacyCard.generatedAt) {
      return {
        errorStatus: 403,
        error: "Report card has not been published yet",
      } as const;
    }

    const [schoolRow, studentClass] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, legacyCard.schoolId),
      }),
      student.currentClassId
        ? tx.query.classes.findFirst({
            where: eq(classes.id, student.currentClassId),
          })
        : Promise.resolve(undefined),
    ]);

    return { schoolRow, student, studentClass, isParent } as const;
  });

  if ("errorStatus" in legacyRes) {
    return {
      ok: false,
      status: legacyRes.errorStatus,
      payload: { error: legacyRes.error },
    };
  }

  const { schoolRow, student, studentClass, isParent } = legacyRes;
  const classGroup = studentClass
    ? gradeToClassGroup(studentClass.gradeLevel)
    : "CLASS_1_5";
  const studentName = `${safeDecrypt(student.firstNameEncrypted, "Student")} ${safeDecrypt(student.lastNameEncrypted, "")}`.trim();
  const today = new Date().toLocaleDateString("en-IN");
  const gradeData = legacyCard.gradeData as Record<string, unknown>;

  let payload: ReportCardData;
  if (classGroup === "NURSERY_UKG") {
    payload = {
      classGroup: "NURSERY_UKG",
      data: {
        schoolName: schoolRow?.name ?? "School",
        studentName,
        admissionNumber: student.admissionNumber,
        classDisplay: studentClass?.displayName ?? "—",
        section: "A",
        academicYear: legacyCard.exam?.academicYear?.label ?? "—",
        activitySkills: (gradeData["activitySkills"] as any[]) ?? [],
        isWatermarked: !isStaffReader || isParent,
        watermarkDate: today,
        ...(legacyCard.attendancePercent
          ? { attendancePercent: parseFloat(legacyCard.attendancePercent) }
          : {}),
        ...(legacyCard.teacherRemarks
          ? { teacherRemarks: legacyCard.teacherRemarks }
          : {}),
        ...(schoolRow?.principalName
          ? { principalName: schoolRow.principalName }
          : {}),
      },
    };
  } else if (classGroup === "CLASS_1_5") {
    const subjectsArr = (gradeData["subjects"] as unknown[]) ?? [];
    payload = {
      classGroup: "CLASS_1_5",
      data: {
        schoolName: schoolRow?.name ?? "School",
        studentName,
        admissionNumber: student.admissionNumber,
        classDisplay: studentClass?.displayName ?? "—",
        section: "A",
        academicYear: legacyCard.exam?.academicYear?.label ?? "—",
        examName: legacyCard.exam?.name ?? "—",
        subjects: subjectsArr as any[],
        totalMarks: (gradeData["totalMarks"] as number) ?? 0,
        totalMaxMarks: (gradeData["totalMaxMarks"] as number) ?? 0,
        overallGrade: legacyCard.overallGrade ?? "—",
        isPassed: (gradeData["isPassed"] as boolean) ?? false,
        isWatermarked: !isStaffReader || isParent,
        watermarkDate: today,
        ...(legacyCard.rank ? { rank: legacyCard.rank } : {}),
        ...(legacyCard.attendancePercent
          ? { attendancePercent: parseFloat(legacyCard.attendancePercent) }
          : {}),
        ...(legacyCard.teacherRemarks
          ? { teacherRemarks: legacyCard.teacherRemarks }
          : {}),
        ...(legacyCard.principalRemarks
          ? { principalRemarks: legacyCard.principalRemarks }
          : {}),
        ...(schoolRow?.principalName
          ? { principalName: schoolRow.principalName }
          : {}),
      },
    };
  } else if (classGroup === "CLASS_6_8") {
    const subjectsArr = (gradeData["subjects"] as unknown[]) ?? [];
    payload = {
      classGroup: "CLASS_6_8",
      data: {
        schoolName: schoolRow?.name ?? "School",
        studentName,
        admissionNumber: student.admissionNumber,
        classDisplay: studentClass?.displayName ?? "—",
        section: "A",
        academicYear: legacyCard.exam?.academicYear?.label ?? "—",
        examName: legacyCard.exam?.name ?? "—",
        scholasticSubjects: subjectsArr as any[],
        coScholastic: (gradeData["coScholastic"] as any[]) ?? [],
        totalMarks: (gradeData["totalMarks"] as number) ?? 0,
        totalMaxMarks: (gradeData["totalMaxMarks"] as number) ?? 0,
        overallGrade: legacyCard.overallGrade ?? "—",
        overallGradePoint: (gradeData["overallGradePoint"] as number) ?? 0,
        isPassed: (gradeData["isPassed"] as boolean) ?? false,
        isWatermarked: !isStaffReader || isParent,
        watermarkDate: today,
        ...(legacyCard.rank ? { rank: legacyCard.rank } : {}),
        ...(legacyCard.attendancePercent
          ? { attendancePercent: parseFloat(legacyCard.attendancePercent) }
          : {}),
        ...(legacyCard.teacherRemarks
          ? { teacherRemarks: legacyCard.teacherRemarks }
          : {}),
        ...(legacyCard.principalRemarks
          ? { principalRemarks: legacyCard.principalRemarks }
          : {}),
        ...(schoolRow?.principalName
          ? { principalName: schoolRow.principalName }
          : {}),
      },
    };
  } else {
    const subjectsArr = (gradeData["subjects"] as unknown[]) ?? [];
    payload = {
      classGroup: "CLASS_9_10",
      data: {
        schoolName: schoolRow?.name ?? "School",
        boardName: "CENTRAL BOARD OF SECONDARY EDUCATION",
        studentName,
        admissionNumber: student.admissionNumber,
        classDisplay: studentClass?.displayName ?? "—",
        section: "A",
        academicYear: legacyCard.exam?.academicYear?.label ?? "—",
        examName: legacyCard.exam?.name ?? "—",
        scholasticSubjects: subjectsArr as any[],
        coScholastic: (gradeData["coScholastic"] as any[]) ?? [],
        overallGrade: legacyCard.overallGrade ?? "—",
        isPassed: (gradeData["isPassed"] as boolean) ?? false,
        isWatermarked: !isStaffReader || isParent,
        watermarkDate: today,
        ...(legacyCard.rank ? { rank: legacyCard.rank } : {}),
        ...(legacyCard.attendancePercent
          ? { attendancePercent: parseFloat(legacyCard.attendancePercent) }
          : {}),
        ...(legacyCard.teacherRemarks
          ? { teacherRemarks: legacyCard.teacherRemarks }
          : {}),
        ...(legacyCard.principalRemarks
          ? { principalRemarks: legacyCard.principalRemarks }
          : {}),
        ...(schoolRow?.principalName
          ? { principalName: schoolRow.principalName }
          : {}),
      },
    };
  }

  const pdfBuffer = await renderToBuffer(
    React.createElement(ReportCardPDF, { payload }) as any,
  );
  const safeStudentName = studentName.replace(/[^a-zA-Z0-9_]/g, "_");
  const filename = `ReportCard_${safeStudentName}_${legacyCard.exam?.name?.replace(/\s/g, "_") ?? "exam"}.pdf`;
  return {
    ok: true,
    buffer: Buffer.from(pdfBuffer),
    contentDisposition: `attachment; filename="${filename}"`,
  };
}

export async function enqueueBulkReportCardsForActor(
  actor: HttpActor | null,
  body: { examId?: string; classId?: string },
): Promise<{ status: number; payload: Record<string, unknown> }> {
  if (!actor?.id) {
    return { status: 401, payload: { error: "Unauthorized" } };
  }

  const ALLOWED_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  if (!ALLOWED_ROLES.has(actor.role)) {
    return { status: 403, payload: { error: "Forbidden: insufficient permissions" } };
  }

  const isSuperAdmin = actor.role === "SUPER_ADMIN";
  const userSchoolId = actor.schoolId ? String(actor.schoolId) : null;
  if (!isSuperAdmin && !userSchoolId) {
    return {
      status: 403,
      payload: { error: "Forbidden: tenant school scope required" },
    };
  }

  const examId = body?.examId || "";
  const classId = body?.classId || "";
  if (!UUID_REGEX.test(examId) || !UUID_REGEX.test(classId)) {
    return { status: 400, payload: { error: "Invalid request" } };
  }

  const dbUser = await withPlatformContext((tx) =>
    tx.query.users.findFirst({ where: eq(users.id, actor.id), columns: { id: true } }),
  );
  if (!dbUser) {
    return {
      status: 401,
      payload: {
        error:
          "Your session is invalid or stale (the database may have been re-seeded). Please sign out and sign back in.",
      },
    };
  }

  const exam = await withPlatformContext((tx) =>
    tx.query.exams.findFirst({ where: eq(exams.id, examId) }),
  );
  if (!exam) return { status: 404, payload: { error: "Exam not found" } };
  if (!isSuperAdmin && exam.schoolId !== userSchoolId) {
    return {
      status: 403,
      payload: { error: "Forbidden: exam does not belong to your school" },
    };
  }

  const classRecord = await withTenant(exam.schoolId, (tx) =>
    tx.query.classes.findFirst({
      where: and(eq(classes.id, classId), eq(classes.schoolId, exam.schoolId)),
    }),
  );
  if (!classRecord) {
    return {
      status: 403,
      payload: { error: "Forbidden: class does not belong to this school" },
    };
  }

  const classStudents = await withTenant(exam.schoolId, (tx) =>
    tx.query.students.findMany({
      where: and(
        eq(students.schoolId, exam.schoolId),
        eq(students.currentClassId, classId),
        eq(students.isActive, true),
      ),
      columns: { id: true },
    }),
  );

  if (classStudents.length === 0) {
    return { status: 400, payload: { error: "No active students in this class" } };
  }

  const [jobRecord] = await withTenant(exam.schoolId, (tx) =>
    tx
      .insert(reportCardJobs)
      .values({
        schoolId: exam.schoolId,
        examId,
        classId,
        totalStudents: classStudents.length,
        processedCount: 0,
        failedCount: 0,
        status: "QUEUED",
        triggeredById: actor.id,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning(),
  );

  if (!jobRecord) {
    return { status: 500, payload: { error: "Failed to create batch job record" } };
  }

  await reportCardQueue.add(
    `bulk-report-card:${examId}:${classId}`,
    {
      schoolId: exam.schoolId,
      examId,
      classId,
      jobId: jobRecord.id,
      batchSize: 50,
    },
    { jobId: jobRecord.id },
  );

  return {
    status: 200,
    payload: {
      success: true,
      message: `Preparing ${classStudents.length} report cards. You can leave this page.`,
      batchJobId: jobRecord.id,
      totalStudents: classStudents.length,
    },
  };
}

export async function listBulkReportCardJobsForActor(
  actor: HttpActor | null,
  examId: string | null,
  classId: string | null,
): Promise<{ status: number; payload: Record<string, unknown> }> {
  if (!actor?.id) {
    return { status: 401, payload: { error: "Unauthorized" } };
  }
  const ALLOWED_ROLES = new Set([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "TEACHER",
  ]);
  if (!ALLOWED_ROLES.has(actor.role)) {
    return { status: 403, payload: { error: "Forbidden" } };
  }
  if (!examId || !classId || !UUID_REGEX.test(examId) || !UUID_REGEX.test(classId)) {
    return {
      status: 400,
      payload: { error: "examId and classId query params required" },
    };
  }

  const isSuperAdmin = actor.role === "SUPER_ADMIN";
  const userSchoolId = actor.schoolId ? String(actor.schoolId) : null;
  if (!isSuperAdmin && !userSchoolId) {
    return {
      status: 403,
      payload: { error: "Forbidden: tenant school scope required" },
    };
  }

  const exam = await withPlatformContext((tx) =>
    tx.query.exams.findFirst({ where: eq(exams.id, examId) }),
  );
  if (!exam) return { status: 404, payload: { error: "Exam not found" } };
  if (!isSuperAdmin && exam.schoolId !== userSchoolId) {
    return { status: 403, payload: { error: "Forbidden" } };
  }

  const jobs = await withTenant(exam.schoolId, (tx) =>
    tx.query.reportCardJobs.findMany({
      where: and(
        eq(reportCardJobs.schoolId, exam.schoolId),
        eq(reportCardJobs.examId, examId),
        eq(reportCardJobs.classId, classId),
      ),
      orderBy: [desc(reportCardJobs.createdAt)],
    }),
  );

  return { status: 200, payload: { jobs } };
}
