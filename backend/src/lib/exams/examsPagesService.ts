import { and, asc, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { withPlatformContext, withTenant } from "@schoolmitra/database";
import {
  academicYears,
  boardRegistrations,
  boardResultImports,
  classSubjects,
  classes,
  cocurricularAreas,
  examAdmitCardHolds,
  examAdmitCardSettings,
  examComponents,
  examMarkDistributions,
  examMarksLocks,
  examRoomAllocations,
  examScheduleProposals,
  examSchedules,
  examSeatings,
  examTypes,
  exams,
  feeInvoices,
  gradeRules,
  hallTicketJobs,
  markEntries,
  reportCardSetups,
  resultHolds,
  resultSettings,
  resultSnapshots,
  schools,
  sections,
  studentAttendance,
  students,
  subjects,
  usageEvents,
  users,
} from "@schoolmitra/database/schema";
import { requireAuth } from "@/lib/serverAuth";
import { decryptData } from "@/lib/encryption";
import {
  canCondoneExamAttendance,
  hasExamPermission,
  requireExamPermission,
} from "@/lib/examPermissions";
import { verifyExamOwnership, verifyScheduleOwnership } from "@/lib/examIsolation";
import { getSeatingGrid, proposeAllocation } from "@/lib/examSeatingEngine";
import { assertQueryBudget } from "@schoolmitra/database";
import {
  isStudentEffectiveOnDate,
  normalizeEffectiveDateOnly,
} from "@schoolmitra/validators";

function safeDecrypt(cipher: string | null | undefined, fallback = ""): string {
  if (!cipher) return fallback;
  try {
    return decryptData(cipher) || fallback;
  } catch {
    return fallback;
  }
}

async function resolveActorAndSchoolId(allowedRoles?: readonly string[]) {
  const ctx = await requireAuth(allowedRoles as any);
  let schoolId = ctx.schoolId || "";
  if (!schoolId && ctx.role === "SUPER_ADMIN") {
    const activeSchool = await withPlatformContext((tx) =>
      tx.query.schools.findFirst({
        where: eq(schools.isActive, true),
        columns: { id: true },
      }),
    );
    schoolId = activeSchool?.id || "";
  }
  if (!schoolId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "School context could not be derived from authenticated session.",
    });
  }
  return { ctx, schoolId };
}

export async function getNewExamPageDataForActor() {
  const { schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  return await withTenant(schoolId, async (tx) => {
    const [activeYear, allExamTypes] = await Promise.all([
      tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, schoolId),
          eq(academicYears.isActive, true),
        ),
        columns: { id: true, label: true },
      }),
      tx.query.examTypes.findMany({
        where: and(
          eq(examTypes.schoolId, schoolId),
          eq(examTypes.isActive, true),
        ),
        orderBy: [asc(examTypes.name)],
        columns: { id: true, name: true },
      }),
    ]);

    return {
      activeYear: activeYear ?? null,
      examTypes: allExamTypes,
    };
  });
}

export async function getExamsDashboardDataForActor() {
  const { schoolId } = await resolveActorAndSchoolId();

  return await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const activeYear = await tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, schoolId),
            eq(academicYears.isActive, true),
          ),
        });

        if (!activeYear) {
          return {
            activeYear: null,
            board: "CBSE",
            hasBoardDefaults: false,
            examsList: [],
            totalSchedules: 0,
            lockedMarksCount: 0,
            releasedResultsCount: 0,
            attendanceTrendMetrics: [],
            totalAbsents: 0,
            totalLeaves: 0,
            totalPresent: 0,
          };
        }

        const [
          examsRaw,
          schedulesCountRes,
          locksCountRes,
          releasedRes,
          schoolRow,
          examTypesCountRes,
          examAttendanceRes,
        ] = await Promise.all([
          tx.query.exams.findMany({
            where: and(
              eq(exams.schoolId, schoolId),
              eq(exams.academicYearId, activeYear.id),
              isNull(exams.deletedAt),
            ),
            with: {
              examType: true,
              classScopes: {
                with: { class: true },
              },
            },
            orderBy: [desc(exams.startDate)],
          }),
          tx
            .select({ count: sql<number>`count(*)` })
            .from(examSchedules)
            .where(eq(examSchedules.schoolId, schoolId)),
          tx
            .select({ count: sql<number>`count(*)` })
            .from(examMarksLocks)
            .where(
              and(
                eq(examMarksLocks.schoolId, schoolId),
                eq(examMarksLocks.status, "LOCKED"),
              ),
            ),
          tx
            .select({ count: sql<number>`count(*)` })
            .from(resultSettings)
            .where(
              and(
                eq(resultSettings.schoolId, schoolId),
                lte(resultSettings.releaseAt, new Date()),
              ),
            ),
          tx.query.schools.findFirst({
            where: eq(schools.id, schoolId),
            columns: { board: true },
          }),
          tx
            .select({ count: sql<number>`count(*)` })
            .from(examTypes)
            .where(and(eq(examTypes.schoolId, schoolId), eq(examTypes.isActive, true))),
          tx
            .select({
              status: studentAttendance.status,
              examName: exams.name,
              className: classes.displayName,
              subjectName: subjects.name,
              examDate: examSchedules.examDate,
            })
            .from(studentAttendance)
            .leftJoin(
              examSchedules,
              eq(studentAttendance.examScheduleId, examSchedules.id),
            )
            .leftJoin(exams, eq(examSchedules.examId, exams.id))
            .leftJoin(classes, eq(examSchedules.classId, classes.id))
            .leftJoin(subjects, eq(examSchedules.subjectId, subjects.id))
            .where(
              and(
                eq(studentAttendance.schoolId, schoolId),
                eq(studentAttendance.source, "EXAM"),
              ),
            )
            .limit(100),
        ]);

        let totalAbsents = 0;
        let totalLeaves = 0;
        let totalPresent = 0;
        const trendMap = new Map<
          string,
          {
            examName: string;
            className: string;
            subjectName: string;
            examDate: string;
            absentCount: number;
            leaveCount: number;
            presentCount: number;
          }
        >();

        for (const row of examAttendanceRes) {
          if (row.status === "ABSENT") totalAbsents++;
          else if (row.status === "LEAVE") totalLeaves++;
          else if (row.status === "PRESENT") totalPresent++;

          const key = `${row.examName || "Exam"}::${row.className || "Class"}::${row.subjectName || "Subject"}`;
          const existing = trendMap.get(key) || {
            examName: row.examName || "Exam",
            className: row.className || "Class",
            subjectName: row.subjectName || "Subject",
            examDate: row.examDate ? String(row.examDate) : "Scheduled",
            absentCount: 0,
            leaveCount: 0,
            presentCount: 0,
          };

          if (row.status === "ABSENT") existing.absentCount++;
          else if (row.status === "LEAVE") existing.leaveCount++;
          else if (row.status === "PRESENT") existing.presentCount++;
          trendMap.set(key, existing);
        }

        return {
          activeYear: {
            id: activeYear.id,
            label: activeYear.label,
          },
          board: schoolRow?.board || "CBSE",
          hasBoardDefaults: Number(examTypesCountRes[0]?.count || 0) > 0,
          examsList: examsRaw.map((ex) => ({
            id: ex.id,
            name: ex.name,
            startDate: ex.startDate.toISOString(),
            endDate: ex.endDate.toISOString(),
            isLocked: ex.isLocked,
            examType: ex.examType
              ? {
                  name: ex.examType.name,
                  weightagePercent: ex.examType.weightagePercent,
                }
              : null,
            classScopes: ex.classScopes?.map((cs) => ({
              id: cs.id,
              classId: cs.classId,
            })) ?? [],
          })),
          totalSchedules: Number(schedulesCountRes[0]?.count || 0),
          lockedMarksCount: Number(locksCountRes[0]?.count || 0),
          releasedResultsCount: Number(releasedRes[0]?.count || 0),
          attendanceTrendMetrics: Array.from(trendMap.values()),
          totalAbsents,
          totalLeaves,
          totalPresent,
        };
      }),
    { maxQueries: 10, label: "Exams Dashboard KPIs" },
  );
}

export async function getExamManageDataForActor() {
  const { schoolId } = await resolveActorAndSchoolId();

  return await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const activeYear = await tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, schoolId),
            eq(academicYears.isActive, true),
          ),
        });

        const [
          classList,
          examTypeList,
          examsList,
          cocurricularList,
          rulesList,
          schoolRow,
        ] = await Promise.all([
          tx.query.classes.findMany({
            where: and(eq(classes.schoolId, schoolId), eq(classes.isActive, true)),
            orderBy: [asc(classes.sortOrder)],
          }),
          tx.query.examTypes.findMany({
            where: and(
              eq(examTypes.schoolId, schoolId),
              eq(examTypes.isActive, true),
            ),
            orderBy: [asc(examTypes.name)],
          }),
          activeYear
            ? tx.query.exams.findMany({
                where: and(
                  eq(exams.schoolId, schoolId),
                  eq(exams.academicYearId, activeYear.id),
                  isNull(exams.deletedAt),
                ),
                with: {
                  examType: true,
                  components: true,
                },
                orderBy: [desc(exams.startDate)],
              })
            : Promise.resolve([]),
          tx.query.cocurricularAreas.findMany({
            where: eq(cocurricularAreas.schoolId, schoolId),
            orderBy: [asc(cocurricularAreas.name)],
          }),
          tx.query.gradeRules.findMany({
            where: eq(gradeRules.schoolId, schoolId),
            orderBy: [desc(gradeRules.minPercent)],
          }),
          tx.query.schools.findFirst({
            where: eq(schools.id, schoolId),
          }),
        ]);

        return {
          schoolId,
          activeYear: activeYear ? { id: activeYear.id, label: activeYear.label } : null,
          board: schoolRow?.board || "CBSE",
          classes: classList.map((c) => ({
            id: c.id,
            displayName: c.displayName,
            gradeLevel: c.gradeLevel ?? null,
          })),
          examTypes: examTypeList.map((et) => ({
            id: et.id,
            name: et.name,
            code: et.code,
            applicableClassGroups: (et.applicableClassGroups as string[] | null) || null,
          })),
          exams: examsList.map((ex) => ({
            id: ex.id,
            name: ex.name,
            startDate: new Date(ex.startDate).toISOString(),
            endDate: new Date(ex.endDate).toISOString(),
            examType: ex.examType ? { name: ex.examType.name } : null,
            components: ex.components?.map((cmp) => ({
              id: cmp.id,
              displayName: cmp.displayName,
              weightPercent: cmp.weightPercent,
              showOnReportCard: cmp.showOnReportCard,
            })),
          })),
          cocurricularAreas: cocurricularList.map((ca) => ({
            id: ca.id,
            name: ca.name,
            description: ca.description,
            isActive: ca.isActive,
          })),
          gradeRules: rulesList.map((gr) => ({
            id: gr.id,
            classGroup: gr.classGroup,
            minPercent: gr.minPercent,
            maxPercent: gr.maxPercent,
            grade: gr.grade,
            gradePoint: gr.gradePoint,
            description: gr.description,
          })),
        };
      }),
    { maxQueries: 10, label: "Exam Manage Data" },
  );
}

export async function getExamScheduleDataForActor(examIdParam?: string) {
  const { schoolId } = await resolveActorAndSchoolId();

  return await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const activeYear = await tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, schoolId),
            eq(academicYears.isActive, true),
          ),
        });

        if (!activeYear) {
          return {
            examsList: [],
            selectedExamId: "",
            classList: [],
            subjectList: [],
            componentsList: [],
            schedulesList: [],
            distributionsList: [],
          };
        }

        const examsList = await tx.query.exams.findMany({
          where: and(
            eq(exams.schoolId, schoolId),
            eq(exams.academicYearId, activeYear.id),
            isNull(exams.deletedAt),
          ),
          orderBy: [desc(exams.startDate)],
        });

        const selectedExamId =
          examIdParam && examsList.some((e) => e.id === examIdParam)
            ? examIdParam
            : examsList[0]?.id || "";

        const [
          classList,
          subjectList,
          componentsList,
          schedulesList,
          distributionsList,
        ] = await Promise.all([
          tx.query.classes.findMany({
            where: and(eq(classes.schoolId, schoolId), eq(classes.isActive, true)),
            orderBy: [asc(classes.sortOrder)],
          }),
          tx.query.subjects.findMany({
            where: and(eq(subjects.schoolId, schoolId), eq(subjects.isActive, true)),
            orderBy: [asc(subjects.name)],
          }),
          selectedExamId
            ? tx.query.examComponents.findMany({
                where: and(
                  eq(examComponents.schoolId, schoolId),
                  eq(examComponents.examId, selectedExamId),
                ),
                orderBy: [asc(examComponents.sortOrder)],
              })
            : Promise.resolve([]),
          selectedExamId
            ? tx.query.examSchedules.findMany({
                where: and(
                  eq(examSchedules.schoolId, schoolId),
                  eq(examSchedules.examId, selectedExamId),
                ),
                with: {
                  class: true,
                  subject: true,
                },
                orderBy: [asc(examSchedules.examDate), asc(examSchedules.startTime)],
              })
            : Promise.resolve([]),
          selectedExamId
            ? tx.query.examMarkDistributions.findMany({
                where: and(
                  eq(examMarkDistributions.schoolId, schoolId),
                  eq(examMarkDistributions.examId, selectedExamId),
                ),
              })
            : Promise.resolve([]),
        ]);

        return {
          examsList: examsList.map((e) => ({ id: e.id, name: e.name })),
          selectedExamId,
          classList: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
          subjectList: subjectList.map((s) => ({
            id: s.id,
            name: s.name,
            code: s.code,
          })),
          componentsList: componentsList.map((c) => ({
            id: c.id,
            displayName: c.displayName,
          })),
          schedulesList: schedulesList.map((s) => ({
            id: s.id,
            classId: s.classId,
            subjectId: s.subjectId,
            examDate: s.examDate,
            startTime: s.startTime,
            durationMinutes: s.durationMinutes,
            maxMarks: s.maxMarks,
            passingMarks: s.passingMarks,
            roomNumber: s.roomNumber,
            datesheetPublishedAt: s.datesheetPublishedAt
              ? s.datesheetPublishedAt.toISOString()
              : null,
            class: s.class ? { displayName: s.class.displayName } : null,
            subject: s.subject
              ? { name: s.subject.name, code: s.subject.code }
              : null,
          })),
          distributionsList: distributionsList.map((d) => ({
            id: d.id,
            classId: d.classId,
            subjectId: d.subjectId,
            componentId: d.componentId,
            maxMarks: d.maxMarks,
            passingMarks: d.passingMarks,
          })),
        };
      }),
    { maxQueries: 10, label: "Exam Schedules Data" },
  );
}

export async function getPrintableDatesheetDataForActor(examId: string) {
  const { ctx, schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ]);
  const verification = await verifyExamOwnership(
    schoolId,
    examId,
    ctx,
    "printableDatesheet",
  );
  if (!verification.success) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: verification.message || "Forbidden",
    });
  }

  return await withTenant(schoolId, async (tx) => {
    const [exam, schoolRow, scheduleRows, classRows, subjectRows] =
      await Promise.all([
        tx.query.exams.findFirst({
          where: and(eq(exams.id, examId), eq(exams.schoolId, schoolId)),
        }),
        tx.query.schools.findFirst({
          where: eq(schools.id, schoolId),
          columns: { name: true, udiseCode: true },
        }),
        tx.query.examSchedules.findMany({
          where: and(
            eq(examSchedules.schoolId, schoolId),
            eq(examSchedules.examId, examId),
          ),
          orderBy: [asc(examSchedules.examDate), asc(examSchedules.startTime)],
        }),
        tx.query.classes.findMany({
          where: eq(classes.schoolId, schoolId),
          orderBy: [asc(classes.sortOrder)],
          columns: { id: true, displayName: true },
        }),
        tx.query.subjects.findMany({
          where: eq(subjects.schoolId, schoolId),
          columns: { id: true, name: true, code: true },
        }),
      ]);

    if (!exam) return null;
    const subjMap = new Map(subjectRows.map((s) => [s.id, s]));
    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));

    return {
      exam: {
        id: exam.id,
        name: exam.name,
        examSeriesType: exam.examSeriesType,
        approvalStatus: exam.approvalStatus,
      },
      schoolName: schoolRow?.name || "School",
      udiseCode: schoolRow?.udiseCode?.trim() || "UNKNOWN",
      classes: classRows,
      schedules: scheduleRows.map((s) => ({
        id: s.id,
        classId: s.classId,
        className: classMap.get(s.classId) || "Class",
        examDate: s.examDate,
        startTime: String(s.startTime).slice(0, 5),
        durationMinutes: s.durationMinutes,
        subjectCode: subjMap.get(s.subjectId)?.code || "SUBJ",
        subjectName: subjMap.get(s.subjectId)?.name || "Subject",
        roomNumber: s.roomNumber || "Assigned",
      })),
    };
  });
}

export async function getExamIdScheduleDataForActor(examId: string) {
  const { ctx, schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ]);

  const verification = await verifyExamOwnership(
    schoolId,
    examId,
    ctx,
    "examScheduleGeneratorPage",
  );
  if (!verification.success) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: verification.message || "Forbidden",
    });
  }

  return await withTenant(schoolId, async (tx) => {
    const [exam, proposalRows, classRows, subjRows] = await Promise.all([
      tx.query.exams.findFirst({
        where: and(eq(exams.id, examId), eq(exams.schoolId, schoolId)),
      }),
      tx.query.examScheduleProposals.findMany({
        where: and(
          eq(examScheduleProposals.schoolId, schoolId),
          eq(examScheduleProposals.examId, examId),
        ),
        orderBy: [asc(examScheduleProposals.proposedDate)],
      }),
      tx.query.classes.findMany({
        where: eq(classes.schoolId, schoolId),
        columns: { id: true, displayName: true },
      }),
      tx.query.subjects.findMany({
        where: eq(subjects.schoolId, schoolId),
        columns: { id: true, name: true, code: true },
      }),
    ]);

    if (!exam) return null;
    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
    const subjMap = new Map(subjRows.map((s) => [s.id, s]));

    return {
      exam: {
        id: exam.id,
        name: exam.name,
        examSeriesType: exam.examSeriesType,
        approvalStatus: exam.approvalStatus,
        rejectionReason: exam.rejectionReason ?? null,
        approvalSnapshot:
          exam.approvalSnapshot && typeof exam.approvalSnapshot === "object"
            ? (exam.approvalSnapshot as Record<string, any>)
            : null,
      },
      proposals: proposalRows.map((p) => ({
        id: p.id,
        classId: p.classId,
        className: classMap.get(p.classId) || "Class",
        subjectId: p.subjectId,
        subjectCode: subjMap.get(p.subjectId)?.code || "SUBJ",
        subjectName: subjMap.get(p.subjectId)?.name || "Subject",
        proposedDate: p.proposedDate,
        proposedStartTime: String(p.proposedStartTime).slice(0, 5),
        durationMinutes: p.durationMinutes,
        status: p.status,
      })),
    };
  });
}

export async function getExamSeatingPageDataForActor(
  examId: string,
  scheduleIdParam?: string,
) {
  const { ctx, schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ]);
  requireExamPermission(ctx, "exam.seating.view");

  const examData = await withTenant(schoolId, async (tx) => {
    const exam = await tx.query.exams.findFirst({
      where: and(
        eq(exams.id, examId),
        eq(exams.schoolId, schoolId),
        isNull(exams.deletedAt),
      ),
    });
    if (!exam) return null;

    const [schedules, currentAllocs, cwsnSeats, staffUsers] = await Promise.all([
      tx.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.examId, exam.id),
          eq(examSchedules.schoolId, schoolId),
        ),
        with: { subject: true, class: true },
        orderBy: [asc(examSchedules.examDate), asc(examSchedules.startTime)],
      }),
      tx.query.examRoomAllocations.findMany({
        where: and(
          eq(examRoomAllocations.schoolId, schoolId),
          eq(examRoomAllocations.examId, exam.id),
          eq(examRoomAllocations.isCurrent, true),
        ),
      }),
      tx.query.examSeatings.findMany({
        where: and(
          eq(examSeatings.schoolId, schoolId),
          eq(examSeatings.examId, exam.id),
          eq(examSeatings.isCurrent, true),
          eq(examSeatings.requiresGroundFloor, true),
        ),
        columns: { scheduleId: true },
      }),
      tx.query.users.findMany({
        where: and(eq(users.schoolId, schoolId), eq(users.isActive, true)),
        columns: { id: true, email: true },
        orderBy: [asc(users.email)],
        limit: 200,
      }),
    ]);

    return { exam, schedules, currentAllocs, cwsnSeats, staffUsers };
  });

  if (!examData) return null;

  const allocsBySchedule = new Map<string, typeof examData.currentAllocs>();
  for (const a of examData.currentAllocs) {
    const list = allocsBySchedule.get(a.scheduleId) ?? [];
    list.push(a);
    allocsBySchedule.set(a.scheduleId, list);
  }

  const cwsnBySchedule = new Map<string, number>();
  for (const cs of examData.cwsnSeats) {
    cwsnBySchedule.set(cs.scheduleId, (cwsnBySchedule.get(cs.scheduleId) ?? 0) + 1);
  }

  const scheduleItems = examData.schedules.map((s) => {
    const allocs = allocsBySchedule.get(s.id) ?? [];
    const currentStatus =
      allocs.length === 0
        ? ("NONE" as const)
        : allocs.some((a) => a.status === "PUBLISHED")
          ? ("PUBLISHED" as const)
          : ("DRAFT" as const);
    return {
      id: s.id,
      examDate: s.examDate,
      startTime: s.startTime,
      durationMinutes: s.durationMinutes,
      subjectName: s.subject?.name || "Subject",
      classId: s.classId,
      className: s.class?.displayName || "Class",
      currentStatus,
      currentVersion: allocs[0]?.version ?? 0,
      allocatedSeatsCount: allocs.reduce((sum, a) => sum + a.seatsAllocated, 0),
      allocatedRoomsCount: allocs.length,
      cwsnAccommodatedCount: cwsnBySchedule.get(s.id) ?? 0,
    };
  });

  const selectedScheduleId =
    (scheduleIdParam &&
      scheduleItems.some((s) => s.id === scheduleIdParam) &&
      scheduleIdParam) ||
    scheduleItems[0]?.id ||
    null;

  const initialProposal = selectedScheduleId
    ? await proposeAllocation({
        schoolId,
        examId: examData.exam.id,
        scheduleId: selectedScheduleId,
      })
    : null;

  return {
    examId: examData.exam.id,
    examName: examData.exam.name,
    schedules: scheduleItems,
    selectedScheduleId,
    initialProposal,
    invigilatorOptions: examData.staffUsers.map((u) => ({
      userId: u.id,
      label: u.email,
    })),
  };
}

export async function getSeatingGridPageDataForActor(
  scheduleId: string,
  mode: "INVIGILATOR" | "NOTICE_BOARD",
) {
  const { ctx, schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ]);
  requireExamPermission(ctx, "exam.seating.view");

  const schedCheck = await verifyScheduleOwnership(
    schoolId,
    scheduleId,
    ctx,
    "PrintableSeatingGridPage",
  );
  if (!schedCheck.success) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Seating schedule not found in this school.",
    });
  }

  return await getSeatingGrid({
    schoolId,
    scheduleId,
    mode,
  });
}

export async function getAdmitCardsPageDataForActor(examIdParam?: string) {
  const { ctx, schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
    "ACCOUNTANT",
  ]);

  const data = await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const activeYear = await tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, schoolId),
            eq(academicYears.isActive, true),
          ),
        });

        if (!activeYear) {
          return {
            examsList: [],
            selectedExamId: "",
            isBoardExam: false,
            classList: [],
            settings: null,
            studentsList: [],
            jobsList: [],
          };
        }

        const examsList = await tx.query.exams.findMany({
          where: and(
            eq(exams.schoolId, schoolId),
            eq(exams.academicYearId, activeYear.id),
            isNull(exams.deletedAt),
          ),
          orderBy: [desc(exams.startDate)],
        });

        const selectedExamId =
          examIdParam && examsList.some((e) => e.id === examIdParam)
            ? examIdParam
            : examsList[0]?.id || "";

        const classList = await tx.query.classes.findMany({
          where: eq(classes.schoolId, schoolId),
          orderBy: [asc(classes.displayName)],
        });

        if (!selectedExamId) {
          return {
            examsList: examsList.map((e) => ({
              id: e.id,
              name: e.name,
              isBoardExam: e.isBoardExam,
            })),
            selectedExamId: "",
            isBoardExam: false,
            classList: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
            settings: null,
            studentsList: [],
            jobsList: [],
          };
        }

        const selectedExamObj = examsList.find((e) => e.id === selectedExamId);

        const [
          settingsRecord,
          holdsRecords,
          rawStudents,
          rawInvoices,
          jobsRecords,
        ] = await Promise.all([
          tx.query.examAdmitCardSettings.findFirst({
            where: and(
              eq(examAdmitCardSettings.schoolId, schoolId),
              eq(examAdmitCardSettings.examId, selectedExamId),
            ),
          }),
          tx.query.examAdmitCardHolds.findMany({
            where: and(
              eq(examAdmitCardHolds.schoolId, schoolId),
              eq(examAdmitCardHolds.examId, selectedExamId),
            ),
          }),
          tx.query.students.findMany({
            where: and(eq(students.schoolId, schoolId), eq(students.isActive, true)),
            orderBy: [asc(students.rollNumber)],
          }),
          tx.query.feeInvoices.findMany({
            where: and(
              eq(feeInvoices.schoolId, schoolId),
              isNull(feeInvoices.deletedAt),
            ),
            columns: { studentId: true, balanceAmount: true },
          }),
          tx.query.hallTicketJobs.findMany({
            where: and(
              eq(hallTicketJobs.schoolId, schoolId),
              eq(hallTicketJobs.examId, selectedExamId),
            ),
            orderBy: [desc(hallTicketJobs.createdAt)],
            limit: 15,
          }),
        ]);

        const studentDueMap = new Map<string, number>();
        for (const inv of rawInvoices) {
          const bal = parseFloat(inv.balanceAmount || "0");
          if (bal > 0) {
            studentDueMap.set(
              inv.studentId,
              (studentDueMap.get(inv.studentId) || 0) + bal,
            );
          }
        }

        const holdsMap = new Map<string, string[]>();
        const holdDetailsMap = new Map<string, typeof holdsRecords>();
        for (const h of holdsRecords) {
          const dets = holdDetailsMap.get(h.studentId) ?? [];
          dets.push(h);
          holdDetailsMap.set(h.studentId, dets);
          if (!h.releasedAt) {
            const reasons = holdsMap.get(h.studentId) ?? [];
            reasons.push(`[${h.holdCategory}] ${h.reason}`);
            holdsMap.set(h.studentId, reasons);
          }
        }

        const classMap = new Map<string, string>(
          classList.map((c) => [c.id, c.displayName]),
        );

        const formattedSettings = settingsRecord
          ? {
              ...(settingsRecord.id ? { id: settingsRecord.id } : {}),
              isReleased: settingsRecord.isReleased,
              availableFrom: settingsRecord.availableFrom
                ? settingsRecord.availableFrom.toISOString()
                : null,
              availableUntil: settingsRecord.availableUntil
                ? settingsRecord.availableUntil.toISOString()
                : null,
              instructions: settingsRecord.instructions,
              examCentre: settingsRecord.examCentre,
              reportingTime: settingsRecord.reportingTime,
              feeLockMode: settingsRecord.feeLockMode as "OFF" | "SOFT" | "HARD",
              feeLockThresholdAmount: settingsRecord.feeLockThresholdAmount || "0",
              attendanceLockMode: settingsRecord.attendanceLockMode as
                | "OFF"
                | "SOFT"
                | "HARD",
              minAttendancePct: settingsRecord.minAttendancePct || "75.00",
              excludeHeldFromSeating: settingsRecord.excludeHeldFromSeating,
            }
          : null;

        const studentsList = rawStudents.map((st) => {
          const fullName = `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim() || "Student";
          const activeReasons = holdsMap.get(st.id) ?? [];
          const isHeld = activeReasons.length > 0;
          return {
            id: st.id,
            rollNumber: st.rollNumber,
            admissionNumber: st.admissionNumber,
            name: fullName,
            classId: st.currentClassId,
            className: st.currentClassId
              ? classMap.get(st.currentClassId) || "Unassigned"
              : "Unassigned",
            dueAmount: studentDueMap.get(st.id) || 0,
            isHeld,
            holdReason: isHeld ? activeReasons.join("; ") : null,
            holds: (holdDetailsMap.get(st.id) ?? []).map((h) => ({
              id: h.id,
              holdCategory: h.holdCategory,
              reason: h.reason,
              attendancePercentage: h.attendancePercentage ?? null,
              condonationStatus: h.condonationStatus,
              condonationRef: h.condonationRef ?? null,
              releasedAt: h.releasedAt ? h.releasedAt.toISOString() : null,
            })),
          };
        });

        return {
          examsList: examsList.map((e) => ({
            id: e.id,
            name: e.name,
            isBoardExam: e.isBoardExam,
          })),
          selectedExamId,
          isBoardExam: Boolean(selectedExamObj?.isBoardExam),
          classList: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
          settings: formattedSettings,
          studentsList,
          jobsList: jobsRecords.map((j) => ({
            id: j.id,
            classId: j.classId,
            status: j.status,
            totalStudents: j.totalStudents,
            processedCount: j.processedCount,
            failedCount: j.failedCount,
            zipS3Key: j.zipS3Key ?? null,
            errorLog: j.errorLog,
            createdAt: j.createdAt.toISOString(),
          })),
        };
      }),
    { maxQueries: 10, label: "Exams Admit Cards Data" },
  );

  return {
    ...data,
    isPrincipalOrSuperAdmin: canCondoneExamAttendance(ctx.role),
  };
}

export async function getMarksAdminPageDataForActor(params: {
  examId?: string | undefined;
  classId?: string | undefined;
  subjectId?: string | undefined;
}) {
  const { schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);

  return await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const activeYear = await tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, schoolId),
            eq(academicYears.isActive, true),
          ),
        });

        if (!activeYear) {
          return {
            examsList: [],
            selectedExamId: "",
            classList: [],
            selectedClassId: "",
            subjectsList: [],
            selectedSubjectId: "",
            lockInfo: { isLocked: false, lockedByName: null, lockedAt: null },
            components: [],
            defaultMaxMarks: 100,
            defaultPassingMarks: 33,
            students: [],
          };
        }

        const examsList = await tx.query.exams.findMany({
          where: and(
            eq(exams.schoolId, schoolId),
            eq(exams.academicYearId, activeYear.id),
            isNull(exams.deletedAt),
          ),
          orderBy: [desc(exams.startDate)],
        });

        const selectedExamId =
          params.examId && examsList.some((e) => e.id === params.examId)
            ? params.examId
            : examsList[0]?.id || "";

        const classList = await tx.query.classes.findMany({
          where: eq(classes.schoolId, schoolId),
          orderBy: [asc(classes.displayName)],
        });

        const selectedClassId =
          params.classId && classList.some((c) => c.id === params.classId)
            ? params.classId
            : classList[0]?.id || "";

        let subjectsList: Array<{ id: string; name: string; code: string }> = [];
        if (selectedClassId) {
          const classSubs = await tx.query.classSubjects.findMany({
            where: and(
              eq(classSubjects.schoolId, schoolId),
              eq(classSubjects.classId, selectedClassId),
            ),
            with: { subject: true },
          });
          subjectsList = classSubs
            .filter((cs) => cs.subject)
            .map((cs) => ({
              id: cs.subject!.id,
              name: cs.subject!.name,
              code: cs.subject!.code,
            }));
        }

        if (subjectsList.length === 0) {
          const allSubs = await tx.query.subjects.findMany({
            where: eq(subjects.schoolId, schoolId),
            orderBy: [asc(subjects.name)],
          });
          subjectsList = allSubs.map((s) => ({
            id: s.id,
            name: s.name,
            code: s.code,
          }));
        }

        const selectedSubjectId =
          params.subjectId && subjectsList.some((s) => s.id === params.subjectId)
            ? params.subjectId
            : subjectsList[0]?.id || "";

        if (!selectedExamId || !selectedClassId || !selectedSubjectId) {
          return {
            examsList: examsList.map((e) => ({ id: e.id, name: e.name })),
            selectedExamId,
            classList: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
            selectedClassId,
            subjectsList,
            selectedSubjectId,
            lockInfo: { isLocked: false, lockedByName: null, lockedAt: null },
            components: [],
            defaultMaxMarks: 100,
            defaultPassingMarks: 33,
            students: [],
          };
        }

        const [scheduleRecord, distributions, lockRecord, rawStudents] =
          await Promise.all([
            tx.query.examSchedules.findFirst({
              where: and(
                eq(examSchedules.schoolId, schoolId),
                eq(examSchedules.examId, selectedExamId),
                eq(examSchedules.classId, selectedClassId),
                eq(examSchedules.subjectId, selectedSubjectId),
              ),
            }),
            tx.query.examMarkDistributions.findMany({
              where: and(
                eq(examMarkDistributions.schoolId, schoolId),
                eq(examMarkDistributions.examId, selectedExamId),
                eq(examMarkDistributions.classId, selectedClassId),
                eq(examMarkDistributions.subjectId, selectedSubjectId),
              ),
              with: { component: true },
            }),
            tx.query.examMarksLocks.findFirst({
              where: and(
                eq(examMarksLocks.schoolId, schoolId),
                eq(examMarksLocks.examId, selectedExamId),
                eq(examMarksLocks.classId, selectedClassId),
                eq(examMarksLocks.subjectId, selectedSubjectId),
              ),
              with: { lockedBy: true },
            }),
            tx.query.students.findMany({
              where: and(
                eq(students.schoolId, schoolId),
                eq(students.currentClassId, selectedClassId),
                eq(students.isActive, true),
              ),
              orderBy: [asc(students.rollNumber), asc(students.admissionNumber)],
            }),
          ]);

        const defaultMaxMarks = scheduleRecord?.maxMarks
          ? parseFloat(scheduleRecord.maxMarks)
          : 100;
        const defaultPassingMarks = scheduleRecord?.passingMarks
          ? parseFloat(scheduleRecord.passingMarks)
          : 33;

        const components = distributions
          .filter((d) => d.component !== null && d.component !== undefined)
          .map((d) => ({
            id: d.component!.id,
            name: d.component!.displayName,
            maxMarks: parseFloat(d.maxMarks),
            passingMarks: parseFloat(d.passingMarks),
          }));

        const lockInfo = {
          isLocked: lockRecord?.status === "LOCKED",
          lockedByName: lockRecord?.lockedBy?.email || null,
          lockedAt: lockRecord?.lockedAt ? lockRecord.lockedAt.toISOString() : null,
        };

        const selectedExamObj = examsList.find((e) => e.id === selectedExamId);
        const targetExamDateIso =
          scheduleRecord?.examDate ??
          normalizeEffectiveDateOnly(selectedExamObj?.startDate);
        const effectiveRawStudents = rawStudents.filter((st) =>
          isStudentEffectiveOnDate(st.effectiveFromDate, targetExamDateIso),
        );
        const studentIds = effectiveRawStudents.map((s) => s.id);
        const existingEntries =
          studentIds.length > 0
            ? await tx.query.markEntries.findMany({
                where: and(
                  eq(markEntries.schoolId, schoolId),
                  eq(markEntries.examId, selectedExamId),
                  eq(markEntries.subjectId, selectedSubjectId),
                  inArray(markEntries.studentId, studentIds),
                ),
              })
            : [];

        const marksLookup = new Map<
          string,
          {
            marks: Record<string, string>;
            isAbsent: boolean;
            isMedicalExempt: boolean;
            remarks: string;
          }
        >();

        for (const entry of existingEntries) {
          const current = marksLookup.get(entry.studentId) || {
            marks: {},
            isAbsent: false,
            isMedicalExempt: false,
            remarks: "",
          };
          const key = entry.componentId || "_total";
          if (entry.marksObtained !== null && entry.marksObtained !== undefined) {
            current.marks[key] = entry.marksObtained;
          }
          if (entry.isAbsent) current.isAbsent = true;
          if (entry.isMedicalExempt) current.isMedicalExempt = true;
          if (entry.remarks) current.remarks = entry.remarks;
          marksLookup.set(entry.studentId, current);
        }

        return {
          examsList: examsList.map((e) => ({ id: e.id, name: e.name })),
          selectedExamId,
          classList: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
          selectedClassId,
          subjectsList,
          selectedSubjectId,
          lockInfo,
          components,
          defaultMaxMarks,
          defaultPassingMarks,
          students: effectiveRawStudents.map((st) => {
            const entryData = marksLookup.get(st.id) || {
              marks: {},
              isAbsent: false,
              isMedicalExempt: false,
              remarks: "",
            };
            return {
              id: st.id,
              rollNumber: st.rollNumber,
              admissionNumber: st.admissionNumber,
              name: `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim() || "Student",
              marks: entryData.marks,
              isAbsent: entryData.isAbsent,
              isMedicalExempt: entryData.isMedicalExempt,
              remarks: entryData.remarks,
            };
          }),
        };
      }),
    { maxQueries: 10, label: "Exams Marks Admin Data" },
  );
}

export async function getReportCardsAdminPageDataForActor(params: {
  setupId?: string | undefined;
  classId?: string | undefined;
}) {
  const { schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);

  return await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const [setupsList, classList] = await Promise.all([
          tx.query.reportCardSetups.findMany({
            where: eq(reportCardSetups.schoolId, schoolId),
            orderBy: [desc(reportCardSetups.createdAt)],
          }),
          tx.query.classes.findMany({
            where: eq(classes.schoolId, schoolId),
            orderBy: [asc(classes.displayName)],
          }),
        ]);

        const selectedSetupId =
          params.setupId && setupsList.some((s) => s.id === params.setupId)
            ? params.setupId
            : setupsList[0]?.id || "";

        const selectedClassId =
          params.classId && classList.some((c) => c.id === params.classId)
            ? params.classId
            : classList[0]?.id || "";

        if (!selectedSetupId || !selectedClassId) {
          return {
            setups: setupsList.map((s) => ({ id: s.id, name: s.name })),
            selectedSetupId,
            classes: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
            selectedClassId,
            snapshots: [],
            settings: null,
          };
        }

        const [rawSnapshots, holdsList, settingsRecord, rawStudents] =
          await Promise.all([
            tx.query.resultSnapshots.findMany({
              where: and(
                eq(resultSnapshots.schoolId, schoolId),
                eq(resultSnapshots.setupId, selectedSetupId),
                eq(resultSnapshots.isCurrent, true),
              ),
              orderBy: [desc(resultSnapshots.version)],
            }),
            tx.query.resultHolds.findMany({
              where: and(
                eq(resultHolds.schoolId, schoolId),
                eq(resultHolds.setupId, selectedSetupId),
              ),
            }),
            tx.query.resultSettings.findFirst({
              where: and(
                eq(resultSettings.schoolId, schoolId),
                eq(resultSettings.setupId, selectedSetupId),
              ),
            }),
            tx.query.students.findMany({
              where: and(
                eq(students.schoolId, schoolId),
                eq(students.currentClassId, selectedClassId),
                eq(students.isActive, true),
              ),
            }),
          ]);

        const holdsMap = new Map(holdsList.map((h) => [h.studentId, h.reason]));
        const studentsMap = new Map(rawStudents.map((s) => [s.id, s]));

        const snapshots = rawSnapshots
          .filter((snap) => studentsMap.has(snap.studentId))
          .map((snap) => {
            const st = studentsMap.get(snap.studentId);
            const fullName = st
              ? `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim() ||
                "Student"
              : "Student";

            return {
              id: snap.id,
              studentId: snap.studentId,
              studentName: fullName,
              rollNumber: st?.rollNumber || null,
              admissionNumber: st?.admissionNumber || "",
              version: snap.version,
              isCurrent: snap.isCurrent,
              frozenAt: snap.frozenAt.toISOString(),
              payload: snap.payload,
              isHeld: holdsMap.has(snap.studentId),
              holdReason: holdsMap.get(snap.studentId) || null,
            };
          });

        const settings = settingsRecord
          ? {
              withholdAll: settingsRecord.withholdAll,
              releaseAt: settingsRecord.releaseAt
                ? settingsRecord.releaseAt.toISOString()
                : null,
              feeLockMode: settingsRecord.feeLockMode as "OFF" | "SOFT" | "HARD",
              feeLockThresholdAmount: settingsRecord.feeLockThresholdAmount || "0",
              publicLookupEnabled: settingsRecord.publicLookupEnabled,
              publicToppersEnabled: settingsRecord.publicToppersEnabled,
            }
          : null;

        return {
          setups: setupsList.map((s) => ({ id: s.id, name: s.name })),
          selectedSetupId,
          classes: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
          selectedClassId,
          snapshots,
          settings,
        };
      }),
    { maxQueries: 10, label: "Exams Report Cards Data" },
  );
}

export async function getResultSettingsPageDataForActor(setupIdParam?: string) {
  const { schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);

  return await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const setupsList = await tx.query.reportCardSetups.findMany({
          where: eq(reportCardSetups.schoolId, schoolId),
          orderBy: [desc(reportCardSetups.createdAt)],
        });

        const selectedSetupId =
          setupIdParam && setupsList.some((s) => s.id === setupIdParam)
            ? setupIdParam
            : setupsList[0]?.id || "";

        let settingsData = null;
        if (selectedSetupId) {
          const row = await tx.query.resultSettings.findFirst({
            where: and(
              eq(resultSettings.schoolId, schoolId),
              eq(resultSettings.setupId, selectedSetupId),
            ),
          });
          if (row) {
            settingsData = {
              setupId: row.setupId,
              withholdAll: row.withholdAll,
              releaseAt: row.releaseAt ? row.releaseAt.toISOString() : null,
              feeLockMode: row.feeLockMode as "OFF" | "SOFT" | "HARD",
              feeLockThresholdAmount: parseFloat(row.feeLockThresholdAmount || "0"),
              publicLookupEnabled: row.publicLookupEnabled,
              publicToppersEnabled: row.publicToppersEnabled,
            };
          }
        }

        return {
          setups: setupsList.map((s) => ({ id: s.id, name: s.name })),
          selectedSetupId,
          settings: settingsData,
        };
      }),
    { maxQueries: 6, label: "Exams Result Settings Data" },
  );
}

export async function getReportCardSetupsPageDataForActor() {
  const { schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);

  return await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const activeYear = await tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, schoolId),
            eq(academicYears.isActive, true),
          ),
        });

        if (!activeYear) {
          return {
            activeYear: { id: "", label: "No Active Year" },
            examsList: [],
            existingSetups: [],
          };
        }

        const [examsList, rawSetups] = await Promise.all([
          tx.query.exams.findMany({
            where: and(
              eq(exams.schoolId, schoolId),
              eq(exams.academicYearId, activeYear.id),
              isNull(exams.deletedAt),
            ),
            orderBy: [desc(exams.startDate)],
          }),
          tx.query.reportCardSetups.findMany({
            where: and(
              eq(reportCardSetups.schoolId, schoolId),
              eq(reportCardSetups.academicYearId, activeYear.id),
            ),
            orderBy: [desc(reportCardSetups.createdAt)],
          }),
        ]);

        return {
          activeYear: { id: activeYear.id, label: activeYear.label },
          examsList: examsList.map((e) => ({ id: e.id, name: e.name })),
          existingSetups: rawSetups.map((s) => ({
            id: s.id,
            name: s.name,
            examWeightages:
              (s.examWeightages as Array<{ examId: string; weightPercent: number }>) ||
              [],
            layout: s.layout,
            isActive: s.isActive,
            createdAt: s.createdAt.toISOString(),
          })),
        };
      }),
    { maxQueries: 6, label: "Exams Report Card Setups Data" },
  );
}

export async function getExamsAnalyticsPageDataForActor(params: {
  setupId?: string | undefined;
  classId?: string | undefined;
}) {
  const { schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);

  return await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const [setupsList, classList] = await Promise.all([
          tx.query.reportCardSetups.findMany({
            where: eq(reportCardSetups.schoolId, schoolId),
            orderBy: [desc(reportCardSetups.createdAt)],
          }),
          tx.query.classes.findMany({
            where: eq(classes.schoolId, schoolId),
            orderBy: [asc(classes.displayName)],
          }),
        ]);

        const selectedSetupId =
          params.setupId && setupsList.some((s) => s.id === params.setupId)
            ? params.setupId
            : setupsList[0]?.id || "";

        const selectedClassId =
          params.classId && classList.some((c) => c.id === params.classId)
            ? params.classId
            : classList[0]?.id || "";

        if (!selectedSetupId || !selectedClassId) {
          return {
            setups: setupsList.map((s) => ({ id: s.id, name: s.name })),
            selectedSetupId,
            classes: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
            selectedClassId,
            metrics: {
              totalAssessed: 0,
              passCount: 0,
              failCount: 0,
              passPercentage: 0,
              averagePercentage: 0,
              highestPercentage: 0,
              lowestPercentage: 0,
            },
            gradeDistribution: [],
            subjectAnalysis: [],
            toppers: [],
            remedialStudents: [],
          };
        }

        const [rawStudents, rawSnapshots] = await Promise.all([
          tx.query.students.findMany({
            where: and(
              eq(students.schoolId, schoolId),
              eq(students.currentClassId, selectedClassId),
              eq(students.isActive, true),
            ),
          }),
          tx.query.resultSnapshots.findMany({
            where: and(
              eq(resultSnapshots.schoolId, schoolId),
              eq(resultSnapshots.setupId, selectedSetupId),
              eq(resultSnapshots.isCurrent, true),
            ),
          }),
        ]);

        const studentsMap = new Map(rawStudents.map((s) => [s.id, s]));
        const snapshotsForClass = rawSnapshots.filter((snap) =>
          studentsMap.has(snap.studentId),
        );

        if (snapshotsForClass.length === 0) {
          return {
            setups: setupsList.map((s) => ({ id: s.id, name: s.name })),
            selectedSetupId,
            classes: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
            selectedClassId,
            metrics: {
              totalAssessed: 0,
              passCount: 0,
              failCount: 0,
              passPercentage: 0,
              averagePercentage: 0,
              highestPercentage: 0,
              lowestPercentage: 0,
            },
            gradeDistribution: [],
            subjectAnalysis: [],
            toppers: [],
            remedialStudents: [],
          };
        }

        let passCount = 0;
        let failCount = 0;
        let totalPctSum = 0;
        let highestPct = -Infinity;
        let lowestPct = Infinity;

        const gradeCounts = {
          A1: 0,
          A2: 0,
          B1: 0,
          B2: 0,
          C1: 0,
          C2: 0,
          D: 0,
          E: 0,
        };

        const subjectStatsMap = new Map<
          string,
          {
            name: string;
            totalObtained: number;
            totalMax: number;
            count: number;
            highestMarks: number;
            passedCount: number;
          }
        >();

        const topperCandidates: Array<{
          rank: number;
          studentName: string;
          admissionNumber: string;
          rollNumber: string | null;
          totalMarks: number;
          totalMax: number;
          percentage: number;
          overallGrade: string;
          division: string;
        }> = [];

        const remedialCandidates: Array<{
          studentName: string;
          admissionNumber: string;
          rollNumber: string | null;
          percentage: number;
          failedSubjects: Array<{
            subjectName: string;
            obtained: number;
            max: number;
          }>;
        }> = [];

        for (const snap of snapshotsForClass) {
          const st = studentsMap.get(snap.studentId)!;
          const studentName = `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim() || "Student";
          const payload = snap.payload as any;
          const summary = payload?.summary || {};
          const subArr = (payload?.subjects as any[]) || [];
          const pct = summary.percentage ?? 0;
          const isPassed = summary.resultStatus === "PASSED";

          if (isPassed) passCount++;
          else failCount++;

          totalPctSum += pct;
          if (pct > highestPct) highestPct = pct;
          if (pct < lowestPct) lowestPct = pct;

          const gr = summary.overallGrade as keyof typeof gradeCounts;
          if (gr && gradeCounts[gr] !== undefined) {
            gradeCounts[gr]++;
          } else {
            gradeCounts.E++;
          }

          const failedSubs: Array<{
            subjectName: string;
            obtained: number;
            max: number;
          }> = [];

          for (const sub of subArr) {
            const key = sub.subjectName || sub.subjectId;
            if (!subjectStatsMap.has(key)) {
              subjectStatsMap.set(key, {
                name: sub.subjectName,
                totalObtained: 0,
                totalMax: sub.totalMax || 100,
                count: 0,
                highestMarks: 0,
                passedCount: 0,
              });
            }
            const sStat = subjectStatsMap.get(key)!;
            sStat.totalObtained += sub.totalObtained || 0;
            sStat.count++;
            if ((sub.totalObtained || 0) > sStat.highestMarks) {
              sStat.highestMarks = sub.totalObtained || 0;
            }
            if (sub.isPassed) {
              sStat.passedCount++;
            } else {
              failedSubs.push({
                subjectName: sub.subjectName,
                obtained: sub.totalObtained || 0,
                max: sub.totalMax || 100,
              });
            }
          }

          if (isPassed) {
            topperCandidates.push({
              rank: summary.rank || 1,
              studentName,
              admissionNumber: st.admissionNumber,
              rollNumber: st.rollNumber,
              totalMarks: summary.totalMarks || 0,
              totalMax: summary.totalMax || 0,
              percentage: pct,
              overallGrade: summary.overallGrade || "—",
              division: summary.division || "—",
            });
          }

          if (!isPassed || failedSubs.length > 0) {
            remedialCandidates.push({
              studentName,
              admissionNumber: st.admissionNumber,
              rollNumber: st.rollNumber,
              percentage: pct,
              failedSubjects: failedSubs,
            });
          }
        }

        const totalAssessed = snapshotsForClass.length;
        const gradeColorMap: Record<string, string> = {
          A1: "bg-emerald-500",
          A2: "bg-teal-500",
          B1: "bg-blue-500",
          B2: "bg-indigo-500",
          C1: "bg-amber-500",
          C2: "bg-orange-500",
          D: "bg-rose-400",
          E: "bg-rose-600",
        };

        topperCandidates.sort((a, b) => a.rank - b.rank);
        remedialCandidates.sort((a, b) => a.percentage - b.percentage);

        return {
          setups: setupsList.map((s) => ({ id: s.id, name: s.name })),
          selectedSetupId,
          classes: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
          selectedClassId,
          metrics: {
            totalAssessed,
            passCount,
            failCount,
            passPercentage:
              totalAssessed > 0
                ? Number(((passCount / totalAssessed) * 100).toFixed(1))
                : 0,
            averagePercentage:
              totalAssessed > 0
                ? Number((totalPctSum / totalAssessed).toFixed(1))
                : 0,
            highestPercentage: highestPct === -Infinity ? 0 : highestPct,
            lowestPercentage: lowestPct === Infinity ? 0 : lowestPct,
          },
          gradeDistribution: Object.entries(gradeCounts).map(([grade, count]) => ({
            grade,
            count,
            percentage:
              totalAssessed > 0
                ? Number(((count / totalAssessed) * 100).toFixed(1))
                : 0,
            color: gradeColorMap[grade] || "bg-muted/300",
          })),
          subjectAnalysis: Array.from(subjectStatsMap.values()).map((s) => ({
            subjectName: s.name,
            averageMarks:
              s.count > 0 ? Number((s.totalObtained / s.count).toFixed(1)) : 0,
            maxMarks: s.totalMax,
            averagePercent:
              s.count > 0 && s.totalMax > 0
                ? Number(
                    ((s.totalObtained / s.count / s.totalMax) * 100).toFixed(1),
                  )
                : 0,
            highestMarks: s.highestMarks,
            passRate:
              s.count > 0
                ? Number(((s.passedCount / s.count) * 100).toFixed(1))
                : 0,
          })),
          toppers: topperCandidates.slice(0, 5),
          remedialStudents: remedialCandidates,
        };
      }),
    { maxQueries: 8, label: "Exams Analytics Data" },
  );
}

export async function getStudentEnrollmentsPageDataForActor() {
  const { ctx, schoolId } = await resolveActorAndSchoolId();
  const canManage = hasExamPermission(ctx.role, "exam.enrollments.manage");

  const res = await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const [classList, sectionList] = await Promise.all([
          tx.query.classes.findMany({
            where: and(eq(classes.schoolId, schoolId), eq(classes.isActive, true)),
            orderBy: [asc(classes.sortOrder)],
          }),
          tx.query.sections.findMany({
            where: and(eq(sections.schoolId, schoolId), eq(sections.isActive, true)),
            orderBy: [asc(sections.name)],
          }),
        ]);

        return {
          classes: classList.map((c) => ({ id: c.id, gradeLevel: c.gradeLevel })),
          sections: sectionList.map((s) => ({
            id: s.id,
            classId: s.classId,
            name: s.name,
          })),
        };
      }),
    { maxQueries: 5, label: "Exams Enrollments Data" },
  );

  return { ...res, canManage };
}

export async function getExamsUsagePageDataForActor() {
  const { ctx, schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  if (!hasExamPermission(ctx.role, "exam.usage.view")) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Unauthorized usage analytics access.",
    });
  }

  return await assertQueryBudget(
    () =>
      withTenant(schoolId, async (tx) => {
        const [eventsList, schoolRow] = await Promise.all([
          tx.query.usageEvents.findMany({
            where: eq(usageEvents.schoolId, schoolId),
            orderBy: [desc(usageEvents.createdAt)],
            limit: 1000,
          }),
          tx.query.schools.findFirst({
            where: eq(schools.id, schoolId),
            columns: { name: true },
          }),
        ]);

        return {
          events: eventsList.map((e) => ({
            id: e.id,
            screen: e.screen,
            elementId: e.elementId,
            elementLabel: e.elementLabel,
            action: e.action,
            role: e.role,
            createdAt: e.createdAt.toISOString(),
          })),
          schoolName: schoolRow?.name || "School Instance",
        };
      }),
    { maxQueries: 3, label: "Exams Usage Telemetry" },
  );
}

export async function getLocRegistrationPageDataForActor() {
  const { schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ]);

  return await withTenant(schoolId, async (tx) => {
    const [years, classRows, regs, stuRows] = await Promise.all([
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, schoolId),
        orderBy: [desc(academicYears.startDate)],
        columns: { id: true, label: true, isActive: true },
      }),
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, schoolId), eq(classes.isActive, true)),
        orderBy: [asc(classes.sortOrder)],
        columns: { id: true, displayName: true },
      }),
      tx.query.boardRegistrations.findMany({
        where: eq(boardRegistrations.schoolId, schoolId),
        orderBy: [desc(boardRegistrations.updatedAt)],
      }),
      tx.query.students.findMany({
        where: eq(students.schoolId, schoolId),
        columns: {
          id: true,
          admissionNumber: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
        },
      }),
    ]);

    const stuMap = new Map(
      stuRows.map((s) => [
        s.id,
        {
          admissionNumber: s.admissionNumber,
          name:
            `${safeDecrypt(s.firstNameEncrypted)} ${safeDecrypt(s.lastNameEncrypted)}`.trim() ||
            "Student",
        },
      ]),
    );

    return {
      academicYears: years,
      classes: classRows,
      registrations: regs.map((r) => {
        const st = stuMap.get(r.studentId);
        return {
          id: r.id,
          studentName: st?.name || "Student",
          admissionNumber: st?.admissionNumber || "—",
          board: r.board,
          registrationType: r.registrationType,
          status: r.status,
          penNumberSnapshot: r.penNumberSnapshot,
          apaarReportingStatus: r.apaarReportingStatus,
          attendancePercentage: r.attendancePercentage,
          attendanceGatePassed: r.attendanceGatePassed,
          boardRollNumber: r.boardRollNumber,
          feeVoucherId: r.feeVoucherId,
        };
      }),
    };
  });
}

export async function getBoardResultImportPageDataForActor() {
  const { ctx, schoolId } = await resolveActorAndSchoolId([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ]);

  const data = await withTenant(schoolId, async (tx) => {
    const [schoolRow, years, classRows, imports] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
        columns: { board: true },
      }),
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, schoolId),
        orderBy: [desc(academicYears.startDate)],
        columns: { id: true, label: true, isActive: true },
      }),
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, schoolId), eq(classes.isActive, true)),
        orderBy: [asc(classes.sortOrder)],
        columns: { id: true, displayName: true },
      }),
      tx.query.boardResultImports.findMany({
        where: eq(boardResultImports.schoolId, schoolId),
        orderBy: [desc(boardResultImports.createdAt)],
      }),
    ]);

    return {
      defaultBoard: (schoolRow?.board || "CBSE") as
        | "CBSE"
        | "ICSE"
        | "STATE_BOARD"
        | "IGCSE"
        | "IB",
      academicYears: years,
      classes: classRows,
      imports: imports.map((i) => ({
        id: i.id,
        importBatchId: i.importBatchId,
        fileName: i.fileName,
        status: i.status,
        rowCount: Array.isArray(i.parsedPayload) ? i.parsedPayload.length : 0,
      })),
    };
  });

  return {
    ...data,
    canCommit: ctx.role === "PRINCIPAL" || ctx.role === "SUPER_ADMIN",
  };
}
