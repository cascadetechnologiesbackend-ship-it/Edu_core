import { describe, it, expect, beforeAll } from "vitest";
import {
  admissionApplications,
  classes,
  sections,
  smsLogs,
  students,
  waitlist,
} from "@schoolmitra/database";
import { and, eq } from "drizzle-orm";
import {
  WaitlistService,
  deriveWaitlistDisplayStatus,
} from "../waitlistService";
import { executeWaitlistAutomationJob } from "../../workers/waitlistWorker";
import { computeSearchHash, encryptData } from "../encryption";
import { withTenant } from "../tenant";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";

describe("WP3 WaitlistService & Automated Daily Expiry/Promotion", () => {
  let schoolAId: string;
  let academicYearAId: string;
  let adminActor: { userId: string; email: string; role: string };

  beforeAll(async () => {
    await seedIsolationSchools();
    schoolAId = ISOLATION_IDS.schoolA.id;
    academicYearAId = ISOLATION_IDS.schoolA.academicYearId;
    adminActor = {
      userId: ISOLATION_IDS.schoolA.adminUserId,
      email: "admin@sps.edu",
      role: "SCHOOL_ADMIN",
    };
  });

  it("derives display status accurately for WAITING, OFFERED, EXPIRED, ACCEPTED", () => {
    const now = new Date("2026-06-10T10:00:00Z");
    expect(
      deriveWaitlistDisplayStatus(
        { isActive: true, offeredAt: null, offerExpiresAt: null, acceptedAt: null },
        now,
      ),
    ).toBe("WAITING");
    expect(
      deriveWaitlistDisplayStatus(
        {
          isActive: true,
          offeredAt: new Date("2026-06-08T10:00:00Z"),
          offerExpiresAt: new Date("2026-06-15T10:00:00Z"),
          acceptedAt: null,
        },
        now,
      ),
    ).toBe("OFFERED");
    expect(
      deriveWaitlistDisplayStatus(
        {
          isActive: true,
          offeredAt: new Date("2026-06-01T10:00:00Z"),
          offerExpiresAt: new Date("2026-06-08T10:00:00Z"),
          acceptedAt: null,
        },
        now,
      ),
    ).toBe("EXPIRED");
    expect(
      deriveWaitlistDisplayStatus(
        {
          isActive: false,
          offeredAt: new Date("2026-06-08T10:00:00Z"),
          offerExpiresAt: new Date("2026-06-15T10:00:00Z"),
          acceptedAt: new Date("2026-06-09T10:00:00Z"),
        },
        now,
      ),
    ).toBe("ACCEPTED");
  });

  it("rejects TEACHER from modifying waitlist (fail-closed RBAC)", async () => {
    const res = await WaitlistService.addToWaitlist(
      schoolAId,
      "00000000-0000-0000-0000-000000000001",
      {
        userId: ISOLATION_IDS.schoolA.adminUserId,
        email: "teacher@sps.edu",
        role: "TEACHER",
      },
    );
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.errorCode).toBe("FORBIDDEN");
    }
  });

  it("enforces open-seat guard, idempotent lowest-rank promotion, stale offer expiry, and next-rank backfill", async () => {
    const runId = Math.random().toString(36).slice(2, 7);
    let gradeClassId = "";
    let gradeSectionId = "";
    let app1Id = "";
    let app2Id = "";

    let existingEnrolledCount = 0;
    await withTenant(schoolAId, async (tx) => {
      await tx
        .update(waitlist)
        .set({ isActive: false })
        .where(
          and(
            eq(waitlist.schoolId, schoolAId),
            eq(waitlist.academicYearId, academicYearAId),
            eq(waitlist.gradeAppliedFor, "CLASS_6"),
            eq(waitlist.isActive, true),
          ),
        );

      let cls = await tx.query.classes.findFirst({
        where: and(
          eq(classes.schoolId, schoolAId),
          eq(classes.academicYearId, academicYearAId),
          eq(classes.gradeLevel, "CLASS_6"),
        ),
      });
      if (!cls) {
        const [inserted] = await tx
          .insert(classes)
          .values({
            schoolId: schoolAId,
            academicYearId: academicYearAId,
            displayName: `Class 6 (${runId})`,
            gradeLevel: "CLASS_6",
            sortOrder: 60,
            isActive: true,
          })
          .returning();
        cls = inserted!;
      } else {
        await tx
          .update(classes)
          .set({ isActive: true, deletedAt: null })
          .where(and(eq(classes.id, cls.id), eq(classes.schoolId, schoolAId)));
      }
      gradeClassId = cls.id;

      // Deactivate earlier test sections in this class so capacity math is strictly 1-section
      await tx
        .update(sections)
        .set({ isActive: false })
        .where(
          and(eq(sections.schoolId, schoolAId), eq(sections.classId, gradeClassId)),
        );

      const priorStudents = await tx.query.students.findMany({
        where: and(
          eq(students.schoolId, schoolAId),
          eq(students.academicYearId, academicYearAId),
          eq(students.currentClassId, gradeClassId),
          eq(students.isActive, true),
        ),
        columns: { id: true },
      });

      const targetFullCapacity = Math.max(1, priorStudents.length + 1);
      const [sec] = await tx
        .insert(sections)
        .values({
          schoolId: schoolAId,
          classId: gradeClassId,
          name: `WL_${runId}`,
          capacity: targetFullCapacity,
          isActive: true,
        })
        .returning();
      gradeSectionId = sec!.id;

      await tx.insert(students).values({
        schoolId: schoolAId,
        academicYearId: academicYearAId,
        admissionNumber: `ADM-WL-${runId}`,
        firstNameEncrypted: encryptData("Existing"),
        lastNameEncrypted: encryptData("Student"),
        firstNameSearchHash: computeSearchHash("Existing"),
        lastNameSearchHash: computeSearchHash("Student"),
        dateOfBirth: new Date("2015-05-01"),
        gender: "MALE",
        category: "GENERAL",
        currentClassId: gradeClassId,
        currentSectionId: gradeSectionId,
        admissionDate: new Date(),
        isActive: true,
      });
      existingEnrolledCount = targetFullCapacity;

      const [a1] = await tx
        .insert(admissionApplications)
        .values({
          schoolId: schoolAId,
          academicYearId: academicYearAId,
          applicationNumber: `APP-WL1-${runId}`,
          applicantNameEncrypted: encryptData("First Waitlisted"),
          dateOfBirth: new Date("2015-06-01"),
          gender: "FEMALE",
          category: "GENERAL",
          gradeAppliedFor: "CLASS_6",
          fatherNameEncrypted: encryptData("Father 1"),
          motherNameEncrypted: encryptData("Mother 1"),
          primaryContactMobileEncrypted: encryptData("9876543211"),
          primaryContactEmailEncrypted: encryptData(`wl1_${runId}@example.com`),
          addressEncrypted: encryptData("Line 1"),
          pincode: "500001",
          status: "APPLIED",
        })
        .returning();
      app1Id = a1!.id;

      const [a2] = await tx
        .insert(admissionApplications)
        .values({
          schoolId: schoolAId,
          academicYearId: academicYearAId,
          applicationNumber: `APP-WL2-${runId}`,
          applicantNameEncrypted: encryptData("Second Waitlisted"),
          dateOfBirth: new Date("2015-07-01"),
          gender: "MALE",
          category: "GENERAL",
          gradeAppliedFor: "CLASS_6",
          fatherNameEncrypted: encryptData("Father 2"),
          motherNameEncrypted: encryptData("Mother 2"),
          primaryContactMobileEncrypted: encryptData("9876543212"),
          primaryContactEmailEncrypted: encryptData(`wl2_${runId}@example.com`),
          addressEncrypted: encryptData("Line 2"),
          pincode: "500001",
          status: "APPLIED",
        })
        .returning();
      app2Id = a2!.id;
    });

    const add1 = await WaitlistService.addToWaitlist(schoolAId, app1Id, adminActor);
    const add2 = await WaitlistService.addToWaitlist(schoolAId, app2Id, adminActor);
    expect(add1.success && add2.success).toBe(true);
    if (!add1.success || !add2.success) throw new Error("Waitlist add failed");
    expect(add1.rank).toBeLessThan(add2.rank);

    // 1. With 1 enrolled student and capacity = 1 -> 0 open seats -> skips promotion
    const t0 = new Date("2026-07-01T08:00:00Z");
    const runFull = await executeWaitlistAutomationJob({ schoolId: schoolAId }, t0);
    expect(runFull.totalOffered).toBe(0);
    expect(runFull.results[0]?.skippedGrades).toContain("CLASS_6");

    // 2. Open 1 seat (capacity = existingEnrolledCount + 1) -> promotes ONLY Rank #1
    await withTenant(schoolAId, async (tx) => {
      await tx
        .update(sections)
        .set({ capacity: existingEnrolledCount + 1 })
        .where(and(eq(sections.id, gradeSectionId), eq(sections.schoolId, schoolAId)));
    });

    const t1 = new Date("2026-07-02T08:00:00Z");
    const runOpen1 = await executeWaitlistAutomationJob({ schoolId: schoolAId }, t1);
    expect(runOpen1.totalOffered).toBe(1);
    expect(runOpen1.results[0]?.offeredWaitlistIds).toEqual([add1.waitlistId]);

    // 3. Re-running at same timestamp is strictly idempotent (0 additional promotions)
    const runIdempotent = await executeWaitlistAutomationJob(
      { schoolId: schoolAId },
      t1,
    );
    expect(runIdempotent.totalOffered).toBe(0);

    await withTenant(schoolAId, async (tx) => {
      const a1Row = await tx.query.admissionApplications.findFirst({
        where: eq(admissionApplications.id, app1Id),
      });
      expect(a1Row?.status).toBe("OFFER_LETTER");
      const offerSms = await tx.query.smsLogs.findFirst({
        where: and(
          eq(smsLogs.schoolId, schoolAId),
          eq(smsLogs.templateId, "WAITLIST_OFFER"),
        ),
      });
      expect(offerSms).toBeDefined();
    });

    // 4. Advance past 7-day offer expiry -> Rank #1 expires (OFFER_LETTER -> WITHDRAWN) AND Rank #2 gets offered
    const t2 = new Date(t1.getTime() + 8 * 86_400_000);
    const runExpireAndPromote = await executeWaitlistAutomationJob(
      { schoolId: schoolAId },
      t2,
    );
    expect(runExpireAndPromote.totalExpired).toBeGreaterThanOrEqual(1);
    expect(runExpireAndPromote.results[0]?.expiredWaitlistIds).toContain(
      add1.waitlistId,
    );
    expect(runExpireAndPromote.results[0]?.offeredWaitlistIds).toContain(
      add2.waitlistId,
    );

    await withTenant(schoolAId, async (tx) => {
      const [w1, a1, w2, a2] = await Promise.all([
        tx.query.waitlist.findFirst({ where: eq(waitlist.id, add1.waitlistId) }),
        tx.query.admissionApplications.findFirst({
          where: eq(admissionApplications.id, app1Id),
        }),
        tx.query.waitlist.findFirst({ where: eq(waitlist.id, add2.waitlistId) }),
        tx.query.admissionApplications.findFirst({
          where: eq(admissionApplications.id, app2Id),
        }),
      ]);
      expect(w1?.isActive).toBe(false);
      expect(a1?.status).toBe("WITHDRAWN");
      expect(w2?.offeredAt).not.toBeNull();
      expect(a2?.status).toBe("OFFER_LETTER");
    });
  });
});
