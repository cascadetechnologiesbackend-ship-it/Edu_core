import { db, withTenant } from "@schoolmitra/database";
import {
  exams,
  examSchedules,
  examScheduleProposals,
  examClassScopes,
  examMarkDistributions,
  classSubjects,
  classes,
  subjects,
  rooms,
  students,
  notices,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database/schema";
import { and, eq, asc, desc, inArray, isNull, lte, sql } from "drizzle-orm";
import {
  checkScheduleConflicts,
  getAvailableInvigilators,
  timeStringToMinutes,
  intervalsOverlap,
} from "@/lib/timetableClashEngine";
import { evaluateHallTicketEligibilityBatch } from "@/lib/hallTicketEligibility";
import { notifyDatesheetPublished } from "@/lib/examNotifications";
import type { GenerateExamScheduleInput } from "@schoolmitra/validators";

const SUBMIT_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "EXAM_COORDINATOR",
  "PRINCIPAL",
]);
const PRINCIPAL_ROLES = new Set(["PRINCIPAL", "SUPER_ADMIN"]);
const LOCKED_APPROVAL_STATUSES = new Set([
  "SUBMITTED_FOR_APPROVAL",
  "APPROVED",
  "PUBLISHED",
]);

export interface BoardScheduleConstraints {
  noClashDates?: string[] | undefined;
  practicalWindow?:
    | {
        startDate: string;
        endDate: string;
        requirePracticalBeforeTheory: boolean;
      }
    | undefined;
}

export interface GeneratedProposalReportItem {
  classId: string;
  className: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  proposedDate: string;
  proposedStartTime: string;
  durationMinutes: number;
  effectiveDurationWithCwsnMinutes: number;
  assignedRoomId: string | null;
  assignedRoomCode: string | null;
  hasConflict: boolean;
  conflictNotes: string[];
  invigilatorAvailableCount: number;
  invigilatorRequiredCount: number;
  scribeSupervisorRequired: boolean;
}

function formatIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return formatIsoDate(d);
}

function enumerateExamDates(
  start: Date,
  end: Date,
  noClashDates: Set<string>,
): string[] {
  const startIso = formatIsoDate(start);
  const endIso = formatIsoDate(end);
  const dates: string[] = [];
  let cursor = startIso;
  let guard = 0;
  while (cursor <= endIso && guard < 90) {
    const dt = new Date(`${cursor}T12:00:00Z`);
    if (dt.getUTCDay() !== 0 && !noClashDates.has(cursor)) {
      dates.push(cursor);
    }
    cursor = addDaysIso(cursor, 1);
    guard++;
  }
  return dates;
}

function diffDays(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T12:00:00Z`).getTime();
  const b = new Date(`${dateB}T12:00:00Z`).getTime();
  return Math.round(Math.abs(a - b) / (24 * 60 * 60 * 1000));
}

export function computeEffectiveCwsnDurationMinutes(
  baseDurationMinutes: number,
  maxCompensatoryMinutesPerHour: number,
  turnaroundBufferMinutes: number,
): number {
  if (maxCompensatoryMinutesPerHour <= 0) {
    return baseDurationMinutes;
  }
  const extraMinutes = Math.ceil(
    (baseDurationMinutes / 60) * maxCompensatoryMinutesPerHour,
  );
  return baseDurationMinutes + extraMinutes + turnaroundBufferMinutes;
}

export async function generateExamSchedule(
  schoolId: string,
  input: GenerateExamScheduleInput,
  actor: { userId: string; email: string; role: string },
) {
  if (!SUBMIT_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Insufficient permissions to generate exam schedule.");
  }

  return withTenant(schoolId, async (tx) => {
    const exam = await tx.query.exams.findFirst({
      where: and(eq(exams.id, input.examId), eq(exams.schoolId, schoolId)),
    });
    if (!exam) {
      throw new Error("NOT_FOUND: Exam not found.");
    }
    if (exam.isLocked || LOCKED_APPROVAL_STATUSES.has(exam.approvalStatus)) {
      throw new Error(
        `CONFLICT: Cannot generate schedule while exam approvalStatus is ${exam.approvalStatus}.`,
      );
    }

    const noClashSet = new Set(input.boardConstraints?.noClashDates || []);
    const candidateDates = enumerateExamDates(exam.startDate, exam.endDate, noClashSet);
    if (candidateDates.length === 0) {
      throw new Error("CONFLICT: No valid instructional exam dates in exam window.");
    }

    const [scopeRows, classRows, csRows, subjRows, distRows, roomRows, studentRows] =
      await Promise.all([
        tx.query.examClassScopes.findMany({
          where: and(
            eq(examClassScopes.schoolId, schoolId),
            eq(examClassScopes.examId, exam.id),
          ),
        }),
        tx.query.classes.findMany({
          where: and(
            eq(classes.schoolId, schoolId),
            eq(classes.academicYearId, exam.academicYearId),
            eq(classes.isActive, true),
            isNull(classes.deletedAt),
          ),
          orderBy: [asc(classes.sortOrder)],
        }),
        tx.query.classSubjects.findMany({
          where: eq(classSubjects.schoolId, schoolId),
        }),
        tx.query.subjects.findMany({
          where: and(
            eq(subjects.schoolId, schoolId),
            eq(subjects.isActive, true),
            isNull(subjects.deletedAt),
          ),
        }),
        tx.query.examMarkDistributions.findMany({
          where: and(
            eq(examMarkDistributions.schoolId, schoolId),
            eq(examMarkDistributions.examId, exam.id),
          ),
        }),
        tx.query.rooms.findMany({
          where: and(
            eq(rooms.schoolId, schoolId),
            eq(rooms.isActive, true),
            eq(rooms.isExamUsable, true),
            isNull(rooms.deletedAt),
          ),
          orderBy: [desc(rooms.capacity), asc(rooms.code)],
        }),
        tx.query.students.findMany({
          where: and(
            eq(students.schoolId, schoolId),
            eq(students.isActive, true),
          ),
          columns: {
            id: true,
            currentClassId: true,
            isCwsn: true,
            cwsnNeedsScribe: true,
            cwsnCompensatoryMinutesPerHour: true,
          },
        }),
      ]);

    const targetClassIds = input.classIds?.length
      ? input.classIds
      : scopeRows.length > 0
        ? scopeRows.map((s) => s.classId)
        : classRows.map((c) => c.id);

    const classMap = new Map(classRows.map((c) => [c.id, c]));
    const subjMap = new Map(subjRows.map((s) => [s.id, s]));

    // Per-class enrollment & CWSN max buffer
    const classStats = new Map<
      string,
      { count: number; maxCompPerHour: number; needsScribe: boolean }
    >();
    for (const st of studentRows) {
      if (!st.currentClassId) continue;
      const entry = classStats.get(st.currentClassId) ?? {
        count: 0,
        maxCompPerHour: 0,
        needsScribe: false,
      };
      entry.count += 1;
      if (st.isCwsn && st.cwsnCompensatoryMinutesPerHour > entry.maxCompPerHour) {
        entry.maxCompPerHour = st.cwsnCompensatoryMinutesPerHour;
      }
      if (st.cwsnNeedsScribe) {
        entry.needsScribe = true;
      }
      classStats.set(st.currentClassId, entry);
    }

    // Build papers to schedule, deterministic order: subjectCode asc, duration desc
    interface PaperTask {
      classId: string;
      className: string;
      subjectId: string;
      subjectCode: string;
      subjectName: string;
      subjectType: string;
      durationMinutes: number;
    }

    const paperTasks: PaperTask[] = [];
    for (const classId of targetClassIds) {
      const cls = classMap.get(classId);
      if (!cls) continue;
      const classSubjs = csRows.filter((cs) => cs.classId === classId);
      const classDists = distRows.filter((d) => d.classId === classId);

      const subjIds = new Set<string>([
        ...classDists.map((d) => d.subjectId),
        ...classSubjs.map((cs) => cs.subjectId),
      ]);

      for (const subjectId of subjIds) {
        const subj = subjMap.get(subjectId);
        if (!subj) continue;
        paperTasks.push({
          classId,
          className: cls.displayName,
          subjectId,
          subjectCode: subj.code,
          subjectName: subj.name,
          subjectType: subj.subjectType,
          durationMinutes: input.defaultDurationMinutes,
        });
      }
    }

    paperTasks.sort((a, b) => {
      const codeCmp = a.subjectCode.localeCompare(b.subjectCode);
      if (codeCmp !== 0) return codeCmp;
      if (a.durationMinutes !== b.durationMinutes) {
        return b.durationMinutes - a.durationMinutes;
      }
      return a.classId.localeCompare(b.classId);
    });

    const classDatesPlaced = new Map<string, string[]>(); // classId -> sorted dates
    const roomBookings = new Map<string, Array<{ date: string; startMin: number; endMin: number }>>();
    const report: GeneratedProposalReportItem[] = [];

    const startMin = timeStringToMinutes(input.defaultStartTime);

    for (const paper of paperTasks) {
      const stats = classStats.get(paper.classId) ?? {
        count: 0,
        maxCompPerHour: 0,
        needsScribe: false,
      };
      const effectiveDuration = computeEffectiveCwsnDurationMinutes(
        paper.durationMinutes,
        stats.maxCompPerHour,
        input.cwsnTurnaroundBufferMinutes,
      );
      const effectiveEndMin = startMin + effectiveDuration;

      const existingDates = classDatesPlaced.get(paper.classId) ?? [];
      let chosenDate = candidateDates[0]!;
      let chosenRoom: (typeof roomRows)[number] | null = null;
      const conflictNotes: string[] = [];
      let placedCleanly = false;

      // Filter dates by BoardScheduleConstraints practicalWindow if applicable
      const practicalWin = input.boardConstraints?.practicalWindow;
      const datePool =
        paper.subjectType === "PRACTICAL" && practicalWin
          ? candidateDates.filter(
              (d) => d >= practicalWin.startDate && d <= practicalWin.endDate,
            )
          : candidateDates;

      const effectiveDatePool = datePool.length > 0 ? datePool : candidateDates;

      for (const date of effectiveDatePool) {
        // 1. Max 1 paper per class per day + minGapDays
        const violatesGap = existingDates.some(
          (prev) => prev === date || diffDays(prev, date) <= input.minGapDays,
        );
        if (violatesGap) continue;

        // 2. Room availability with CWSN turnaround buffer
        const usableRoom = roomRows.find((r) => {
          if (r.capacity < stats.count) return false;
          const bookings = roomBookings.get(r.id) ?? [];
          return !bookings.some(
            (b) =>
              b.date === date &&
              intervalsOverlap(startMin, effectiveEndMin, b.startMin, b.endMin),
          );
        });
        if (!usableRoom && roomRows.length > 0) continue;

        // 3. Class timetable clash check
        const clash = await checkScheduleConflicts({
          schoolId,
          examId: exam.id,
          classId: paper.classId,
          subjectId: paper.subjectId,
          examDate: date,
          startTime: input.defaultStartTime,
          durationMinutes: effectiveDuration,
          roomId: usableRoom?.id ?? null,
        });

        const hasErrorClash = clash.conflicts.some((c) => c.severity === "ERROR");
        if (hasErrorClash) continue;

        chosenDate = date;
        chosenRoom = usableRoom ?? null;
        placedCleanly = true;
        break;
      }

      if (!placedCleanly) {
        chosenDate = effectiveDatePool[0]!;
        chosenRoom = roomRows.find((r) => r.capacity >= stats.count) ?? roomRows[0] ?? null;
        conflictNotes.push(
          "Could not satisfy gap/room/clash constraints cleanly; assigned fallback date for manual review.",
        );
      }

      existingDates.push(chosenDate);
      classDatesPlaced.set(paper.classId, existingDates);

      if (chosenRoom) {
        const list = roomBookings.get(chosenRoom.id) ?? [];
        list.push({ date: chosenDate, startMin, endMin: effectiveEndMin });
        roomBookings.set(chosenRoom.id, list);
      } else {
        conflictNotes.push("No exam-usable room meets class capacity.");
      }

      const invigList = await getAvailableInvigilators(
        schoolId,
        chosenDate,
        input.defaultStartTime,
        effectiveDuration,
      );
      const availableInvigCount = invigList.filter(
        (i) => i.status !== "CONFLICTED",
      ).length;
      const requiredInvig =
        input.requiredInvigilatorsPerRoom + (stats.needsScribe ? 1 : 0);

      if (availableInvigCount < requiredInvig) {
        conflictNotes.push(
          `Invigilator shortage: ${availableInvigCount} available vs ${requiredInvig} required.`,
        );
      }

      await tx
        .insert(examScheduleProposals)
        .values({
          schoolId,
          examId: exam.id,
          classId: paper.classId,
          subjectId: paper.subjectId,
          proposedDate: chosenDate,
          proposedStartTime: input.defaultStartTime,
          durationMinutes: paper.durationMinutes,
          status: "PROPOSED",
          generatedById: actor.userId,
        })
        .onConflictDoUpdate({
          target: [
            examScheduleProposals.examId,
            examScheduleProposals.classId,
            examScheduleProposals.subjectId,
          ],
          set: {
            proposedDate: chosenDate,
            proposedStartTime: input.defaultStartTime,
            durationMinutes: paper.durationMinutes,
            status: "PROPOSED",
            generatedById: actor.userId,
            updatedAt: new Date(),
          },
        });

      report.push({
        classId: paper.classId,
        className: paper.className,
        subjectId: paper.subjectId,
        subjectCode: paper.subjectCode,
        subjectName: paper.subjectName,
        proposedDate: chosenDate,
        proposedStartTime: input.defaultStartTime,
        durationMinutes: paper.durationMinutes,
        effectiveDurationWithCwsnMinutes: effectiveDuration,
        assignedRoomId: chosenRoom?.id ?? null,
        assignedRoomCode: chosenRoom?.code ?? null,
        hasConflict: conflictNotes.length > 0,
        conflictNotes,
        invigilatorAvailableCount: availableInvigCount,
        invigilatorRequiredCount: requiredInvig,
        scribeSupervisorRequired: stats.needsScribe,
      });
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "exam_schedule_proposals",
      recordId: exam.id,
      purposeId: "exam_schedule_generation",
      ipAddress: "0.0.0.0",
      userAgent: "ExamTimetableGenerator",
      metadata: {
        action: "GENERATE_EXAM_PROPOSALS",
        examId: exam.id,
        proposalCount: report.length,
        conflictsCount: report.filter((r) => r.hasConflict).length,
      },
    });

    return {
      examId: exam.id,
      proposals: report,
      conflictsCount: report.filter((r) => r.hasConflict).length,
    };
  });
}

/**
 * Accepts or rejects a schedule proposal.
 * On ACCEPTED: upserts `exam_schedules` cleanly with non-null `maxMarks`, `passingMarks`,
 * `examDate`, `startTime`, `durationMinutes`, and `roomId`/`roomNumber` (Adjustment #1).
 */
export async function decideScheduleProposal(
  schoolId: string,
  proposalId: string,
  decision: "ACCEPTED" | "REJECTED",
  actor: { userId: string; email: string; role: string },
) {
  if (!SUBMIT_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Insufficient permissions to decide schedule proposal.");
  }

  return withTenant(schoolId, async (tx) => {
    const proposal = await tx.query.examScheduleProposals.findFirst({
      where: and(
        eq(examScheduleProposals.id, proposalId),
        eq(examScheduleProposals.schoolId, schoolId),
      ),
    });
    if (!proposal) {
      throw new Error("NOT_FOUND: Schedule proposal not found.");
    }

    const exam = await tx.query.exams.findFirst({
      where: and(eq(exams.id, proposal.examId), eq(exams.schoolId, schoolId)),
    });
    if (!exam) {
      throw new Error("NOT_FOUND: Exam not found.");
    }
    if (exam.isLocked || LOCKED_APPROVAL_STATUSES.has(exam.approvalStatus)) {
      throw new Error(
        `CONFLICT: Cannot modify proposals while exam approvalStatus is ${exam.approvalStatus}.`,
      );
    }

    const now = new Date();
    const [updatedProposal] = await tx
      .update(examScheduleProposals)
      .set({ status: decision, updatedAt: now })
      .where(
        and(
          eq(examScheduleProposals.id, proposal.id),
          eq(examScheduleProposals.schoolId, schoolId),
        ),
      )
      .returning();

    if (decision === "ACCEPTED") {
      const [dist, subj, usableRoom] = await Promise.all([
        tx.query.examMarkDistributions.findFirst({
          where: and(
            eq(examMarkDistributions.schoolId, schoolId),
            eq(examMarkDistributions.examId, exam.id),
            eq(examMarkDistributions.classId, proposal.classId),
            eq(examMarkDistributions.subjectId, proposal.subjectId),
          ),
        }),
        tx.query.subjects.findFirst({
          where: and(
            eq(subjects.id, proposal.subjectId),
            eq(subjects.schoolId, schoolId),
          ),
          columns: { maxMarks: true, passingMarks: true },
        }),
        tx.query.rooms.findFirst({
          where: and(
            eq(rooms.schoolId, schoolId),
            eq(rooms.isActive, true),
            eq(rooms.isExamUsable, true),
            isNull(rooms.deletedAt),
          ),
          orderBy: [desc(rooms.capacity)],
          columns: { id: true, code: true },
        }),
      ]);

      const maxMarks = dist?.maxMarks ?? String(subj?.maxMarks ?? 100);
      const passingMarks = dist?.passingMarks ?? String(subj?.passingMarks ?? 33);

      await tx
        .insert(examSchedules)
        .values({
          schoolId,
          examId: exam.id,
          classId: proposal.classId,
          subjectId: proposal.subjectId,
          examDate: proposal.proposedDate,
          startTime: proposal.proposedStartTime,
          durationMinutes: proposal.durationMinutes,
          roomId: usableRoom?.id ?? null,
          roomNumber: usableRoom?.code ?? null,
          maxMarks,
          passingMarks,
        })
        .onConflictDoUpdate({
          target: [
            examSchedules.examId,
            examSchedules.subjectId,
            examSchedules.classId,
          ],
          set: {
            examDate: proposal.proposedDate,
            startTime: proposal.proposedStartTime,
            durationMinutes: proposal.durationMinutes,
            roomId: usableRoom?.id ?? null,
            roomNumber: usableRoom?.code ?? null,
            maxMarks,
            passingMarks,
            updatedAt: now,
          },
        });
    }

    return updatedProposal;
  });
}

export async function submitExamForApproval(
  schoolId: string,
  examId: string,
  actor: { userId: string; email: string; role: string },
  options?: { lockOnPublish?: boolean },
) {
  if (!SUBMIT_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only School Admin or Exam Coordinator may submit for approval.");
  }

  return withTenant(schoolId, async (tx) => {
    const exam = await tx.query.exams.findFirst({
      where: and(eq(exams.id, examId), eq(exams.schoolId, schoolId)),
    });
    if (!exam) throw new Error("NOT_FOUND: Exam not found.");
    if (exam.approvalStatus === "SUBMITTED_FOR_APPROVAL") {
      throw new Error("CONFLICT: Exam is already submitted for approval.");
    }
    if (exam.approvalStatus === "PUBLISHED") {
      throw new Error("CONFLICT: Exam datesheet is already published.");
    }

    const schedules = await tx.query.examSchedules.findMany({
      where: and(
        eq(examSchedules.schoolId, schoolId),
        eq(examSchedules.examId, exam.id),
      ),
    });
    if (schedules.length === 0) {
      throw new Error("CONFLICT: Cannot submit an exam with zero accepted schedule papers.");
    }

    // Reuse WP4 cumulative attendance formula for 75% Attendance Risk Count
    const activeStudents = await tx.query.students.findMany({
      where: and(
        eq(students.schoolId, schoolId),
        eq(students.isActive, true),
      ),
      columns: { id: true, isCwsn: true, cwsnCompensatoryMinutesPerHour: true },
    });

    const studentIds = activeStudents.map((s) => s.id);
    const eligibilityMap =
      studentIds.length > 0
        ? await evaluateHallTicketEligibilityBatch(schoolId, exam.id, studentIds, {
            tx,
          })
        : new Map();

    let attendanceBelow75Count = 0;
    for (const res of eligibilityMap.values()) {
      if (res.attendanceStatus === "BELOW_THRESHOLD") {
        attendanceBelow75Count++;
      }
    }

    const cwsnStudentsCount = activeStudents.filter((s) => s.isCwsn).length;
    const now = new Date();
    const snapshot = {
      papersCount: schedules.length,
      startDate: formatIsoDate(exam.startDate),
      endDate: formatIsoDate(exam.endDate),
      attendanceBelow75Count,
      cwsnStudentsCount,
      lockOnPublish: Boolean(options?.lockOnPublish),
      submittedAt: now.toISOString(),
      submittedById: actor.userId,
    };

    const [updated] = await tx
      .update(exams)
      .set({
        approvalStatus: "SUBMITTED_FOR_APPROVAL",
        submittedAt: now,
        submittedById: actor.userId,
        // Adjustment #2: clear stale rejection/approval/schedule fields on resubmission
        rejectionReason: null,
        approvedAt: null,
        approvedById: null,
        scheduledApprovalAt: null,
        approvalSnapshot: snapshot,
        updatedAt: now,
      })
      .where(and(eq(exams.id, exam.id), eq(exams.schoolId, schoolId)))
      .returning();

    await tx.insert(notices).values({
      schoolId,
      title: `Exam Schedule Submitted for Approval: ${exam.name}`,
      content: `${schedules.length} papers scheduled (${attendanceBelow75Count} students currently below 75% attendance). Please review and approve.`,
      audienceType: "ALL",
      createdById: actor.userId,
      isPublished: true,
      publishedAt: now,
    });

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "exams",
      recordId: exam.id,
      purposeId: "exam_schedule_approval",
      ipAddress: "0.0.0.0",
      userAgent: "ExamTimetableGenerator",
      metadata: {
        action: "SUBMIT_FOR_APPROVAL",
        snapshot,
      },
    });

    return { exam: updated, snapshot };
  });
}

/**
 * Advisory-locked, idempotent internal publication helper used by both
 * Principal immediate approval (`approveExamScheduleNow`) and `examApprovalWorker`.
 */
export async function publishApprovedExamInternal(
  schoolId: string,
  examId: string,
  actor: { userId: string; email: string; role: string },
  options?: { lockOnPublish?: boolean; workerRunId?: string },
) {
  const res = await withTenant(schoolId, async (tx) => {
    const lockKey = `${schoolId}:exam_publish:${examId}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const exam = await tx.query.exams.findFirst({
      where: and(eq(exams.id, examId), eq(exams.schoolId, schoolId)),
    });
    if (!exam) throw new Error("NOT_FOUND: Exam not found.");

    const existingSnapshot =
      exam.approvalSnapshot && typeof exam.approvalSnapshot === "object"
        ? (exam.approvalSnapshot as Record<string, unknown>)
        : {};

    if (
      exam.approvalStatus === "PUBLISHED" &&
      existingSnapshot.publishedMarker
    ) {
      return { alreadyPublished: true, exam };
    }

    const now = new Date();
    const lockOnPublish =
      options?.lockOnPublish ?? Boolean(existingSnapshot.lockOnPublish);

    const nextSnapshot = {
      ...existingSnapshot,
      publishedMarker: {
        publishedAt: now.toISOString(),
        publishedById: actor.userId,
        workerRunId: options?.workerRunId ?? null,
      },
    };

    const [updatedExam] = await tx
      .update(exams)
      .set({
        approvalStatus: "PUBLISHED",
        approvedAt: exam.approvedAt ?? now,
        approvedById: exam.approvedById ?? actor.userId,
        isLocked: lockOnPublish ? true : exam.isLocked,
        lockedAt: lockOnPublish ? now : exam.lockedAt,
        lockedById: lockOnPublish ? actor.userId : exam.lockedById,
        approvalSnapshot: nextSnapshot,
        updatedAt: now,
      })
      .where(and(eq(exams.id, exam.id), eq(exams.schoolId, schoolId)))
      .returning();

    const updatedSchedules = await tx
      .update(examSchedules)
      .set({
        datesheetPublishedAt: now,
        datesheetPublishedById: actor.userId,
        updatedAt: now,
      })
      .where(
        and(
          eq(examSchedules.schoolId, schoolId),
          eq(examSchedules.examId, exam.id),
        ),
      )
      .returning({ id: examSchedules.id });

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "exams",
      recordId: exam.id,
      purposeId: "exam_schedule_approval",
      ipAddress: "0.0.0.0",
      userAgent: options?.workerRunId ? "ExamApprovalWorker" : "PrincipalApproval",
      metadata: {
        action: "PUBLISH_EXAM_DATESHEET",
        examId: exam.id,
        lockOnPublish,
        workerRunId: options?.workerRunId ?? null,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: exam.id,
      eventType: "ExamDatesheetPublishedEvent",
      payload: {
        examId: exam.id,
        examName: exam.name,
        examSeriesType: exam.examSeriesType,
        publishedAt: now.toISOString(),
        publishedById: actor.userId,
        isLocked: Boolean(updatedExam?.isLocked),
      },
      status: "PENDING",
    });

    return {
      alreadyPublished: false,
      exam: updatedExam!,
      scheduleIds: updatedSchedules.map((s) => s.id),
    };
  });

  const scheduleIds = res.scheduleIds ?? [];
  if (!res.alreadyPublished && scheduleIds.length > 0) {
    await notifyDatesheetPublished({
      schoolId,
      scheduleIds,
      triggeredById: actor.userId,
    }).catch(() => {});
  }

  return res;
}

export async function approveExamScheduleNow(
  schoolId: string,
  examId: string,
  actor: { userId: string; email: string; role: string },
  options?: { lockOnPublish?: boolean },
) {
  if (!PRINCIPAL_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only Principal or Super Admin may approve exam schedules.");
  }

  return publishApprovedExamInternal(schoolId, examId, actor, options);
}

export async function scheduleExamApproval(
  schoolId: string,
  examId: string,
  scheduledApprovalAtIso: string,
  actor: { userId: string; email: string; role: string },
  options?: { lockOnPublish?: boolean },
) {
  if (!PRINCIPAL_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only Principal or Super Admin may schedule exam approvals.");
  }

  const scheduledDate = new Date(scheduledApprovalAtIso);
  if (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now()) {
    throw new Error("INVALID_INPUT: scheduledApprovalAt must be a future date/time.");
  }

  return withTenant(schoolId, async (tx) => {
    const exam = await tx.query.exams.findFirst({
      where: and(eq(exams.id, examId), eq(exams.schoolId, schoolId)),
    });
    if (!exam) throw new Error("NOT_FOUND: Exam not found.");
    if (exam.approvalStatus !== "SUBMITTED_FOR_APPROVAL") {
      throw new Error(
        `CONFLICT: Exam must be SUBMITTED_FOR_APPROVAL before scheduling (current: ${exam.approvalStatus}).`,
      );
    }

    const existingSnapshot =
      exam.approvalSnapshot && typeof exam.approvalSnapshot === "object"
        ? (exam.approvalSnapshot as Record<string, unknown>)
        : {};

    const now = new Date();
    const [updated] = await tx
      .update(exams)
      .set({
        approvalStatus: "APPROVED",
        approvedAt: now,
        approvedById: actor.userId,
        scheduledApprovalAt: scheduledDate,
        approvalSnapshot: {
          ...existingSnapshot,
          ...(options?.lockOnPublish !== undefined
            ? { lockOnPublish: options.lockOnPublish }
            : {}),
        },
        updatedAt: now,
      })
      .where(and(eq(exams.id, exam.id), eq(exams.schoolId, schoolId)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "exams",
      recordId: exam.id,
      purposeId: "exam_schedule_approval",
      ipAddress: "0.0.0.0",
      userAgent: "PrincipalApproval",
      metadata: {
        action: "SCHEDULE_EXAM_APPROVAL",
        scheduledApprovalAt: scheduledDate.toISOString(),
      },
    });

    return updated;
  });
}

export async function rejectExamSchedule(
  schoolId: string,
  examId: string,
  rejectionReason: string,
  actor: { userId: string; email: string; role: string },
) {
  if (!PRINCIPAL_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only Principal or Super Admin may reject exam schedules.");
  }

  return withTenant(schoolId, async (tx) => {
    const exam = await tx.query.exams.findFirst({
      where: and(eq(exams.id, examId), eq(exams.schoolId, schoolId)),
    });
    if (!exam) throw new Error("NOT_FOUND: Exam not found.");

    const now = new Date();
    const [updated] = await tx
      .update(exams)
      .set({
        approvalStatus: "REJECTED",
        rejectionReason,
        scheduledApprovalAt: null,
        updatedAt: now,
      })
      .where(and(eq(exams.id, exam.id), eq(exams.schoolId, schoolId)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "exams",
      recordId: exam.id,
      purposeId: "exam_schedule_approval",
      ipAddress: "0.0.0.0",
      userAgent: "PrincipalApproval",
      metadata: {
        action: "REJECT_EXAM_SCHEDULE",
        rejectionReason,
      },
    });

    return updated;
  });
}
