import { describe, it, expect, beforeAll } from "vitest";
import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import {
  admissionApplications,
  examAdmitCardSettings,
  exams,
  notices,
  schoolCounters,
  sections,
  studentAttendance,
  students,
} from "@schoolmitra/database";
import { encryptData } from "../encryption";
import { withTenant } from "../tenant";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import { generateMidYearApplicationNumber } from "../sequenceGenerator";
import { verifyApplicationTransferCertificate } from "../midYearTransferService";
import { evaluateHallTicketEligibilityBatch } from "../hallTicketEligibility";

describe("WP5 Mid-Year Transfer Service, Sequence Counter & Cumulative Eligibility", () => {
  const schoolAId = ISOLATION_IDS.schoolA.id;
  const schoolBId = ISOLATION_IDS.schoolB.id;
  const yearAId = ISOLATION_IDS.schoolA.academicYearId;

  beforeAll(async () => {
    await seedIsolationSchools();
  });

  async function seedMidYearApp(
    overrides: Partial<typeof admissionApplications.$inferInsert> = {},
  ) {
    const runId = Math.random().toString(36).slice(2, 7);
    return withTenant(schoolAId, async (tx) => {
      const appNo = await generateMidYearApplicationNumber(
        schoolAId,
        { year: 2026 },
        tx,
      );
      const [created] = await tx
        .insert(admissionApplications)
        .values({
          schoolId: schoolAId,
          academicYearId: yearAId,
          applicationNumber: appNo,
          applicantNameEncrypted: encryptData(`Transfer Student ${runId}`),
          dateOfBirth: new Date("2014-06-10"),
          gender: "FEMALE",
          category: "GENERAL",
          gradeAppliedFor: "CLASS_10",
          fatherNameEncrypted: encryptData(`Father ${runId}`),
          motherNameEncrypted: encryptData(`Mother ${runId}`),
          primaryContactMobileEncrypted: encryptData("9876501234"),
          primaryContactEmailEncrypted: encryptData(`mid_${runId}@example.com`),
          addressEncrypted: encryptData("42 Residency Road, New Delhi"),
          pincode: "110001",
          isMidYear: true,
          isTransferStudent: true,
          joiningDate: "2026-08-15",
          previousSchoolName: "Army Public School",
          previousSchoolUdiseCode: "09112233445",
          previousSchoolTcNumber: `TC-${runId}`,
          previousSchoolBoard: "CBSE",
          previousTcVerificationMethod: "UNVERIFIED",
          sdmsDropboxStatus: "READY_TO_IMPORT",
          pendingDuesAtPreviousSchool: "12500.00",
          ...overrides,
        })
        .returning();
      return created!;
    });
  }

  it("generates atomic sequential MID-YYYY-NNNN application numbers via school_counters key mid_year_app:{year}", async () => {
    const [first, second] = await withTenant(schoolAId, async (tx) => {
      const n1 = await generateMidYearApplicationNumber(
        schoolAId,
        { year: 2026 },
        tx,
      );
      const n2 = await generateMidYearApplicationNumber(
        schoolAId,
        { year: 2026 },
        tx,
      );
      const counter = await tx.query.schoolCounters.findFirst({
        where: and(
          eq(schoolCounters.schoolId, schoolAId),
          eq(schoolCounters.counterKey, "mid_year_app:2026"),
        ),
      });
      expect(counter).toBeTruthy();
      return [n1, n2] as const;
    });

    expect(first).toMatch(/^MID-2026-\d{4,}$/);
    expect(second).toMatch(/^MID-2026-\d{4,}$/);
    const seq1 = Number(first.split("-")[2]);
    const seq2 = Number(second.split("-")[2]);
    expect(seq2).toBe(seq1 + 1);
  });

  it("verifies TC (even with RTE Sec 5 pending dues), enforces portal/Principal/reversal guards, and isolates cross-tenant access", async () => {
    const app = await seedMidYearApp({
      knownPenNumber: `9${Math.floor(1000000000 + Math.random() * 8999999999)}`,
    });

    // Cross-tenant isolation check
    const crossTenantRes = await verifyApplicationTransferCertificate(
      schoolBId,
      {
        applicationId: app.id,
        action: "VERIFY",
        previousTcVerificationMethod: "BOARD_COUNTERSIGNED",
      },
      {
        userId: ISOLATION_IDS.schoolB.adminUserId,
        email: ISOLATION_IDS.schoolB.adminEmail,
        role: "SCHOOL_ADMIN",
      },
    );
    expect(crossTenantRes.success).toBe(false);
    if (!crossTenantRes.success) {
      expect(crossTenantRes.errorCode).toBe("NOT_FOUND");
    }

    // Missing portal URL rejected for SCHOOL_WEBSITE_PORTAL
    const missingPortalRes = await verifyApplicationTransferCertificate(
      schoolAId,
      {
        applicationId: app.id,
        action: "VERIFY",
        previousTcVerificationMethod: "SCHOOL_WEBSITE_PORTAL",
      },
      {
        userId: ISOLATION_IDS.schoolA.adminUserId,
        email: ISOLATION_IDS.schoolA.adminEmail,
        role: "SCHOOL_ADMIN",
      },
    );
    expect(missingPortalRes.success).toBe(false);
    if (!missingPortalRes.success) {
      expect(missingPortalRes.errorCode).toBe(
        "PORTAL_VERIFICATION_DETAILS_REQUIRED",
      );
    }

    // MANUAL_OVERRIDE forbidden for SCHOOL_ADMIN
    const nonPrincipalOverride = await verifyApplicationTransferCertificate(
      schoolAId,
      {
        applicationId: app.id,
        action: "VERIFY",
        previousTcVerificationMethod: "MANUAL_OVERRIDE",
        reason: "Physical signed TC present",
      },
      {
        userId: ISOLATION_IDS.schoolA.adminUserId,
        email: ISOLATION_IDS.schoolA.adminEmail,
        role: "SCHOOL_ADMIN",
      },
    );
    expect(nonPrincipalOverride.success).toBe(false);
    if (!nonPrincipalOverride.success) {
      expect(nonPrincipalOverride.errorCode).toBe("PRINCIPAL_OVERRIDE_REQUIRED");
    }

    // Valid portal verification + pending SDMS release note (RTE Sec 5 dues ₹12,500 non-blocking!)
    const okRes = await verifyApplicationTransferCertificate(
      schoolAId,
      {
        applicationId: app.id,
        action: "VERIFY",
        previousTcVerificationMethod: "SCHOOL_WEBSITE_PORTAL",
        previousTcPortalUrl: "https://aps.edu.in/verify-tc/123",
        sdmsDropboxStatus: "PENDING_PREVIOUS_SCHOOL_RELEASE",
      },
      {
        userId: ISOLATION_IDS.schoolA.adminUserId,
        email: ISOLATION_IDS.schoolA.adminEmail,
        role: "SCHOOL_ADMIN",
      },
    );
    expect(okRes.success).toBe(true);
    if (okRes.success) {
      expect(okRes.previousTcVerificationMethod).toBe("SCHOOL_WEBSITE_PORTAL");
      expect(okRes.sdmsDropboxStatus).toBe("PENDING_PREVIOUS_SCHOOL_RELEASE");
      expect(okRes.releaseNoticeId).toBeTruthy();

      await withTenant(schoolAId, async (tx) => {
        const noticeRow = await tx.query.notices.findFirst({
          where: eq(notices.id, okRes.releaseNoticeId!),
        });
        expect(noticeRow?.audienceType).toBe("STAFF");
        expect(noticeRow?.content).toContain("SDMS DROPBOX RELEASE REQUEST");
      });
    }

    // Reversal requires audit reason >= 5 chars
    const badReasonRes = await verifyApplicationTransferCertificate(
      schoolAId,
      {
        applicationId: app.id,
        action: "REQUEST_CORRECTION",
        reason: "no",
      },
      {
        userId: ISOLATION_IDS.schoolA.adminUserId,
        email: ISOLATION_IDS.schoolA.adminEmail,
        role: "SCHOOL_ADMIN",
      },
    );
    expect(badReasonRes.success).toBe(false);

    // Pre-enrollment reversal with audit reason succeeds
    const reverseOk = await verifyApplicationTransferCertificate(
      schoolAId,
      {
        applicationId: app.id,
        action: "REQUEST_CORRECTION",
        reason: "TC date mismatch on scanned copy",
      },
      {
        userId: ISOLATION_IDS.schoolA.adminUserId,
        email: ISOLATION_IDS.schoolA.adminEmail,
        role: "SCHOOL_ADMIN",
      },
    );
    expect(reverseOk.success).toBe(true);
    if (reverseOk.success) {
      expect(reverseOk.previousTcVerificationMethod).toBe("UNVERIFIED");
      expect(reverseOk.tcVerifiedAt).toBeNull();
    }

    // Once ENROLLED, reversal is strictly blocked (Locked Adjustment 5)
    await withTenant(schoolAId, async (tx) => {
      await tx
        .update(admissionApplications)
        .set({
          status: "ENROLLED",
          previousTcVerificationMethod: "SCHOOL_WEBSITE_PORTAL",
          tcVerifiedAt: new Date(),
        })
        .where(eq(admissionApplications.id, app.id));
    });

    const lockedReversal = await verifyApplicationTransferCertificate(
      schoolAId,
      {
        applicationId: app.id,
        action: "REQUEST_CORRECTION",
        reason: "Post-enrollment correction attempt",
      },
      {
        userId: ISOLATION_IDS.schoolA.adminUserId,
        email: ISOLATION_IDS.schoolA.adminEmail,
        role: "PRINCIPAL",
      },
    );
    expect(lockedReversal.success).toBe(false);
    if (!lockedReversal.success) {
      expect(lockedReversal.errorCode).toBe(
        "ALREADY_ENROLLED_REVERSAL_FORBIDDEN",
      );
    }
  });

  it("evaluates WP4 75% hall ticket eligibility cumulatively (previousSchoolDays + attendance >= effectiveFromDate only)", async () => {
    const runId = Math.random().toString(36).slice(2, 7);
    const midStudentId = crypto.randomUUID();
    const isolatedExamId = crypto.randomUUID();
    let sectionId = "";

    await withTenant(schoolAId, async (tx) => {
      let sec = await tx.query.sections.findFirst({
        where: and(
          eq(sections.schoolId, schoolAId),
          eq(sections.classId, ISOLATION_IDS.schoolA.classId),
        ),
      });
      if (!sec) {
        const [newSec] = await tx
          .insert(sections)
          .values({
            schoolId: schoolAId,
            classId: ISOLATION_IDS.schoolA.classId,
            name: `MY_${runId}`,
            capacity: 40,
            isActive: true,
          })
          .returning();
        sec = newSec!;
      }
      sectionId = sec.id;

      await tx.insert(students).values({
        id: midStudentId,
        schoolId: schoolAId,
        academicYearId: yearAId,
        admissionNumber: `MID-HT-${runId}`,
        firstNameEncrypted: encryptData("Kabir"),
        lastNameEncrypted: encryptData("Mehta"),
        dateOfBirth: new Date("2011-05-10"),
        gender: "MALE",
        category: "GENERAL",
        admissionDate: new Date("2026-08-15T00:00:00.000Z"),
        effectiveFromDate: "2026-08-15",
        previousSchoolWorkingDays: 80,
        previousSchoolDaysPresent: 72, // 72/80 = 90%
        currentClassId: ISOLATION_IDS.schoolA.classId,
        currentSectionId: sectionId,
        isActive: true,
      });

      await tx.insert(exams).values({
        id: isolatedExamId,
        schoolId: schoolAId,
        academicYearId: yearAId,
        examTypeId: ISOLATION_IDS.schoolA.examTypeId,
        name: `MidYear Gate Exam ${runId}`,
        startDate: new Date("2026-09-20T09:00:00.000Z"),
        endDate: new Date("2026-09-25T17:00:00.000Z"),
      });

      await tx.insert(examAdmitCardSettings).values({
        schoolId: schoolAId,
        examId: isolatedExamId,
        feeLockMode: "OFF",
        attendanceLockMode: "HARD",
        minAttendancePct: "75.00",
      });

      // Pre-join ABSENT dates ("2026-08-01".."2026-08-10") must be IGNORED because < effectiveFromDate ("2026-08-15").
      // Post-join: 8 PRESENT + 2 ABSENT => cumulative = (72 + 8) / (80 + 10) = 80 / 90 = 88.89% >= 75%.
      const attValues: Array<typeof studentAttendance.$inferInsert> = [
        {
          schoolId: schoolAId,
          academicYearId: yearAId,
          studentId: midStudentId,
          sectionId,
          attendanceDate: new Date("2026-08-05T00:00:00.000Z"),
          status: "ABSENT",
          markedById: ISOLATION_IDS.schoolA.adminUserId,
        },
        {
          schoolId: schoolAId,
          academicYearId: yearAId,
          studentId: midStudentId,
          sectionId,
          attendanceDate: new Date("2026-08-10T00:00:00.000Z"),
          status: "ABSENT",
          markedById: ISOLATION_IDS.schoolA.adminUserId,
        },
      ];
      for (let d = 15; d <= 22; d++) {
        attValues.push({
          schoolId: schoolAId,
          academicYearId: yearAId,
          studentId: midStudentId,
          sectionId,
          attendanceDate: new Date(`2026-08-${d}T00:00:00.000Z`),
          status: "PRESENT",
          markedById: ISOLATION_IDS.schoolA.adminUserId,
        });
      }
      for (let d = 23; d <= 24; d++) {
        attValues.push({
          schoolId: schoolAId,
          academicYearId: yearAId,
          studentId: midStudentId,
          sectionId,
          attendanceDate: new Date(`2026-08-${d}T00:00:00.000Z`),
          status: "ABSENT",
          markedById: ISOLATION_IDS.schoolA.adminUserId,
        });
      }

      await tx.insert(studentAttendance).values(attValues);
    });

    const map1 = await evaluateHallTicketEligibilityBatch(
      schoolAId,
      isolatedExamId,
      [midStudentId],
      { asOfDate: "2026-09-20" },
    );
    const res1 = map1.get(midStudentId)!;
    expect(res1).toBeTruthy();
    expect(res1.totalDaysPresent).toBe(80);
    expect(res1.totalWorkingDays).toBe(90);
    expect(res1.attendancePercentage).toBe(88.89);
    expect(res1.eligible).toBe(true);

    // Add 25 post-join ABSENT days: total becomes 80 / (90 + 25 = 115) = 69.57% < 75% => HARD hold blocks hall ticket
    await withTenant(schoolAId, async (tx) => {
      const extraAbsences: Array<typeof studentAttendance.$inferInsert> = [];
      for (let d = 1; d <= 25; d++) {
        extraAbsences.push({
          schoolId: schoolAId,
          academicYearId: yearAId,
          studentId: midStudentId,
          sectionId,
          attendanceDate: new Date(
            `2026-09-${String(d).padStart(2, "0")}T00:00:00.000Z`,
          ),
          status: "ABSENT",
          markedById: ISOLATION_IDS.schoolA.adminUserId,
        });
      }
      await tx.insert(studentAttendance).values(extraAbsences);
    });

    const map2 = await evaluateHallTicketEligibilityBatch(
      schoolAId,
      isolatedExamId,
      [midStudentId],
      { asOfDate: "2026-09-30" },
    );
    const res2 = map2.get(midStudentId)!;
    expect(res2.totalDaysPresent).toBe(80);
    expect(res2.totalWorkingDays).toBe(115);
    expect(res2.attendancePercentage).toBe(69.57);
    expect(res2.eligible).toBe(false);
    expect(res2.blockedCategories).toContain("ATTENDANCE_BELOW_75");
  });
});
