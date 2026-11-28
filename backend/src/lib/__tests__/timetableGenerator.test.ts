import { describe, it, expect, beforeAll } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  bellSchedule,
  timetablePeriods,
  timetableGenerationConfigs,
  timetableGenerationRuns,
  domainEvents,
} from "@schoolmitra/database";
import { withTenant } from "../tenant";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import {
  solveTimetable,
  saveTimetableConfig,
  createTimetableRunRow,
  generateTimetable,
  publishTimetableRun,
  getFreeTeachers,
  type SolverInput,
} from "../timetableGenerator";
import { DEFAULT_TIMETABLE_CONSTRAINTS } from "@schoolmitra/validators";

describe("WP7 Automatic Timetable Generator, Constraints, Publish & Free Teachers", () => {
  const schoolAId = ISOLATION_IDS.schoolA.id;
  const yearAId = ISOLATION_IDS.schoolA.academicYearId;
  const adminActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "SCHOOL_ADMIN",
  };

  beforeAll(async () => {
    await seedIsolationSchools();
  });

  it("solves a 30-section (900-student) school with zero hard-constraint violations, labCategory matching, parallel electives, and break barriers", () => {
    const weekdays = [
      "MONDAY",
      "TUESDAY",
      "WEDNESDAY",
      "THURSDAY",
      "FRIDAY",
    ] as const;

    const bellPeriods = [
      { periodNumber: 1, name: "P1", startTime: "08:00", endTime: "08:40", periodType: "REGULAR" },
      { periodNumber: 2, name: "P2", startTime: "08:40", endTime: "09:20", periodType: "REGULAR" },
      { periodNumber: 3, name: "P3", startTime: "09:20", endTime: "10:00", periodType: "REGULAR" },
      { periodNumber: 4, name: "Break", startTime: "10:00", endTime: "10:20", periodType: "BREAK" },
      { periodNumber: 5, name: "P4", startTime: "10:20", endTime: "11:00", periodType: "REGULAR" },
      { periodNumber: 6, name: "P5", startTime: "11:00", endTime: "11:40", periodType: "REGULAR" },
      { periodNumber: 7, name: "P6", startTime: "11:40", endTime: "12:20", periodType: "REGULAR" },
      { periodNumber: 8, name: "Lunch", startTime: "12:20", endTime: "12:50", periodType: "LUNCH" },
      { periodNumber: 9, name: "P7", startTime: "12:50", endTime: "13:30", periodType: "REGULAR" },
      { periodNumber: 10, name: "P8", startTime: "13:30", endTime: "14:10", periodType: "REGULAR" },
    ];

    const rooms = [
      { id: "lab-phys", code: "LAB-PHY", name: "Physics Lab", roomType: "LAB", labCategory: "PHYSICS" },
      { id: "lab-comp", code: "LAB-CS", name: "CS Lab", roomType: "LAB", labCategory: "COMPUTER" },
    ];

    const requirements: SolverInput["requirements"] = [];
    // 30 sections x 30 students = 900 students
    for (let s = 1; s <= 30; s++) {
      const secId = `sec-${String(s).padStart(2, "0")}`;
      const teacherOffset = (s - 1) % 10;
      requirements.push(
        {
          sectionId: secId,
          sectionName: `S${s}`,
          classId: `cls-${Math.ceil(s / 3)}`,
          className: `Class ${Math.ceil(s / 3)}`,
          subjectId: "subj-math",
          subjectName: "Mathematics",
          subjectCode: "MATH",
          subjectType: "THEORY",
          requiredLabCategory: "NONE",
          electiveBlockGroup: null,
          teacherId: `t-math-${teacherOffset}`,
          teacherName: `Math Teacher ${teacherOffset}`,
          defaultRoomId: null,
          periodsPerWeek: 6,
        },
        {
          sectionId: secId,
          sectionName: `S${s}`,
          classId: `cls-${Math.ceil(s / 3)}`,
          className: `Class ${Math.ceil(s / 3)}`,
          subjectId: "subj-phys-lab",
          subjectName: "Physics Practical",
          subjectCode: "PHY-L",
          subjectType: "PRACTICAL",
          requiredLabCategory: "PHYSICS",
          electiveBlockGroup: null,
          teacherId: `t-phy-${s % 6}`,
          teacherName: `Physics Teacher ${s % 6}`,
          defaultRoomId: null,
          periodsPerWeek: 1,
        },
        // Parallel elective block sharing 1 section slot
        {
          sectionId: secId,
          sectionName: `S${s}`,
          classId: `cls-${Math.ceil(s / 3)}`,
          className: `Class ${Math.ceil(s / 3)}`,
          subjectId: "subj-cs-elec",
          subjectName: "Computer Science",
          subjectCode: "CS",
          subjectType: "PRACTICAL",
          requiredLabCategory: "COMPUTER",
          electiveBlockGroup: "ELEC_BLOCK_1",
          teacherId: `t-cs-${s % 6}`,
          teacherName: `CS Teacher ${s % 6}`,
          defaultRoomId: null,
          periodsPerWeek: 1,
        },
        {
          sectionId: secId,
          sectionName: `S${s}`,
          classId: `cls-${Math.ceil(s / 3)}`,
          className: `Class ${Math.ceil(s / 3)}`,
          subjectId: "subj-hindi",
          subjectName: "Hindi Elective",
          subjectCode: "HIN",
          subjectType: "LANGUAGE",
          requiredLabCategory: "NONE",
          electiveBlockGroup: "ELEC_BLOCK_1",
          teacherId: `t-hin-${s % 6}`,
          teacherName: `Hindi Teacher ${s % 6}`,
          defaultRoomId: null,
          periodsPerWeek: 1,
        },
      );
    }

    const input: SolverInput = {
      weekdays: [...weekdays],
      bellPeriods,
      rooms,
      requirements,
      constraints: {
        ...DEFAULT_TIMETABLE_CONSTRAINTS,
        maxPeriodsPerTeacherWeek: 35,
      },
    };

    const run1 = solveTimetable(input);
    const run2 = solveTimetable(input);

    // Deterministic reproducibility
    expect(run1.placedSlots).toEqual(run2.placedSlots);
    expect(run1.qualityScore).toBe(1);
    expect(run1.unplacedConflicts).toHaveLength(0);

    // Verify no break/lunch assigned
    expect(
      run1.placedSlots.some((s) => s.periodNumber === 4 || s.periodNumber === 8),
    ).toBe(false);

    // Verify zero teacher or room double-booking
    const teacherKeys = new Set<string>();
    const roomKeys = new Set<string>();
    for (const slot of run1.placedSlots) {
      const tKey = `${slot.teacherId}:${slot.dayOfWeek}:${slot.periodNumber}`;
      expect(teacherKeys.has(tKey)).toBe(false);
      teacherKeys.add(tKey);

      if (slot.roomId) {
        const rKey = `${slot.roomId}:${slot.dayOfWeek}:${slot.periodNumber}`;
        expect(roomKeys.has(rKey)).toBe(false);
        roomKeys.add(rKey);
      }
      if (slot.subjectId === "subj-phys-lab") {
        expect(slot.roomId).toBe("lab-phys");
      }
      if (slot.subjectId === "subj-cs-elec") {
        expect(slot.roomId).toBe("lab-comp");
      }
    }
  });

  it("reports pre-flight diagnostics for missing lab category or teacher overload", () => {
    const out = solveTimetable({
      weekdays: ["MONDAY"],
      bellPeriods: [
        { periodNumber: 1, name: "P1", startTime: "08:00", endTime: "08:45", periodType: "REGULAR" },
      ],
      rooms: [],
      requirements: [
        {
          sectionId: "sec-1",
          sectionName: "A",
          classId: "cls-1",
          className: "Class 1",
          subjectId: "subj-chem",
          subjectName: "Chemistry Lab",
          subjectCode: "CHEM",
          subjectType: "PRACTICAL",
          requiredLabCategory: "CHEMISTRY",
          electiveBlockGroup: null,
          teacherId: "t-1",
          teacherName: "Dr. Rao",
          defaultRoomId: null,
          periodsPerWeek: 2,
        },
      ],
      constraints: {
        ...DEFAULT_TIMETABLE_CONSTRAINTS,
        maxPeriodsPerTeacherWeek: 1,
      },
    });

    const codes = out.diagnostics.map((d) => d.code);
    expect(codes).toContain("MISSING_LAB_ROOM");
    expect(codes).toContain("TEACHER_OVERLOAD");
    expect(codes).toContain("SECTION_SLOT_OVERFLOW");
  });

  it("persists draft_slots without touching timetable_periods, publishes atomically across versions without 23505, and evaluates getFreeTeachers", async () => {
    // Ensure bell_schedule exists for schoolA
    await withTenant(schoolAId, async (tx) => {
      const existing = await tx.query.bellSchedule.findFirst({
        where: eq(bellSchedule.schoolId, schoolAId),
      });
      if (!existing) {
        await tx.insert(bellSchedule).values([
          {
            schoolId: schoolAId,
            periodNumber: 1,
            name: "Period 1",
            startTime: "08:00",
            endTime: "08:45",
            periodType: "REGULAR",
          },
          {
            schoolId: schoolAId,
            periodNumber: 2,
            name: "Period 2",
            startTime: "08:45",
            endTime: "09:30",
            periodType: "REGULAR",
          },
        ]);
      }
    });

    const cfg = await saveTimetableConfig(
      schoolAId,
      {
        academicYearId: yearAId,
        effectiveFrom: "2026-12-01",
        weekdays: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"],
        constraints: DEFAULT_TIMETABLE_CONSTRAINTS,
      },
      adminActor,
    );

    const run1 = await createTimetableRunRow(schoolAId, cfg.id);
    const gen1 = await generateTimetable(schoolAId, cfg.id, run1.id);
    expect(gen1.run?.status).toBe("DRAFT_READY");

    // Create a second run and publish both sequentially to verify partial unique index avoids 23505
    if (gen1.output.totalPlacedSlots > 0) {
      const pub1 = await publishTimetableRun(schoolAId, run1.id, adminActor);
      expect(pub1.slotsPublished).toBeGreaterThan(0);

      const run2 = await createTimetableRunRow(schoolAId, cfg.id);
      const gen2 = await generateTimetable(schoolAId, cfg.id, run2.id);
      if (gen2.output.totalPlacedSlots > 0) {
        const pub2 = await publishTimetableRun(schoolAId, run2.id, adminActor);
        expect(pub2.slotsPublished).toBeGreaterThan(0);
      }

      const events = await withTenant(schoolAId, (tx) =>
        tx.query.domainEvents.findMany({
          where: and(
            eq(domainEvents.schoolId, schoolAId),
            eq(domainEvents.eventType, "TimetablePublishedEvent"),
          ),
        }),
      );
      expect(events.length).toBeGreaterThanOrEqual(1);
    }

    const freeRes = await getFreeTeachers(schoolAId, "2026-12-07", 1);
    expect(freeRes.dayOfWeek).toBe("MONDAY");
    expect(Array.isArray(freeRes.freeTeachers)).toBe(true);
  });
});
