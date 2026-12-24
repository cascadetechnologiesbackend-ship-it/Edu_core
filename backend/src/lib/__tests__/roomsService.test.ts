import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import {
  RoomsService,
  normalizeRoomCode,
  validateRoomCapacity,
  validateLabCategory,
  validateSectionRoom,
} from "../roomsService";
import { schoolProfileUpdateSchema } from "@schoolmitra/validators";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import { withTenant } from "@schoolmitra/database";
import {
  rooms,
  sections,
  timetablePeriods,
  examSchedules,
  exams,
  subjects,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database/schema";
import { eq, and, inArray } from "drizzle-orm";

const dbUrl =
  process.env.MIGRATION_DATABASE_URL ||
  process.env.DATABASE_URL ||
  "postgresql://schoolmitra:schoolmitra_dev@127.0.0.1:5444/schoolmitra_erp";

describe("WP1: RoomsService Business Logic, Canonicalization & Tenant Isolation", () => {
  let pool: Pool;
  const schoolA = ISOLATION_IDS.schoolA.id;
  const schoolB = ISOLATION_IDS.schoolB.id;
  const actorA = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "SCHOOL_ADMIN",
  };
  const actorB = {
    userId: ISOLATION_IDS.schoolB.adminUserId,
    email: ISOLATION_IDS.schoolB.adminEmail,
    role: "SCHOOL_ADMIN",
  };

  const runId = Math.random().toString(36).substring(2, 7).toUpperCase();
  const createdRoomIdsA: string[] = [];
  const createdRoomIdsB: string[] = [];
  const createdSectionIds: string[] = [];
  const createdPeriodIds: string[] = [];
  const createdScheduleIds: string[] = [];
  let testExamId: string;
  let testSubjectId: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: dbUrl });
    await seedIsolationSchools();

    await withTenant(schoolA, async (tx) => {
      const [sub] = await tx
        .insert(subjects)
        .values({
          schoolId: schoolA,
          name: `RoomTestSubj_${runId}`,
          code: `RTS_${runId}`,
          subjectType: "THEORY",
        })
        .returning();
      testSubjectId = sub!.id;

      const [exam] = await tx
        .insert(exams)
        .values({
          schoolId: schoolA,
          academicYearId: ISOLATION_IDS.schoolA.academicYearId,
          examTypeId: ISOLATION_IDS.schoolA.examTypeId,
          name: `RoomTestExam_${runId}`,
          startDate: new Date("2026-11-01"),
          endDate: new Date("2026-11-15"),
        })
        .returning();
      testExamId = exam!.id;
    });
  });

  afterAll(async () => {
    try {
      await withTenant(schoolA, async (tx) => {
        if (createdScheduleIds.length > 0) {
          await tx
            .delete(examSchedules)
            .where(inArray(examSchedules.id, createdScheduleIds));
        }
        if (createdPeriodIds.length > 0) {
          await tx
            .delete(timetablePeriods)
            .where(inArray(timetablePeriods.id, createdPeriodIds));
        }
        if (createdSectionIds.length > 0) {
          await tx.delete(sections).where(inArray(sections.id, createdSectionIds));
        }
        if (testExamId) {
          await tx.delete(exams).where(eq(exams.id, testExamId));
        }
        if (testSubjectId) {
          await tx.delete(subjects).where(eq(subjects.id, testSubjectId));
        }
        if (createdRoomIdsA.length > 0) {
          await tx.delete(rooms).where(inArray(rooms.id, createdRoomIdsA));
        }
      });
      if (createdRoomIdsB.length > 0) {
        await withTenant(schoolB, async (tx) => {
          await tx.delete(rooms).where(inArray(rooms.id, createdRoomIdsB));
        });
      }
    } finally {
      await pool.end();
    }
  });

  it("1. Pure helpers: normalizeRoomCode canonicalizes whitespace/case and validateRoomCapacity bounds 1..999", () => {
    expect(normalizeRoomCode("  r-12 ")).toBe("R-12");
    expect(normalizeRoomCode("Lab-A")).toBe("LAB-A");
    expect(validateRoomCapacity(0)).toBe(false);
    expect(validateRoomCapacity(-5)).toBe(false);
    expect(validateRoomCapacity(1000)).toBe(false);
    expect(validateRoomCapacity(30.5)).toBe(false);
    expect(validateRoomCapacity(1)).toBe(true);
    expect(validateRoomCapacity(30)).toBe(true);
    expect(validateRoomCapacity(999)).toBe(true);
  });

  it("2. BL2: upsertRoom rejects capacity outside 1..999 and canonicalizes code + enforces school uniqueness + audit/outbox", async () => {
    const capZero = await RoomsService.upsertRoom(
      schoolA,
      { code: `CAP0-${runId}`, name: "Bad Cap 0", capacity: 0 },
      actorA,
    );
    expect(capZero.success).toBe(false);
    expect(capZero.errorCode).toBe("INVALID_CAPACITY");

    const capThousand = await RoomsService.upsertRoom(
      schoolA,
      { code: `CAP1K-${runId}`, name: "Bad Cap 1000", capacity: 1000 },
      actorA,
    );
    expect(capThousand.success).toBe(false);
    expect(capThousand.errorCode).toBe("INVALID_CAPACITY");

    const codeRaw = `  r-${runId.toLowerCase()} `;
    const expectedCode = `R-${runId}`;
    const created = await RoomsService.upsertRoom(
      schoolA,
      {
        code: codeRaw,
        name: `Room ${runId}`,
        building: "Main Block",
        floor: 1,
        capacity: 45,
        roomType: "LAB",
        isExamUsable: true,
      },
      actorA,
    );

    expect(created.success).toBe(true);
    expect(created.room?.code).toBe(expectedCode);
    expect(created.room?.capacity).toBe(45);
    createdRoomIdsA.push(created.room!.id);

    // Duplicate check with different case/whitespace in same school
    const dup = await RoomsService.upsertRoom(
      schoolA,
      { code: `r-${runId.toLowerCase()}`, name: "Dup Room", capacity: 30 },
      actorA,
    );
    expect(dup.success).toBe(false);
    expect(dup.errorCode).toBe("ROOM_CODE_EXISTS");

    // Same code allowed in School B (tenant-scoped uniqueness)
    const createdB = await RoomsService.upsertRoom(
      schoolB,
      { code: expectedCode, name: `School B Room ${runId}`, capacity: 40 },
      actorB,
    );
    expect(createdB.success).toBe(true);
    createdRoomIdsB.push(createdB.room!.id);

    // Verify School B does not see School A's room and School A has audit + domainEvent
    const listB = await RoomsService.listRooms(schoolB);
    expect(listB.some((r) => r.id === created.room!.id)).toBe(false);
    expect(listB.some((r) => r.id === createdB.room!.id)).toBe(true);

    const { audits, events } = await withTenant(schoolA, async (tx) => {
      const audits = await tx.query.auditLogs.findMany({
        where: and(
          eq(auditLogs.schoolId, schoolA),
          eq(auditLogs.tableName, "rooms"),
          eq(auditLogs.recordId, created.room!.id),
        ),
      });
      const events = await tx.query.domainEvents.findMany({
        where: and(
          eq(domainEvents.schoolId, schoolA),
          eq(domainEvents.aggregateId, created.room!.id),
        ),
      });
      return { audits, events };
    });

    expect(audits.length).toBeGreaterThanOrEqual(1);
    expect(events.some((e) => e.eventType === "RoomCreatedEvent")).toBe(true);
  });

  it("3. BL3: validateSectionRoom enforces same-school tenancy", async () => {
    const roomA = await RoomsService.upsertRoom(
      schoolA,
      { code: `TEN-${runId}`, name: "Tenant A Room", capacity: 35 },
      actorA,
    );
    expect(roomA.success).toBe(true);
    createdRoomIdsA.push(roomA.room!.id);

    const validA = await withTenant(schoolA, (tx) =>
      validateSectionRoom(tx, schoolA, roomA.room!.id),
    );
    expect(validA.code).toBe(`TEN-${runId}`);

    await expect(
      withTenant(schoolB, (tx) =>
        validateSectionRoom(tx, schoolB, roomA.room!.id),
      ),
    ).rejects.toThrow("INVALID_ROOM");
  });

  it("4. BL1: softDeleteRoom blocks ROOM_IN_USE across section, timetable_period, and exam_schedule, then succeeds once unlinked", async () => {
    const res = await RoomsService.upsertRoom(
      schoolA,
      { code: `DEL-${runId}`, name: "In-Use Guard Room", capacity: 32 },
      actorA,
    );
    expect(res.success).toBe(true);
    const roomId = res.room!.id;
    createdRoomIdsA.push(roomId);

    // A) Blocked by active section
    const sec = await withTenant(schoolA, async (tx) => {
      const [inserted] = await tx
        .insert(sections)
        .values({
          schoolId: schoolA,
          classId: ISOLATION_IDS.schoolA.classId,
          name: `S_${runId}`,
          capacity: 30,
          roomId,
          roomNumber: `DEL-${runId}`,
          isActive: true,
        })
        .returning();
      return inserted!;
    });
    createdSectionIds.push(sec.id);

    const delBlockedSec = await RoomsService.softDeleteRoom(schoolA, roomId, actorA);
    expect(delBlockedSec.success).toBe(false);
    expect(delBlockedSec.errorCode).toBe("ROOM_IN_USE");
    expect(delBlockedSec.referencingEntities?.some((e) => e.type === "SECTION")).toBe(true);

    // Unlink section & insert timetable period
    const period = await withTenant(schoolA, async (tx) => {
      await tx
        .update(sections)
        .set({ roomId: null, isActive: false })
        .where(eq(sections.id, sec.id));

      const [inserted] = await tx
        .insert(timetablePeriods)
        .values({
          schoolId: schoolA,
          sectionId: sec.id,
          academicYearId: ISOLATION_IDS.schoolA.academicYearId,
          dayOfWeek: "TUESDAY",
          periodNumber: 3,
          startTime: "10:00",
          endTime: "10:45",
          roomId,
          roomNumber: `DEL-${runId}`,
          isActive: true,
        })
        .returning();
      return inserted!;
    });
    createdPeriodIds.push(period.id);

    // B) Blocked by active timetable period
    const delBlockedPeriod = await RoomsService.softDeleteRoom(schoolA, roomId, actorA);
    expect(delBlockedPeriod.success).toBe(false);
    expect(delBlockedPeriod.errorCode).toBe("ROOM_IN_USE");
    expect(
      delBlockedPeriod.referencingEntities?.some((e) => e.type === "TIMETABLE_PERIOD"),
    ).toBe(true);

    const sched = await withTenant(schoolA, async (tx) => {
      await tx
        .update(timetablePeriods)
        .set({ roomId: null, isActive: false })
        .where(eq(timetablePeriods.id, period.id));

      const [inserted] = await tx
        .insert(examSchedules)
        .values({
          schoolId: schoolA,
          examId: testExamId,
          classId: ISOLATION_IDS.schoolA.classId,
          subjectId: testSubjectId,
          examDate: "2026-11-10",
          startTime: "10:00:00",
          durationMinutes: 120,
          roomId,
          roomNumber: `DEL-${runId}`,
          maxMarks: "100.00",
          passingMarks: "33.00",
        })
        .returning();
      return inserted!;
    });
    createdScheduleIds.push(sched.id);

    // C) Blocked by exam schedule
    const delBlockedExam = await RoomsService.softDeleteRoom(schoolA, roomId, actorA);
    expect(delBlockedExam.success).toBe(false);
    expect(delBlockedExam.errorCode).toBe("ROOM_IN_USE");
    expect(
      delBlockedExam.referencingEntities?.some((e) => e.type === "EXAM_SCHEDULE"),
    ).toBe(true);

    // Clear exam schedule reference -> now soft delete succeeds
    await withTenant(schoolA, async (tx) => {
      await tx
        .update(examSchedules)
        .set({ roomId: null })
        .where(eq(examSchedules.id, sched.id));
    });

    const delOk = await RoomsService.softDeleteRoom(schoolA, roomId, actorA);
    expect(delOk.success).toBe(true);

    const roomAfter = await withTenant(schoolA, async (tx) =>
      tx.query.rooms.findFirst({ where: eq(rooms.id, roomId) }),
    );
    expect(roomAfter?.deletedAt).not.toBeNull();
    expect(roomAfter?.isActive).toBe(false);
  });

  it("5. Backfill: backfillRoomsFromSections canonicalizes legacy strings, links sections, and is idempotent", async () => {
    const rawLower = `  bf-${runId.toLowerCase()} `;
    const canonicalCode = `BF-${runId}`;

    const { sec1, sec2, secEmpty } = await withTenant(schoolA, async (tx) => {
      const [sec1] = await tx
        .insert(sections)
        .values({
          schoolId: schoolA,
          classId: ISOLATION_IDS.schoolA.classId,
          name: `BF1_${runId}`,
          capacity: 30,
          roomNumber: rawLower,
          roomId: null,
          isActive: true,
        })
        .returning();

      const [sec2] = await tx
        .insert(sections)
        .values({
          schoolId: schoolA,
          classId: ISOLATION_IDS.schoolA.classId,
          name: `BF2_${runId}`,
          capacity: 30,
          roomNumber: canonicalCode,
          roomId: null,
          isActive: true,
        })
        .returning();

      const [secEmpty] = await tx
        .insert(sections)
        .values({
          schoolId: schoolA,
          classId: ISOLATION_IDS.schoolA.classId,
          name: `BFE_${runId}`,
          capacity: 30,
          roomNumber: "   ",
          roomId: null,
          isActive: true,
        })
        .returning();

      return { sec1: sec1!, sec2: sec2!, secEmpty: secEmpty! };
    });

    createdSectionIds.push(sec1.id, sec2.id, secEmpty.id);

    const first = await RoomsService.backfillRoomsFromSections(schoolA, actorA);
    expect(first.success).toBe(true);
    expect(first.createdCount).toBeGreaterThanOrEqual(1);
    expect(first.linkedCount).toBeGreaterThanOrEqual(2);

    const { bfRoom, updatedSec1, updatedSec2, updatedSecEmpty } = await withTenant(
      schoolA,
      async (tx) => {
        const bfRoom = await tx.query.rooms.findFirst({
          where: and(eq(rooms.schoolId, schoolA), eq(rooms.code, canonicalCode)),
        });
        const updatedSec1 = await tx.query.sections.findFirst({ where: eq(sections.id, sec1.id) });
        const updatedSec2 = await tx.query.sections.findFirst({ where: eq(sections.id, sec2.id) });
        const updatedSecEmpty = await tx.query.sections.findFirst({
          where: eq(sections.id, secEmpty.id),
        });
        return { bfRoom, updatedSec1, updatedSec2, updatedSecEmpty };
      },
    );

    expect(bfRoom).toBeTruthy();
    expect(bfRoom!.capacity).toBe(30);
    expect(bfRoom!.roomType).toBe("CLASSROOM");
    expect(bfRoom!.isExamUsable).toBe(true);
    createdRoomIdsA.push(bfRoom!.id);

    expect(updatedSec1?.roomId).toBe(bfRoom!.id);
    expect(updatedSec2?.roomId).toBe(bfRoom!.id);
    expect(updatedSecEmpty?.roomId).toBeNull();

    // Idempotent second run
    const second = await RoomsService.backfillRoomsFromSections(schoolA, actorA);
    expect(second.success).toBe(true);
    expect(second.createdCount).toBe(0);
    expect(second.linkedCount).toBe(0);
  });

  it("6. WP1 Delta: enforces BL2 labCategory constraint, BL4 CWSN accessible exam query, and 11-digit nullable school udiseCode", async () => {
    expect(validateLabCategory("CLASSROOM", "PHYSICS")).toBe(false);
    expect(validateLabCategory("CLASSROOM", "NONE")).toBe(true);
    expect(validateLabCategory("LAB", "PHYSICS")).toBe(true);

    // BL2 rejects non-NONE labCategory on non-LAB room
    const invalidClassroomLab = await RoomsService.upsertRoom(
      schoolA,
      {
        code: `BL2-BAD-${runId}`,
        name: "Invalid Classroom Lab",
        capacity: 30,
        roomType: "CLASSROOM",
        labCategory: "PHYSICS",
      },
      actorA,
    );
    expect(invalidClassroomLab.success).toBe(false);
    expect(invalidClassroomLab.errorCode).toBe("INVALID_INPUT");

    // Valid LAB with PHYSICS category & upper floor non-wheelchair
    const validLab = await RoomsService.upsertRoom(
      schoolA,
      {
        code: `LAB-PHY-${runId}`,
        name: "Physics Lab",
        floor: 2,
        capacity: 30,
        roomType: "LAB",
        labCategory: "PHYSICS",
        isWheelchairAccessible: false,
        isExamUsable: true,
      },
      actorA,
    );
    expect(validLab.success).toBe(true);
    expect(validLab.room?.labCategory).toBe("PHYSICS");
    createdRoomIdsA.push(validLab.room!.id);

    // BL4: ground floor (floor 0) exam usable
    const groundHall = await RoomsService.upsertRoom(
      schoolA,
      {
        code: `CWSN-GF-${runId}`,
        name: "Ground Floor Hall",
        floor: 0,
        capacity: 60,
        roomType: "HALL",
        isWheelchairAccessible: false,
        isExamUsable: true,
      },
      actorA,
    );
    expect(groundHall.success).toBe(true);
    createdRoomIdsA.push(groundHall.room!.id);

    // BL4: upper floor (floor 2) explicitly wheelchair-accessible exam usable
    const upperAccessible = await RoomsService.upsertRoom(
      schoolA,
      {
        code: `CWSN-WC-${runId}`,
        name: "Wheelchair Upper Room",
        floor: 2,
        capacity: 35,
        roomType: "CLASSROOM",
        isWheelchairAccessible: true,
        isExamUsable: true,
      },
      actorA,
    );
    expect(upperAccessible.success).toBe(true);
    createdRoomIdsA.push(upperAccessible.room!.id);

    // Non-exam-usable ground room must be excluded from listAccessibleExamRooms
    const groundNonExam = await RoomsService.upsertRoom(
      schoolA,
      {
        code: `NOEXAM-GF-${runId}`,
        name: "Ground Store Library",
        floor: 0,
        capacity: 25,
        roomType: "LIBRARY",
        isWheelchairAccessible: true,
        isExamUsable: false,
      },
      actorA,
    );
    expect(groundNonExam.success).toBe(true);
    createdRoomIdsA.push(groundNonExam.room!.id);

    const accessibleRooms = await RoomsService.listAccessibleExamRooms(schoolA);
    const accessibleCodes = new Set(accessibleRooms.map((r) => r.code));
    expect(accessibleCodes.has(`CWSN-GF-${runId}`)).toBe(true);
    expect(accessibleCodes.has(`CWSN-WC-${runId}`)).toBe(true);
    expect(accessibleCodes.has(`LAB-PHY-${runId}`)).toBe(false);
    expect(accessibleCodes.has(`NOEXAM-GF-${runId}`)).toBe(false);

    // Nullable + exact 11-digit school UDISE validation
    expect(schoolProfileUpdateSchema.parse({ udiseCode: "" }).udiseCode).toBeNull();
    expect(
      schoolProfileUpdateSchema.parse({ udiseCode: "27251101904" }).udiseCode,
    ).toBe("27251101904");
    expect(() =>
      schoolProfileUpdateSchema.parse({ udiseCode: "1234567890" }),
    ).toThrow(/11 numeric digits/i);
    expect(() =>
      schoolProfileUpdateSchema.parse({ udiseCode: "0701010010A" }),
    ).toThrow(/11 numeric digits/i);
  });
});
