import { describe, expect, it } from "vitest";
import {
  assertTimetablesHubReadRole,
  detectTimetableClashes,
  TIMETABLES_HUB_READ_ROLES,
  TIMETABLES_HUB_WRITE_ROLES,
  type TimetableSlotForClash,
} from "../timetablesHubService";

const baseSlot: TimetableSlotForClash = {
  id: "slot-1",
  sectionId: "sec-1a",
  classId: "cls-1",
  className: "Class 1",
  sectionName: "A",
  subjectName: "English",
  teacherId: "t-ananya",
  teacherName: "Ananya Verma",
  roomId: "room-lab1",
  roomLabel: "Computer Lab 1",
  dayOfWeek: "MONDAY",
  periodNumber: 1,
  startTime: "08:15",
  endTime: "08:50",
};

describe("timetablesHubService", () => {
  it("detects both teacher and room double-bookings across distinct sections", () => {
    const slots: TimetableSlotForClash[] = [
      baseSlot,
      {
        ...baseSlot,
        id: "slot-2",
        sectionId: "sec-2a",
        classId: "cls-2",
        className: "Class 2",
        sectionName: "A",
        subjectName: "Grammar",
      },
      {
        ...baseSlot,
        id: "slot-3",
        sectionId: "sec-3a",
        classId: "cls-3",
        className: "Class 3",
        sectionName: "A",
        teacherId: "t-rohit",
        teacherName: "Rohit Sen",
        roomId: "room-103",
        roomLabel: "Room 103",
        periodNumber: 2,
      },
    ];

    const res = detectTimetableClashes(slots);
    expect(res.teacherClashes).toHaveLength(1);
    expect(res.teacherClashes[0]?.entityLabel).toBe("Ananya Verma");
    expect(res.teacherClashes[0]?.conflictingSections).toHaveLength(2);

    expect(res.roomClashes).toHaveLength(1);
    expect(res.roomClashes[0]?.entityLabel).toBe("Computer Lab 1");
    expect(res.roomClashes[0]?.conflictingSections).toHaveLength(2);
  });

  it("ignores room clashes when roomId is null", () => {
    const slots: TimetableSlotForClash[] = [
      { ...baseSlot, teacherId: "t1", roomId: null, roomLabel: null },
      {
        ...baseSlot,
        id: "slot-2",
        sectionId: "sec-2a",
        teacherId: "t2",
        roomId: null,
        roomLabel: null,
      },
    ];
    const res = detectTimetableClashes(slots);
    expect(res.teacherClashes).toHaveLength(0);
    expect(res.roomClashes).toHaveLength(0);
  });

  it("enforces strict RBAC for hub read vs write roles", () => {
    expect(TIMETABLES_HUB_READ_ROLES.has("HR_MANAGER")).toBe(true);
    expect(TIMETABLES_HUB_READ_ROLES.has("EXAM_COORDINATOR")).toBe(true);
    expect(TIMETABLES_HUB_WRITE_ROLES.has("HR_MANAGER")).toBe(false);
    expect(TIMETABLES_HUB_WRITE_ROLES.has("EXAM_COORDINATOR")).toBe(false);

    for (const denied of ["TEACHER", "STUDENT", "PARENT", "ACCOUNTANT", "DRIVER", "LIBRARIAN"]) {
      expect(() => assertTimetablesHubReadRole(denied)).toThrowError(/permission/i);
    }
    expect(() => assertTimetablesHubReadRole("SCHOOL_ADMIN")).not.toThrow();
    expect(() => assertTimetablesHubReadRole("PRINCIPAL")).not.toThrow();
  });
});
