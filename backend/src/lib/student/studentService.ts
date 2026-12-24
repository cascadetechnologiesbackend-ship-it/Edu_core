import { assertQueryBudget } from "@schoolmitra/database";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import {
  assignments,
  assignmentSubmissions,
  classSubjects,
  examAdmitCardHolds,
  examAdmitCardSettings,
  examClassScopes,
  examMarksLocks,
  examRoomAllocations,
  exams,
  examSchedules,
  examSeatings,
  feeInvoices,
  feePayments,
  lessonPlans,
  markEntries,
  noticeAcknowledgments,
  notices,
  reportCards,
  reportCardSetups,
  resultSettings,
  staff,
  studentAttendance,
  studentLeaveRequests,
  studentSubjectEnrollments,
  subjects,
  syllabusUnits,
  timetablePeriods,
  timetableSubstitutions,
} from "@schoolmitra/database/schema";
import { insertTenantAuditLogSafely } from "@/lib/auditLogger";
import { decryptData } from "@/lib/encryption";
import { evaluateHallTicketEligibilityBatch } from "@/lib/hallTicketEligibility";
import { scanContentForPII } from "@/lib/pii/scanEnforcement";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { deriveStudentFeed } from "@/lib/studentEventEngine/deriveStudentFeed";
import { isNoticeInStudentScope } from "@/lib/studentEventEngine/noticeScoping";
import { resolveStudentScope } from "@/lib/studentEventEngine/scopeResolver";
import { assembleStudentSnapshot } from "@/lib/studentEventEngine/snapshotAssembler";
import {
  calculateSyllabusProgress,
  deriveTopicSyllabusStatus,
  type SyllabusProgressSummary,
  type SyllabusTopicStatus,
} from "@/lib/studentEventEngine/syllabusDerivation";
import { withTenant } from "@/lib/tenant";

const STUDENT_ALLOWED_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "STUDENT",
] as const;

const STUDENT_OR_PARENT_READ_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "STUDENT",
  "PARENT",
] as const;

function safeDecrypt(val: string | null | undefined, fallback = ""): string {
  if (!val) return fallback;
  try {
    return decryptData(val) || fallback;
  } catch {
    return fallback;
  }
}

function getPreviewStudentId(role: string, studentIdParam?: string | null): string | null {
  if (role === "STUDENT") return null;
  return studentIdParam ?? null;
}

export async function getStudentDashboardDataForActor(studentIdParam?: string | null) {
  const ctx = await requireAuth(STUDENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  let scope: any = null;
  try {
    scope = await resolveStudentScope(ctx.userId, {
      schoolId,
      studentId: getPreviewStudentId(ctx.role, studentIdParam),
      role: ctx.role,
    });
  } catch {
    scope = null;
  }

  if (!scope) {
    return {
      found: false as const,
      role: ctx.role,
    };
  }

  const data = await assertQueryBudget(
    async () =>
      await withTenant(schoolId, async (tx) => {
        const studentId = scope.studentId;
        const currentClassId = scope.classId;
        const snapshot = await assembleStudentSnapshot(tx, scope);
        const derivedCards = deriveStudentFeed(studentId, new Date(), snapshot);

        const [invs, pmts, examScheds] = await Promise.all([
          tx.query.feeInvoices.findMany({
            where: and(eq(feeInvoices.schoolId, schoolId), eq(feeInvoices.studentId, studentId)),
            with: { feeStructure: { with: { feeHead: true } } },
            orderBy: [desc(feeInvoices.dueDate)],
          }),
          tx.query.feePayments.findMany({
            where: and(eq(feePayments.schoolId, schoolId), eq(feePayments.studentId, studentId)),
            orderBy: [desc(feePayments.paymentDate)],
            limit: 5,
          }),
          currentClassId
            ? tx.query.examSchedules.findMany({
                where: and(
                  eq(examSchedules.schoolId, schoolId),
                  eq(examSchedules.classId, currentClassId),
                  isNotNull(examSchedules.datesheetPublishedAt),
                  sql`${examSchedules.examDate} >= CURRENT_DATE`,
                ),
                with: { exam: true, subject: true },
                orderBy: [asc(examSchedules.examDate)],
                limit: 6,
              })
            : Promise.resolve([]),
        ]);

        let totDue = 0;
        invs.forEach((inv) => {
          totDue += parseFloat(inv.balanceAmount || "0");
        });

        let attRate = "No logs yet";
        if (
          snapshot.attendanceSummary?.ratePercent !== null &&
          snapshot.attendanceSummary?.ratePercent !== undefined
        ) {
          attRate = `${snapshot.attendanceSummary.ratePercent}%`;
        }

        return {
          feedCards: derivedCards,
          studentId: scope.studentId,
          studentName: scope.studentName,
          className: scope.className,
          sectionName: scope.sectionName,
          rollNumber: scope.rollNumber,
          admissionNumber: scope.admissionNumber,
          academicYearLabel: scope.academicYearLabel,
          attendanceRate: attRate,
          invoices: invs,
          payments: pmts,
          totalDue: totDue,
          upcomingExamSchedules: examScheds,
        };
      }),
    { maxQueries: 16, label: "Student Dashboard" },
  );

  return {
    found: true as const,
    role: ctx.role,
    ...data,
  };
}

export async function getStudentFeedForActor(studentIdParam?: string | null) {
  const ctx = await requireAuth(STUDENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const scope = await resolveStudentScope(ctx.userId, {
      schoolId: school.id,
      studentId: getPreviewStudentId(ctx.role, studentIdParam),
      role: ctx.role,
      tx,
    });
    if (!scope) {
      return null;
    }
    const snapshot = await assembleStudentSnapshot(tx, scope);
    const cards = deriveStudentFeed(scope.studentId, new Date(), snapshot);
    return {
      ok: true as const,
      studentId: scope.studentId,
      cards,
    };
  });
}

export async function getStudentAttendanceForActor(studentIdParam?: string | null) {
  const ctx = await requireAuth(STUDENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  try {
    const scope = await resolveStudentScope(ctx.userId, {
      schoolId: school.id,
      studentId: getPreviewStudentId(ctx.role, studentIdParam),
      role: ctx.role,
    });

    if (!scope.academicYearId) {
      return {
        success: true,
        student: {
          studentId: scope.studentId,
          studentName: scope.studentName,
          className: scope.className,
          sectionName: scope.sectionName,
          academicYearLabel: scope.academicYearLabel,
        },
        stats: {
          totalDaysMarked: 0,
          presentDays: 0,
          lateDays: 0,
          halfDays: 0,
          absentDays: 0,
          leaveDays: 0,
          attendancePercentage: null,
        },
        records: [],
        leaveRequests: [],
      };
    }

    const academicYearId = scope.academicYearId;

    return await withTenant(scope.schoolId, async (tx) => {
      const attendanceRows = await tx.query.studentAttendance.findMany({
        where: and(
          eq(studentAttendance.schoolId, scope.schoolId),
          eq(studentAttendance.studentId, scope.studentId),
          eq(studentAttendance.academicYearId, academicYearId),
        ),
        orderBy: [desc(studentAttendance.attendanceDate)],
      });

      const recordsByDate = new Map<string, any>();
      for (const row of attendanceRows) {
        const dateStr = new Date(row.attendanceDate).toISOString().split("T")[0]!;
        const existing = recordsByDate.get(dateStr);
        if (!existing || (!row.periodId && existing.status !== "PRESENT")) {
          recordsByDate.set(dateStr, {
            id: row.id,
            date: dateStr,
            status: row.status,
            remarks: row.remarks || null,
          });
        }
      }

      const records = Array.from(recordsByDate.values()).sort((a, b) =>
        b.date.localeCompare(a.date),
      );

      let presentDays = 0;
      let lateDays = 0;
      let halfDays = 0;
      let absentDays = 0;
      let leaveDays = 0;

      for (const rec of records) {
        switch (rec.status) {
          case "PRESENT":
            presentDays++;
            break;
          case "LATE":
            lateDays++;
            break;
          case "HALF_DAY":
            halfDays++;
            break;
          case "ABSENT":
            absentDays++;
            break;
          case "LEAVE":
            leaveDays++;
            break;
        }
      }

      const totalMarkedDays =
        presentDays + lateDays + halfDays + absentDays + leaveDays;
      const attendancePercentage =
        totalMarkedDays > 0
          ? Math.round(((presentDays + lateDays + halfDays * 0.5) / totalMarkedDays) * 1000) / 10
          : null;

      const leaveRows = await tx.query.studentLeaveRequests.findMany({
        where: and(
          eq(studentLeaveRequests.schoolId, scope.schoolId),
          eq(studentLeaveRequests.studentId, scope.studentId),
        ),
        orderBy: [desc(studentLeaveRequests.createdAt)],
      });

      return {
        success: true,
        student: {
          studentId: scope.studentId,
          studentName: scope.studentName,
          className: scope.className,
          sectionName: scope.sectionName,
          academicYearLabel: scope.academicYearLabel,
        },
        stats: {
          totalDaysMarked: totalMarkedDays,
          presentDays,
          lateDays,
          halfDays,
          absentDays,
          leaveDays,
          attendancePercentage,
        },
        records,
        leaveRequests: leaveRows.map((lr) => ({
          id: lr.id,
          leaveType: lr.leaveType,
          startDate: new Date(lr.startDate).toISOString().split("T")[0]!,
          endDate: new Date(lr.endDate).toISOString().split("T")[0]!,
          reason: lr.reason,
          status: lr.status,
          decisionNote: lr.decisionNote || null,
          decidedAt: lr.decidedAt ? new Date(lr.decidedAt).toISOString() : null,
          createdAt: lr.createdAt ? new Date(lr.createdAt).toISOString() : new Date().toISOString(),
        })),
      };
    });
  } catch (err: any) {
    return {
      success: false,
      student: {
        studentId: "",
        studentName: "",
        className: "",
        sectionName: "",
        academicYearLabel: "",
      },
      stats: {
        totalDaysMarked: 0,
        presentDays: 0,
        lateDays: 0,
        halfDays: 0,
        absentDays: 0,
        leaveDays: 0,
        attendancePercentage: null,
      },
      records: [],
      leaveRequests: [],
      error: err.message || "Failed to load student attendance records",
    };
  }
}

export async function getStudentFeesForActor(studentIdParam?: string | null) {
  const ctx = await requireAuth(STUDENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  try {
    const scope = await resolveStudentScope(ctx.userId, {
      schoolId: school.id,
      studentId: getPreviewStudentId(ctx.role, studentIdParam),
      role: ctx.role,
    });

    return await withTenant(scope.schoolId, async (tx) => {
      const [invoiceRows, paymentRows] = await Promise.all([
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, scope.schoolId),
            eq(feeInvoices.studentId, scope.studentId),
          ),
          orderBy: [desc(feeInvoices.dueDate)],
        }),
        tx.query.feePayments.findMany({
          where: and(
            eq(feePayments.schoolId, scope.schoolId),
            eq(feePayments.studentId, scope.studentId),
            eq(feePayments.isCancelled, false),
          ),
          orderBy: [desc(feePayments.paymentDate)],
        }),
      ]);

      const toPaise = (v: string | number | null | undefined) => {
        const n = typeof v === "number" ? v : parseFloat(String(v ?? "0"));
        return Number.isFinite(n) ? Math.round(n * 100) : 0;
      };

      let totalBilledPaise = 0;
      let totalPaidPaise = 0;
      let totalOutstandingPaise = 0;

      const invoices = invoiceRows.map((inv) => {
        const totalPaise = toPaise(inv.netAmount);
        const paidPaise = toPaise(inv.paidAmount);
        const balancePaise = toPaise(inv.balanceAmount);
        const latePaise = toPaise(inv.lateFeeAmount);

        if (inv.status !== "CANCELLED" && inv.status !== "WAIVED") {
          totalBilledPaise += totalPaise;
        }
        totalPaidPaise += paidPaise;
        if (
          inv.status === "PENDING" ||
          inv.status === "PARTIAL" ||
          inv.status === "OVERDUE"
        ) {
          totalOutstandingPaise += balancePaise;
        }

        return {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber || "INV",
          term: (inv.term as string) || "Term Fee",
          dueDate: new Date(inv.dueDate).toISOString().split("T")[0]!,
          totalAmount: totalPaise / 100,
          paidAmount: paidPaise / 100,
          balanceAmount: balancePaise / 100,
          lateFeeAmount: latePaise / 100,
          status: inv.status,
        };
      });

      const payments = paymentRows.map((p) => ({
        id: p.id,
        receiptNumber: p.receiptNumber || "RCPT",
        invoiceId: p.feeInvoiceId,
        paymentDate: new Date(p.paymentDate).toISOString().split("T")[0]!,
        amount: toPaise(p.amountPaid) / 100,
        paymentMode: p.paymentMethod || "ONLINE",
        transactionRef: p.transactionReference || null,
        status: "CONFIRMED",
      }));

      return {
        success: true,
        student: {
          studentId: scope.studentId,
          studentName: scope.studentName,
          className: scope.className,
          sectionName: scope.sectionName,
          academicYearLabel: scope.academicYearLabel,
        },
        totalBilled: totalBilledPaise / 100,
        totalPaid: totalPaidPaise / 100,
        totalOutstanding: totalOutstandingPaise / 100,
        invoices,
        payments,
      };
    });
  } catch (err: any) {
    return {
      success: false,
      student: {
        studentId: "",
        studentName: "",
        className: "",
        sectionName: "",
        academicYearLabel: "",
      },
      totalBilled: 0,
      totalPaid: 0,
      totalOutstanding: 0,
      invoices: [],
      payments: [],
      error: err.message || "Failed to load fee invoices",
    };
  }
}

export async function getStudentHomeworkForActor(previewStudentId?: string | null) {
  const ctx = await requireAuth(STUDENT_OR_PARENT_READ_ROLES);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  return await withTenant(schoolId, async (tx) => {
    const scope = await resolveStudentScope(ctx.userId, {
      schoolId,
      role: ctx.role,
      studentId: getPreviewStudentId(ctx.role, previewStudentId),
      tx,
    });

    if (!scope) {
      return { success: false, error: "Student profile not found", pending: [], submitted: [], graded: [] };
    }
    if (scope.isAccountDisabled) {
      return {
        success: false,
        error: "Your student portal account is currently disabled by the school office.",
        disabled: true,
        pending: [],
        submitted: [],
        graded: [],
      };
    }

    const allClassSubjects = scope.classId
      ? await tx.query.classSubjects.findMany({
          where: and(
            eq(classSubjects.schoolId, schoolId),
            eq(classSubjects.classId, scope.classId),
          ),
          with: { subject: true },
        })
      : [];

    const enrolledSet = new Set(scope.enrolledSubjectIds || []);
    const eligibleClassSubjects = allClassSubjects.filter((cs) =>
      cs.isElective ? enrolledSet.has(cs.id) : true,
    );
    const eligibleClassSubjectIds = eligibleClassSubjects.map((cs) => cs.id);
    const subjectNameMap = new Map<string, string>(
      eligibleClassSubjects.map((cs) => [cs.id, cs.subject?.name || "Academics"]),
    );

    if (eligibleClassSubjectIds.length === 0) {
      return {
        success: true,
        studentInfo: {
          studentId: scope.studentId,
          studentName: scope.studentName,
          className: scope.className,
          sectionName: scope.sectionName,
          rollNumber: scope.rollNumber,
          admissionNumber: scope.admissionNumber,
        },
        pending: [],
        submitted: [],
        graded: [],
      };
    }

    const rawAssignments = await tx.query.assignments.findMany({
      where: and(
        eq(assignments.schoolId, schoolId),
        inArray(assignments.classSubjectId, eligibleClassSubjectIds),
        scope.sectionId
          ? or(isNull(assignments.sectionId), eq(assignments.sectionId, scope.sectionId))
          : isNull(assignments.sectionId),
        inArray(assignments.status, ["PUBLISHED", "CLOSED", "GRADED"]),
      ),
      orderBy: [desc(assignments.dueDate)],
    });

    const assignmentIds = rawAssignments.map((a) => a.id);
    const rawSubmissions =
      assignmentIds.length > 0
        ? await tx.query.assignmentSubmissions.findMany({
            where: and(
              eq(assignmentSubmissions.schoolId, schoolId),
              eq(assignmentSubmissions.studentId, scope.studentId),
              inArray(assignmentSubmissions.assignmentId, assignmentIds),
            ),
          })
        : [];
    const submissionMap = new Map(rawSubmissions.map((s) => [s.assignmentId, s]));

    const teacherIds = Array.from(
      new Set(rawAssignments.map((a) => a.createdByTeacherId).filter(Boolean) as string[]),
    );
    const teacherStaff =
      teacherIds.length > 0
        ? await tx.query.staff.findMany({
            where: and(eq(staff.schoolId, schoolId), inArray(staff.userId, teacherIds)),
          })
        : [];

    const teacherNameMap = new Map<string, string>();
    for (const s of teacherStaff) {
      if (s.userId) {
        const fName = safeDecrypt(s.firstNameEncrypted);
        const lName = safeDecrypt(s.lastNameEncrypted);
        const fullName = `${fName} ${lName}`.trim();
        if (fullName) teacherNameMap.set(s.userId, fullName);
      }
    }

    const nowTime = Date.now();
    const allItems = rawAssignments.map((a) => {
      const sub = submissionMap.get(a.id);
      const isPastDue = nowTime > new Date(a.dueDate).getTime();
      const isGraded = Boolean(sub && (sub.gradedAt || sub.marksAwarded !== null));
      return {
        id: a.id,
        title: a.title,
        description: a.description || null,
        subjectName: subjectNameMap.get(a.classSubjectId) || "Academics",
        className: scope.className,
        sectionName: scope.sectionName,
        teacherName: teacherNameMap.get(a.createdByTeacherId) || "Subject Teacher",
        dueDate: a.dueDate instanceof Date ? a.dueDate.toISOString() : String(a.dueDate),
        isPastDue,
        maxMarks: a.maxMarks ?? null,
        attachmentS3Key: a.attachmentS3Key || null,
        status: a.status,
        isSubmitted: Boolean(sub),
        submission: sub
          ? {
              id: sub.id,
              submittedAt: sub.submittedAt ? new Date(sub.submittedAt).toISOString() : null,
              isLate: Boolean(sub.isLate),
              studentContent: sub.studentContent || null,
              attachmentS3Key: sub.attachmentS3Key || null,
              marksAwarded: sub.marksAwarded ?? null,
              remarks: sub.remarks || null,
              gradedAt: sub.gradedAt ? new Date(sub.gradedAt).toISOString() : null,
              isGraded,
            }
          : null,
      };
    });

    const pending = allItems
      .filter((item) => !item.isSubmitted && item.status === "PUBLISHED")
      .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

    const submitted = allItems
      .filter((item) => item.isSubmitted && !item.submission?.isGraded)
      .sort((a, b) => {
        const tA = a.submission?.submittedAt ? new Date(a.submission.submittedAt).getTime() : 0;
        const tB = b.submission?.submittedAt ? new Date(b.submission.submittedAt).getTime() : 0;
        return tB - tA;
      });

    const graded = allItems
      .filter((item) => item.isSubmitted && item.submission?.isGraded)
      .sort((a, b) => {
        const tA = a.submission?.gradedAt ? new Date(a.submission.gradedAt).getTime() : 0;
        const tB = b.submission?.gradedAt ? new Date(b.submission.gradedAt).getTime() : 0;
        return tB - tA;
      });

    return {
      success: true,
      studentInfo: {
        studentId: scope.studentId,
        studentName: scope.studentName,
        className: scope.className,
        sectionName: scope.sectionName,
        rollNumber: scope.rollNumber,
        admissionNumber: scope.admissionNumber,
      },
      pending,
      submitted,
      graded,
    };
  });
}

export async function submitHomeworkForActor(input: {
  assignmentId: string;
  studentContent?: string | undefined;
  attachmentS3Key?: string | undefined;
  previewStudentId?: string | undefined;
}) {
  const ctx = await requireAuth(STUDENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  const trimmedContent = (input.studentContent || "").trim();
  const attachmentKey = (input.attachmentS3Key || "").trim();

  if (!trimmedContent && !attachmentKey) {
    return {
      success: false,
      error: "Please enter your answer text or attach a file before submitting.",
    };
  }

  return await withTenant(schoolId, async (tx) => {
    const scope = await resolveStudentScope(ctx.userId, {
      schoolId,
      role: ctx.role,
      studentId: getPreviewStudentId(ctx.role, input.previewStudentId),
      tx,
    });

    if (!scope) return { success: false, error: "Student scope not found" };
    if (scope.isAccountDisabled) {
      return {
        success: false,
        error: "Your student account is suspended. You cannot submit homework.",
      };
    }

    const assignment = await tx.query.assignments.findFirst({
      where: and(eq(assignments.id, input.assignmentId), eq(assignments.schoolId, schoolId)),
    });
    if (!assignment) return { success: false, error: "Assignment not found." };
    if (assignment.status !== "PUBLISHED") {
      return {
        success: false,
        error: "This assignment is closed and no longer accepting submissions.",
      };
    }
    if (assignment.sectionId && assignment.sectionId !== scope.sectionId) {
      return {
        success: false,
        error: "You are not enrolled in the section for this assignment.",
      };
    }

    let finalContent: string | null = trimmedContent || null;
    if (trimmedContent) {
      const piiCheck = await scanContentForPII({
        schoolId,
        actorUserId: ctx.userId,
        surface: "student.homework.submit",
        sourceTable: "assignment_submissions",
        sourceId: input.assignmentId,
        text: trimmedContent,
      });

      if (piiCheck.decision === "BLOCKED") {
        return {
          success: false,
          blocked: true,
          error: `Submission blocked: Your text contains sensitive personal information (${piiCheck.detectedTypes.join(", ")}). Please remove personal numbers/details before submitting.`,
          detectedTypes: piiCheck.detectedTypes,
        };
      }
      if (piiCheck.decision === "MASKED" && piiCheck.redactedText) {
        finalContent = piiCheck.redactedText;
      }
    }

    const now = new Date();
    const isLate = now.getTime() > new Date(assignment.dueDate).getTime();

    const existingSub = await tx.query.assignmentSubmissions.findFirst({
      where: and(
        eq(assignmentSubmissions.schoolId, schoolId),
        eq(assignmentSubmissions.assignmentId, input.assignmentId),
        eq(assignmentSubmissions.studentId, scope.studentId),
      ),
    });

    if (existingSub) {
      if (existingSub.gradedAt || existingSub.marksAwarded !== null) {
        return {
          success: false,
          error: "Cannot resubmit: Your submission has already been graded by the teacher.",
        };
      }
      await tx
        .update(assignmentSubmissions)
        .set({
          studentContent: finalContent,
          attachmentS3Key: attachmentKey || existingSub.attachmentS3Key,
          submittedAt: now,
          isLate,
          updatedAt: now,
        })
        .where(
          and(
            eq(assignmentSubmissions.id, existingSub.id),
            eq(assignmentSubmissions.schoolId, schoolId),
          ),
        );

      return {
        success: true,
        resubmitted: true,
        isLate,
        submittedAt: now.toISOString(),
      };
    }

    await tx.insert(assignmentSubmissions).values({
      schoolId,
      assignmentId: input.assignmentId,
      studentId: scope.studentId,
      studentContent: finalContent,
      attachmentS3Key: attachmentKey || null,
      submittedAt: now,
      isLate,
    });

    return {
      success: true,
      resubmitted: false,
      isLate,
      submittedAt: now.toISOString(),
    };
  });
}

export async function getStudentMarksForActor(studentIdParam?: string | null) {
  const ctx = await requireAuth(STUDENT_OR_PARENT_READ_ROLES);
  const school = await requireSchool(ctx);

  try {
    const scope = await resolveStudentScope(ctx.userId, {
      schoolId: school.id,
      studentId: getPreviewStudentId(ctx.role, studentIdParam),
      role: ctx.role,
    });

    if (!scope.classId || !scope.academicYearId) {
      return {
        success: true,
        student: {
          studentId: scope.studentId,
          studentName: scope.studentName,
          className: scope.className,
          sectionName: scope.sectionName,
          academicYearLabel: scope.academicYearLabel,
        },
        datesheet: [],
        admitCards: [],
        results: [],
      };
    }

    const classId = scope.classId;
    const academicYearId = scope.academicYearId;

    return await withTenant(scope.schoolId, async (tx) => {
      const invoices = await tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, scope.schoolId),
          eq(feeInvoices.studentId, scope.studentId),
        ),
      });

      let outstandingDues = 0;
      for (const inv of invoices) {
        if (
          inv.status === "PENDING" ||
          inv.status === "PARTIAL" ||
          inv.status === "OVERDUE"
        ) {
          outstandingDues += Number(inv.balanceAmount || 0);
        }
      }

      const [classScopeRows, examRows] = await Promise.all([
        tx.query.examClassScopes.findMany({
          where: and(
            eq(examClassScopes.schoolId, scope.schoolId),
            eq(examClassScopes.classId, classId),
          ),
        }),
        tx.query.exams.findMany({
          where: and(
            eq(exams.schoolId, scope.schoolId),
            eq(exams.academicYearId, academicYearId),
          ),
          orderBy: [desc(exams.startDate)],
        }),
      ]);

      const scopedExamIds = classScopeRows.map((s) => s.examId);
      const relevantExams = examRows.filter(
        (e) => scopedExamIds.length === 0 || scopedExamIds.includes(e.id),
      );
      const relevantExamIds = relevantExams.map((e) => e.id);

      let datesheetItems: any[] = [];
      if (relevantExamIds.length > 0) {
        const schedules = await tx.query.examSchedules.findMany({
          where: and(
            eq(examSchedules.schoolId, scope.schoolId),
            eq(examSchedules.classId, classId),
            inArray(examSchedules.examId, relevantExamIds),
          ),
          orderBy: [asc(examSchedules.examDate), asc(examSchedules.startTime)],
        });

        if (schedules.length > 0) {
          const subjectIds = Array.from(new Set(schedules.map((s) => s.subjectId)));
          const subRows = await tx.query.subjects.findMany({
            where: and(
              eq(subjects.schoolId, scope.schoolId),
              inArray(subjects.id, subjectIds),
            ),
            columns: { id: true, name: true, code: true },
          });
          const subMap = new Map(subRows.map((s) => [s.id, s]));
          const examMap = new Map(relevantExams.map((e) => [e.id, e]));

          datesheetItems = schedules.map((sch) => {
            const sub = subMap.get(sch.subjectId);
            const ex = examMap.get(sch.examId);
            return {
              id: sch.id,
              examId: sch.examId,
              examName: ex?.name || "Exam",
              subjectId: sch.subjectId,
              subjectName: sub?.name || "Subject",
              subjectCode: sub?.code || null,
              examDate: sch.examDate,
              startTime: sch.startTime,
              durationMinutes: sch.durationMinutes,
              roomNumber: sch.roomNumber,
              maxMarks: Number(sch.maxMarks),
              passingMarks: Number(sch.passingMarks),
            };
          });
        }
      }

      const admitCardBanners: any[] = [];
      const now = new Date();

      if (relevantExamIds.length > 0) {
        const [admitSettings, admitHolds, publishedAllocRows, studentSeatRows] =
          await Promise.all([
            tx.query.examAdmitCardSettings.findMany({
              where: and(
                eq(examAdmitCardSettings.schoolId, scope.schoolId),
                inArray(examAdmitCardSettings.examId, relevantExamIds),
              ),
            }),
            tx.query.examAdmitCardHolds.findMany({
              where: and(
                eq(examAdmitCardHolds.schoolId, scope.schoolId),
                eq(examAdmitCardHolds.studentId, scope.studentId),
                inArray(examAdmitCardHolds.examId, relevantExamIds),
                isNull(examAdmitCardHolds.releasedAt),
              ),
            }),
            tx.query.examRoomAllocations.findMany({
              where: and(
                eq(examRoomAllocations.schoolId, scope.schoolId),
                inArray(examRoomAllocations.examId, relevantExamIds),
                eq(examRoomAllocations.isCurrent, true),
                eq(examRoomAllocations.status, "PUBLISHED"),
              ),
              columns: { examId: true, scheduleId: true, roomId: true },
            }),
            tx.query.examSeatings.findMany({
              where: and(
                eq(examSeatings.schoolId, scope.schoolId),
                inArray(examSeatings.examId, relevantExamIds),
                eq(examSeatings.studentId, scope.studentId),
                eq(examSeatings.isCurrent, true),
              ),
              with: { room: true },
            }),
          ]);

        const holdsByExam = new Map<string, typeof admitHolds>();
        for (const h of admitHolds) {
          const list = holdsByExam.get(h.examId) ?? [];
          list.push(h);
          holdsByExam.set(h.examId, list);
        }
        const settingsByExam = new Map(admitSettings.map((s) => [s.examId, s]));
        const publishedAllocSet = new Set(
          publishedAllocRows.map((a) => `${a.examId}:${a.scheduleId}:${a.roomId}`),
        );
        const publishedSeatsByExam = new Map<string, typeof studentSeatRows>();
        for (const seat of studentSeatRows) {
          if (!publishedAllocSet.has(`${seat.examId}:${seat.scheduleId}:${seat.roomId}`)) {
            continue;
          }
          const list = publishedSeatsByExam.get(seat.examId) ?? [];
          list.push(seat);
          publishedSeatsByExam.set(seat.examId, list);
        }

        for (const ex of relevantExams) {
          const settings = settingsByExam.get(ex.id);
          const examHolds = holdsByExam.get(ex.id) ?? [];
          if (!settings && examHolds.length === 0) continue;

          const eligibilityMap = await evaluateHallTicketEligibilityBatch(
            scope.schoolId,
            ex.id,
            [scope.studentId],
            { persistHolds: false, tx: tx as any },
          ).catch(() => null);
          const elig = eligibilityMap?.get(scope.studentId);

          const threshold = Number(settings?.feeLockThresholdAmount || 0);
          const feeExceeded = outstandingDues > threshold;

          let status: "AVAILABLE" | "HELD" | "FEE_BLOCKED" | "NOT_RELEASED" = "AVAILABLE";
          let holdReason: string | null = null;
          let softFeeWarning = false;

          if (examHolds.length > 0) {
            status = "HELD";
            holdReason = examHolds.map((h) => h.reason).join("; ");
          } else if (elig && !elig.eligible) {
            if (
              elig.blockedCategories.length === 1 &&
              elig.blockedCategories[0] === "FEE_DUES"
            ) {
              status = "FEE_BLOCKED";
            } else {
              status = "HELD";
              holdReason = elig.blockedReasons.join("; ");
            }
          } else if (
            !settings?.isReleased ||
            (settings.availableFrom && now < new Date(settings.availableFrom)) ||
            (settings.availableUntil && now > new Date(settings.availableUntil))
          ) {
            status = "NOT_RELEASED";
          } else if (settings.feeLockMode === "HARD" && feeExceeded) {
            status = "FEE_BLOCKED";
          } else if (settings.feeLockMode === "SOFT" && feeExceeded) {
            softFeeWarning = true;
          }

          const examPublishedSeats = publishedSeatsByExam.get(ex.id) ?? [];
          const hasPublishedSeating = examPublishedSeats.length > 0;
          const firstSeat = examPublishedSeats[0];
          const seatSummary = firstSeat
            ? `Room ${firstSeat.room?.code || "TBD"} • Seat ${firstSeat.seatNumber} (${firstSeat.hallTicketNumber})`
            : null;

          admitCardBanners.push({
            examId: ex.id,
            examName: ex.name,
            status,
            holdReason,
            dueAmount: outstandingDues,
            softFeeWarning,
            instructions: settings?.instructions || null,
            examCentre: settings?.examCentre || null,
            reportingTime: settings?.reportingTime || null,
            hasPublishedSeating,
            seatSummary,
            pdfDownloadUrl: `/api/admit-cards/${scope.studentId}/${ex.id}/pdf`,
          });
        }
      }

      const results: any[] = [];
      if (relevantExamIds.length > 0) {
        const [marksLocks, setups, studentReportCards, studentMarks] = await Promise.all([
          tx.query.examMarksLocks.findMany({
            where: and(
              eq(examMarksLocks.schoolId, scope.schoolId),
              eq(examMarksLocks.classId, classId),
              inArray(examMarksLocks.examId, relevantExamIds),
            ),
          }),
          tx.query.reportCardSetups.findMany({
            where: and(
              eq(reportCardSetups.schoolId, scope.schoolId),
              eq(reportCardSetups.academicYearId, academicYearId),
            ),
          }),
          tx.query.reportCards.findMany({
            where: and(
              eq(reportCards.schoolId, scope.schoolId),
              eq(reportCards.studentId, scope.studentId),
              inArray(reportCards.examId, relevantExamIds),
            ),
          }),
          tx.query.markEntries.findMany({
            where: and(
              eq(markEntries.schoolId, scope.schoolId),
              eq(markEntries.studentId, scope.studentId),
              inArray(markEntries.examId, relevantExamIds),
            ),
          }),
        ]);

        const setupIds = setups.map((s) => s.id);
        const resSettings =
          setupIds.length > 0
            ? await tx.query.resultSettings.findMany({
                where: and(
                  eq(resultSettings.schoolId, scope.schoolId),
                  inArray(resultSettings.setupId, setupIds),
                ),
              })
            : [];

        const reportCardByExam = new Map(studentReportCards.map((rc) => [rc.examId, rc]));
        const allMarkSubjectIds = Array.from(new Set(studentMarks.map((m) => m.subjectId)));
        const allSubjects =
          allMarkSubjectIds.length > 0
            ? await tx.query.subjects.findMany({
                where: and(
                  eq(subjects.schoolId, scope.schoolId),
                  inArray(subjects.id, allMarkSubjectIds),
                ),
                columns: { id: true, name: true, code: true },
              })
            : [];
        const subMap = new Map(allSubjects.map((s) => [s.id, s]));

        for (const ex of relevantExams) {
          const examLocks = marksLocks.filter((l) => l.examId === ex.id);
          const hasUnfinalizedLocks =
            examLocks.length === 0 || examLocks.some((l) => l.status !== "LOCKED");
          const isResultSettingWithheld = resSettings.some(
            (rs) => rs.withholdAll || (rs.releaseAt && now < new Date(rs.releaseAt)),
          );
          const isLocked = hasUnfinalizedLocks || isResultSettingWithheld;
          const lockStatusLabel = isLocked
            ? "Results awaited / परिणाम प्रतीक्षित है"
            : "Results Published / परिणाम घोषित";

          const examMarksList = studentMarks.filter((m) => m.examId === ex.id);
          const rc = reportCardByExam.get(ex.id);

          if (isLocked) {
            results.push({
              examId: ex.id,
              examName: ex.name,
              startDate: ex.startDate ? new Date(ex.startDate).toISOString() : null,
              endDate: ex.endDate ? new Date(ex.endDate).toISOString() : null,
              isLocked: true,
              lockStatusLabel,
              marks: [],
              totalMarksObtained: null,
              totalMaxMarks: null,
              percentage: null,
              reportCard: null,
            });
          } else {
            let totalObtained = 0;
            let totalMax = 0;
            const mappedMarks = examMarksList.map((m) => {
              const sub = subMap.get(m.subjectId);
              const obtained = m.marksObtained !== null ? Number(m.marksObtained) : null;
              const max = Number(m.maxMarks);
              if (obtained !== null && !m.isAbsent) totalObtained += obtained;
              totalMax += max;
              return {
                subjectId: m.subjectId,
                subjectName: sub?.name || "Subject",
                subjectCode: sub?.code || null,
                marksObtained: obtained,
                maxMarks: max,
                practicalMarks: m.practicalMarks !== null ? Number(m.practicalMarks) : null,
                practicalMaxMarks:
                  m.practicalMaxMarks !== null ? Number(m.practicalMaxMarks) : null,
                grade: m.grade || null,
                remarks: m.remarks || null,
                isAbsent: m.isAbsent,
              };
            });

            results.push({
              examId: ex.id,
              examName: ex.name,
              startDate: ex.startDate ? new Date(ex.startDate).toISOString() : null,
              endDate: ex.endDate ? new Date(ex.endDate).toISOString() : null,
              isLocked: false,
              lockStatusLabel,
              marks: mappedMarks,
              totalMarksObtained: totalObtained,
              totalMaxMarks: totalMax,
              percentage:
                totalMax > 0 ? Math.round((totalObtained / totalMax) * 1000) / 10 : null,
              reportCard: rc
                ? {
                    id: rc.id,
                    overallGrade: rc.overallGrade,
                    rank: rc.rank,
                    attendancePercent: rc.attendancePercent
                      ? Number(rc.attendancePercent)
                      : null,
                    teacherRemarks: rc.teacherRemarks,
                    principalRemarks: rc.principalRemarks,
                    pdfS3Key: rc.pdfS3Key,
                    generatedAt: rc.generatedAt ? new Date(rc.generatedAt).toISOString() : null,
                  }
                : null,
            });
          }
        }
      }

      return {
        success: true,
        student: {
          studentId: scope.studentId,
          studentName: scope.studentName,
          className: scope.className,
          sectionName: scope.sectionName,
          academicYearLabel: scope.academicYearLabel,
        },
        datesheet: datesheetItems,
        admitCards: admitCardBanners,
        results,
      };
    });
  } catch (err: any) {
    return {
      success: false,
      student: {
        studentId: "",
        studentName: "",
        className: "",
        sectionName: "",
        academicYearLabel: "",
      },
      datesheet: [],
      admitCards: [],
      results: [],
      error: err.message || "Failed to load examination records",
    };
  }
}

export async function getStudentNoticesForActor(studentIdParam?: string | null) {
  const ctx = await requireAuth(STUDENT_OR_PARENT_READ_ROLES);
  const school = await requireSchool(ctx);

  const scope = await resolveStudentScope(ctx.userId, {
    schoolId: school.id,
    studentId: getPreviewStudentId(ctx.role, studentIdParam),
    role: ctx.role,
  });

  if (scope.isAccountDisabled) {
    return {
      success: false,
      notices: [],
      error: "Your student portal account has been disabled by the school office.",
    };
  }

  return await withTenant(scope.schoolId, async (tx) => {
    const now = new Date();
    const rawNotices = await tx
      .select()
      .from(notices)
      .where(
        and(
          eq(notices.schoolId, scope.schoolId),
          eq(notices.isPublished, true),
          isNull(notices.deletedAt),
          or(isNull(notices.expiresAt), gte(notices.expiresAt, now)),
        ),
      )
      .orderBy(desc(notices.isPinned), desc(notices.publishedAt));

    const eligibleNotices = rawNotices.filter((n) =>
      isNoticeInStudentScope(
        { audienceType: n.audienceType, audienceFilter: n.audienceFilter },
        { classId: scope.classId, sectionId: scope.sectionId },
      ),
    );

    const ackMap = new Map<string, string>();
    if (scope.studentUserId) {
      const acks = await tx
        .select()
        .from(noticeAcknowledgments)
        .where(
          and(
            eq(noticeAcknowledgments.schoolId, scope.schoolId),
            eq(noticeAcknowledgments.parentUserId, scope.studentUserId),
          ),
        );
      for (const ack of acks) {
        ackMap.set(
          ack.noticeId,
          ack.acknowledgedAt
            ? new Date(ack.acknowledgedAt).toISOString()
            : new Date().toISOString(),
        );
      }
    }

    return {
      success: true,
      notices: eligibleNotices.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content,
        audienceType: n.audienceType,
        publishedAt: n.publishedAt ? new Date(n.publishedAt).toISOString() : null,
        expiresAt: n.expiresAt ? new Date(n.expiresAt).toISOString() : null,
        isPinned: n.isPinned,
        requiresAcknowledgment: n.requiresAcknowledgment,
        attachmentS3Key: n.attachmentS3Key || null,
        isAcknowledged: ackMap.has(n.id),
        acknowledgedAt: ackMap.get(n.id) || null,
      })),
      studentName: scope.studentName,
      className: scope.className,
      sectionName: scope.sectionName,
    };
  });
}

export async function acknowledgeStudentNoticeForActor(
  noticeId: string,
  studentIdParam?: string | null,
) {
  const ctx = await requireAuth(STUDENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  if (!noticeId) return { success: false, error: "Notice ID is required." };

  const scope = await resolveStudentScope(ctx.userId, {
    schoolId: school.id,
    studentId: getPreviewStudentId(ctx.role, studentIdParam),
    role: ctx.role,
  });

  if (scope.isAccountDisabled) {
    return { success: false, error: "Account access suspended." };
  }
  const studentUserId = scope.studentUserId;
  if (!studentUserId) {
    return { success: false, error: "No student user account linked to acknowledge." };
  }

  return await withTenant(scope.schoolId, async (tx) => {
    const [notice] = await tx
      .select()
      .from(notices)
      .where(
        and(
          eq(notices.id, noticeId),
          eq(notices.schoolId, scope.schoolId),
          eq(notices.isPublished, true),
          isNull(notices.deletedAt),
        ),
      );
    if (!notice) return { success: false, error: "Notice not found or unpublished." };

    const inScope = isNoticeInStudentScope(
      { audienceType: notice.audienceType, audienceFilter: notice.audienceFilter },
      { classId: scope.classId, sectionId: scope.sectionId },
    );
    if (!inScope) {
      return { success: false, error: "Notice is not addressed to your class." };
    }

    const [existing] = await tx
      .select()
      .from(noticeAcknowledgments)
      .where(
        and(
          eq(noticeAcknowledgments.noticeId, noticeId),
          eq(noticeAcknowledgments.parentUserId, studentUserId),
        ),
      );
    if (existing) {
      return {
        success: true,
        acknowledgedAt: existing.acknowledgedAt
          ? new Date(existing.acknowledgedAt).toISOString()
          : new Date().toISOString(),
        alreadyAcknowledged: true,
      };
    }

    const [inserted] = await tx
      .insert(noticeAcknowledgments)
      .values({
        schoolId: scope.schoolId,
        noticeId,
        parentUserId: studentUserId,
        source: "FEED",
      })
      .returning();

    await insertTenantAuditLogSafely({
      schoolId: scope.schoolId,
      userId: studentUserId,
      userEmail: ctx.email || `student-${scope.studentId}@schoolmitra.internal`,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "notice_acknowledgments",
      recordId: noticeId,
      ipAddress: "0.0.0.0",
      userAgent: "StudentPWA",
      metadata: {
        studentId: scope.studentId,
        noticeId,
        title: notice.title,
      },
    });

    return {
      success: true,
      acknowledgedAt: inserted?.acknowledgedAt
        ? new Date(inserted.acknowledgedAt).toISOString()
        : new Date().toISOString(),
      alreadyAcknowledged: false,
    };
  });
}

export async function getStudentSyllabusForActor(
  selectedSubjectIdParam?: string | null,
  studentIdParam?: string | null,
) {
  const ctx = await requireAuth(STUDENT_OR_PARENT_READ_ROLES);
  const school = await requireSchool(ctx);

  const scope = await resolveStudentScope(ctx.userId, {
    schoolId: school.id,
    studentId: getPreviewStudentId(ctx.role, studentIdParam),
    role: ctx.role,
  });

  const emptyProgress: SyllabusProgressSummary = {
    totalTopics: 0,
    taughtTopics: 0,
    nextTopics: 0,
    upcomingTopics: 0,
    coveragePercentage: 0,
  };

  if (scope.isAccountDisabled) {
    return {
      success: false,
      subjects: [],
      selectedSubjectId: null,
      selectedSubjectName: null,
      units: [],
      progress: emptyProgress,
      error: "Your student portal account has been disabled by the school office.",
    };
  }

  if (!scope.classId) {
    return {
      success: true,
      subjects: [],
      selectedSubjectId: null,
      selectedSubjectName: null,
      units: [],
      progress: emptyProgress,
      studentName: scope.studentName,
      className: scope.className,
      sectionName: scope.sectionName,
      error: "No active class enrollment found.",
    };
  }

  return await withTenant(scope.schoolId, async (tx) => {
    const [allClassesSubjects, electiveEnrollments] = await Promise.all([
      tx.query.classSubjects.findMany({
        where: and(
          eq(classSubjects.schoolId, scope.schoolId),
          eq(classSubjects.classId, scope.classId!),
        ),
        with: { subject: true },
      }),
      tx.query.studentSubjectEnrollments.findMany({
        where: and(
          eq(studentSubjectEnrollments.schoolId, scope.schoolId),
          eq(studentSubjectEnrollments.studentId, scope.studentId),
          eq(studentSubjectEnrollments.enrollmentStatus, "ACTIVE"),
        ),
      }),
    ]);

    const enrolledElectiveIds = new Set(electiveEnrollments.map((e) => e.classSubjectId));
    const eligibleClassSubjects = allClassesSubjects.filter((cs) =>
      cs.isElective ? enrolledElectiveIds.has(cs.id) : true,
    );

    const subjectOptions = eligibleClassSubjects.map((cs) => ({
      id: cs.id,
      name: cs.subject?.name || "Subject",
      code: cs.subject?.code || null,
      isElective: Boolean(cs.isElective),
    }));

    const activeSubject =
      (selectedSubjectIdParam && subjectOptions.find((s) => s.id === selectedSubjectIdParam)) ||
      subjectOptions[0];

    if (!activeSubject) {
      return {
        success: true,
        subjects: subjectOptions,
        selectedSubjectId: null,
        selectedSubjectName: null,
        units: [],
        progress: emptyProgress,
        studentName: scope.studentName,
        className: scope.className,
        sectionName: scope.sectionName,
      };
    }

    const activeClassSubjectId = activeSubject.id;
    const [rawUnits, rawLessonPlans] = await Promise.all([
      tx.query.syllabusUnits.findMany({
        where: and(
          eq(syllabusUnits.schoolId, scope.schoolId),
          eq(syllabusUnits.classSubjectId, activeClassSubjectId),
          eq(syllabusUnits.isActive, true),
          isNull(syllabusUnits.deletedAt),
        ),
        with: {
          chapters: {
            where: (ch, { and: andFn, eq: eqFn, isNull: isNullFn }) =>
              andFn(eqFn(ch.isActive, true), isNullFn(ch.deletedAt)),
            orderBy: (ch, { asc: ascFn }) => [ascFn(ch.sortOrder)],
            with: {
              topics: {
                where: (tp, { and: andFn, eq: eqFn, isNull: isNullFn }) =>
                  andFn(eqFn(tp.isActive, true), isNullFn(tp.deletedAt)),
                orderBy: (tp, { asc: ascFn }) => [ascFn(tp.sortOrder)],
              },
            },
          },
        },
        orderBy: [asc(syllabusUnits.sortOrder)],
      }),
      tx.query.lessonPlans.findMany({
        where: and(
          eq(lessonPlans.schoolId, scope.schoolId),
          eq(lessonPlans.classSubjectId, activeClassSubjectId),
          isNull(lessonPlans.deletedAt),
        ),
      }),
    ]);

    const completedTopicIds = new Set<string>();
    const plannedTopicIds = new Set<string>();
    for (const lp of rawLessonPlans) {
      if (!lp.syllabusTopicId) continue;
      if (lp.status === "COMPLETED") completedTopicIds.add(lp.syllabusTopicId);
      else if (lp.status === "PLANNED" || lp.status === "IN_PROGRESS") {
        plannedTopicIds.add(lp.syllabusTopicId);
      }
    }

    const allDerivedTopics: Array<{ status: SyllabusTopicStatus }> = [];
    const units = rawUnits.map((u) => ({
      id: u.id,
      name: u.name,
      sortOrder: u.sortOrder,
      chapters: (u.chapters || []).map((ch) => ({
        id: ch.id,
        name: ch.name,
        ncertReference: ch.ncertReference || null,
        sortOrder: ch.sortOrder,
        topics: (ch.topics || []).map((tp) => {
          const status = deriveTopicSyllabusStatus({
            topicId: tp.id,
            completedTopicIds,
            plannedTopicIds,
          });
          allDerivedTopics.push({ status });
          return {
            id: tp.id,
            name: tp.name,
            description: tp.description || null,
            sortOrder: tp.sortOrder,
            estimatedPeriods: tp.estimatedPeriods || null,
            status,
          };
        }),
      })),
    }));

    return {
      success: true,
      subjects: subjectOptions,
      selectedSubjectId: activeClassSubjectId,
      selectedSubjectName: activeSubject.name,
      units,
      progress: calculateSyllabusProgress(allDerivedTopics),
      studentName: scope.studentName,
      className: scope.className,
      sectionName: scope.sectionName,
    };
  });
}

const DAY_NAMES = [
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
] as const;

export async function getStudentTimetableForActor(studentIdParam?: string | null) {
  const ctx = await requireAuth(STUDENT_OR_PARENT_READ_ROLES);
  const school = await requireSchool(ctx);

  const scope = await resolveStudentScope(ctx.userId, {
    schoolId: school.id,
    studentId: getPreviewStudentId(ctx.role, studentIdParam),
    role: ctx.role,
  });

  const now = new Date();
  const todayDayOfWeek = DAY_NAMES[now.getDay()]!;
  const todayStr = now.toISOString().split("T")[0]!;

  if (!scope.sectionId || !scope.academicYearId) {
    return {
      success: true,
      student: {
        studentId: scope.studentId,
        studentName: scope.studentName,
        className: scope.className,
        sectionName: scope.sectionName,
        academicYearLabel: scope.academicYearLabel,
      },
      periods: [],
      todayDayOfWeek,
      todayDateFormatted: todayStr,
    };
  }

  const sectionId = scope.sectionId;
  const academicYearId = scope.academicYearId;

  return await withTenant(scope.schoolId, async (tx) => {
    const periodRows = await tx.query.timetablePeriods.findMany({
      where: and(
        eq(timetablePeriods.schoolId, scope.schoolId),
        eq(timetablePeriods.sectionId, sectionId),
        eq(timetablePeriods.academicYearId, academicYearId),
        eq(timetablePeriods.isActive, true),
      ),
      orderBy: [asc(timetablePeriods.periodNumber)],
    });

    if (periodRows.length === 0) {
      return {
        success: true,
        student: {
          studentId: scope.studentId,
          studentName: scope.studentName,
          className: scope.className,
          sectionName: scope.sectionName,
          academicYearLabel: scope.academicYearLabel,
        },
        periods: [],
        todayDayOfWeek,
        todayDateFormatted: todayStr,
      };
    }

    const subjectIds = Array.from(
      new Set(periodRows.map((p) => p.subjectId).filter(Boolean)),
    ) as string[];
    const subjectMap = new Map<string, { name: string; code: string | null }>();
    if (subjectIds.length > 0) {
      const subjectRows = await tx.query.subjects.findMany({
        where: and(
          eq(subjects.schoolId, scope.schoolId),
          inArray(subjects.id, subjectIds),
        ),
        columns: { id: true, name: true, code: true },
      });
      for (const sub of subjectRows) subjectMap.set(sub.id, { name: sub.name, code: sub.code });
    }

    const teacherUserIds = Array.from(
      new Set(periodRows.map((p) => p.teacherId).filter(Boolean)),
    ) as string[];

    const subRows = await tx.query.timetableSubstitutions.findMany({
      where: and(
        eq(timetableSubstitutions.schoolId, scope.schoolId),
        eq(timetableSubstitutions.sectionId, sectionId),
        eq(timetableSubstitutions.date, todayStr),
        eq(timetableSubstitutions.status, "CONFIRMED"),
      ),
    });

    const substituteUserIds = Array.from(
      new Set(subRows.map((s) => s.substituteTeacherId).filter(Boolean)),
    ) as string[];

    const allStaffUserIds = Array.from(new Set([...teacherUserIds, ...substituteUserIds]));
    const staffMap = new Map<string, string>();
    if (allStaffUserIds.length > 0) {
      const staffRows = await tx.query.staff.findMany({
        where: and(eq(staff.schoolId, scope.schoolId), inArray(staff.userId, allStaffUserIds)),
        columns: {
          userId: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
        },
      });
      for (const st of staffRows) {
        if (st.userId) {
          const fullName =
            `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim() ||
            "Teacher";
          staffMap.set(st.userId, fullName);
        }
      }
    }

    const substitutionByPeriod = new Map<string, (typeof subRows)[number]>();
    for (const s of subRows) substitutionByPeriod.set(s.timetablePeriodId, s);

    const mappedPeriods = periodRows.map((p) => {
      const sub = p.subjectId ? subjectMap.get(p.subjectId) : null;
      const subjectName = sub?.name || (p.periodType !== "REGULAR" ? p.periodType : "Subject");
      const originalTeacher = p.teacherId ? staffMap.get(p.teacherId) || null : null;
      const approvedSub = substitutionByPeriod.get(p.id);
      const isSubstituted = Boolean(approvedSub && p.dayOfWeek === todayDayOfWeek);
      const substituteTeacherName =
        approvedSub && approvedSub.substituteTeacherId
          ? staffMap.get(approvedSub.substituteTeacherId) || "Substitute Teacher"
          : null;

      return {
        id: p.id,
        dayOfWeek: p.dayOfWeek,
        periodNumber: p.periodNumber,
        startTime: p.startTime,
        endTime: p.endTime,
        periodType: p.periodType,
        subjectId: p.subjectId,
        subjectName,
        subjectCode: sub?.code || null,
        teacherId:
          isSubstituted && approvedSub?.substituteTeacherId
            ? approvedSub.substituteTeacherId
            : p.teacherId,
        teacherName: isSubstituted ? substituteTeacherName : originalTeacher,
        roomNumber: p.roomNumber,
        isSubstituted,
        ...(isSubstituted ? { substituteTeacherName, originalTeacherName: originalTeacher } : {}),
      };
    });

    return {
      success: true,
      student: {
        studentId: scope.studentId,
        studentName: scope.studentName,
        className: scope.className,
        sectionName: scope.sectionName,
        academicYearLabel: scope.academicYearLabel,
      },
      periods: mappedPeriods,
      todayDayOfWeek,
      todayDateFormatted: todayStr,
    };
  });
}

export async function getStudentLayoutScopeForActor() {
  const ctx = await requireAuth();
  if (ctx.role !== "STUDENT" || !ctx.schoolId) {
    return { isAccountDisabled: false };
  }
  try {
    const scope = await resolveStudentScope(ctx.userId, {
      schoolId: ctx.schoolId,
      role: "STUDENT",
    });
    return { isAccountDisabled: Boolean(scope.isAccountDisabled) };
  } catch {
    return { isAccountDisabled: false };
  }
}
