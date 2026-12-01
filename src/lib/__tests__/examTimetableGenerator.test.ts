import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  academicYears,
  classes,
  exams,
  examTypes,
  examSchedules,
  examScheduleProposals,
  subjects,
  classSubjects,
  rooms,
  domainEvents,
} from "@schoolmitra/database";
import { withTenant } from "../tenant";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import {
  computeEffectiveCwsnDurationMinutes,
  generateExamSchedule,
  decideScheduleProposal,
  submitExamForApproval,
  approveExamScheduleNow,
  scheduleExamApproval,
  rejectExamSchedule,
} from "../examTimetableGenerator";
import { processDueExamApprovals } from "../../workers/examApprovalWorker";

describe("WP8 Exam Timetable Generator, CWSN Buffers, Approval & Worker", () => {
  const schoolAId = ISOLATION_IDS.schoolA.id;
  const yearAId = ISOLATION_IDS.schoolA.academicYearId;
  let testAcademicYearId: string | null = null;
  let testClassId = ISOLATION_IDS.schoolA.classId;
  let createdExamId: string | null = null;
  let createdExamTypeId: string | null = null;
  let createdSubjectId: string | null = null;
  let createdClassSubjId: string | null = null;
  let createdRoomId: string | null = null;

  const coordinatorActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "EXAM_COORDINATOR",
  };
  const adminActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "SCHOOL_ADMIN",
  };
  const principalActor = {
    userId: ISOLATION_IDS.schoolA.teacherA1UserId,
    email: ISOLATION_IDS.schoolA.teacherA1Email,
    role: "PRINCIPAL",
  };

  beforeAll(async () => {
    await seedIsolationSchools();
  });

  afterAll(async () => {
    await withTenant(schoolAId, async (tx) => {
      if (createdExamId) {
        await tx
          .delete(examSchedules)
          .where(and(eq(examSchedules.schoolId, schoolAId), eq(examSchedules.examId, createdExamId)));
        await tx
          .delete(examScheduleProposals)
          .where(and(eq(examScheduleProposals.schoolId, schoolAId), eq(examScheduleProposals.examId, createdExamId)));
        await tx
          .delete(domainEvents)
          .where(and(eq(domainEvents.schoolId, schoolAId), eq(domainEvents.aggregateId, createdExamId)));
        await tx
          .delete(exams)
          .where(and(eq(exams.schoolId, schoolAId), eq(exams.id, createdExamId)));
      }
      if (createdClassSubjId) {
        await tx
          .delete(classSubjects)
          .where(and(eq(classSubjects.schoolId, schoolAId), eq(classSubjects.id, createdClassSubjId)));
      }
      if (testClassId !== ISOLATION_IDS.schoolA.classId) {
        await tx
          .delete(classes)
          .where(and(eq(classes.schoolId, schoolAId), eq(classes.id, testClassId)));
      }
      if (testAcademicYearId) {
        await tx
          .delete(academicYears)
          .where(and(eq(academicYears.schoolId, schoolAId), eq(academicYears.id, testAcademicYearId)));
      }
      if (createdSubjectId) {
        await tx
          .delete(subjects)
          .where(and(eq(subjects.schoolId, schoolAId), eq(subjects.id, createdSubjectId)));
      }
      if (createdRoomId) {
        await tx
          .delete(rooms)
          .where(and(eq(rooms.schoolId, schoolAId), eq(rooms.id, createdRoomId)));
      }
      if (createdExamTypeId) {
        await tx
          .delete(examTypes)
          .where(and(eq(examTypes.schoolId, schoolAId), eq(examTypes.id, createdExamTypeId)));
      }
    }).catch(() => {});
  });

  async function seedDraftExam() {
    const runId = Math.random().toString(36).slice(2, 8);
    return withTenant(schoolAId, async (tx) => {
      const [ay] = await tx
        .insert(academicYears)
        .values({
          schoolId: schoolAId,
          label: `TEST-TT-AY-${runId}`,
          startDate: new Date("2091-04-01T00:00:00Z"),
          endDate: new Date("2092-03-31T23:59:59Z"),
          isActive: false,
        })
        .returning();
      testAcademicYearId = ay!.id;

      const [cls] = await tx
        .insert(classes)
        .values({
          schoolId: schoolAId,
          academicYearId: testAcademicYearId,
          gradeLevel: "CLASS_10",
          displayName: `TimetableTest_${runId}`,
          sortOrder: 98,
          isActive: true,
        })
        .returning();
      testClassId = cls!.id;

      const [et] = await tx
        .insert(examTypes)
        .values({
          schoolId: schoolAId,
          name: `Term_${runId}`,
          code: `T_${runId}`,
          examType: "HALF_YEARLY",
        })
        .returning();
      createdExamTypeId = et!.id;

      const [exam] = await tx
        .insert(exams)
        .values({
          schoolId: schoolAId,
          academicYearId: testAcademicYearId,
          examTypeId: et!.id,
          name: `WP8 Exam ${runId}`,
          startDate: new Date("2026-12-10T00:00:00Z"),
          endDate: new Date("2026-12-20T00:00:00Z"),
          examSeriesType: "REGULAR_MAIN",
          approvalStatus: "DRAFT",
        })
        .returning();
      createdExamId = exam!.id;

      const [subj] = await tx
        .insert(subjects)
        .values({
          schoolId: schoolAId,
          code: `PHY_${runId}`,
          name: `Physics ${runId}`,
          subjectType: "THEORY",
          maxMarks: 100,
          passingMarks: 33,
        })
        .returning();
      createdSubjectId = subj!.id;

      const [cs] = await tx
        .insert(classSubjects)
        .values({
          schoolId: schoolAId,
          classId: testClassId,
          subjectId: subj!.id,
          periodsPerWeek: 5,
        })
        .returning();
      createdClassSubjId = cs!.id;

      const [room] = await tx
        .insert(rooms)
        .values({
          schoolId: schoolAId,
          code: `HALL_${runId}`.toUpperCase(),
          name: `Exam Hall ${runId}`,
          roomType: "HALL",
          capacity: 120,
          isExamUsable: true,
          isActive: true,
        })
        .returning();
      createdRoomId = room!.id;

      return exam!;
    });
  }

  it("computes CWSN compensatory + turnaround buffer accurately", () => {
    // 180m base + 20m/hr (60m) + 15m turnaround = 255m
    expect(computeEffectiveCwsnDurationMinutes(180, 20, 15)).toBe(255);
    // Non-CWSN returns base duration unchanged
    expect(computeEffectiveCwsnDurationMinutes(180, 0, 15)).toBe(180);
  });

  it("allows EXAM_COORDINATOR to generate, accept, and submit; blocks non-PRINCIPAL approval; supports reject & resubmit; and runs idempotent worker", async () => {
    const exam = await seedDraftExam();

    const gen = await generateExamSchedule(
      schoolAId,
      {
        examId: exam.id,
        classIds: [testClassId],
        minGapDays: 1,
        defaultStartTime: "09:00",
        defaultDurationMinutes: 180,
        requiredInvigilatorsPerRoom: 1,
        cwsnTurnaroundBufferMinutes: 15,
      },
      coordinatorActor,
    );
    expect(gen.proposals.length).toBeGreaterThanOrEqual(1);

    const proposals = await withTenant(schoolAId, (tx) =>
      tx.query.examScheduleProposals.findMany({
        where: and(
          eq(examScheduleProposals.schoolId, schoolAId),
          eq(examScheduleProposals.examId, exam.id),
        ),
      }),
    );
    expect(proposals.length).toBeGreaterThanOrEqual(1);

    await decideScheduleProposal(
      schoolAId,
      proposals[0]!.id,
      "ACCEPTED",
      coordinatorActor,
    );

    const schedules = await withTenant(schoolAId, (tx) =>
      tx.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.schoolId, schoolAId),
          eq(examSchedules.examId, exam.id),
        ),
      }),
    );
    expect(schedules.length).toBeGreaterThanOrEqual(1);

    // Submit for approval
    const sub = await submitExamForApproval(schoolAId, exam.id, coordinatorActor, {
      lockOnPublish: true,
    });
    expect(sub.exam?.approvalStatus).toBe("SUBMITTED_FOR_APPROVAL");
    expect(typeof sub.snapshot.attendanceBelow75Count).toBe("number");

    // Snapshot freeze: generator & proposal decision blocked while SUBMITTED_FOR_APPROVAL
    await expect(
      generateExamSchedule(
        schoolAId,
        {
          examId: exam.id,
          minGapDays: 1,
          defaultStartTime: "09:00",
          defaultDurationMinutes: 180,
          requiredInvigilatorsPerRoom: 1,
          cwsnTurnaroundBufferMinutes: 15,
        },
        adminActor,
      ),
    ).rejects.toThrow(/CONFLICT/);

    await expect(
      decideScheduleProposal(
        schoolAId,
        proposals[0]!.id,
        "REJECTED",
        adminActor,
      ),
    ).rejects.toThrow(/CONFLICT/);

    // Fail-closed: SCHOOL_ADMIN and EXAM_COORDINATOR cannot approve/schedule/reject
    await expect(
      approveExamScheduleNow(schoolAId, exam.id, adminActor),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      rejectExamSchedule(schoolAId, exam.id, "Needs change", coordinatorActor),
    ).rejects.toThrow(/FORBIDDEN/);

    // Principal rejects with reason
    const rejected = await rejectExamSchedule(
      schoolAId,
      exam.id,
      "Shift Physics paper by 1 day",
      principalActor,
    );
    expect(rejected?.approvalStatus).toBe("REJECTED");

    // Resubmit clears stale rejectionReason
    const resubmitted = await submitExamForApproval(schoolAId, exam.id, adminActor);
    expect(resubmitted.exam?.approvalStatus).toBe("SUBMITTED_FOR_APPROVAL");
    expect(resubmitted.exam?.rejectionReason).toBeNull();

    // Past scheduledApprovalAt rejected
    await expect(
      scheduleExamApproval(
        schoolAId,
        exam.id,
        new Date(Date.now() - 60_000).toISOString(),
        principalActor,
      ),
    ).rejects.toThrow(/INVALID_INPUT/);

    // Future scheduledApprovalAt accepted
    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const scheduled = await scheduleExamApproval(
      schoolAId,
      exam.id,
      futureIso,
      principalActor,
    );
    expect(scheduled?.approvalStatus).toBe("APPROVED");

    // Simulate due timestamp for worker and verify idempotent execution
    await withTenant(schoolAId, (tx) =>
      tx
        .update(exams)
        .set({ scheduledApprovalAt: new Date(Date.now() - 1000) })
        .where(and(eq(exams.id, exam.id), eq(exams.schoolId, schoolAId))),
    );

    const w1 = await processDueExamApprovals(new Date());
    expect(w1.publishedCount).toBeGreaterThanOrEqual(1);

    // Second worker pass must be idempotent (0 newly published for this exam)
    const w2 = await processDueExamApprovals(new Date());
    expect(w2.publishedCount).toBe(0);

    const events = await withTenant(schoolAId, (tx) =>
      tx.query.domainEvents.findMany({
        where: and(
          eq(domainEvents.schoolId, schoolAId),
          eq(domainEvents.aggregateId, exam.id),
          eq(domainEvents.eventType, "ExamDatesheetPublishedEvent"),
        ),
      }),
    );
    expect(events).toHaveLength(1);
  }, 30_000);
});
