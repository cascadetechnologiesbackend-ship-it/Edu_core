import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { withTenant } from "@schoolmitra/database";
import {
  exams,
  examTypes,
  examSchedules,
  examRoomAllocations,
  examRoomInvigilators,
  examSeatings,
  classes,
  sections,
  subjects,
  rooms,
  students,
  studentMedicalRecords,
} from "@schoolmitra/database/schema";
import { and, eq, inArray } from "drizzle-orm";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import {
  proposeAllocation,
  allocateSeating,
  publishSeating,
  getSeatingGrid,
  SeatingError,
} from "../examSeatingEngine";
import { checkSeatingRoomConflicts } from "../timetableClashEngine";
import { encryptData } from "../encryption";

describe("WP4: examSeatingEngine (CWSN ground-floor, interleaving, capacity, versioning & grid copy modes)", () => {
  const schoolId = ISOLATION_IDS.schoolA.id;
  const academicYearId = ISOLATION_IDS.schoolA.academicYearId;
  const actor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "EXAM_COORDINATOR",
  };

  const examId = crypto.randomUUID();
  const classId = crypto.randomUUID();
  const secAId = crypto.randomUUID();
  const secBId = crypto.randomUUID();
  const subjectId = crypto.randomUUID();
  const subject2Id = crypto.randomUUID();
  const scheduleId = crypto.randomUUID();
  const scheduleOverlapId = crypto.randomUUID();
  const groundRoomId = crypto.randomUUID();
  const upperRoomId = crypto.randomUUID();
  const createdStudentIds: string[] = [];
  const tag = Math.random().toString(36).slice(2, 7).toUpperCase();
  const examDate = "2026-12-18";

  beforeAll(async () => {
    await seedIsolationSchools();

    await withTenant(schoolId, async (tx) => {
      const [cls] = await tx
        .insert(classes)
        .values({
          id: classId,
          schoolId,
          academicYearId,
          gradeLevel: "CLASS_8",
          displayName: `Class 8-${tag}`,
          sortOrder: 88,
          isActive: true,
        })
        .returning();

      await tx.insert(sections).values([
        { id: secAId, schoolId, classId: cls!.id, name: "A", capacity: 30, isActive: true },
        { id: secBId, schoolId, classId: cls!.id, name: "B", capacity: 30, isActive: true },
      ]);

      await tx.insert(subjects).values([
        {
          id: subjectId,
          schoolId,
          name: `WP4 Math ${tag}`,
          code: `WM${tag}`,
          subjectType: "THEORY",
          isActive: true,
        },
        {
          id: subject2Id,
          schoolId,
          name: `WP4 Science ${tag}`,
          code: `WS${tag}`,
          subjectType: "THEORY",
          isActive: true,
        },
      ]);

      await tx.insert(exams).values({
        id: examId,
        schoolId,
        academicYearId,
        examTypeId: ISOLATION_IDS.schoolA.examTypeId,
        name: `WP4 Term Exam ${tag}`,
        startDate: new Date(`${examDate}T00:00:00Z`),
        endDate: new Date("2026-12-25T00:00:00Z"),
        isBoardExam: false,
      });

      await tx.insert(examSchedules).values([
        {
          id: scheduleId,
          schoolId,
          examId,
          classId: cls!.id,
          subjectId,
          examDate,
          startTime: "09:30",
          durationMinutes: 180,
          maxMarks: "100.00",
          passingMarks: "33.00",
        },
        {
          id: scheduleOverlapId,
          schoolId,
          examId,
          classId: cls!.id,
          subjectId: subject2Id,
          examDate,
          startTime: "10:00",
          durationMinutes: 120,
          maxMarks: "100.00",
          passingMarks: "33.00",
        },
      ]);

      await tx.insert(rooms).values([
        {
          id: groundRoomId,
          schoolId,
          code: `G01_${tag}`,
          name: "Ground Accessible Hall",
          floor: 0,
          capacity: 3,
          roomType: "CLASSROOM",
          isWheelchairAccessible: true,
          isExamUsable: true,
          isActive: true,
        },
        {
          id: upperRoomId,
          schoolId,
          code: `F201_${tag}`,
          name: "Second Floor Room",
          floor: 2,
          capacity: 4,
          roomType: "CLASSROOM",
          isWheelchairAccessible: false,
          isExamUsable: true,
          isActive: true,
        },
      ]);

      // 6 eligible active students (2 CWSN: 1 via operational flag + 1 via encrypted medical record; 4 general across A/B)
      // + 1 mid-term future-effective student excluded by effectiveFromDate
      const specs = [
        { adm: `ADM-${tag}-01`, sec: secAId, roll: "1", cwsn: true, scribe: true, med: null, eff: "2026-04-01" },
        { adm: `ADM-${tag}-02`, sec: secBId, roll: "2", cwsn: false, scribe: false, med: JSON.stringify({ disabilityPercentage: 50, wheelchair: true }), eff: "2026-04-01" },
        { adm: `ADM-${tag}-03`, sec: secAId, roll: "3", cwsn: false, scribe: false, med: null, eff: "2026-04-01" },
        { adm: `ADM-${tag}-04`, sec: secAId, roll: "4", cwsn: false, scribe: false, med: null, eff: "2026-04-01" },
        { adm: `ADM-${tag}-05`, sec: secBId, roll: "5", cwsn: false, scribe: false, med: null, eff: "2026-04-01" },
        { adm: `ADM-${tag}-06`, sec: secBId, roll: "6", cwsn: false, scribe: false, med: null, eff: "2026-04-01" },
        { adm: `ADM-${tag}-FUTURE`, sec: secAId, roll: "99", cwsn: false, scribe: false, med: null, eff: "2026-12-28" },
      ];

      for (const sp of specs) {
        const sid = crypto.randomUUID();
        createdStudentIds.push(sid);

        await tx.insert(students).values({
          id: sid,
          schoolId,
          academicYearId,
          admissionNumber: sp.adm,
          firstNameEncrypted: encryptData(`Student`),
          lastNameEncrypted: encryptData(sp.roll),
          dateOfBirth: new Date("2012-01-01T00:00:00Z"),
          gender: "FEMALE",
          category: "GENERAL",
          admissionDate: new Date("2026-04-01T00:00:00Z"),
          currentClassId: cls!.id,
          currentSectionId: sp.sec,
          rollNumber: sp.roll,
          isCwsn: sp.cwsn,
          cwsnNeedsScribe: sp.scribe,
          cwsnCompensatoryMinutesPerHour: sp.scribe ? 20 : 0,
          effectiveFromDate: sp.eff,
          isActive: true,
        });

        if (sp.med) {
          await tx.insert(studentMedicalRecords).values({
            studentId: sid,
            schoolId,
            disabilitiesEncrypted: encryptData(sp.med),
            lastUpdatedById: actor.userId,
          });
        }
      }
    });
  });

  afterAll(async () => {
    await withTenant(schoolId, async (tx) => {
      await tx.delete(examSeatings).where(eq(examSeatings.examId, examId));
      await tx.delete(examRoomAllocations).where(eq(examRoomAllocations.examId, examId));
      await tx.delete(examSchedules).where(eq(examSchedules.examId, examId));
      await tx.delete(exams).where(eq(exams.id, examId));
      if (createdStudentIds.length > 0) {
        await tx
          .delete(studentMedicalRecords)
          .where(inArray(studentMedicalRecords.studentId, createdStudentIds));
        await tx.delete(students).where(inArray(students.id, createdStudentIds));
      }
      await tx.delete(rooms).where(inArray(rooms.id, [groundRoomId, upperRoomId]));
      await tx.delete(sections).where(inArray(sections.id, [secAId, secBId]));
      await tx.delete(classes).where(eq(classes.id, classId));
      await tx.delete(subjects).where(inArray(subjects.id, [subjectId, subject2Id]));
    });
  });

  it("proposes rooms cleanly, detects CWSN count via operational & encrypted medical records, and excludes future effectiveFromDate", async () => {
    const proposal = await proposeAllocation({ schoolId, examId, scheduleId });
    expect(proposal.totalActiveStudents).toBe(6);
    expect(proposal.cwsnCount).toBe(2);
    expect(proposal.scribeCount).toBe(1);
    expect(proposal.hasSufficientAccessibleCapacity).toBe(true);
    expect(proposal.hasSufficientTotalCapacity).toBe(true);
  });

  it("fails closed with INSUFFICIENT_ACCESSIBLE_CAPACITY if CWSN students exceed selected accessible seats", async () => {
    await expect(
      allocateSeating({
        schoolId,
        examId,
        scheduleId,
        roomAssignments: [
          { roomId: upperRoomId, capacityOverride: 6 }, // non-accessible floor 2
        ],
        strategy: { cwsnGroundFloorFirst: true },
        actor,
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_ACCESSIBLE_CAPACITY" });
  });

  it("fails closed with ROOM_CAPACITY_EXCEEDED if total capacity is below candidates", async () => {
    await expect(
      allocateSeating({
        schoolId,
        examId,
        scheduleId,
        roomAssignments: [{ roomId: groundRoomId, capacityOverride: 3 }],
        actor,
      }),
    ).rejects.toMatchObject({ code: "ROOM_CAPACITY_EXCEEDED" });
  });

  it("allocates CWSN front-row ground-floor seats, interleaves sections, assigns deterministic numbers, and strips CWSN notes on NOTICE_BOARD", async () => {
    const alloc = await allocateSeating({
      schoolId,
      examId,
      scheduleId,
      roomAssignments: [
        {
          roomId: groundRoomId,
          invigilators: [
            { userId: ISOLATION_IDS.schoolA.teacherA1UserId, role: "SCRIBE_SUPERVISOR" },
          ],
        },
        {
          roomId: upperRoomId,
          invigilators: [
            { userId: ISOLATION_IDS.schoolA.teacherA2UserId, role: "CHIEF" },
          ],
        },
      ],
      strategy: { interleaveSections: true, cwsnGroundFloorFirst: true, colsPerRow: 5 },
      actor,
    });

    expect(alloc.status).toBe("DRAFT");
    expect(alloc.version).toBe(1);
    expect(alloc.seatsAllocated).toBe(6);
    expect(alloc.cwsnAccommodated).toBe(2);

    // Invigilator Copy shows operational CWSN notes & compensatory minutes
    const invGrid = await getSeatingGrid({ schoolId, scheduleId, mode: "INVIGILATOR" });
    const groundRoomGrid = invGrid.rooms.find((r) => r.roomId === groundRoomId)!;
    const cwsnSeats = groundRoomGrid.seats.filter((s) => s.requiresGroundFloor);
    expect(cwsnSeats.length).toBe(2);
    expect(cwsnSeats[0]!.seatNumber).toBe(`RG01${tag}-1A`);
    expect(cwsnSeats[0]!.compensatoryMinutes).toBe(60); // 180m / 60 * 20
    expect(cwsnSeats[0]!.cwsnAccommodationNote).toContain("Scribe");
    // Ensure clinical disabilityPercentage is NEVER exposed
    expect(cwsnSeats[1]!.cwsnAccommodationNote).not.toContain("50%");

    // Verify section round-robin interleaving across general seats in F201
    const upperRoomGrid = invGrid.rooms.find((r) => r.roomId === upperRoomId)!;
    expect(upperRoomGrid.seats.map((s) => s.sectionName)).toEqual([
      "A",
      "B",
      "A",
      "B",
    ]);

    // Notice-Board Copy strips ALL CWSN accommodation indicators & notes
    const boardGrid = await getSeatingGrid({ schoolId, scheduleId, mode: "NOTICE_BOARD" });
    for (const r of boardGrid.rooms) {
      for (const s of r.seats) {
        expect(s.requiresGroundFloor).toBe(false);
        expect(s.compensatoryMinutes).toBe(0);
        expect(s.cwsnAccommodationNote).toBeNull();
        expect(s.isCwsn).toBe(false);
        expect(s.cwsnNeedsScribe).toBe(false);
      }
    }
  });

  it("blocks room double-booking across overlapping exam schedules via checkSeatingRoomConflicts", async () => {
    const conflict = await checkSeatingRoomConflicts({
      schoolId,
      scheduleId: scheduleOverlapId,
      examDate,
      startTime: "10:00",
      durationMinutes: 120,
      roomIds: [groundRoomId],
      invigilatorIds: [ISOLATION_IDS.schoolA.teacherA1UserId],
    });
    expect(conflict.hasConflict).toBe(true);
    expect(conflict.conflicts.some((c) => c.type === "ROOM")).toBe(true);
    expect(conflict.conflicts.some((c) => c.type === "INVIGILATOR")).toBe(true);
  });

  it("publishes seating, blocks overwriting without confirmRegenerate, and creates v2 leaving v1 immutable", async () => {
    const pub = await publishSeating({ schoolId, examId, scheduleId, actor });
    expect(pub.status).toBe("PUBLISHED");
    expect(pub.version).toBe(1);

    await expect(
      allocateSeating({
        schoolId,
        examId,
        scheduleId,
        roomAssignments: [{ roomId: groundRoomId }, { roomId: upperRoomId }],
        confirmRegenerate: false,
        actor,
      }),
    ).rejects.toMatchObject({ code: "PUBLISHED_SEATING_EXISTS" });

    const regen = await allocateSeating({
      schoolId,
      examId,
      scheduleId,
      roomAssignments: [{ roomId: groundRoomId }, { roomId: upperRoomId }],
      confirmRegenerate: true,
      actor,
    });
    expect(regen.version).toBe(2);
    expect(regen.status).toBe("DRAFT");

    // Prior v1 published rows preserved with isCurrent=false
    const v1Rows = await withTenant(schoolId, async (tx) => {
      return await tx.query.examRoomAllocations.findMany({
        where: and(
          eq(examRoomAllocations.scheduleId, scheduleId),
          eq(examRoomAllocations.version, 1),
        ),
      });
    });
    expect(v1Rows.length).toBe(2);
    expect(v1Rows.every((r) => r.status === "PUBLISHED" && !r.isCurrent)).toBe(true);
  });
});
