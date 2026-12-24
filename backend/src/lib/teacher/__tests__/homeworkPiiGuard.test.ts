import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverAuth", () => ({
  requireAuth: vi.fn().mockResolvedValue({
    userId: "teacher-1",
    schoolId: "school-1",
    role: "TEACHER",
    email: "teacher@test.edu",
  }),
  requireSchool: vi.fn().mockResolvedValue({
    id: "school-1",
    name: "Test School",
  }),
}));

vi.mock("@/lib/pii/scanEnforcement", () => ({
  scanContentForPII: vi.fn().mockImplementation(async ({ text }: { text: string }) => {
    const hasPhone = /(?:(?:\+91|0)[-\s]?)?[6-9]\d{9}\b/.test(text);
    return {
      hasPII: hasPhone,
      riskLevel: hasPhone ? "MEDIUM" : "NONE",
      detectedTypes: hasPhone ? ["INDIAN_PHONE"] : [],
      matchCount: hasPhone ? 1 : 0,
      detectedPII: hasPhone ? [{ type: "INDIAN_PHONE", value: "9876543210" }] : [],
      decision: hasPhone ? "LOGGED_ONLY" : "LOGGED_ONLY",
      contentHash: "hash",
    };
  }),
}));

import {
  createHomeworkForActor,
  updateHomeworkForActor,
} from "../teacherAssessmentOpsService";

describe("Teacher Homework DPDP PII Fail-Closed Guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects createHomeworkForActor when description contains raw 10-digit Indian phone number", async () => {
    await expect(
      createHomeworkForActor({
        classSubjectId: "cs-1",
        sectionId: "sec-1",
        title: "Chapter 1 Worksheet",
        description: "Call parent at 9876543210 if stuck",
        dueDate: "2026-12-30",
        status: "PUBLISHED",
      }),
    ).rejects.toThrow(/DPDP Privacy Guard/i);
  });

  it("rejects updateHomeworkForActor when description contains raw 10-digit Indian phone number", async () => {
    await expect(
      updateHomeworkForActor({
        id: "hw-1",
        title: "Chapter 1 Worksheet",
        description: "Reach teacher on 9876543210",
        status: "PUBLISHED",
      }),
    ).rejects.toThrow(/DPDP Privacy Guard/i);
  });
});
