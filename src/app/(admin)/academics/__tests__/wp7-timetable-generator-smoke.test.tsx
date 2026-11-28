import { describe, it, expect } from "vitest";
import {
  canRoleAccessRoute,
  saveTimetableConfigSchema,
  getFreeTeachersSchema,
} from "@schoolmitra/validators";

describe("WP7 Timetable Generator, Compare, Bell Schedule & Teacher PWA Smoke", () => {
  it("enforces RBAC on generator, compare, bell-schedule, and teacher timetable routes", () => {
    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/academics/timetable/generator")).toBe(true);
    expect(canRoleAccessRoute("PRINCIPAL", "/academics/timetable/generator")).toBe(true);
    expect(canRoleAccessRoute("SUPER_ADMIN", "/academics/timetable/generator")).toBe(true);
    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/academics/timetable/compare/run-1")).toBe(true);
    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/academics/setup/bell-schedule")).toBe(true);

    expect(canRoleAccessRoute("TEACHER", "/teacher/timetable")).toBe(true);
    expect(canRoleAccessRoute("PARENT", "/academics/timetable/generator")).toBe(false);
    expect(canRoleAccessRoute("STUDENT", "/academics/timetable/generator")).toBe(false);
    expect(canRoleAccessRoute("DRIVER", "/teacher/timetable")).toBe(false);
  });

  it("validates timetable config and free teachers input schemas", () => {
    const validCfg = saveTimetableConfigSchema.safeParse({
      academicYearId: "00000000-0000-4000-8000-000000000001",
      effectiveFrom: "2026-12-01",
      weekdays: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"],
      constraints: {
        maxPeriodsPerTeacherDay: 6,
        maxPeriodsPerTeacherWeek: 30,
        maxConsecutiveSameSubject: 2,
        labRequiresLabRoom: true,
        matchLabCategory: true,
        avoidTeacherGaps: true,
        avoidFirstLastForHeavySubjects: false,
      },
    });
    expect(validCfg.success).toBe(true);

    const invalidFree = getFreeTeachersSchema.safeParse({
      date: "bad-date",
      periodNumber: 1,
    });
    expect(invalidFree.success).toBe(false);
  });
});
