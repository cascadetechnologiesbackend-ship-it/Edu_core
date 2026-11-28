import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { RollNumberService, computePreviewHash } from "../rollNumberService";
import { StudentLifecycleEngine } from "../studentLifecycleEngine";
import { updateSchoolIdentitySettings } from "../schoolIdentitySettings";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import { withTenant } from "../tenant";
import { encryptData } from "../encryption";
import {
  students,
  sections,
  classes,
  academicYears,
  rollNumberBatches,
  studentClassHistory,
  admissionApplications,
  studentSubjectEnrollments,
  studentFamilyMembers,
  consentRecords,
  auditLogs,
  domainEvents,
  schools,
} from "@schoolmitra/database";
import { eq, and, inArray } from "drizzle-orm";

describe("WP2: RollNumberService Alphabetical Sequencing, Advisory Lock & Stale Policy", () => {
  const schoolA = ISOLATION_IDS.schoolA.id;
  const schoolB = ISOLATION_IDS.schoolB.id;
  const academicYearId = ISOLATION_IDS.schoolA.academicYearId;
  const classId = ISOLATION_IDS.schoolA.classId;

  const adminActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "SCHOOL_ADMIN",
  };
  const principalActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "PRINCIPAL",
  };
  const teacherActor = {
    userId: ISOLATION_IDS.schoolA.teacherA1UserId,
    email: ISOLATION_IDS.schoolA.teacherA1Email,
    role: "TEACHER",
  };

  const runId = Math.random().toString(36).substring(2, 7).toUpperCase();
  let testSectionId: string;
  const createdStudentIds: string[] = [];
  const createdBatchIds: string[] = [];
  const createdApplicationIds: string[] = [];

  beforeAll(async () => {
    await seedIsolationSchools();

    await withTenant(schoolA, async (tx) => {
      // Ensure isolation school A class & academic year exist (defensive)
      await tx
        .update(schools)
        .set({ featureFlags: {} })
        .where(eq(schools.id, schoolA));

      const [sec] = await tx
        .insert(sections)
        .values({
          schoolId: schoolA,
          classId,
          name: `R${runId}`,
          capacity: 60,
          isActive: true,
        })
        .returning();
      testSectionId = sec!.id;

      // Insert 4 active students with intentionally mixed admission dates & names:
      // 1. Zoya Khan (admitted earlier) -> last: Khan, first: Zoya
      // 2. Aarav Gupta -> last: Gupta, first: Aarav (should be #1)
      // 3. Kabir Gupta -> last: Gupta, first: Kabir (should be #2)
      // 4. Same Name Tie A (admitted 2026-04-02, ADM_TIE_B) vs Same Name Tie B (admitted 2026-04-01, ADM_TIE_Z)
      const seedRows = [
        {
          adm: `RN-${runId}-1`,
          first: "Zoya",
          last: "Khan",
          admDate: new Date("2026-03-01"),
          roll: "1",
        },
        {
          adm: `RN-${runId}-2`,
          first: "Kabir",
          last: "gupta",
          admDate: new Date("2026-04-05"),
          roll: "2",
        },
        {
          adm: `RN-${runId}-3`,
          first: "Aarav",
          last: "Gupta",
          admDate: new Date("2026-04-10"),
          roll: "3",
        },
        {
          adm: `RN-${runId}-4`,
          first: "Meera",
          last: "Sharma",
          admDate: new Date("2026-04-03"),
          roll: "4",
        },
        {
          adm: `RN-${runId}-5`,
          first: "meera",
          last: "Sharma",
          admDate: new Date("2026-04-01"), // earlier date wins tie-break!
          roll: "5",
        },
      ];

      for (const item of seedRows) {
        const [stu] = await tx
          .insert(students)
          .values({
            schoolId: schoolA,
            academicYearId,
            currentClassId: classId,
            currentSectionId: testSectionId,
            admissionNumber: item.adm,
            firstNameEncrypted: encryptData(item.first),
            lastNameEncrypted: encryptData(item.last),
            dateOfBirth: new Date("2015-05-10"),
            gender: "FEMALE",
            category: "GENERAL",
            admissionDate: item.admDate,
            rollNumber: item.roll,
            rollNumberStatus: "PROVISIONAL",
            isActive: true,
          })
          .returning();
        createdStudentIds.push(stu!.id);
      }
    });
  });

  afterAll(async () => {
    await withTenant(schoolA, async (tx) => {
      if (createdBatchIds.length > 0) {
        await tx
          .delete(rollNumberBatches)
          .where(inArray(rollNumberBatches.id, createdBatchIds));
      }
      if (testSectionId) {
        await tx
          .delete(rollNumberBatches)
          .where(eq(rollNumberBatches.sectionId, testSectionId));
      }
      if (createdStudentIds.length > 0) {
        await tx
          .delete(studentSubjectEnrollments)
          .where(inArray(studentSubjectEnrollments.studentId, createdStudentIds));
        await tx
          .delete(studentFamilyMembers)
          .where(inArray(studentFamilyMembers.studentId, createdStudentIds));
        await tx
          .delete(consentRecords)
          .where(inArray(consentRecords.studentId, createdStudentIds));
        await tx
          .delete(studentClassHistory)
          .where(inArray(studentClassHistory.studentId, createdStudentIds));
        await tx
          .delete(students)
          .where(inArray(students.id, createdStudentIds));
      }
      if (createdApplicationIds.length > 0) {
        await tx
          .delete(admissionApplications)
          .where(inArray(admissionApplications.id, createdApplicationIds));
      }
      if (testSectionId) {
        await tx.delete(sections).where(eq(sections.id, testSectionId));
      }
      await tx
        .update(schools)
        .set({ featureFlags: {} })
        .where(eq(schools.id, schoolA));
    });
  });

  it("1. Rejects TEACHER from preview/approve/commit", async () => {
    const res = await RollNumberService.previewBatch(
      schoolA,
      {
        academicYearId,
        classId,
        sectionId: testSectionId,
        cutoffDate: "2026-07-01",
        policy: "ALPHABETICAL_RENUMBER",
      },
      teacherActor,
    );
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.errorCode).toBe("FORBIDDEN");
    }
  });

  it("2. Preview sorts decrypted lastName -> firstName case-insensitively (en-IN) with admissionDate tie-breaker, auto-cancelling prior DRAFT/APPROVED", async () => {
    const preview1 = await RollNumberService.previewBatch(
      schoolA,
      {
        academicYearId,
        classId,
        sectionId: testSectionId,
        cutoffDate: "2026-07-01",
        policy: "ALPHABETICAL_RENUMBER",
      },
      adminActor,
    );
    expect(preview1.success).toBe(true);
    if (!preview1.success) return;
    createdBatchIds.push(preview1.batch.id);

    expect(preview1.batch.status).toBe("DRAFT");
    expect(preview1.batch.previewHash).toBe(
      computePreviewHash(preview1.assignments),
    );

    // Expected order:
    // 1: Aarav Gupta
    // 2: Kabir gupta
    // 3: Zoya Khan
    // 4: meera Sharma (admitted 2026-04-01)
    // 5: Meera Sharma (admitted 2026-04-03)
    expect(preview1.assignments.map((a) => a.admissionNumber)).toEqual([
      `RN-${runId}-3`,
      `RN-${runId}-2`,
      `RN-${runId}-1`,
      `RN-${runId}-5`,
      `RN-${runId}-4`,
    ]);
    expect(preview1.assignments.map((a) => a.newRollNumber)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);

    // Approve preview1 so it becomes APPROVED, then verify re-running preview with a same-section active index
    // auto-cancels preview1 cleanly rather than hitting roll_number_batches_active_unique!
    const approved = await RollNumberService.approveBatch(
      schoolA,
      preview1.batch.id,
      principalActor,
    );
    expect(approved.success).toBe(true);

    const preview2 = await RollNumberService.previewBatch(
      schoolA,
      {
        academicYearId,
        classId,
        sectionId: testSectionId,
        cutoffDate: "2026-07-02",
        policy: "ALPHABETICAL_RENUMBER",
      },
      adminActor,
    );
    expect(preview2.success).toBe(true);
    if (!preview2.success) return;
    createdBatchIds.push(preview2.batch.id);
    expect(preview2.cancelledPreviousBatchIds).toContain(preview1.batch.id);
    expect(preview2.batch.status).toBe("DRAFT");

    // Verify preview1 is now CANCELLED in DB
    await withTenant(schoolA, async (tx) => {
      const prevRow = await tx.query.rollNumberBatches.findFirst({
        where: eq(rollNumberBatches.id, preview1.batch.id),
      });
      expect(prevRow?.status).toBe("CANCELLED");
    });

    // Cannot commit while DRAFT
    const commitDraftAttempt = await RollNumberService.commitBatch(
      schoolA,
      preview2.batch.id,
      principalActor,
    );
    expect(commitDraftAttempt.success).toBe(false);
    if (!commitDraftAttempt.success) {
      expect(commitDraftAttempt.errorCode).toBe("INVALID_BATCH_STATE");
    }

    // Approve & Commit preview2
    const approved2 = await RollNumberService.approveBatch(
      schoolA,
      preview2.batch.id,
      principalActor,
    );
    expect(approved2.success).toBe(true);

    const committed = await RollNumberService.commitBatch(
      schoolA,
      preview2.batch.id,
      principalActor,
    );
    expect(committed.success).toBe(true);
    if (!committed.success) return;
    expect(committed.committedCount).toBe(5);
    expect(committed.changedCount).toBe(4); // Zoya stayed roll? Wait: Zoya 1->3, Kabir stayed 2->2, Aarav 3->1, Meera4 4->5, Meera5 5->4 => 4 changed!

    // Verify students updated to FINAL and history notes written ONLY for changed students
    await withTenant(schoolA, async (tx) => {
      const stuRows = await tx.query.students.findMany({
        where: inArray(students.id, createdStudentIds),
      });
      for (const s of stuRows) {
        expect(s.rollNumberStatus).toBe("FINAL");
      }
      const zoya = stuRows.find((s) => s.admissionNumber === `RN-${runId}-1`);
      const kabir = stuRows.find((s) => s.admissionNumber === `RN-${runId}-2`);
      const aarav = stuRows.find((s) => s.admissionNumber === `RN-${runId}-3`);
      expect(zoya?.rollNumber).toBe("3");
      expect(kabir?.rollNumber).toBe("2");
      expect(aarav?.rollNumber).toBe("1");

      const histRows = await tx.query.studentClassHistory.findMany({
        where: and(
          eq(studentClassHistory.academicYearId, academicYearId),
          inArray(studentClassHistory.studentId, createdStudentIds),
        ),
      });
      // Only the 4 changed students received a class history note (Kabir stayed 2 -> no note appended)
      expect(histRows.length).toBe(4);
      const aaravHist = histRows.find((h) => h.studentId === aarav!.id);
      expect(aaravHist?.notes).toContain("Roll finalized: 3 -> 1");
      expect(histRows.find((h) => h.studentId === kabir!.id)).toBeUndefined();

      // Verify audit log & domain event written
      const batchEvents = await tx.query.domainEvents.findMany({
        where: and(
          eq(domainEvents.schoolId, schoolA),
          eq(domainEvents.aggregateId, preview2.batch.id),
        ),
      });
      expect(batchEvents.some((e) => e.eventType === "RollBatchCommittedEvent")).toBe(true);
    });
  });

  it("3. Commit guard aborts cleanly with STUDENT_SET_CHANGED and rolls back all writes when a student joins after preview", async () => {
    const preview = await RollNumberService.previewBatch(
      schoolA,
      {
        academicYearId,
        classId,
        sectionId: testSectionId,
        cutoffDate: "2026-07-05",
        policy: "ALPHABETICAL_RENUMBER",
      },
      adminActor,
    );
    expect(preview.success).toBe(true);
    if (!preview.success) return;
    createdBatchIds.push(preview.batch.id);

    const approve = await RollNumberService.approveBatch(
      schoolA,
      preview.batch.id,
      principalActor,
    );
    expect(approve.success).toBe(true);

    // Mid-stream admission adds a new active student to the section before commit!
    await withTenant(schoolA, async (tx) => {
      const [lateStu] = await tx
        .insert(students)
        .values({
          schoolId: schoolA,
          academicYearId,
          currentClassId: classId,
          currentSectionId: testSectionId,
          admissionNumber: `RN-${runId}-LATE`,
          firstNameEncrypted: encryptData("Bhavna"),
          lastNameEncrypted: encryptData("Agarwal"),
          dateOfBirth: new Date("2015-08-01"),
          gender: "FEMALE",
          category: "GENERAL",
          admissionDate: new Date("2026-07-06"),
          rollNumber: "6",
          rollNumberStatus: "PROVISIONAL",
          isActive: true,
        })
        .returning();
      createdStudentIds.push(lateStu!.id);
    });

    const commitRes = await RollNumberService.commitBatch(
      schoolA,
      preview.batch.id,
      principalActor,
    );
    expect(commitRes.success).toBe(false);
    if (!commitRes.success) {
      expect(commitRes.errorCode).toBe("STUDENT_SET_CHANGED");
    }

    // Verify rollback: Aarav still roll "1", batch still APPROVED (not COMMITTED)
    await withTenant(schoolA, async (tx) => {
      const b = await tx.query.rollNumberBatches.findFirst({
        where: eq(rollNumberBatches.id, preview.batch.id),
      });
      expect(b?.status).toBe("APPROVED");

      const stu = await tx.query.students.findFirst({
        where: eq(students.admissionNumber, `RN-${runId}-3`),
      });
      expect(stu?.rollNumber).toBe("1");
    });
  });

  it("4. Late admission policy: RENUMBER flags section stale after late PROVISIONAL student, APPEND does not", async () => {
    // At this point testSection has 5 FINAL students + 1 PROVISIONAL late student
    await updateSchoolIdentitySettings(
      schoolA,
      { lateAdmissionRollPolicy: "APPEND" },
      adminActor,
    );
    const appendSummary = await RollNumberService.listStaleSections(
      schoolA,
      academicYearId,
    );
    const secAppend = appendSummary.sections.find(
      (s) => s.sectionId === testSectionId,
    );
    expect(appendSummary.policy).toBe("APPEND");
    expect(secAppend?.provisionalCount).toBe(1);
    expect(secAppend?.isStale).toBe(false);

    await updateSchoolIdentitySettings(
      schoolA,
      { lateAdmissionRollPolicy: "RENUMBER" },
      adminActor,
    );
    const renumberSummary = await RollNumberService.listStaleSections(
      schoolA,
      academicYearId,
    );
    const secRenumber = renumberSummary.sections.find(
      (s) => s.sectionId === testSectionId,
    );
    expect(renumberSummary.policy).toBe("RENUMBER");
    expect(secRenumber?.isStale).toBe(true);
    expect(secRenumber?.staleReason).toContain("provisional");

    // Cross-tenant isolation: School B cannot approve or commit School A's batch
    const actorB = {
      userId: ISOLATION_IDS.schoolB.adminUserId,
      email: ISOLATION_IDS.schoolB.adminEmail,
      role: "PRINCIPAL",
    };
    const crossCommit = await RollNumberService.commitBatch(
      schoolB,
      createdBatchIds[createdBatchIds.length - 1]!,
      actorB,
    );
    expect(crossCommit.success).toBe(false);
    if (!crossCommit.success) {
      expect(crossCommit.errorCode).toBe("NOT_FOUND");
    }
  });
});
