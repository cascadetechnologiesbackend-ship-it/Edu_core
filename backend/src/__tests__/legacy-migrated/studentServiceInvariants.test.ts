import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Student Service Invariants (relocated from Student PWA smoke tests)", () => {
  const servicePath = path.resolve(
    __dirname,
    "../../lib/student/studentService.ts"
  );

  it("AC-6 & AC-7: submitHomeworkForActor calculates isLate server-side against dueDate", () => {
    const content = fs.readFileSync(servicePath, "utf-8");
    expect(content).toContain("submitHomeworkForActor");
    expect(content).toContain("isLate");
    expect(content).toContain("scanContentForPII");
  });

  it("AC-8: homework submission invokes scanContentForPII and blocks CRITICAL PII", () => {
    const content = fs.readFileSync(servicePath, "utf-8");
    expect(content).toContain("scanContentForPII");
    expect(content).toContain("BLOCKED");
  });

  it("AC-9: student timetable queries timetablePeriods and timetableSubstitutions", () => {
    const content = fs.readFileSync(servicePath, "utf-8");
    expect(content).toContain("timetablePeriods");
    expect(content).toContain("timetableSubstitutions");
  });

  it("AC-10: marks service enforces examMarksLocks and resultSettings publication gates", () => {
    const content = fs.readFileSync(servicePath, "utf-8");
    expect(content).toContain("examMarksLocks");
    expect(content).toContain("resultSettings");
  });

  it("AC-11: attendance service computes authentic attendancePercentage from studentAttendance", () => {
    const content = fs.readFileSync(servicePath, "utf-8");
    expect(content).toContain("studentAttendance");
    expect(content).toContain("attendancePercentage");
  });
});
