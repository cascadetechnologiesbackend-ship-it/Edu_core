import { describe, it, expect } from "vitest";
import { updateStudentProfileSchema } from "@schoolmitra/validators";
import { updateStudentProfileService } from "../studentsService";

const VALID_ID = "11111111-1111-4111-8111-111111111111";

describe("Student 360 Edit Profile — Schema & RBAC Guardrails", () => {
  it("validates explicit firstName/lastName and statutory ID formats", () => {
    const ok = updateStudentProfileSchema.safeParse({
      studentId: VALID_ID,
      firstName: "Aarav",
      middleName: "Kumar",
      lastName: "Sharma",
      dateOfBirth: "2019-05-12",
      gender: "MALE",
      category: "GENERAL",
      bloodGroup: "O_POSITIVE",
      aadhaarLast4: "4321",
      penNumber: "12345678901",
      apaarId: "123456789012",
      guardianMobile: "9876543210",
      guardianEmail: "parent@example.com",
      editReason: "Parent request",
    });
    expect(ok.success).toBe(true);

    // Rejects invalid PEN (must be 11 digits) and invalid Aadhaar (must be 4 digits)
    expect(
      updateStudentProfileSchema.safeParse({
        studentId: VALID_ID,
        firstName: "Aarav",
        lastName: "Sharma",
        dateOfBirth: "2019-05-12",
        gender: "MALE",
        category: "GENERAL",
        penNumber: "123",
      }).success,
    ).toBe(false);

    expect(
      updateStudentProfileSchema.safeParse({
        studentId: VALID_ID,
        firstName: "Aarav",
        lastName: "Sharma",
        dateOfBirth: "2019-05-12",
        gender: "MALE",
        category: "GENERAL",
        aadhaarLast4: "12",
      }).success,
    ).toBe(false);
  });

  it("blocks unauthorized roles before touching the database", async () => {
    const blockedRoles = [
      "TEACHER",
      "ACCOUNTANT",
      "HR_MANAGER",
      "LIBRARIAN",
      "TRANSPORT_MANAGER",
      "DRIVER",
      "PARENT",
      "STUDENT",
    ];
    for (const role of blockedRoles) {
      const res = await updateStudentProfileService(
        VALID_ID,
        { userId: VALID_ID, email: "u@school.edu", role },
        {
          studentId: VALID_ID,
          firstName: "Aarav",
          lastName: "Sharma",
          dateOfBirth: "2019-05-12",
          gender: "MALE",
          category: "GENERAL",
        },
      );
      expect(res.success).toBe(false);
      expect(res.message).toMatch(/forbidden/i);
    }
  });
});
