import crypto from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { withTenant } from "@schoolmitra/database";
import {
  academicYears,
  certificates,
  classSubjects,
  classes,
  cocurricularAreas,
  cocurricularGrades,
  domainEvents,
  examAdmitCardHolds,
  examAdmitCardSettings,
  examClassScopes,
  examComponents,
  examMarkDistributions,
  examMarksLocks,
  examSchedules,
  examTypes,
  exams,
  gradeRules,
  hallTicketJobs,
  markEntries,
  reportCardSetups,
  reportCards,
  resultHolds,
  resultSettings,
  resultSnapshots,
  schools,
  studentSubjectEnrollments,
  students,
  subjects,
} from "@schoolmitra/database/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { getClientRequestContext } from "@/lib/requestContext";
import { decryptData } from "@/lib/encryption";
import { insertTenantAuditLogSafely, logAuditEvent } from "@/lib/auditLogger";
import { isOversightRole, OVERSIGHT_READ_ROLES } from "@/lib/teacherAuthGuards";
import {
  assertTeacherTeaches,
  canCondoneExamAttendance,
  ExamAuthorizationError,
  hasExamPermission,
  requireExamPermission,
} from "@/lib/examPermissions";
import {
  logExamIsolationViolation,
  verifyClassOwnership,
  verifyExamOwnership,
  verifyScheduleOwnership,
  verifySetupOwnership,
  verifyStudentOwnership,
} from "@/lib/examIsolation";
import {
  ABSENT_GRADE,
  buildResultSnapshotPayload,
  calculateComponentMarks,
  calculateGrade,
  calculateRanks,
  FAIL_GRADE,
  type GradeRule,
  MEDICAL_EXEMPT_GRADE,
  rankSnapshots,
  UNENROLLED_SENTINEL,
} from "@/lib/gradeEngine";
import { gradeToClassGroup, resolveGradeRules } from "@/lib/gradeRuleResolver";
import { seedExamBoardDefaults } from "@/lib/examSeeding";
import {
  computeProportionalDates,
  deriveClassGroupsFromClasses,
  getBlueprint,
  mapGradeLevelToClassGroup,
  previewBoardTermPlan,
} from "@/lib/examBoardBlueprints";
import { generateMarkDistributions } from "@/lib/distributionAutomation";
import {
  assignStudentElectives,
  backfillMandatoryEnrollments,
  bulkAssignElectiveBySection,
  getClassEnrollmentMatrix,
} from "@/lib/enrollmentEngine";
import { syncExamAttendance } from "@/lib/examAttendanceSync";
import {
  removeDatesheetFromCalendar,
  syncDatesheetToCalendar,
} from "@/lib/examCalendarSync";
import {
  notifyAdmitCardsReleased,
  notifyDatesheetPublished,
  notifyResultReleased,
} from "@/lib/examNotifications";
import {
  allocateSeating,
  getSeatingGrid,
  proposeAllocation,
  publishSeating,
  type RoomAssignmentInput,
  SeatingError,
  type SeatingStrategyOptions,
} from "@/lib/examSeatingEngine";
import {
  decideScheduleProposal,
  generateExamSchedule,
  submitExamForApproval,
} from "@/lib/examTimetableGenerator";
import {
  evaluateHallTicketEligibilityBatch,
  HallTicketEligibilityError,
  recordAttendanceCondonation,
} from "@/lib/hallTicketEligibility";
import {
  detectAndRecoverStuckHallTicketJobs,
  detectAndRecoverStuckJobs,
  getHallTicketZipPresignedUrl,
  getJobPresignedZipUrl,
  requeueFailedRows,
} from "@/lib/bulkGenerationEngine";
import {
  confirmBoardRegistration,
  runLocPreSubmissionAudit,
  type BoardRegistrationType,
} from "@/lib/boardRegistrationService";
import {
  commitBoardResultImport,
  parseBoardResultFile,
  stageBoardResultImport,
} from "@/lib/boardResultImportService";
import { normalizeRoomCode, validateSectionRoom } from "@/lib/roomsService";
import {
  checkScheduleConflicts,
  getAvailableInvigilators,
} from "@/lib/timetableClashEngine";
import { dispatchBulkHallTicketJob } from "@/workers/hallTicketWorker";
import {
  confirmBoardRegistrationSchema,
  isStudentEffectiveOnDate,
  normalizeEffectiveDateOnly,
} from "@schoolmitra/validators";

const ADMIN_LOCK_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
] as const;
const ADMIT_CARD_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
  "ACCOUNTANT",
] as const;
const EXAM_STAFF_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
] as const;
const GRADING_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "TEACHER",
] as const;

function buildExamAuditCtx(
  ctx: { userId: string; email: string; role: string },
  reqCtx: { ipAddress: string; userAgent: string },
) {
  return {
    userId: ctx.userId,
    userEmail: ctx.email,
    userRole: ctx.role,
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
  };
}

function handleSeatingError(label: string, err: unknown) {
  const traceId = crypto.randomUUID();
  if (
    err instanceof ExamAuthorizationError ||
    err instanceof SeatingError ||
    err instanceof HallTicketEligibilityError
  ) {
    return {
      success: false as const,
      errorCode: err instanceof ExamAuthorizationError ? "FORBIDDEN" : err.code,
      message: err.message,
      traceId,
    };
  }
  console.error(`[${label}] traceId=${traceId}`, err);
  return {
    success: false as const,
    errorCode: "INTERNAL_ERROR",
    message: `Unable to complete operation (Ref: ${traceId.slice(0, 8)}).`,
    traceId,
  };
}

// ─── 1. Exam Locks & Setup ───────────────────────────────────────────────────

export async function lockExamForActor(examId: string) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.marks.lock");
  const school = await requireSchool(ctx);

  const verification = await verifyExamOwnership(school.id, examId, ctx, "lockExam");
  if (!verification.success) {
    return { success: false, error: verification.error, message: verification.message };
  }

  await withTenant(school.id, async (tx) => {
    await tx
      .update(exams)
      .set({
        isLocked: true,
        lockedById: ctx.userId,
        lockedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(exams.id, examId), eq(exams.schoolId, school.id)));
  });

  return { success: true };
}

export async function unlockExamForActor(examId: string) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.marks.unlock");
  const school = await requireSchool(ctx);

  const verification = await verifyExamOwnership(school.id, examId, ctx, "unlockExam");
  if (!verification.success) {
    return { success: false, error: verification.error, message: verification.message };
  }

  await withTenant(school.id, async (tx) => {
    await tx
      .update(exams)
      .set({
        isLocked: false,
        lockedById: null,
        lockedAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(exams.id, examId), eq(exams.schoolId, school.id)));
  });

  return { success: true };
}

export async function createExamForActor(input: {
  name: string;
  examTypeId: string;
  startDate: string;
  endDate: string;
  classIds?: string[] | undefined;
}) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);

  const uniqueClassIds = input.classIds ? Array.from(new Set(input.classIds)) : [];
  if (input.classIds && uniqueClassIds.length !== input.classIds.length) {
    return {
      success: false,
      errors: { classIds: ["Duplicate class IDs submitted"] },
    };
  }

  for (const cid of uniqueClassIds) {
    const classCheck = await verifyClassOwnership(
      school.id,
      cid,
      ctx,
      "createExamClassScope",
    );
    if (!classCheck.success) {
      return {
        success: false,
        errors: {
          classIds: [`Class ${cid} does not belong to this school or is invalid`],
        },
      };
    }
  }

  return await withTenant(school.id, async (tx) => {
    const validExamType = await tx.query.examTypes.findFirst({
      where: and(
        eq(examTypes.id, input.examTypeId),
        eq(examTypes.schoolId, school.id),
      ),
    });
    if (!validExamType) {
      return {
        success: false,
        errors: {
          examTypeId: ["Exam type not found or does not belong to this school"],
        },
      };
    }

    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.isActive, true),
        eq(academicYears.schoolId, school.id),
      ),
    });
    if (!activeYear) {
      return { success: false, errors: { _: ["No active academic year found"] } };
    }

    const [created] = await tx
      .insert(exams)
      .values({
        schoolId: school.id,
        academicYearId: activeYear.id,
        examTypeId: input.examTypeId,
        name: input.name,
        startDate: new Date(input.startDate),
        endDate: new Date(input.endDate),
        isLocked: false,
      })
      .returning();

    if (!created) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to insert exam record",
      });
    }

    if (uniqueClassIds.length > 0) {
      await tx.insert(examClassScopes).values(
        uniqueClassIds.map((classId) => ({
          examId: created.id,
          classId,
          schoolId: school.id,
        })),
      );
    }

    return { success: true, examId: created.id };
  });
}

export async function updateExamForActor(
  examId: string,
  input: {
    name?: string | undefined;
    startDate?: string | undefined;
    endDate?: string | undefined;
    classIds?: string[] | undefined;
  },
) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);

  const verification = await verifyExamOwnership(school.id, examId, ctx, "updateExam");
  if (!verification.success) {
    return { success: false, error: verification.error, message: verification.message };
  }

  if (input.classIds && input.classIds.length > 0) {
    for (const classId of input.classIds) {
      const classCheck = await verifyClassOwnership(
        school.id,
        classId,
        ctx,
        "updateExamClassScope",
      );
      if (!classCheck.success) {
        return {
          success: false,
          error: classCheck.error,
          message: classCheck.message,
        };
      }
    }
  }

  await withTenant(school.id, async (tx) => {
    const updateValues: Record<string, unknown> = { updatedAt: new Date() };
    if (input.name) updateValues["name"] = input.name;
    if (input.startDate) updateValues["startDate"] = new Date(input.startDate);
    if (input.endDate) updateValues["endDate"] = new Date(input.endDate);

    await tx
      .update(exams)
      .set(updateValues)
      .where(and(eq(exams.id, examId), eq(exams.schoolId, school.id)));

    if (input.classIds) {
      await tx
        .delete(examClassScopes)
        .where(
          and(
            eq(examClassScopes.examId, examId),
            eq(examClassScopes.schoolId, school.id),
          ),
        );
      if (input.classIds.length > 0) {
        await tx.insert(examClassScopes).values(
          input.classIds.map((classId) => ({
            examId,
            classId,
            schoolId: school.id,
          })),
        );
      }
    }
  });

  return { success: true };
}

export async function deleteExamForActor(examId: string) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);

  const verification = await verifyExamOwnership(school.id, examId, ctx, "deleteExam");
  if (!verification.success) {
    return { success: false, error: verification.error, message: verification.message };
  }

  await withTenant(school.id, async (tx) => {
    await tx
      .update(exams)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(exams.id, examId), eq(exams.schoolId, school.id)));
  });

  return { success: true };
}

export async function createExamComponentForActor(input: {
  examId: string;
  examTypeId: string;
  name: string;
  sortOrder?: number | undefined;
  weightagePercent?: number | undefined;
  showOnReportCard?: boolean | undefined;
}) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);

  const examCheck = await verifyExamOwnership(
    school.id,
    input.examId,
    ctx,
    "createExamComponent",
  );
  if (!examCheck.success) {
    return { success: false, error: examCheck.error, message: examCheck.message };
  }

  return await withTenant(school.id, async (tx) => {
    const validExamType = await tx.query.examTypes.findFirst({
      where: and(
        eq(examTypes.id, input.examTypeId),
        eq(examTypes.schoolId, school.id),
      ),
    });
    if (!validExamType) {
      return { success: false, message: "Exam type does not belong to this school" };
    }

    const [comp] = await tx
      .insert(examComponents)
      .values({
        schoolId: school.id,
        examId: input.examId,
        examTypeId: input.examTypeId,
        displayName: input.name,
        sortOrder: input.sortOrder ?? 0,
        weightPercent: input.weightagePercent
          ? input.weightagePercent.toFixed(2)
          : "100.00",
        showOnReportCard: input.showOnReportCard ?? true,
      })
      .returning();

    return { success: true, component: comp };
  });
}

export async function deleteExamComponentForActor(componentId: string) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const existing = await tx.query.examComponents.findFirst({
      where: and(
        eq(examComponents.id, componentId),
        eq(examComponents.schoolId, school.id),
      ),
    });
    if (!existing) {
      return { success: false, message: "Exam component not found or unauthorized" };
    }

    await tx
      .delete(examComponents)
      .where(
        and(
          eq(examComponents.id, componentId),
          eq(examComponents.schoolId, school.id),
        ),
      );

    return { success: true };
  });
}

export async function createCocurricularAreaForActor(input: {
  name: string;
  description?: string | undefined;
}) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [area] = await tx
      .insert(cocurricularAreas)
      .values({
        schoolId: school.id,
        name: input.name,
        description: input.description ?? null,
        isActive: true,
      })
      .returning();
    return { success: true, area };
  });
}

export async function saveCocurricularGradeForActor(input: {
  examId: string;
  studentId: string;
  areaId: string;
  grade: string;
  remark?: string | undefined;
}) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);

  const [examCheck, studentCheck] = await Promise.all([
    verifyExamOwnership(school.id, input.examId, ctx, "saveCocurricularGrade"),
    verifyStudentOwnership(school.id, input.studentId, ctx, "saveCocurricularGrade"),
  ]);
  if (!examCheck.success) {
    return { success: false, error: examCheck.error, message: examCheck.message };
  }
  if (!studentCheck.success) {
    return {
      success: false,
      error: studentCheck.error,
      message: studentCheck.message,
    };
  }

  return await withTenant(school.id, async (tx) => {
    const validArea = await tx.query.cocurricularAreas.findFirst({
      where: and(
        eq(cocurricularAreas.id, input.areaId),
        eq(cocurricularAreas.schoolId, school.id),
      ),
    });
    if (!validArea) {
      return {
        success: false,
        message: "Co-curricular area does not belong to this school",
      };
    }

    const existing = await tx.query.cocurricularGrades.findFirst({
      where: and(
        eq(cocurricularGrades.schoolId, school.id),
        eq(cocurricularGrades.examId, input.examId),
        eq(cocurricularGrades.studentId, input.studentId),
        eq(cocurricularGrades.areaId, input.areaId),
      ),
    });

    if (existing) {
      await tx
        .update(cocurricularGrades)
        .set({
          grade: input.grade.toUpperCase(),
          remark: input.remark ?? null,
          gradedById: ctx.userId,
          updatedAt: new Date(),
        })
        .where(eq(cocurricularGrades.id, existing.id));
    } else {
      await tx.insert(cocurricularGrades).values({
        schoolId: school.id,
        examId: input.examId,
        studentId: input.studentId,
        areaId: input.areaId,
        grade: input.grade.toUpperCase(),
        remark: input.remark ?? null,
        gradedById: ctx.userId,
      });
    }

    return { success: true };
  });
}

export async function saveClassSpecificGradeRuleForActor(input: {
  classId?: string | null | undefined;
  classGroup:
    | "NURSERY_UKG"
    | "CLASS_1_5"
    | "CLASS_6_8"
    | "CLASS_9_10"
    | "CLASS_11_12";
  minPercent: number;
  maxPercent: number;
  grade: string;
  gradePoint: number;
  description?: string | undefined;
}) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);

  if (input.classId) {
    const classCheck = await verifyClassOwnership(
      school.id,
      input.classId,
      ctx,
      "saveClassSpecificGradeRule",
    );
    if (!classCheck.success) {
      return { success: false, error: classCheck.error, message: classCheck.message };
    }
  }

  return await withTenant(school.id, async (tx) => {
    const [rule] = await tx
      .insert(gradeRules)
      .values({
        schoolId: school.id,
        classId: input.classId ?? null,
        classGroup: input.classGroup,
        minPercent: input.minPercent.toFixed(2),
        maxPercent: input.maxPercent.toFixed(2),
        grade: input.grade.toUpperCase(),
        gradePoint: input.gradePoint.toFixed(2),
        description: input.description ?? null,
        isActive: true,
      })
      .returning();

    return { success: true, rule };
  });
}

export async function loadBoardDefaultsForSchoolForActor(input?: {
  gradingScaleOverride?: "CBSE_9_POINT" | "PERCENTAGE" | "GPA" | undefined;
}) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);

  const res = await withTenant(school.id, async (tx) => {
    const schoolRow = await tx.query.schools.findFirst({
      where: eq(schools.id, school.id),
    });
    if (!schoolRow) {
      return { success: false as const, message: "School tenant not found" };
    }

    const schoolClasses = await tx.query.classes.findMany({
      where: and(eq(classes.schoolId, school.id), isNull(classes.deletedAt)),
    });
    const activeGroups = deriveClassGroupsFromClasses(schoolClasses);
    const seedResult = await seedExamBoardDefaults(
      school.id,
      schoolRow.board,
      input?.gradingScaleOverride,
      tx as any,
      { activeClassGroups: activeGroups },
    );

    return {
      success: true as const,
      board: schoolRow.board,
      seedResult,
    };
  });

  if (!res.success) return res;

  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId: school.id,
    userId: ctx.userId,
    userEmail: ctx.email,
    userRole: ctx.role,
    action: "WRITE",
    tableName: "examinations",
    recordId: school.id,
    purposeId: "exam_setup",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: {
      action: "LOAD_BOARD_DEFAULTS",
      board: res.board,
      gradingScale: input?.gradingScaleOverride || null,
      examTypesInserted: res.seedResult.insertedExamTypes,
      gradeRulesInserted: res.seedResult.insertedGradeRules,
      cocurricularInserted: res.seedResult.insertedCocurricular,
      skipped: res.seedResult.skipped,
    },
  });

  return {
    success: true,
    message: `Board defaults loaded for ${res.board}: ${res.seedResult.insertedExamTypes} exam types, ${res.seedResult.insertedGradeRules} grade rules, and ${res.seedResult.insertedCocurricular} cocurricular areas inserted.`,
    stats: res.seedResult,
  };
}

export async function getBoardTermPlanPreviewForActor() {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [schoolRow, activeYear, schoolClasses] = await Promise.all([
      tx.query.schools.findFirst({ where: eq(schools.id, school.id) }),
      tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, school.id),
          eq(academicYears.isActive, true),
        ),
      }),
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, school.id), isNull(classes.deletedAt)),
        orderBy: (t, { asc }) => [asc(t.sortOrder)],
      }),
    ]);

    if (!schoolRow) {
      return { success: false, message: "School not found", terms: [] };
    }
    if (!activeYear) {
      return {
        success: false,
        message: "No active academic year configured",
        terms: [],
      };
    }

    const preview = previewBoardTermPlan(
      schoolRow.board,
      activeYear.startDate,
      activeYear.endDate,
      schoolClasses,
    );

    return {
      success: true,
      board: schoolRow.board,
      activeYearLabel: activeYear.label,
      terms: preview,
    };
  });
}

export async function createBoardTermPlanForActor() {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx, "exam.setup.manage");
  const school = await requireSchool(ctx);
  const reqCtx = getClientRequestContext();

  const res = await withTenant(school.id, async (tx) => {
    const [schoolRow, activeYear, schoolClasses, schoolExamTypes] =
      await Promise.all([
        tx.query.schools.findFirst({ where: eq(schools.id, school.id) }),
        tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, school.id),
            eq(academicYears.isActive, true),
          ),
        }),
        tx.query.classes.findMany({
          where: and(eq(classes.schoolId, school.id), isNull(classes.deletedAt)),
          orderBy: (t, { asc }) => [asc(t.sortOrder)],
        }),
        tx.query.examTypes.findMany({
          where: and(
            eq(examTypes.schoolId, school.id),
            eq(examTypes.isActive, true),
          ),
        }),
      ]);

    if (!schoolRow) {
      return { success: false as const, message: "School tenant not found" };
    }
    if (!activeYear) {
      return {
        success: false as const,
        message: "No active academic year configured for this school.",
      };
    }

    const blueprint = getBlueprint(schoolRow.board);
    const createdExams: Array<{
      id: string;
      name: string;
      componentsCount: number;
      scopedClassesCount: number;
    }> = [];
    const skippedExams: Array<{ name: string; reason: string }> = [];

    for (const term of blueprint.termPlan.terms) {
      const existingExam = await tx.query.exams.findFirst({
        where: and(
          eq(exams.schoolId, school.id),
          eq(exams.academicYearId, activeYear.id),
          eq(exams.name, term.name),
          isNull(exams.deletedAt),
        ),
      });

      if (existingExam) {
        skippedExams.push({
          name: term.name,
          reason: "Exam shell already exists for active academic year",
        });
        continue;
      }

      const primaryExamType =
        schoolExamTypes.find((et) => et.code === term.examTypeCode) ||
        schoolExamTypes.find((et) =>
          et.name.toLowerCase().includes(term.name.toLowerCase()),
        ) ||
        schoolExamTypes[0];

      if (!primaryExamType) {
        skippedExams.push({
          name: term.name,
          reason: "No active exam type available",
        });
        continue;
      }

      const { startDate, endDate } = computeProportionalDates(
        activeYear.startDate,
        activeYear.endDate,
        term.defaultProportion,
      );

      const [newExam] = await tx
        .insert(exams)
        .values({
          schoolId: school.id,
          academicYearId: activeYear.id,
          examTypeId: primaryExamType.id,
          name: term.name,
          startDate,
          endDate,
          isLocked: false,
        })
        .returning();

      if (!newExam) continue;

      const matchingClasses = schoolClasses.filter((c) => {
        const group = mapGradeLevelToClassGroup(c.gradeLevel || c.displayName);
        return term.applicableGroups.includes(group);
      });

      if (matchingClasses.length > 0) {
        await tx.insert(examClassScopes).values(
          matchingClasses.map((cls) => ({
            schoolId: school.id,
            examId: newExam.id,
            classId: cls.id,
          })),
        );
      }

      let compSortOrder = 0;
      const insertedComponentTypes = new Set<string>();
      for (const cmp of term.components) {
        let compExamType = primaryExamType;
        if (cmp.examTypeCode && cmp.examTypeCode !== primaryExamType.code) {
          const found = schoolExamTypes.find(
            (et) => et.code === cmp.examTypeCode,
          );
          if (found) compExamType = found;
        }
        if (insertedComponentTypes.has(compExamType.id)) {
          const alternate = schoolExamTypes.find(
            (et) => !insertedComponentTypes.has(et.id),
          );
          if (alternate) compExamType = alternate;
          else continue;
        }
        insertedComponentTypes.add(compExamType.id);
        await tx.insert(examComponents).values({
          schoolId: school.id,
          examId: newExam.id,
          examTypeId: compExamType.id,
          displayName: cmp.name,
          sortOrder: compSortOrder++,
          weightPercent: cmp.weightPercent.toFixed(2),
          showOnReportCard: true,
        });
      }

      if (insertedComponentTypes.size === 0) {
        await tx.insert(examComponents).values({
          schoolId: school.id,
          examId: newExam.id,
          examTypeId: primaryExamType.id,
          displayName: term.name,
          sortOrder: 0,
          weightPercent: "100.00",
          showOnReportCard: true,
        });
      }

      createdExams.push({
        id: newExam.id,
        name: newExam.name,
        componentsCount: Math.max(insertedComponentTypes.size, 1),
        scopedClassesCount: matchingClasses.length,
      });
    }

    return {
      success: true as const,
      board: schoolRow.board,
      academicYearId: activeYear.id,
      createdExams,
      skippedExams,
    };
  });

  if (!res.success) return res;

  await insertTenantAuditLogSafely({
    schoolId: school.id,
    userId: ctx.userId,
    userEmail: ctx.email,
    userRole: ctx.role,
    action: "WRITE",
    tableName: "examinations",
    recordId: school.id,
    purposeId: "exam_setup",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: {
      action: "CREATE_BOARD_TERM_PLAN",
      board: res.board,
      academicYearId: res.academicYearId,
      createdExamsCount: res.createdExams.length,
      skippedExamsCount: res.skippedExams.length,
      createdExams: res.createdExams,
      skippedExams: res.skippedExams,
    },
  });

  return {
    success: true,
    message: `Provisioned ${res.createdExams.length} term plan shells for ${res.board} (${res.skippedExams.length} skipped).`,
    createdExams: res.createdExams,
    skippedExams: res.skippedExams,
  };
}

// ─── 2. Distributions & Enrollments ──────────────────────────────────────────

export async function generateDistributionsForActor(input: {
  examId: string;
  classIds?: string[] | undefined;
  previewOnly?: boolean | undefined;
}) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const examVerification = await verifyExamOwnership(
    school.id,
    input.examId,
    ctx,
    "generateDistributionsAction",
  );
  if (!examVerification.success) {
    return {
      success: false,
      previewOnly: Boolean(input.previewOnly),
      totalEligible: 0,
      createdCount: 0,
      preservedCount: 0,
      protectedCount: 0,
      proposals: [],
      message: examVerification.message || "Unauthorized access to exam.",
    };
  }

  return await generateMarkDistributions({
    schoolId: school.id,
    examId: input.examId,
    classIds: input.classIds,
    previewOnly: input.previewOnly,
    actorCtx: ctx,
  });
}

export async function getEnrollmentMatrixForActor(classId: string) {
  try {
    const ctx = await requireAuth(ADMIN_LOCK_ROLES);
    const school = await requireSchool(ctx);
    const matrix = await getClassEnrollmentMatrix(school.id, classId);
    return { success: true, data: matrix };
  } catch (err: unknown) {
    return {
      success: false,
      error:
        err instanceof Error ? err.message : "Failed to load enrollment matrix",
    };
  }
}

export async function assignStudentElectivesForActor(
  studentId: string,
  assignments: { classSubjectId: string; isElectiveTaken: boolean }[],
) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    requireExamPermission(ctx, "exam.enrollments.manage");
    const result = await assignStudentElectives(
      school.id,
      studentId,
      assignments,
      ctx,
    );
    return { success: true, updatedCount: result.updatedCount };
  } catch (err: unknown) {
    return {
      success: false,
      error:
        err instanceof Error ? err.message : "Failed to assign student electives",
    };
  }
}

export async function bulkAssignSectionElectiveForActor(
  sectionId: string,
  classSubjectId: string,
  studentIdsToEnroll: string[],
) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    requireExamPermission(ctx, "exam.enrollments.manage");
    const result = await bulkAssignElectiveBySection(
      school.id,
      sectionId,
      classSubjectId,
      studentIdsToEnroll,
      ctx,
    );
    return { success: true, updatedCount: result.updatedCount };
  } catch (err: unknown) {
    return {
      success: false,
      error:
        err instanceof Error
          ? err.message
          : "Failed to bulk assign section electives",
    };
  }
}

export async function runMandatoryBackfillForActor() {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    requireExamPermission(ctx, "exam.enrollments.manage");
    const result = await backfillMandatoryEnrollments(school.id, ctx);
    return { success: true, insertedCount: result.insertedCount };
  } catch (err: unknown) {
    return {
      success: false,
      error:
        err instanceof Error ? err.message : "Failed to run mandatory backfill",
    };
  }
}

// ─── 3. Schedules & Timetable Proposals ──────────────────────────────────────

export async function createExamScheduleForActor(data: {
  examId: string;
  classId: string;
  subjectId: string;
  examDate: string;
  startTime: string;
  durationMinutes?: number | undefined;
  maxMarks: number;
  passingMarks: number;
  roomId?: string | null | undefined;
  roomNumber?: string | undefined;
  invigilatorId?: string | null | undefined;
  overrideConflicts?: boolean | undefined;
}) {
  const ctx = await requireAuth(EXAM_STAFF_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const examVerification = await verifyExamOwnership(
    school.id,
    data.examId,
    ctx,
    "createExamSchedule",
  );
  if (!examVerification.success) {
    return {
      success: false,
      error: examVerification.error,
      message: examVerification.message,
    };
  }

  const examStatusRow = await withTenant(school.id, (tx) =>
    tx.query.exams.findFirst({
      where: and(eq(exams.id, data.examId), eq(exams.schoolId, school.id)),
      columns: { approvalStatus: true, isLocked: true },
    }),
  );
  if (
    examStatusRow &&
    (examStatusRow.isLocked ||
      examStatusRow.approvalStatus === "SUBMITTED_FOR_APPROVAL")
  ) {
    return {
      success: false,
      error: "SCHEDULE_FROZEN",
      message:
        "Exam schedule is frozen while awaiting Principal approval or locked.",
    };
  }

  const classVerification = await verifyClassOwnership(
    school.id,
    data.classId,
    ctx,
    "createExamSchedule",
  );
  if (!classVerification.success) {
    return {
      success: false,
      error: classVerification.error,
      message: classVerification.message,
    };
  }

  let resolvedRoomId: string | null = data.roomId ?? null;
  let resolvedRoomNumber: string | null = data.roomNumber?.trim()
    ? normalizeRoomCode(data.roomNumber)
    : null;

  if (resolvedRoomId) {
    try {
      const validRoom = await withTenant(school.id, (tx) =>
        validateSectionRoom(tx, school.id, resolvedRoomId!),
      );
      resolvedRoomId = validRoom.id;
      resolvedRoomNumber = validRoom.code;
    } catch (roomErr: any) {
      return {
        success: false,
        message: roomErr?.message || "Invalid room selected for this school.",
      };
    }
  }

  const durationMinutes = data.durationMinutes ?? 180;
  const conflictReport = await checkScheduleConflicts({
    schoolId: school.id,
    examId: data.examId,
    classId: data.classId,
    subjectId: data.subjectId,
    examDate: data.examDate,
    startTime: data.startTime,
    durationMinutes,
    roomId: resolvedRoomId,
    roomNumber: resolvedRoomNumber,
    invigilatorId: data.invigilatorId ?? null,
  });

  if (conflictReport.hasConflict) {
    if (!data.overrideConflicts) {
      return {
        success: false,
        conflictError: true,
        conflicts: conflictReport.conflicts,
        canOverride: hasExamPermission(
          ctx.role,
          "exam.schedule.conflict.override",
        ),
        message: "Timetable conflicts detected.",
      };
    }
    requireExamPermission(ctx.role, "exam.schedule.conflict.override");
  }

  return await withTenant(school.id, async (tx) => {
    const [schedule] = await tx
      .insert(examSchedules)
      .values({
        schoolId: school.id,
        examId: data.examId,
        classId: data.classId,
        subjectId: data.subjectId,
        examDate: data.examDate,
        startTime: data.startTime,
        durationMinutes,
        maxMarks: data.maxMarks.toFixed(2),
        passingMarks: data.passingMarks.toFixed(2),
        roomId: resolvedRoomId,
        roomNumber: resolvedRoomNumber,
        invigilatorId: data.invigilatorId ?? null,
      })
      .returning();

    return { success: true, schedule };
  });
}

export async function deleteExamScheduleForActor(
  scheduleId: string,
  _examId?: string,
) {
  const ctx = await requireAuth(EXAM_STAFF_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const scheduleVerification = await verifyScheduleOwnership(
    school.id,
    scheduleId,
    ctx,
    "deleteExamSchedule",
  );
  if (!scheduleVerification.success) {
    return {
      success: false,
      error: scheduleVerification.error,
      message: scheduleVerification.message,
    };
  }

  const res = await withTenant(school.id, async (tx) => {
    const schedule = await tx.query.examSchedules.findFirst({
      where: and(
        eq(examSchedules.id, scheduleId),
        eq(examSchedules.schoolId, school.id),
      ),
    });
    if (!schedule) {
      return { success: false, message: "Exam schedule not found." } as const;
    }

    const markCheck = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(markEntries)
      .innerJoin(students, eq(markEntries.studentId, students.id))
      .where(
        and(
          eq(markEntries.schoolId, school.id),
          eq(markEntries.examId, schedule.examId),
          eq(markEntries.subjectId, schedule.subjectId),
          eq(students.currentClassId, schedule.classId),
        ),
      );

    const marksCount = Number(markCheck[0]?.count ?? 0);
    if (marksCount > 0) {
      return {
        success: false,
        message: `Cannot delete exam schedule: ${marksCount} student mark entries have already been recorded for this examination paper. Void or clear existing marks first.`,
      } as const;
    }

    await tx
      .delete(examSchedules)
      .where(
        and(
          eq(examSchedules.id, scheduleId),
          eq(examSchedules.schoolId, school.id),
        ),
      );

    return { success: true } as const;
  });

  if (!res.success) return res;

  try {
    await removeDatesheetFromCalendar({
      schoolId: school.id,
      scheduleIds: [scheduleId],
    });
  } catch (calErr) {
    console.error("[deleteExamSchedule] Calendar removal error:", calErr);
  }

  return { success: true, message: "Schedule deleted successfully" };
}

export async function publishDatesheetForActor(scheduleIds: string[]) {
  const ctx = await requireAuth(EXAM_STAFF_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  if (!scheduleIds || scheduleIds.length === 0) {
    return { success: false, message: "No schedules provided" };
  }

  await withTenant(school.id, async (tx) => {
    await tx
      .update(examSchedules)
      .set({
        datesheetPublishedAt: new Date(),
        datesheetPublishedById: ctx.userId,
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(examSchedules.id, scheduleIds),
          eq(examSchedules.schoolId, school.id),
        ),
      );
  });

  try {
    await notifyDatesheetPublished({
      schoolId: school.id,
      scheduleIds,
      triggeredById: ctx.userId,
    });
  } catch {}
  try {
    await syncDatesheetToCalendar({
      schoolId: school.id,
      scheduleIds,
      triggeredById: ctx.userId,
    });
  } catch {}

  return { success: true };
}

export async function unpublishDatesheetForActor(scheduleIds: string[]) {
  const ctx = await requireAuth(EXAM_STAFF_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  if (!scheduleIds || scheduleIds.length === 0) {
    return { success: false, message: "No schedules provided" };
  }

  await withTenant(school.id, async (tx) => {
    await tx
      .update(examSchedules)
      .set({
        datesheetPublishedAt: null,
        datesheetPublishedById: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(examSchedules.id, scheduleIds),
          eq(examSchedules.schoolId, school.id),
        ),
      );
  });

  try {
    await removeDatesheetFromCalendar({
      schoolId: school.id,
      scheduleIds,
    });
  } catch {}

  return { success: true };
}

export async function setMarkDistributionForActor(input: {
  examId: string;
  classId: string;
  subjectId: string;
  componentId?: string | null | undefined;
  maxMarks: number;
  passingMarks?: number | undefined;
  sortOrder?: number | undefined;
}) {
  const ctx = await requireAuth(EXAM_STAFF_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const [examVerification, classVerification] = await Promise.all([
    verifyExamOwnership(school.id, input.examId, ctx, "setMarkDistribution"),
    verifyClassOwnership(school.id, input.classId, ctx, "setMarkDistribution"),
  ]);
  if (!examVerification.success) {
    return {
      success: false,
      error: examVerification.error,
      message: examVerification.message,
    };
  }
  if (!classVerification.success) {
    return {
      success: false,
      error: classVerification.error,
      message: classVerification.message,
    };
  }

  const componentIdVal = input.componentId ?? null;

  await withTenant(school.id, async (tx) => {
    const existing = await tx.query.examMarkDistributions.findFirst({
      where: and(
        eq(examMarkDistributions.schoolId, school.id),
        eq(examMarkDistributions.examId, input.examId),
        eq(examMarkDistributions.classId, input.classId),
        eq(examMarkDistributions.subjectId, input.subjectId),
        componentIdVal
          ? eq(examMarkDistributions.componentId, componentIdVal)
          : isNull(examMarkDistributions.componentId),
      ),
    });

    if (existing) {
      await tx
        .update(examMarkDistributions)
        .set({
          maxMarks: input.maxMarks.toFixed(2),
          passingMarks:
            input.passingMarks?.toFixed(2) ?? (input.maxMarks * 0.33).toFixed(2),
          sortOrder: input.sortOrder ?? existing.sortOrder,
          updatedAt: new Date(),
        })
        .where(eq(examMarkDistributions.id, existing.id));
    } else {
      await tx.insert(examMarkDistributions).values({
        schoolId: school.id,
        examId: input.examId,
        classId: input.classId,
        subjectId: input.subjectId,
        componentId: componentIdVal,
        maxMarks: input.maxMarks.toFixed(2),
        passingMarks:
          input.passingMarks?.toFixed(2) ?? (input.maxMarks * 0.33).toFixed(2),
        sortOrder: input.sortOrder ?? 0,
      });
    }
  });

  return { success: true };
}

export async function checkScheduleConflictsForActor(data: {
  scheduleId?: string | undefined;
  examId: string;
  classId: string;
  subjectId: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  roomId?: string | null | undefined;
  roomNumber?: string | null | undefined;
  invigilatorId?: string | null | undefined;
}) {
  const ctx = await requireAuth(EXAM_STAFF_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const report = await checkScheduleConflicts({
    ...data,
    schoolId: school.id,
  });

  return {
    success: true,
    hasConflict: report.hasConflict,
    conflicts: report.conflicts,
    canOverride: hasExamPermission(ctx.role, "exam.schedule.conflict.override"),
  };
}

export async function getAvailableInvigilatorsForActor(params: {
  examDate: string;
  startTime: string;
  durationMinutes: number;
}) {
  const ctx = await requireAuth(EXAM_STAFF_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const invigilators = await getAvailableInvigilators(
    school.id,
    params.examDate,
    params.startTime,
    params.durationMinutes,
  );

  return { success: true, invigilators };
}

export async function generateExamScheduleProposalForActor(input: {
  examId: string;
  minGapDays: number;
  defaultStartTime: string;
  defaultDurationMinutes: number;
  requiredInvigilatorsPerRoom: number;
  cwsnTurnaroundBufferMinutes: number;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx.role, "exam.schedule.manage");
    const school = await requireSchool(ctx);
    const res = await generateExamSchedule(school.id, input, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to generate schedule",
    };
  }
}

export async function decideScheduleProposalForActor(
  _examId: string,
  proposalId: string,
  decision: "ACCEPTED" | "REJECTED",
) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx.role, "exam.schedule.manage");
    const school = await requireSchool(ctx);
    await decideScheduleProposal(school.id, proposalId, decision, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to update proposal",
    };
  }
}

export async function submitExamForApprovalForActor(
  examId: string,
  lockOnPublish: boolean,
) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx.role, "exam.schedule.manage");
    const school = await requireSchool(ctx);
    const res = await submitExamForApproval(
      school.id,
      examId,
      {
        userId: ctx.userId,
        email: ctx.email || "admin@schoolmitra.internal",
        role: ctx.role,
      },
      { lockOnPublish },
    );
    return { success: true as const, snapshot: res.snapshot };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to submit for approval",
    };
  }
}

// ─── 4. Seating & Admit Cards ────────────────────────────────────────────────

export async function proposeSeatingForActor(input: {
  examId: string;
  scheduleId: string;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx, "exam.seating.view");
    const school = await requireSchool(ctx);
    const [ex, sc] = await Promise.all([
      verifyExamOwnership(school.id, input.examId, ctx, "proposeSeatingAction"),
      verifyScheduleOwnership(
        school.id,
        input.scheduleId,
        ctx,
        "proposeSeatingAction",
      ),
    ]);
    if (!ex.success || !sc.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || sc.message || "Access denied.",
      };
    }
    const proposal = await proposeAllocation({
      schoolId: school.id,
      examId: input.examId,
      scheduleId: input.scheduleId,
    });
    return { success: true as const, data: proposal };
  } catch (err) {
    return handleSeatingError("proposeSeatingAction", err);
  }
}

export async function allocateSeatingForActor(input: {
  examId: string;
  scheduleId: string;
  roomAssignments: RoomAssignmentInput[];
  strategy?: SeatingStrategyOptions | undefined;
  excludeHeldStudents?: boolean | undefined;
  confirmRegenerate?: boolean | undefined;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx, "exam.seating.manage");
    const school = await requireSchool(ctx);
    const [ex, sc] = await Promise.all([
      verifyExamOwnership(school.id, input.examId, ctx, "allocateSeatingAction"),
      verifyScheduleOwnership(
        school.id,
        input.scheduleId,
        ctx,
        "allocateSeatingAction",
      ),
    ]);
    if (!ex.success || !sc.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || sc.message || "Access denied.",
      };
    }
    const result = await allocateSeating({
      schoolId: school.id,
      examId: input.examId,
      scheduleId: input.scheduleId,
      roomAssignments: input.roomAssignments,
      strategy: input.strategy,
      excludeHeldStudents: input.excludeHeldStudents,
      confirmRegenerate: Boolean(input.confirmRegenerate),
      actor: { userId: ctx.userId, email: ctx.email, role: ctx.role },
    });
    return { success: true as const, data: result };
  } catch (err) {
    return handleSeatingError("allocateSeatingAction", err);
  }
}

export async function publishSeatingForActor(input: {
  examId: string;
  scheduleId: string;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx, "exam.seating.manage");
    const school = await requireSchool(ctx);
    const [ex, sc] = await Promise.all([
      verifyExamOwnership(school.id, input.examId, ctx, "publishSeatingAction"),
      verifyScheduleOwnership(
        school.id,
        input.scheduleId,
        ctx,
        "publishSeatingAction",
      ),
    ]);
    if (!ex.success || !sc.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || sc.message || "Access denied.",
      };
    }
    const result = await publishSeating({
      schoolId: school.id,
      examId: input.examId,
      scheduleId: input.scheduleId,
      actor: { userId: ctx.userId, email: ctx.email, role: ctx.role },
    });
    return { success: true as const, data: result };
  } catch (err) {
    return handleSeatingError("publishSeatingAction", err);
  }
}

export async function getSeatingGridActionForActor(input: {
  scheduleId: string;
  roomId?: string | undefined;
  mode?: "INVIGILATOR" | "NOTICE_BOARD" | undefined;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx, "exam.seating.view");
    const school = await requireSchool(ctx);
    const sc = await verifyScheduleOwnership(
      school.id,
      input.scheduleId,
      ctx,
      "getSeatingGridAction",
    );
    if (!sc.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: sc.message || "Access denied.",
      };
    }
    const grid = await getSeatingGrid({
      schoolId: school.id,
      scheduleId: input.scheduleId,
      roomId: input.roomId,
      mode: input.mode ?? "INVIGILATOR",
    });
    return { success: true as const, data: grid };
  } catch (err) {
    return handleSeatingError("getSeatingGridAction", err);
  }
}

export async function evaluateClassEligibilityForActor(input: {
  examId: string;
  classId: string;
  persistHolds?: boolean | undefined;
  asOfDate?: string | undefined;
}) {
  try {
    const ctx = await requireAuth(ADMIT_CARD_ROLES);
    requireExamPermission(
      ctx,
      input.persistHolds ? "exam.admit_card.manage" : "exam.admit_card.view",
    );
    const school = await requireSchool(ctx);
    const [ex, cls] = await Promise.all([
      verifyExamOwnership(
        school.id,
        input.examId,
        ctx,
        "evaluateClassEligibility",
      ),
      verifyClassOwnership(
        school.id,
        input.classId,
        ctx,
        "evaluateClassEligibility",
      ),
    ]);
    if (!ex.success || !cls.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || cls.message || "Access denied.",
      };
    }

    const classStudents = await withTenant(school.id, (tx) =>
      tx.query.students.findMany({
        where: and(
          eq(students.schoolId, school.id),
          eq(students.currentClassId, input.classId),
          eq(students.isActive, true),
          isNull(students.deletedAt),
        ),
        columns: { id: true },
      }),
    );

    const resultsMap = await evaluateHallTicketEligibilityBatch(
      school.id,
      input.examId,
      classStudents.map((s) => s.id),
      {
        persistHolds: Boolean(input.persistHolds),
        actorUserId: ctx.userId,
        asOfDate: input.asOfDate,
      },
    );

    return {
      success: true as const,
      data: Array.from(resultsMap.values()),
    };
  } catch (err) {
    return handleSeatingError("evaluateClassEligibilityAction", err);
  }
}

export async function recordAttendanceCondonationForActor(input: {
  examId: string;
  studentId: string;
  condonationStatus:
    | "SCHOOL_INTERNAL_APPROVED"
    | "BOARD_CONDONATION_REF_LOGGED";
  condonationRef?: string | null | undefined;
  condonationReason: string;
}) {
  try {
    const ctx = await requireAuth(["PRINCIPAL", "SUPER_ADMIN"] as const);
    if (!canCondoneExamAttendance(ctx.role)) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message:
          "Only Principal (or Super Admin) may approve attendance condonation.",
      };
    }
    const school = await requireSchool(ctx);
    const [ex, st] = await Promise.all([
      verifyExamOwnership(
        school.id,
        input.examId,
        ctx,
        "recordAttendanceCondonation",
      ),
      verifyStudentOwnership(
        school.id,
        input.studentId,
        ctx,
        "recordAttendanceCondonation",
      ),
    ]);
    if (!ex.success || !st.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || st.message || "Access denied.",
      };
    }
    const result = await recordAttendanceCondonation({
      schoolId: school.id,
      examId: input.examId,
      studentId: input.studentId,
      condonationStatus: input.condonationStatus,
      condonationRef: input.condonationRef,
      condonationReason: input.condonationReason,
      actor: { userId: ctx.userId, email: ctx.email, role: ctx.role },
    });
    return { success: true as const, data: result };
  } catch (err) {
    return handleSeatingError("recordAttendanceCondonationAction", err);
  }
}

export async function startBulkHallTicketJobForActor(input: {
  examId: string;
  classId: string;
}) {
  try {
    const ctx = await requireAuth(ADMIT_CARD_ROLES);
    requireExamPermission(ctx, "exam.admit_card.manage");
    const school = await requireSchool(ctx);
    const [ex, cls] = await Promise.all([
      verifyExamOwnership(school.id, input.examId, ctx, "startBulkHallTicketJob"),
      verifyClassOwnership(school.id, input.classId, ctx, "startBulkHallTicketJob"),
    ]);
    if (!ex.success || !cls.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || cls.message || "Access denied.",
      };
    }

    const created = await withTenant(school.id, async (tx) => {
      const [row] = await tx
        .insert(hallTicketJobs)
        .values({
          schoolId: school.id,
          examId: input.examId,
          classId: input.classId,
          status: "QUEUED",
          requestedById: ctx.userId,
        })
        .returning();
      return row!;
    });

    await dispatchBulkHallTicketJob({
      jobId: created.id,
      schoolId: school.id,
      examId: input.examId,
      classId: input.classId,
    });

    return { success: true as const, data: created };
  } catch (err) {
    return handleSeatingError("startBulkHallTicketJobAction", err);
  }
}

export async function listHallTicketJobsForActor(input: {
  examId: string;
  classId?: string | undefined;
}) {
  try {
    const ctx = await requireAuth(ADMIT_CARD_ROLES);
    requireExamPermission(ctx, "exam.admit_card.view");
    const school = await requireSchool(ctx);

    await detectAndRecoverStuckHallTicketJobs({ schoolId: school.id });

    const jobs = await withTenant(school.id, async (tx) => {
      const filters = [
        eq(hallTicketJobs.schoolId, school.id),
        eq(hallTicketJobs.examId, input.examId),
      ];
      if (input.classId) filters.push(eq(hallTicketJobs.classId, input.classId));
      return await tx.query.hallTicketJobs.findMany({
        where: and(...filters),
        orderBy: [desc(hallTicketJobs.createdAt)],
        limit: 15,
      });
    });

    return { success: true as const, data: jobs };
  } catch (err) {
    return handleSeatingError("listHallTicketJobsAction", err);
  }
}

export async function retryFailedHallTicketRowsForActor(input: { jobId: string }) {
  try {
    const ctx = await requireAuth(ADMIT_CARD_ROLES);
    requireExamPermission(ctx, "exam.admit_card.manage");
    const school = await requireSchool(ctx);

    const job = await withTenant(school.id, (tx) =>
      tx.query.hallTicketJobs.findFirst({
        where: and(
          eq(hallTicketJobs.id, input.jobId),
          eq(hallTicketJobs.schoolId, school.id),
        ),
      }),
    );

    if (!job) {
      return {
        success: false as const,
        errorCode: "NOT_FOUND",
        message: "Hall ticket bulk job not found.",
      };
    }

    await dispatchBulkHallTicketJob({
      jobId: job.id,
      schoolId: school.id,
      examId: job.examId,
      classId: job.classId,
      retryFailedOnly: true,
    });

    return { success: true as const, data: { jobId: job.id } };
  } catch (err) {
    return handleSeatingError("retryFailedHallTicketRowsAction", err);
  }
}

export async function getHallTicketZipDownloadUrlForActor(input: { jobId: string }) {
  try {
    const ctx = await requireAuth(ADMIT_CARD_ROLES);
    requireExamPermission(ctx, "exam.admit_card.view");
    const school = await requireSchool(ctx);
    const url = await getHallTicketZipPresignedUrl(input.jobId, school.id, 3600);
    return { success: true as const, data: { url, expiresInSeconds: 3600 } };
  } catch (err) {
    return handleSeatingError("getHallTicketZipDownloadUrlAction", err);
  }
}

export async function saveAdmitCardSettingsForActor(input: {
  examId: string;
  downloadStartDate: string;
  downloadEndDate: string;
  feeLockMode: "OFF" | "SOFT" | "HARD" | "SOFT_WARNING" | "HARD_LOCK";
  feeThresholdAmount: number;
  attendanceLockMode?: "OFF" | "SOFT" | "HARD" | undefined;
  minAttendancePct?: number | undefined;
  excludeHeldFromSeating?: boolean | undefined;
  instructions?: string | undefined;
  examCentre?: string | undefined;
  reportingTime?: string | undefined;
}) {
  const ctx = await requireAuth(ADMIT_CARD_ROLES);
  requireExamPermission(ctx.role, "exam.admit_card.manage");
  const school = await requireSchool(ctx);

  const examVerification = await verifyExamOwnership(
    school.id,
    input.examId,
    ctx,
    "saveAdmitCardSettings",
  );
  if (!examVerification.success) {
    return {
      success: false,
      error: examVerification.error,
      message: examVerification.message,
    };
  }

  const normalizedFeeLockMode: "OFF" | "SOFT" | "HARD" =
    input.feeLockMode === "SOFT_WARNING"
      ? "SOFT"
      : input.feeLockMode === "HARD_LOCK"
        ? "HARD"
        : input.feeLockMode;

  const availableFrom = new Date(input.downloadStartDate);
  const availableUntil = new Date(input.downloadEndDate);
  const attendanceLockMode = input.attendanceLockMode ?? "OFF";
  const minAttendancePct =
    input.minAttendancePct != null
      ? Math.max(0, Math.min(100, input.minAttendancePct)).toFixed(2)
      : "75.00";

  await withTenant(school.id, async (tx) => {
    const existing = await tx.query.examAdmitCardSettings.findFirst({
      where: and(
        eq(examAdmitCardSettings.schoolId, school.id),
        eq(examAdmitCardSettings.examId, input.examId),
      ),
    });

    if (existing) {
      await tx
        .update(examAdmitCardSettings)
        .set({
          availableFrom,
          availableUntil,
          feeLockMode: normalizedFeeLockMode,
          feeLockThresholdAmount: input.feeThresholdAmount.toFixed(2),
          attendanceLockMode:
            input.attendanceLockMode ?? existing.attendanceLockMode,
          minAttendancePct:
            input.minAttendancePct != null
              ? minAttendancePct
              : existing.minAttendancePct,
          excludeHeldFromSeating:
            input.excludeHeldFromSeating ?? existing.excludeHeldFromSeating,
          instructions: input.instructions ?? existing.instructions,
          examCentre: input.examCentre ?? existing.examCentre,
          reportingTime: input.reportingTime ?? existing.reportingTime,
          updatedAt: new Date(),
        })
        .where(eq(examAdmitCardSettings.id, existing.id));
    } else {
      await tx.insert(examAdmitCardSettings).values({
        schoolId: school.id,
        examId: input.examId,
        availableFrom,
        availableUntil,
        feeLockMode: normalizedFeeLockMode,
        feeLockThresholdAmount: input.feeThresholdAmount.toFixed(2),
        attendanceLockMode,
        minAttendancePct,
        excludeHeldFromSeating: Boolean(input.excludeHeldFromSeating),
        instructions: input.instructions ?? null,
        examCentre: input.examCentre ?? null,
        reportingTime: input.reportingTime ?? null,
      });
    }
  });

  try {
    await notifyAdmitCardsReleased({
      schoolId: school.id,
      examId: input.examId,
      triggeredById: ctx.userId,
    });
  } catch {}

  return { success: true };
}

export async function toggleAdmitCardHoldForActor(input: {
  examId: string;
  studentId: string;
  isHeld: boolean;
  holdCategory?: "FEE_DUES" | "ATTENDANCE_BELOW_75" | "OTHER" | undefined;
  holdReason?: string | undefined;
}) {
  const ctx = await requireAuth(ADMIT_CARD_ROLES);
  requireExamPermission(ctx.role, "exam.admit_card.manage");
  const school = await requireSchool(ctx);

  const [examVerification, studentVerification] = await Promise.all([
    verifyExamOwnership(school.id, input.examId, ctx, "toggleAdmitCardHold"),
    verifyStudentOwnership(school.id, input.studentId, ctx, "toggleAdmitCardHold"),
  ]);
  if (!examVerification.success) {
    return {
      success: false,
      error: examVerification.error,
      message: examVerification.message,
    };
  }
  if (!studentVerification.success) {
    return {
      success: false,
      error: studentVerification.error,
      message: studentVerification.message,
    };
  }

  const holdCategory = (input.holdCategory ?? "OTHER") as
    | "FEE_DUES"
    | "ATTENDANCE_BELOW_75"
    | "OTHER";

  await withTenant(school.id, async (tx) => {
    const existing = await tx.query.examAdmitCardHolds.findFirst({
      where: and(
        eq(examAdmitCardHolds.schoolId, school.id),
        eq(examAdmitCardHolds.examId, input.examId),
        eq(examAdmitCardHolds.studentId, input.studentId),
        eq(examAdmitCardHolds.holdCategory, holdCategory),
      ),
    });

    if (input.isHeld) {
      if (existing) {
        await tx
          .update(examAdmitCardHolds)
          .set({
            reason: input.holdReason ?? existing.reason,
            releasedById: null,
            releasedAt: null,
            updatedAt: new Date(),
          })
          .where(eq(examAdmitCardHolds.id, existing.id));
      } else {
        await tx.insert(examAdmitCardHolds).values({
          schoolId: school.id,
          examId: input.examId,
          studentId: input.studentId,
          holdCategory,
          reason: input.holdReason ?? "Withheld by administration",
          placedById: ctx.userId,
        });
      }
    } else if (existing) {
      await tx
        .delete(examAdmitCardHolds)
        .where(eq(examAdmitCardHolds.id, existing.id));
    }
  });

  return { success: true };
}

export async function releaseAdmitCardHoldForActor(input: {
  examId: string;
  studentId: string;
  holdCategory?: "FEE_DUES" | "ATTENDANCE_BELOW_75" | "OTHER" | undefined;
}) {
  const ctx = await requireAuth(ADMIT_CARD_ROLES);
  requireExamPermission(ctx.role, "exam.admit_card.manage");
  const school = await requireSchool(ctx);

  const [examVerification, studentVerification] = await Promise.all([
    verifyExamOwnership(school.id, input.examId, ctx, "releaseAdmitCardHold"),
    verifyStudentOwnership(
      school.id,
      input.studentId,
      ctx,
      "releaseAdmitCardHold",
    ),
  ]);
  if (!examVerification.success) {
    return {
      success: false,
      error: examVerification.error,
      message: examVerification.message,
    };
  }
  if (!studentVerification.success) {
    return {
      success: false,
      error: studentVerification.error,
      message: studentVerification.message,
    };
  }

  await withTenant(school.id, async (tx) => {
    await tx
      .delete(examAdmitCardHolds)
      .where(
        and(
          eq(examAdmitCardHolds.schoolId, school.id),
          eq(examAdmitCardHolds.examId, input.examId),
          eq(examAdmitCardHolds.studentId, input.studentId),
          ...(input.holdCategory
            ? [eq(examAdmitCardHolds.holdCategory, input.holdCategory)]
            : []),
        ),
      );
  });

  return { success: true };
}

// ─── 5. Marks Entry & Oversight Locks ────────────────────────────────────────

export const saveMarkEntriesInputSchema = z.object({
  examId: z.string().uuid("Invalid examId UUID"),
  classId: z.string().uuid("Invalid classId UUID"),
  sectionId: z.string().uuid("Invalid sectionId UUID").nullable().optional(),
  subjectId: z.string().uuid("Invalid subjectId UUID"),
  entries: z
    .array(
      z.object({
        studentId: z.string().uuid("Invalid studentId UUID"),
        marksObtained: z.number().nullable().optional(),
        componentId: z.string().uuid("Invalid componentId UUID").nullable().optional(),
        isAbsent: z.boolean().optional(),
        isMedicalExempt: z.boolean().optional(),
        remarks: z.string().max(500).nullable().optional(),
      }),
    )
    .min(1, "At least one entry is required")
    .max(500, "Cannot save more than 500 entries per batch"),
});

export async function saveMarkEntriesForActor(
  input: z.infer<typeof saveMarkEntriesInputSchema>,
) {
  const ctx = await requireAuth(GRADING_ROLES);
  requireExamPermission(ctx.role, "exam.marks.entry");
  const school = await requireSchool(ctx);

  const parsed = saveMarkEntriesInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: "VALIDATION_FAILED",
      message: "Invalid marks entry payload",
      details: parsed.error.format(),
      count: 0,
      acceptedCount: 0,
      rejectedCount: input?.entries?.length ?? 0,
      rejected: (input?.entries ?? []).map((e) => ({
        studentId: e.studentId,
        reason: "VALIDATION_FAILED: Schema constraint violation",
      })),
    };
  }
  const validatedInput = parsed.data;

  const [examVerification, classVerification] = await Promise.all([
    verifyExamOwnership(school.id, validatedInput.examId, ctx, "saveMarkEntries"),
    verifyClassOwnership(
      school.id,
      validatedInput.classId,
      ctx,
      "saveMarkEntries",
    ),
  ]);
  if (!examVerification.success) {
    return {
      success: false,
      error: examVerification.error,
      message: examVerification.message,
    };
  }
  if (!classVerification.success) {
    return {
      success: false,
      error: classVerification.error,
      message: classVerification.message,
    };
  }

  if (ctx.role === "TEACHER") {
    const isAssigned = await assertTeacherTeaches({
      teacherId: ctx.userId,
      schoolId: school.id,
      role: ctx.role,
      classId: validatedInput.classId,
      subjectId: validatedInput.subjectId,
      ...(validatedInput.sectionId
        ? { sectionId: validatedInput.sectionId }
        : {}),
    });
    if (!isAssigned) {
      await logExamIsolationViolation({
        schoolId: school.id,
        userId: ctx.userId,
        userEmail: ctx.email,
        userRole: ctx.role,
        action: "WRITE",
        tableName: "mark_entries",
        recordId: `${validatedInput.examId}:${validatedInput.classId}:${validatedInput.subjectId}`,
        purposeId: "teacher_assignment_violation",
        metadata: {
          event: "TEACHER_CROSS_SUBJECT_WRITE_DENIED",
          teacherId: ctx.userId,
          classId: validatedInput.classId,
          subjectId: validatedInput.subjectId,
          examId: validatedInput.examId,
        },
      });
      return {
        success: false,
        error: "TENANT_ACCESS_DENIED",
        message:
          "Unauthorized: You are not assigned to grade this class and subject.",
      };
    }
  }

  const examRow = examVerification.data as any;
  if (examRow?.isLocked) {
    return {
      success: false,
      message: "Exam is locked. Marks cannot be modified.",
    };
  }

  const { scanContentForPII } = await import("@/lib/pii/scanEnforcement");

  const txResult = await withTenant(school.id, async (tx) => {
    const lock = await tx.query.examMarksLocks.findFirst({
      where: and(
        eq(examMarksLocks.schoolId, school.id),
        eq(examMarksLocks.examId, validatedInput.examId),
        eq(examMarksLocks.classId, validatedInput.classId),
        eq(examMarksLocks.subjectId, validatedInput.subjectId),
      ),
    });
    if (lock?.status === "LOCKED") {
      return {
        earlyReturn: {
          success: false,
          message:
            "Marks for this subject are locked and cannot be modified without administrator approval.",
        },
      };
    }

    const studentIds = validatedInput.entries.map((e) => e.studentId);
    const [
      classStudents,
      classSubj,
      distributions,
      schedule,
      subjectRecord,
    ] = await Promise.all([
      tx.query.students.findMany({
        where: and(
          eq(students.schoolId, school.id),
          eq(students.currentClassId, validatedInput.classId),
          eq(students.isActive, true),
          inArray(students.id, studentIds),
        ),
        columns: { id: true, effectiveFromDate: true },
      }),
      tx.query.classSubjects.findFirst({
        where: and(
          eq(classSubjects.schoolId, school.id),
          eq(classSubjects.classId, validatedInput.classId),
          eq(classSubjects.subjectId, validatedInput.subjectId),
        ),
      }),
      tx.query.examMarkDistributions.findMany({
        where: and(
          eq(examMarkDistributions.schoolId, school.id),
          eq(examMarkDistributions.examId, validatedInput.examId),
          eq(examMarkDistributions.classId, validatedInput.classId),
          eq(examMarkDistributions.subjectId, validatedInput.subjectId),
        ),
      }),
      tx.query.examSchedules.findFirst({
        where: and(
          eq(examSchedules.schoolId, school.id),
          eq(examSchedules.examId, validatedInput.examId),
          eq(examSchedules.classId, validatedInput.classId),
          eq(examSchedules.subjectId, validatedInput.subjectId),
        ),
      }),
      tx.query.subjects.findFirst({
        where: and(
          eq(subjects.schoolId, school.id),
          eq(subjects.id, validatedInput.subjectId),
        ),
      }),
    ]);

    const validStudentIdSet = new Set(classStudents.map((s) => s.id));
    const studentEffectiveDateMap = new Map(
      classStudents.map((s) => [s.id, s.effectiveFromDate]),
    );

    const isElective = Boolean(classSubj?.isElective);
    let enrolledStudentIdSet = new Set<string>();
    if (isElective && classSubj) {
      const enrollments = await tx.query.studentSubjectEnrollments.findMany({
        where: and(
          eq(studentSubjectEnrollments.schoolId, school.id),
          eq(studentSubjectEnrollments.classSubjectId, classSubj.id),
          inArray(studentSubjectEnrollments.studentId, studentIds),
          eq(studentSubjectEnrollments.enrollmentStatus, "ACTIVE"),
          eq(studentSubjectEnrollments.isElectiveTaken, true),
        ),
        columns: { studentId: true },
      });
      enrolledStudentIdSet = new Set(enrollments.map((e) => e.studentId));
    }

    const distCompMap = new Map<string, number>();
    let overallDistMax: number | null = null;
    for (const d of distributions) {
      if (d.componentId) distCompMap.set(d.componentId, parseFloat(d.maxMarks));
      else overallDistMax = parseFloat(d.maxMarks);
    }

    const defaultScheduleMax = schedule?.maxMarks
      ? parseFloat(schedule.maxMarks)
      : null;
    const defaultSubjectMax = subjectRecord?.maxMarks
      ? parseFloat(subjectRecord.maxMarks.toString())
      : 100;
    const fallbackMaxMarks =
      overallDistMax ?? defaultScheduleMax ?? defaultSubjectMax ?? 100;
    const targetExamDateIso =
      schedule?.examDate ?? normalizeEffectiveDateOnly(examRow?.startDate);

    const acceptedEntries: Array<{
      entry: (typeof validatedInput.entries)[number];
      maxMarks: number;
    }> = [];
    const rejectedEntries: Array<{ studentId: string; reason: string }> = [];

    for (const entry of validatedInput.entries) {
      if (!validStudentIdSet.has(entry.studentId)) {
        rejectedEntries.push({
          studentId: entry.studentId,
          reason:
            "STUDENT_NOT_IN_CLASS: Student does not belong to active class roster.",
        });
        continue;
      }

      if (
        !isStudentEffectiveOnDate(
          studentEffectiveDateMap.get(entry.studentId),
          targetExamDateIso,
        )
      ) {
        rejectedEntries.push({
          studentId: entry.studentId,
          reason: `STUDENT_NOT_EFFECTIVE_ON_EXAM_DATE: Student joined after exam date (${targetExamDateIso}).`,
        });
        continue;
      }

      if (isElective && !enrolledStudentIdSet.has(entry.studentId)) {
        rejectedEntries.push({
          studentId: entry.studentId,
          reason:
            "STUDENT_NOT_ENROLLED: Student is not actively enrolled in this elective subject.",
        });
        continue;
      }

      let entryMaxMarks = fallbackMaxMarks;
      if (entry.componentId) {
        const compMax = distCompMap.get(entry.componentId);
        if (compMax !== undefined) entryMaxMarks = compMax;
      }

      if (!entry.isAbsent && !entry.isMedicalExempt) {
        if (entry.marksObtained === null || entry.marksObtained === undefined) {
          rejectedEntries.push({
            studentId: entry.studentId,
            reason:
              "MARKS_REQUIRED: Marks obtained must be specified for present students.",
          });
          continue;
        }
        if (
          !Number.isFinite(entry.marksObtained) ||
          entry.marksObtained < 0 ||
          entry.marksObtained > entryMaxMarks
        ) {
          rejectedEntries.push({
            studentId: entry.studentId,
            reason: `MARKS_OUT_OF_BOUNDS: Marks obtained (${entry.marksObtained}) must be between 0 and paper maximum (${entryMaxMarks}).`,
          });
          continue;
        }
      }

      acceptedEntries.push({ entry, maxMarks: entryMaxMarks });
    }

    for (const { entry } of acceptedEntries) {
      if (entry.remarks && entry.remarks.trim()) {
        const piiCheck = await scanContentForPII({
          schoolId: school.id,
          actorUserId: ctx.userId,
          surface: "teacher.exam.remark",
          sourceTable: "mark_entries",
          text: entry.remarks.trim(),
        });
        if (piiCheck.decision === "BLOCKED") {
          return {
            earlyReturn: {
              success: false,
              error: "PII_BLOCKED",
              message: `Remark for student contains statutory personal data (${piiCheck.detectedTypes.join(", ")}). You must remove this sensitive data before saving.`,
              detectedTypes: piiCheck.detectedTypes,
              count: 0,
              acceptedCount: 0,
              rejectedCount: acceptedEntries.length,
            },
          };
        }
      }
    }

    for (const { entry, maxMarks } of acceptedEntries) {
      const componentIdVal = entry.componentId ?? null;
      const marksObtainedVal =
        entry.marksObtained !== null && entry.marksObtained !== undefined
          ? entry.marksObtained.toFixed(2)
          : null;
      const maxMarksVal = maxMarks.toFixed(2);

      if (componentIdVal) {
        await tx.execute(sql`
          INSERT INTO mark_entries (
            id, school_id, exam_id, student_id, subject_id, component_id,
            marks_obtained, max_marks, is_absent, is_medical_exempt, remarks, entered_by_id,
            created_at, updated_at
          ) VALUES (
            gen_random_uuid(), ${school.id}, ${validatedInput.examId}, ${entry.studentId}, ${validatedInput.subjectId}, ${componentIdVal},
            ${marksObtainedVal}, ${maxMarksVal}, ${Boolean(entry.isAbsent)}, ${Boolean(entry.isMedicalExempt)}, ${entry.remarks ?? null}, ${ctx.userId},
            NOW(), NOW()
          )
          ON CONFLICT (exam_id, student_id, subject_id, component_id) WHERE component_id IS NOT NULL
          DO UPDATE SET
            marks_obtained = EXCLUDED.marks_obtained,
            max_marks = EXCLUDED.max_marks,
            is_absent = EXCLUDED.is_absent,
            is_medical_exempt = EXCLUDED.is_medical_exempt,
            remarks = EXCLUDED.remarks,
            entered_by_id = EXCLUDED.entered_by_id,
            updated_at = NOW();
        `);
      } else {
        await tx.execute(sql`
          INSERT INTO mark_entries (
            id, school_id, exam_id, student_id, subject_id, component_id,
            marks_obtained, max_marks, is_absent, is_medical_exempt, remarks, entered_by_id,
            created_at, updated_at
          ) VALUES (
            gen_random_uuid(), ${school.id}, ${validatedInput.examId}, ${entry.studentId}, ${validatedInput.subjectId}, NULL,
            ${marksObtainedVal}, ${maxMarksVal}, ${Boolean(entry.isAbsent)}, ${Boolean(entry.isMedicalExempt)}, ${entry.remarks ?? null}, ${ctx.userId},
            NOW(), NOW()
          )
          ON CONFLICT (exam_id, student_id, subject_id) WHERE component_id IS NULL
          DO UPDATE SET
            marks_obtained = EXCLUDED.marks_obtained,
            max_marks = EXCLUDED.max_marks,
            is_absent = EXCLUDED.is_absent,
            is_medical_exempt = EXCLUDED.is_medical_exempt,
            remarks = EXCLUDED.remarks,
            entered_by_id = EXCLUDED.entered_by_id,
            updated_at = NOW();
        `);
      }
    }

    return { acceptedEntries, rejectedEntries };
  });

  if ("earlyReturn" in txResult && txResult.earlyReturn) {
    return txResult.earlyReturn;
  }

  const { acceptedEntries, rejectedEntries } = txResult as {
    acceptedEntries: Array<{
      entry: (typeof validatedInput.entries)[number];
      maxMarks: number;
    }>;
    rejectedEntries: Array<{ studentId: string; reason: string }>;
  };

  let attendanceSyncResult = { syncedAbsencesCount: 0, reconciledCount: 0 };
  if (acceptedEntries.length > 0) {
    attendanceSyncResult = await syncExamAttendance({
      schoolId: school.id,
      examId: validatedInput.examId,
      classId: validatedInput.classId,
      subjectId: validatedInput.subjectId,
      sectionId: validatedInput.sectionId ?? null,
      markedById: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      entries: acceptedEntries.map(({ entry }) => ({
        studentId: entry.studentId,
        marksObtained: entry.marksObtained ?? null,
        isAbsent: entry.isAbsent ?? false,
        isMedicalExempt: entry.isMedicalExempt ?? false,
        remarks: entry.remarks ?? null,
      })),
    });
  }

  return {
    success: acceptedEntries.length > 0,
    count: acceptedEntries.length,
    acceptedCount: acceptedEntries.length,
    rejectedCount: rejectedEntries.length,
    rejected: rejectedEntries,
    syncedAttendance: attendanceSyncResult,
  };
}

export async function saveSimpleMarkEntriesForActor(input: {
  examId: string;
  entries: Array<{
    studentId: string;
    subjectId: string;
    marksObtained: number | null;
    maxMarks: number;
    isAbsent: boolean;
    isMedicalExempt: boolean;
  }>;
}) {
  const ctx = await requireAuth(GRADING_ROLES);
  requireExamPermission(ctx.role, "exam.marks.entry");
  const school = await requireSchool(ctx);

  const examVerification = await verifyExamOwnership(
    school.id,
    input.examId,
    ctx,
    "saveSimpleMarkEntries",
  );
  if (!examVerification.success) {
    return {
      success: false,
      message: examVerification.message || "Exam not found",
    };
  }

  return await withTenant(school.id, async (tx) => {
    const exam = await tx.query.exams.findFirst({
      where: and(eq(exams.id, input.examId), eq(exams.schoolId, school.id)),
    });
    if (!exam) return { success: false, message: "Exam not found" };
    if (exam.isLocked) {
      return { success: false, message: "Exam is locked. Cannot enter marks." };
    }

    const targetExamDateIso = normalizeEffectiveDateOnly(exam.startDate);

    for (const entry of input.entries) {
      const student = await tx.query.students.findFirst({
        where: and(
          eq(students.id, entry.studentId),
          eq(students.schoolId, school.id),
        ),
      });
      if (!student) {
        return {
          success: false,
          message: `Student '${entry.studentId}' not found in this school.`,
        };
      }

      if (ctx.role === "TEACHER" && student.currentClassId) {
        const isAssigned = await assertTeacherTeaches({
          teacherId: ctx.userId,
          schoolId: school.id,
          role: ctx.role,
          classId: student.currentClassId,
          subjectId: entry.subjectId,
          ...(student.currentSectionId
            ? { sectionId: student.currentSectionId }
            : {}),
        });
        if (!isAssigned) {
          return {
            success: false,
            message: "Unauthorized: You are not assigned to grade this subject.",
          };
        }
      }

      if (!Number.isFinite(entry.maxMarks) || entry.maxMarks <= 0) {
        return {
          success: false,
          message: `Invalid max marks (${entry.maxMarks}). Must be greater than 0.`,
        };
      }
      if (
        !entry.isAbsent &&
        !entry.isMedicalExempt &&
        entry.marksObtained !== null &&
        (!Number.isFinite(entry.marksObtained) ||
          entry.marksObtained < 0 ||
          entry.marksObtained > entry.maxMarks)
      ) {
        return {
          success: false,
          message: `Marks obtained (${entry.marksObtained}) must be between 0 and ${entry.maxMarks}.`,
        };
      }

      if (student.currentClassId) {
        const subjectLock = await tx.query.examMarksLocks.findFirst({
          where: and(
            eq(examMarksLocks.schoolId, school.id),
            eq(examMarksLocks.examId, input.examId),
            eq(examMarksLocks.classId, student.currentClassId),
            eq(examMarksLocks.subjectId, entry.subjectId),
          ),
        });
        if (subjectLock?.status === "LOCKED") {
          return {
            success: false,
            message: "Marks for this subject are locked and cannot be edited.",
          };
        }
      }

      if (
        !isStudentEffectiveOnDate(student.effectiveFromDate, targetExamDateIso)
      ) {
        return {
          success: false,
          message: `STUDENT_NOT_EFFECTIVE_ON_EXAM_DATE: Student '${student.admissionNumber}' joined after exam start date (${targetExamDateIso}).`,
        };
      }

      let grade: string | null = null;
      let gradePoint: string | null = null;

      if (student.currentClassId) {
        const studentClass = await tx.query.classes.findFirst({
          where: and(
            eq(classes.id, student.currentClassId),
            eq(classes.schoolId, school.id),
          ),
        });
        const classGroup = studentClass
          ? gradeToClassGroup(studentClass.gradeLevel)
          : "CLASS_1_5";

        const dbRules = await tx.query.gradeRules.findMany({
          where: and(
            eq(gradeRules.schoolId, school.id),
            eq(gradeRules.classGroup, classGroup),
          ),
        });

        if (dbRules.length > 0) {
          const engineRules: GradeRule[] = dbRules.map((r) => ({
            minPercent: parseFloat(r.minPercent),
            maxPercent: parseFloat(r.maxPercent),
            grade: r.grade,
            gradePoint: parseFloat(r.gradePoint),
            description: r.description,
          }));
          const result = calculateGrade(
            {
              marksObtained: entry.marksObtained,
              maxMarks: entry.maxMarks,
              isAbsent: entry.isAbsent,
              isMedicalExempt: entry.isMedicalExempt,
            },
            engineRules,
          );
          grade = result.grade;
          gradePoint = result.gradePoint.toFixed(2);
        }
      }

      const existing = await tx.query.markEntries.findFirst({
        where: and(
          eq(markEntries.schoolId, school.id),
          eq(markEntries.examId, input.examId),
          eq(markEntries.studentId, entry.studentId),
          eq(markEntries.subjectId, entry.subjectId),
        ),
      });

      const values = {
        schoolId: school.id,
        examId: input.examId,
        studentId: entry.studentId,
        subjectId: entry.subjectId,
        marksObtained: entry.marksObtained?.toFixed(2) ?? null,
        maxMarks: entry.maxMarks.toFixed(2),
        isAbsent: entry.isAbsent,
        isMedicalExempt: entry.isMedicalExempt,
        grade,
        gradePoint: gradePoint ?? null,
        status: "SUBMITTED" as const,
        enteredById: ctx.userId,
        enteredAt: new Date(),
        updatedAt: new Date(),
      };

      if (existing) {
        await tx
          .update(markEntries)
          .set(values)
          .where(
            and(
              eq(markEntries.id, existing.id),
              eq(markEntries.schoolId, school.id),
            ),
          );
      } else {
        await tx.insert(markEntries).values(values);
      }
    }

    return {
      success: true,
      message: `Saved ${input.entries.length} mark entries`,
    };
  });
}

async function handleMarksOversightLock(
  operation: "LOCK_MARKS" | "UNLOCK_MARKS" | "RETURN_MARKS_FOR_REVISION",
  input: {
    examId: string;
    classId: string;
    sectionId?: string | null | undefined;
    subjectId: string;
    reason: string;
  },
) {
  const ctx = await requireAuth(OVERSIGHT_READ_ROLES);
  if (!isOversightRole(ctx.role)) {
    return {
      success: false,
      error: "FORBIDDEN",
      message: "Oversight role required for marks moderation.",
    };
  }
  requireExamPermission(
    ctx.role,
    operation === "LOCK_MARKS" ? "exam.marks.lock" : "exam.marks.unlock",
  );
  const school = await requireSchool(ctx);

  const trimmedReason = input.reason?.trim();
  if (!trimmedReason) {
    return {
      success: false,
      error: "REASON_REQUIRED",
      message: "A non-empty reason is required.",
    };
  }

  const [examVerification, classVerification] = await Promise.all([
    verifyExamOwnership(school.id, input.examId, ctx, operation),
    verifyClassOwnership(school.id, input.classId, ctx, operation),
  ]);
  if (!examVerification.success) {
    return {
      success: false,
      error: examVerification.error,
      message: examVerification.message,
    };
  }
  if (!classVerification.success) {
    return {
      success: false,
      error: classVerification.error,
      message: classVerification.message,
    };
  }

  await withTenant(school.id, async (tx) => {
    const existing = await tx.query.examMarksLocks.findFirst({
      where: and(
        eq(examMarksLocks.schoolId, school.id),
        eq(examMarksLocks.examId, input.examId),
        eq(examMarksLocks.classId, input.classId),
        eq(examMarksLocks.subjectId, input.subjectId),
      ),
    });

    if (operation === "RETURN_MARKS_FOR_REVISION") {
      if (existing) {
        await tx
          .delete(examMarksLocks)
          .where(
            and(
              eq(examMarksLocks.id, existing.id),
              eq(examMarksLocks.schoolId, school.id),
            ),
          );
      }
    } else if (operation === "LOCK_MARKS") {
      if (existing) {
        await tx
          .update(examMarksLocks)
          .set({
            status: "LOCKED",
            lockedById: ctx.userId,
            lockedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(examMarksLocks.id, existing.id));
      } else {
        await tx.insert(examMarksLocks).values({
          schoolId: school.id,
          examId: input.examId,
          classId: input.classId,
          subjectId: input.subjectId,
          status: "LOCKED",
          lockedById: ctx.userId,
          lockedAt: new Date(),
        });
      }
    } else {
      if (existing) {
        await tx
          .update(examMarksLocks)
          .set({
            status: "SUBMITTED",
            unlockedById: ctx.userId,
            unlockedAt: new Date(),
            unlockReason: trimmedReason,
            updatedAt: new Date(),
          })
          .where(eq(examMarksLocks.id, existing.id));
      } else {
        await tx.insert(examMarksLocks).values({
          schoolId: school.id,
          examId: input.examId,
          classId: input.classId,
          subjectId: input.subjectId,
          status: "SUBMITTED",
          unlockedById: ctx.userId,
          unlockedAt: new Date(),
          unlockReason: trimmedReason,
        });
      }
    }

    const classStudents = await tx.query.students.findMany({
      where: and(
        eq(students.schoolId, school.id),
        eq(students.currentClassId, input.classId),
        ...(input.sectionId ? [eq(students.currentSectionId, input.sectionId)] : []),
      ),
      columns: { id: true },
    });
    const studentIds = classStudents.map((s) => s.id);
    if (studentIds.length > 0) {
      const targetStatus =
        operation === "LOCK_MARKS"
          ? ("LOCKED" as const)
          : operation === "UNLOCK_MARKS"
            ? ("SUBMITTED" as const)
            : ("DRAFT" as const);
      await tx
        .update(markEntries)
        .set({ status: targetStatus, updatedAt: new Date() })
        .where(
          and(
            eq(markEntries.schoolId, school.id),
            eq(markEntries.examId, input.examId),
            eq(markEntries.subjectId, input.subjectId),
            inArray(markEntries.studentId, studentIds),
          ),
        );
    }
  });

  const reqCtx = getClientRequestContext();
  await logAuditEvent(buildExamAuditCtx(ctx, reqCtx), {
    action: "WRITE",
    tableName: "exam_marks_locks",
    recordId: `${input.examId}:${input.classId}:${input.subjectId}`,
    purposeId:
      operation === "LOCK_MARKS"
        ? "exam_oversight_lock"
        : operation === "UNLOCK_MARKS"
          ? "exam_oversight_unlock"
          : "exam_oversight_return",
    schoolId: school.id,
    metadata: {
      operation,
      examId: input.examId,
      classId: input.classId,
      subjectId: input.subjectId,
      sectionId: input.sectionId ?? null,
      reason: trimmedReason,
      actorRole: ctx.role,
    },
  });

  return { success: true };
}

export async function approveMarksForActor(input: {
  examId: string;
  classId: string;
  sectionId?: string | null | undefined;
  subjectId: string;
  reason: string;
}) {
  return handleMarksOversightLock("LOCK_MARKS", input);
}

export async function lockMarksForActor(input: {
  examId: string;
  classId: string;
  sectionId?: string | null | undefined;
  subjectId: string;
  reason: string;
}) {
  return handleMarksOversightLock("LOCK_MARKS", input);
}

export async function unlockMarksForActor(input: {
  examId: string;
  classId: string;
  sectionId?: string | null | undefined;
  subjectId: string;
  reason: string;
}) {
  return handleMarksOversightLock("UNLOCK_MARKS", input);
}

export async function returnMarksForRevisionForActor(input: {
  examId: string;
  classId: string;
  sectionId?: string | null | undefined;
  subjectId: string;
  reason: string;
}) {
  return handleMarksOversightLock("RETURN_MARKS_FOR_REVISION", input);
}

// ─── 6. Results, Snapshots, Analytics & Board Import ──────────────────────────

export async function createReportCardSetupForActor(input: {
  academicYearId: string;
  name: string;
  examWeightages: Array<{ examId: string; weightPercent: number }>;
  layout?: Record<string, unknown> | undefined;
}) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx.role, "exam.setup.manage");
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [setup] = await tx
      .insert(reportCardSetups)
      .values({
        schoolId: school.id,
        academicYearId: input.academicYearId,
        name: input.name,
        examWeightages: input.examWeightages,
        layout: input.layout ?? {},
        isActive: true,
        createdById: ctx.userId,
      })
      .returning();
    return { success: true, setup };
  });
}

export async function publishResultsForActor(setupId: string) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx.role, "exam.result.publish");
  const school = await requireSchool(ctx);

  const setupVerification = await verifySetupOwnership(
    school.id,
    setupId,
    ctx,
    "publishResults",
  );
  if (!setupVerification.success) {
    return {
      success: false,
      error: setupVerification.error,
      message: setupVerification.message,
    };
  }

  await withTenant(school.id, async (tx) => {
    const settings = await tx.query.resultSettings.findFirst({
      where: and(
        eq(resultSettings.schoolId, school.id),
        eq(resultSettings.setupId, setupId),
      ),
    });

    if (settings) {
      await tx
        .update(resultSettings)
        .set({
          withholdAll: false,
          releaseAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(resultSettings.id, settings.id));
    } else {
      await tx.insert(resultSettings).values({
        schoolId: school.id,
        setupId,
        withholdAll: false,
        releaseAt: new Date(),
        feeLockMode: "OFF",
        feeLockThresholdAmount: "0.00",
        publicLookupEnabled: true,
        publicToppersEnabled: true,
        smsNotificationsEnabled: false,
      });
    }

    await tx.insert(domainEvents).values({
      schoolId: school.id,
      aggregateId: setupId,
      eventType: "ExamResultsPublishedEvent",
      payload: {
        setupId,
        publishedByUserId: ctx.userId,
        publishedByRole: ctx.role,
        publishedAt: new Date().toISOString(),
      },
      status: "PENDING",
    });
  });

  try {
    await notifyResultReleased({
      schoolId: school.id,
      setupId,
      triggeredById: ctx.userId,
    });
  } catch {}

  return { success: true };
}

export async function configureResultSettingsForActor(input: {
  setupId: string;
  withholdAll?: boolean | undefined;
  releaseAt?: string | null | undefined;
  feeLockMode: "OFF" | "SOFT" | "HARD" | "SOFT_WARNING" | "HARD_LOCK";
  feeLockThresholdAmount: number;
  publicLookupEnabled?: boolean | undefined;
  publicToppersEnabled?: boolean | undefined;
  smsNotificationsEnabled?: boolean | undefined;
}) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx.role, "exam.result.publish");
  const school = await requireSchool(ctx);

  const setupVerification = await verifySetupOwnership(
    school.id,
    input.setupId,
    ctx,
    "configureResultSettings",
  );
  if (!setupVerification.success) {
    return {
      success: false,
      error: setupVerification.error,
      message: setupVerification.message,
    };
  }

  const normalizedFeeLockMode: "OFF" | "SOFT" | "HARD" =
    input.feeLockMode === "SOFT_WARNING"
      ? "SOFT"
      : input.feeLockMode === "HARD_LOCK"
        ? "HARD"
        : input.feeLockMode;
  const releaseAtVal = input.releaseAt ? new Date(input.releaseAt) : null;

  await withTenant(school.id, async (tx) => {
    const existing = await tx.query.resultSettings.findFirst({
      where: and(
        eq(resultSettings.schoolId, school.id),
        eq(resultSettings.setupId, input.setupId),
      ),
    });

    if (existing) {
      await tx
        .update(resultSettings)
        .set({
          withholdAll: input.withholdAll ?? existing.withholdAll,
          releaseAt: releaseAtVal,
          feeLockMode: normalizedFeeLockMode,
          feeLockThresholdAmount: input.feeLockThresholdAmount.toFixed(2),
          publicLookupEnabled:
            input.publicLookupEnabled ?? existing.publicLookupEnabled,
          publicToppersEnabled:
            input.publicToppersEnabled ?? existing.publicToppersEnabled,
          smsNotificationsEnabled:
            input.smsNotificationsEnabled ?? existing.smsNotificationsEnabled,
          updatedAt: new Date(),
        })
        .where(eq(resultSettings.id, existing.id));
    } else {
      await tx.insert(resultSettings).values({
        schoolId: school.id,
        setupId: input.setupId,
        withholdAll: input.withholdAll ?? false,
        releaseAt: releaseAtVal,
        feeLockMode: normalizedFeeLockMode,
        feeLockThresholdAmount: input.feeLockThresholdAmount.toFixed(2),
        publicLookupEnabled: input.publicLookupEnabled ?? false,
        publicToppersEnabled: input.publicToppersEnabled ?? false,
        smsNotificationsEnabled: input.smsNotificationsEnabled ?? false,
      });
    }
  });

  return { success: true };
}

export async function setResultHoldForActor(input: {
  setupId: string;
  studentId: string;
  isHeld: boolean;
  reason?: string | undefined;
}) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx.role, "exam.result.publish");
  const school = await requireSchool(ctx);

  const [setupVerification, studentVerification] = await Promise.all([
    verifySetupOwnership(school.id, input.setupId, ctx, "setResultHold"),
    verifyStudentOwnership(school.id, input.studentId, ctx, "setResultHold"),
  ]);
  if (!setupVerification.success) {
    return {
      success: false,
      error: setupVerification.error,
      message: setupVerification.message,
    };
  }
  if (!studentVerification.success) {
    return {
      success: false,
      error: studentVerification.error,
      message: studentVerification.message,
    };
  }

  await withTenant(school.id, async (tx) => {
    const existing = await tx.query.resultHolds.findFirst({
      where: and(
        eq(resultHolds.schoolId, school.id),
        eq(resultHolds.setupId, input.setupId),
        eq(resultHolds.studentId, input.studentId),
      ),
    });

    if (input.isHeld) {
      if (existing) {
        await tx
          .update(resultHolds)
          .set({ reason: input.reason ?? existing.reason, updatedAt: new Date() })
          .where(eq(resultHolds.id, existing.id));
      } else {
        await tx.insert(resultHolds).values({
          schoolId: school.id,
          setupId: input.setupId,
          studentId: input.studentId,
          reason: input.reason ?? "Result withheld by administration",
          placedById: ctx.userId,
        });
      }
    } else if (existing) {
      await tx.delete(resultHolds).where(eq(resultHolds.id, existing.id));
    }
  });

  return { success: true };
}

export async function generateResultSnapshotsForActor(
  setupId: string,
  classId: string,
) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx.role, "exam.result.publish");
  const school = await requireSchool(ctx);

  const [setupVerification, classVerification] = await Promise.all([
    verifySetupOwnership(
      school.id,
      setupId,
      ctx,
      "generateResultSnapshots",
    ),
    verifyClassOwnership(
      school.id,
      classId,
      ctx,
      "generateResultSnapshots",
    ),
  ]);
  if (!setupVerification.success) {
    return {
      success: false,
      error: setupVerification.error,
      message: setupVerification.message,
    };
  }
  if (!classVerification.success) {
    return {
      success: false,
      error: classVerification.error,
      message: classVerification.message,
    };
  }

  const setup = setupVerification.data!;
  const classRecord = classVerification.data!;
  const activeRules = await resolveGradeRules(
    school.id,
    classId,
    gradeToClassGroup(classRecord.gradeLevel),
  );
  const examWeightages =
    (setup.examWeightages as Array<{ examId: string; weightPercent: number }>) ||
    [];
  const examIds = examWeightages.map((ew) => ew.examId);

  return await withTenant(school.id, async (tx) => {
    const classStudents = await tx.query.students.findMany({
      where: and(
        eq(students.currentClassId, classId),
        eq(students.schoolId, school.id),
        eq(students.isActive, true),
      ),
    });
    const studentIds = classStudents.map((s) => s.id);

    const [
      schedulesList,
      entriesList,
      classSubs,
      enrollmentsList,
      distributionsList,
      componentsList,
      existingSnapshots,
    ] = await Promise.all([
      tx.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.schoolId, school.id),
          eq(examSchedules.classId, classId),
          examIds.length > 0 ? inArray(examSchedules.examId, examIds) : undefined,
        ),
        with: { subject: true },
      }),
      studentIds.length > 0
        ? tx.query.markEntries.findMany({
            where: and(
              eq(markEntries.schoolId, school.id),
              examIds.length > 0 ? inArray(markEntries.examId, examIds) : undefined,
              inArray(markEntries.studentId, studentIds),
            ),
          })
        : Promise.resolve([] as Array<typeof markEntries.$inferSelect>),
      tx.query.classSubjects.findMany({
        where: and(
          eq(classSubjects.schoolId, school.id),
          eq(classSubjects.classId, classId),
        ),
        with: { subject: true },
      }),
      studentIds.length > 0
        ? tx.query.studentSubjectEnrollments.findMany({
            where: and(
              eq(studentSubjectEnrollments.schoolId, school.id),
              inArray(studentSubjectEnrollments.studentId, studentIds),
              eq(studentSubjectEnrollments.enrollmentStatus, "ACTIVE"),
              eq(studentSubjectEnrollments.isElectiveTaken, true),
            ),
          })
        : Promise.resolve([] as Array<typeof studentSubjectEnrollments.$inferSelect>),
      examIds.length > 0
        ? tx.query.examMarkDistributions.findMany({
            where: and(
              eq(examMarkDistributions.schoolId, school.id),
              eq(examMarkDistributions.classId, classId),
              inArray(examMarkDistributions.examId, examIds),
            ),
          })
        : Promise.resolve([] as Array<typeof examMarkDistributions.$inferSelect>),
      examIds.length > 0
        ? tx.query.examComponents.findMany({
            where: and(
              eq(examComponents.schoolId, school.id),
              inArray(examComponents.examId, examIds),
            ),
          })
        : Promise.resolve([] as Array<typeof examComponents.$inferSelect>),
      studentIds.length > 0
        ? tx.query.resultSnapshots.findMany({
            where: and(
              eq(resultSnapshots.schoolId, school.id),
              eq(resultSnapshots.setupId, setupId),
              eq(resultSnapshots.isCurrent, true),
              inArray(resultSnapshots.studentId, studentIds),
            ),
          })
        : Promise.resolve([] as Array<typeof resultSnapshots.$inferSelect>),
    ]);

    const componentNamesMap = new Map(
      componentsList.map((comp) => [comp.id, comp.displayName]),
    );
    const distributionMapByComponent = new Map<
      string,
      { maxMarks: number; passingMarks: number }
    >();
    const distributionSubjectMap = new Map<
      string,
      { maxMarks: number; passingMarks: number; hasComponents: boolean }
    >();

    for (const dist of distributionsList) {
      const distMax = parseFloat(dist.maxMarks) || 100;
      const distPass = parseFloat(dist.passingMarks) || distMax * 0.33;
      if (dist.componentId) {
        distributionMapByComponent.set(dist.componentId, {
          maxMarks: distMax,
          passingMarks: distPass,
        });
        const cur = distributionSubjectMap.get(dist.subjectId);
        if (!cur) {
          distributionSubjectMap.set(dist.subjectId, {
            maxMarks: distMax,
            passingMarks: distPass,
            hasComponents: true,
          });
        } else {
          cur.maxMarks += distMax;
          cur.passingMarks += distPass;
          cur.hasComponents = true;
        }
      } else if (!distributionSubjectMap.has(dist.subjectId)) {
        distributionSubjectMap.set(dist.subjectId, {
          maxMarks: distMax,
          passingMarks: distPass,
          hasComponents: false,
        });
      }
    }

    const classSubjectsMap = new Map<
      string,
      {
        id: string;
        name: string;
        code?: string | null;
        maxMarks: number;
        passingMarks: number;
        isElective: boolean;
        classSubjectId: string;
      }
    >();
    for (const cs of classSubs) {
      if (cs.subject) {
        const dist = distributionSubjectMap.get(cs.subject.id);
        classSubjectsMap.set(cs.subject.id, {
          id: cs.subject.id,
          name: cs.subject.name,
          code: cs.subject.code,
          maxMarks: dist ? dist.maxMarks : cs.subject.maxMarks || 100,
          passingMarks: dist ? dist.passingMarks : cs.subject.passingMarks || 33,
          isElective: cs.isElective ?? false,
          classSubjectId: cs.id,
        });
      }
    }
    for (const sc of schedulesList) {
      if (sc.subject && !classSubjectsMap.has(sc.subject.id)) {
        const dist = distributionSubjectMap.get(sc.subject.id);
        classSubjectsMap.set(sc.subject.id, {
          id: sc.subject.id,
          name: sc.subject.name,
          code: sc.subject.code,
          maxMarks: dist ? dist.maxMarks : parseFloat(sc.maxMarks) || 100,
          passingMarks: dist
            ? dist.passingMarks
            : parseFloat(sc.passingMarks) || 33,
          isElective: false,
          classSubjectId: "",
        });
      }
    }

    const studentEnrollmentSet = new Map<string, Set<string>>();
    for (const enr of enrollmentsList) {
      if (!studentEnrollmentSet.has(enr.studentId)) {
        studentEnrollmentSet.set(enr.studentId, new Set());
      }
      studentEnrollmentSet.get(enr.studentId)!.add(enr.classSubjectId);
    }

    const studentSubjectEntries = new Map<
      string,
      Map<string, typeof entriesList>
    >();
    for (const entry of entriesList) {
      if (!studentSubjectEntries.has(entry.studentId)) {
        studentSubjectEntries.set(entry.studentId, new Map());
      }
      const subMap = studentSubjectEntries.get(entry.studentId)!;
      if (!subMap.has(entry.subjectId)) subMap.set(entry.subjectId, []);
      subMap.get(entry.subjectId)!.push(entry);
    }

    const intermediateList: Array<{
      studentId: string;
      payload: any;
      totalMarks: number;
      percentage: number;
      isPassed: boolean;
    }> = [];

    for (const st of classStudents) {
      const firstName = decryptData(st.firstNameEncrypted) || "Student";
      const lastName = st.lastNameEncrypted
        ? decryptData(st.lastNameEncrypted) || ""
        : "";
      const fullName = `${firstName} ${lastName}`.trim();

      const subjectsForSnapshot = Array.from(classSubjectsMap.values()).map(
        (sub) => {
          if (sub.isElective) {
            const enrolled = studentEnrollmentSet.get(st.id);
            if (!enrolled || !enrolled.has(sub.classSubjectId)) {
              return {
                subjectId: sub.id,
                subjectName: sub.name,
                subjectCode: sub.code ?? null,
                totalObtained: 0,
                totalMax: 0,
                percent: 0,
                grade: UNENROLLED_SENTINEL,
                gradePoint: 0,
                isPassed: true,
              };
            }
          }

          const entries = studentSubjectEntries.get(st.id)?.get(sub.id) ?? [];
          const compEntries = entries.filter((e) => e.componentId !== null);

          if (compEntries.length > 0) {
            const compInputs = compEntries.map((ce) => {
              const compDist = ce.componentId
                ? distributionMapByComponent.get(ce.componentId)
                : undefined;
              const compMax =
                parseFloat(ce.maxMarks) || compDist?.maxMarks || 100;
              return {
                componentId: ce.componentId!,
                componentName:
                  (ce.componentId
                    ? componentNamesMap.get(ce.componentId)
                    : undefined) ?? "Component",
                marksObtained:
                  ce.marksObtained !== null ? parseFloat(ce.marksObtained) : null,
                maxMarks: compMax,
                passingMarks: compDist?.passingMarks || compMax * 0.33,
                isAbsent: ce.isAbsent ?? false,
                isExempt: ce.isMedicalExempt ?? false,
              };
            });

            const compResult = calculateComponentMarks(compInputs, 33);
            const gradeRes = calculateGrade(
              {
                marksObtained: compResult.totalObtained,
                maxMarks:
                  compResult.totalMax > 0 ? compResult.totalMax : sub.maxMarks,
                isAbsent: compResult.isAbsent,
                isMedicalExempt: compResult.isExempt,
              },
              activeRules,
            );

            return {
              subjectId: sub.id,
              subjectName: sub.name,
              subjectCode: sub.code ?? null,
              components: compResult.components.map((c) => ({
                name: c.componentName ?? "Component",
                obtained: c.marksObtained,
                maxMarks: c.maxMarks,
              })),
              totalObtained: compResult.totalObtained,
              totalMax:
                compResult.totalMax > 0 ? compResult.totalMax : sub.maxMarks,
              percent: Number((compResult.percent ?? 0).toFixed(2)),
              grade: compResult.isPassed
                ? gradeRes.grade
                : compResult.isAbsent
                  ? ABSENT_GRADE
                  : compResult.isExempt
                    ? MEDICAL_EXEMPT_GRADE
                    : FAIL_GRADE,
              gradePoint: compResult.isPassed ? gradeRes.gradePoint : 0,
              isPassed: compResult.isPassed,
            };
          }

          const singleEntry =
            entries.find((e) => e.componentId === null) ?? entries[0];
          const isAbsent = singleEntry ? (singleEntry.isAbsent ?? false) : false;
          const isMedicalExempt = singleEntry
            ? (singleEntry.isMedicalExempt ?? false)
            : false;
          const isPracticalAbsent = singleEntry
            ? (singleEntry.isPracticalAbsent ?? false)
            : false;
          const obtained =
            singleEntry &&
            singleEntry.marksObtained !== null &&
            singleEntry.marksObtained !== undefined
              ? parseFloat(singleEntry.marksObtained)
              : isAbsent || isMedicalExempt
                ? null
                : 0;
          const maxM = singleEntry
            ? parseFloat(singleEntry.maxMarks) || sub.maxMarks
            : sub.maxMarks;
          const passM = sub.passingMarks;

          const gradeRes = calculateGrade(
            {
              marksObtained: obtained,
              maxMarks: maxM > 0 ? maxM : 100,
              isAbsent,
              isMedicalExempt,
              isPracticalAbsent,
            },
            activeRules,
          );

          const isSubPassed =
            isMedicalExempt ||
            (!isAbsent &&
              !isPracticalAbsent &&
              obtained !== null &&
              obtained >= passM);
          const pct =
            maxM > 0 && obtained !== null ? (obtained / maxM) * 100 : 0;

          return {
            subjectId: sub.id,
            subjectName: sub.name,
            subjectCode: sub.code ?? null,
            totalObtained: obtained ?? 0,
            totalMax: maxM,
            percent: Number(pct.toFixed(2)),
            grade: isSubPassed
              ? gradeRes.grade
              : isAbsent
                ? ABSENT_GRADE
                : isMedicalExempt
                  ? MEDICAL_EXEMPT_GRADE
                  : FAIL_GRADE,
            gradePoint: isSubPassed ? gradeRes.gradePoint : 0,
            isPassed: isSubPassed,
          };
        },
      );

      const snapshotPayload = buildResultSnapshotPayload({
        schoolId: school.id,
        setupId,
        student: {
          id: st.id,
          name: fullName,
          rollNumber: st.rollNumber,
          admissionNumber: st.admissionNumber,
          classId: classRecord.id,
          className: classRecord.displayName,
        },
        subjects: subjectsForSnapshot,
        rules: activeRules,
      });

      intermediateList.push({
        studentId: st.id,
        payload: snapshotPayload,
        totalMarks: snapshotPayload.summary.totalMarks,
        percentage: snapshotPayload.summary.percentage,
        isPassed: snapshotPayload.summary.resultStatus === "PASSED",
      });
    }

    const ranks = rankSnapshots(
      intermediateList.map((i) => ({
        studentId: i.studentId,
        totalMarks: i.totalMarks,
        isPassed: i.isPassed,
        percentage: i.percentage,
      })),
    );
    const rankMap = new Map(ranks.map((r) => [r.studentId, r.rank]));
    const existingSnapshotMap = new Map(
      existingSnapshots.map((s) => [s.studentId, s]),
    );
    const createdSnapshots: Array<{ studentId: string }> = [];

    for (const item of intermediateList) {
      item.payload.summary.rank = rankMap.get(item.studentId) || 1;
      const existing = existingSnapshotMap.get(item.studentId);
      const nextVersion = existing ? existing.version + 1 : 1;

      const [newSnapshot] = await tx
        .insert(resultSnapshots)
        .values({
          schoolId: school.id,
          setupId,
          studentId: item.studentId,
          version: nextVersion,
          payload: item.payload,
          frozenById: ctx.userId,
          isCurrent: true,
        })
        .returning();

      if (existing && newSnapshot) {
        await tx
          .update(resultSnapshots)
          .set({
            isCurrent: false,
            supersededById: newSnapshot.id,
            updatedAt: new Date(),
          })
          .where(eq(resultSnapshots.id, existing.id));
      }

      if (newSnapshot) {
        createdSnapshots.push({ studentId: item.studentId });
      }
    }

    return { success: true, count: createdSnapshots.length };
  });
}

export async function issueTopperCertificateForActor(
  studentId: string,
  _examId: string,
  rank: number,
  title?: string,
) {
  const ctx = await requireAuth(ADMIN_LOCK_ROLES);
  requireExamPermission(ctx.role, "exam.result.publish");
  const school = await requireSchool(ctx);

  const studentCheck = await verifyStudentOwnership(
    school.id,
    studentId,
    ctx,
    "issueTopperCertificate",
  );
  if (!studentCheck.success) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: studentCheck.message || "Student not found in this school",
    });
  }

  const yearStr = new Date().getFullYear();
  const certNum = `CERT/${yearStr}/TOPPER/${Date.now().toString().slice(-6)}`;

  return await withTenant(school.id, async (tx) => {
    const [cert] = await tx
      .insert(certificates)
      .values({
        schoolId: school.id,
        studentId,
        certificateType: "TOPPER",
        certificateNumber: certNum,
        issuedDate: new Date(),
        issuedById: ctx.userId,
        remarks: `Issued to Topper with Class Rank ${rank}${title ? ` - ${title}` : ""}`,
      })
      .returning();

    return {
      success: true,
      certificate: cert,
      message: `Successfully issued certificate ${certNum}`,
    };
  });
}

export async function generateMeritListForActor(
  examId: string,
  classId: string,
) {
  try {
    const ctx = await requireAuth(ADMIN_LOCK_ROLES);
    requireExamPermission(ctx, "exam.analytics.view");
    requireExamPermission(ctx, "exam.result.publish");
    const school = await requireSchool(ctx);

    const [examVerification, classVerification] = await Promise.all([
      verifyExamOwnership(school.id, examId, ctx, "generateMeritList"),
      verifyClassOwnership(school.id, classId, ctx, "generateMeritList"),
    ]);
    if (!examVerification.success) {
      return {
        success: false,
        error: examVerification.error,
        message: examVerification.message,
      };
    }
    if (!classVerification.success) {
      return {
        success: false,
        error: classVerification.error,
        message: classVerification.message,
      };
    }

    return await withTenant(school.id, async (tx) => {
      const classStudents = await tx.query.students.findMany({
        where: and(
          eq(students.currentClassId, classId),
          eq(students.schoolId, school.id),
        ),
      });
      if (classStudents.length === 0) {
        return {
          success: false,
          message: "No active students found in this class.",
        };
      }

      const cards = await tx.query.reportCards.findMany({
        where: and(
          eq(reportCards.examId, examId),
          eq(reportCards.schoolId, school.id),
          inArray(
            reportCards.studentId,
            classStudents.map((s) => s.id),
          ),
        ),
      });
      if (cards.length === 0) {
        return {
          success: false,
          message: "No report cards generated yet for this examination.",
        };
      }

      const ranked = calculateRanks(
        cards.map((c) => {
          const gData = c.gradeData as Record<string, unknown> | null;
          return {
            studentId: c.studentId,
            totalMarks: Number(gData?.["totalMarks"] || 0),
            isPassed: gData?.["isPassed"] !== false,
          };
        }),
      );

      for (const item of ranked) {
        const card = cards.find((c) => c.studentId === item.studentId);
        if (card) {
          await tx
            .update(reportCards)
            .set({ rank: item.rank, updatedAt: new Date() })
            .where(
              and(
                eq(reportCards.id, card.id),
                eq(reportCards.schoolId, school.id),
              ),
            );
        }
      }

      return {
        success: true,
        message: `Successfully calculated ranks for ${ranked.length} candidates.`,
        rankedCount: ranked.length,
      };
    });
  } catch (error: unknown) {
    return {
      success: false,
      message: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

export async function generateRankSheetForActor(
  examId: string,
  _classId?: string,
) {
  try {
    const ctx = await requireAuth(ADMIN_LOCK_ROLES);
    requireExamPermission(ctx, "exam.analytics.view");
    const school = await requireSchool(ctx);

    const examVerification = await verifyExamOwnership(
      school.id,
      examId,
      ctx,
      "generateRankSheet",
    );
    if (!examVerification.success) {
      return {
        success: false,
        error: examVerification.error,
        message: examVerification.message,
      };
    }

    return await withTenant(school.id, async (tx) => {
      const rows = await tx.query.reportCards.findMany({
        where: and(
          eq(reportCards.examId, examId),
          eq(reportCards.schoolId, school.id),
        ),
        orderBy: (t, { asc }) => [asc(t.rank)],
      });

      const studentIds = rows.map((r) => r.studentId).filter(Boolean);
      const studentsList =
        studentIds.length > 0
          ? await tx.query.students.findMany({
              where: and(
                eq(students.schoolId, school.id),
                inArray(students.id, studentIds),
              ),
            })
          : [];
      const studentMap = new Map(studentsList.map((s) => [s.id, s]));

      return {
        success: true,
        data: rows.map((r) => {
          const st = studentMap.get(r.studentId);
          let studentName = "Candidate";
          if (st) {
            try {
              const first = decryptData(st.firstNameEncrypted);
              const last = st.lastNameEncrypted
                ? decryptData(st.lastNameEncrypted)
                : "";
              studentName = `${first} ${last}`.trim();
            } catch {}
          }
          return {
            id: r.id,
            studentId: r.studentId,
            studentName,
            admissionNumber: st?.admissionNumber ?? "—",
            rank: r.rank,
            overallGrade: r.overallGrade,
            gradeData: r.gradeData,
          };
        }),
      };
    });
  } catch (error: unknown) {
    return {
      success: false,
      message: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

export async function exportCohortAnalyticsForActor(
  setupId: string,
  classId?: string,
) {
  try {
    const ctx = await requireAuth(ADMIN_LOCK_ROLES);
    requireExamPermission(ctx, "exam.analytics.view");
    const school = await requireSchool(ctx);

    const setupVerification = await verifySetupOwnership(
      school.id,
      setupId,
      ctx,
      "exportCohortAnalytics",
    );
    if (!setupVerification.success) {
      return {
        success: false,
        error: setupVerification.error,
        message: setupVerification.message,
      };
    }
    const setup = setupVerification.data!;

    return await withTenant(school.id, async (tx) => {
      const snapshots = await tx.query.resultSnapshots.findMany({
        where: and(
          eq(resultSnapshots.setupId, setupId),
          eq(resultSnapshots.schoolId, school.id),
          eq(resultSnapshots.isCurrent, true),
        ),
      });

      const parsedSnapshots = snapshots
        .map((s) => {
          const payload = s.payload as {
            student?: { classId?: string };
            summary?: { percentage?: number; resultStatus?: string };
          } | null;
          return {
            id: s.id,
            studentId: s.studentId,
            classId: payload?.student?.classId,
            percentage: payload?.summary?.percentage ?? 0,
            isPassed: payload?.summary?.resultStatus === "PASSED",
          };
        })
        .filter((s) => !classId || s.classId === classId);

      const totalEvaluated = parsedSnapshots.length;
      const passedCount = parsedSnapshots.filter((s) => s.isPassed).length;
      const passPercentage =
        totalEvaluated > 0
          ? Math.round((passedCount / totalEvaluated) * 1000) / 10
          : 0;

      return {
        success: true,
        setupName: setup.name,
        totalEvaluated,
        passedCount,
        passPercentage,
        snapshotsCount: parsedSnapshots.length,
      };
    });
  } catch (error: unknown) {
    return {
      success: false,
      message: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

export async function retryFailedReportCardJobForActor(jobId: string) {
  try {
    const ctx = await requireAuth(ADMIN_LOCK_ROLES);
    requireExamPermission(ctx.role, "exam.result.publish");
    const school = await requireSchool(ctx);
    const result = await requeueFailedRows(jobId, school.id);
    return { success: true, result };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function getReportCardJobDownloadUrlForActor(jobId: string) {
  try {
    const ctx = await requireAuth(ADMIN_LOCK_ROLES);
    requireExamPermission(ctx.role, "exam.result.publish");
    const school = await requireSchool(ctx);
    const downloadUrl = await getJobPresignedZipUrl(jobId, school.id, 3600);
    return { success: true, downloadUrl };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function recoverStuckReportCardJobsForActor() {
  try {
    const ctx = await requireAuth(ADMIN_LOCK_ROLES);
    requireExamPermission(ctx.role, "exam.result.publish");
    const school = await requireSchool(ctx);
    const recoveredCount = await detectAndRecoverStuckJobs({
      schoolId: school.id,
    });
    return { success: true, recoveredCount };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// ─── 7. Board Registration (LOC) & External Board Result Import ──────────────

export async function runLocAuditForActor(input: {
  academicYearId: string;
  classId: string;
  registrationType: BoardRegistrationType;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    const school = await requireSchool(ctx);
    const rows = await runLocPreSubmissionAudit(
      school.id,
      input.academicYearId,
      input.classId,
      input.registrationType,
    );
    return { success: true as const, count: rows.length };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to run LOC audit",
    };
  }
}

export async function confirmBoardRollForActor(input: {
  registrationId: string;
  boardRollNumber: string;
  overrideReason?: string | undefined;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    const school = await requireSchool(ctx);
    const parsed = confirmBoardRegistrationSchema.parse(input);
    await confirmBoardRegistration(
      school.id,
      parsed.registrationId,
      parsed.boardRollNumber,
      {
        userId: ctx.userId,
        email: ctx.email || "exams@schoolmitra.internal",
        role: ctx.role,
      },
      parsed.overrideReason,
    );
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to confirm roll number",
    };
  }
}

export async function uploadBoardResultFileForActor(input: {
  academicYearId: string;
  classId: string;
  fileName: string;
  fileBase64: string;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    const school = await requireSchool(ctx);
    if (!input.academicYearId || !input.classId || !input.fileBase64) {
      throw new Error("Select academic year, class, and result file.");
    }
    const buf = Buffer.from(input.fileBase64, "base64");
    const parsed = await parseBoardResultFile(buf, input.fileName);
    const staged = await stageBoardResultImport(
      school.id,
      input.academicYearId,
      input.classId,
      input.fileName,
      parsed,
    );
    return {
      success: true as const,
      importId: staged?.id,
      rowCount: parsed.length,
    };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to parse result file",
    };
  }
}

export async function commitBoardResultImportForActor(input: {
  importId: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  gradeNumber: number;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);
    const res = await commitBoardResultImport(
      school.id,
      input.importId,
      input.board,
      input.gradeNumber,
      {
        userId: ctx.userId,
        email: ctx.email || "principal@schoolmitra.internal",
        role: ctx.role,
      },
    );
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to commit board results",
    };
  }
}
