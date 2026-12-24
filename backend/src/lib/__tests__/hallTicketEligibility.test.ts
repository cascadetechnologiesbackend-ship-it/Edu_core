import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { withTenant } from "@schoolmitra/database";
import {
  exams,
  academicYears,
  examAdmitCardSettings,
  examAdmitCardHolds,
  feeInvoices,
  feeStructures,
  feeHeads,
  studentAttendance,
  students,
  classes,
  sections,
} from "@schoolmitra/database/schema";
import { eq, inArray } from "drizzle-orm";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import {
  evaluateHallTicketEligibility,
  evaluateHallTicketEligibilityBatch,
  recordAttendanceCondonation,
} from "../hallTicketEligibility";
import { encryptData } from "../encryption";

describe("WP4: hallTicketEligibility (Gate A Fees, Gate B 75% Attendance, Transfer Credit & Principal/Board Condonation)", () => {
  const schoolId = ISOLATION_IDS.schoolA.id;
  const academicYearId = crypto.randomUUID();
  const principalActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: "principal@isolation.internal",
    role: "PRINCIPAL",
  };
  const coordinatorActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: "coord@isolation.internal",
    role: "EXAM_COORDINATOR",
  };

  const tag = Math.random().toString(36).slice(2, 7).toUpperCase();
  const examRegularId = crypto.randomUUID();
  const examBoardId = crypto.randomUUID();
  const classId = crypto.randomUUID();
  const secId = crypto.randomUUID();
  const feeHeadId = crypto.randomUUID();
  const feeStructId = crypto.randomUUID();
  const stuLowAttId = crypto.randomUUID();
  const stuTransferOkId = crypto.randomUUID();
  const stuZeroDaysId = crypto.randomUUID();
  const stuFeeDueId = crypto.randomUUID();
  const createdStudentIds = [stuLowAttId, stuTransferOkId, stuZeroDaysId, stuFeeDueId];

  beforeAll(async () => {
    await seedIsolationSchools();

    await withTenant(schoolId, async (tx) => {
      await tx.insert(academicYears).values({
        id: academicYearId,
        schoolId,
        label: `AY-${tag}`,
        startDate: new Date("2026-04-01T00:00:00Z"),
        endDate: new Date("2027-03-31T23:59:59Z"),
        isActive: false,
      });

      await tx.insert(classes).values({
        id: classId,
        schoolId,
        academicYearId,
        gradeLevel: "CLASS_10",
        displayName: `Class 10-${tag}`,
        sortOrder: 90,
        isActive: true,
      });

      await tx.insert(sections).values({
        id: secId,
        schoolId,
        classId,
        name: "A",
        capacity: 40,
        isActive: true,
      });

      await tx.insert(feeHeads).values({
        id: feeHeadId,
        schoolId,
        name: `Tuition-${tag}`,
        code: `TUI-${tag}`,
        headType: "TUITION",
      });

      await tx.insert(feeStructures).values({
        id: feeStructId,
        schoolId,
        academicYearId,
        classId,
        feeHeadId,
        amount: "5000.00",
        term: "ANNUAL",
        dueDate: new Date("2026-10-01T00:00:00Z"),
      });

      await tx.insert(exams).values([
        {
          id: examRegularId,
          schoolId,
          academicYearId,
          examTypeId: ISOLATION_IDS.schoolA.examTypeId,
          name: `MidTerm ${tag}`,
          startDate: new Date("2026-12-20T00:00:00Z"),
          endDate: new Date("2026-12-30T00:00:00Z"),
          isBoardExam: false,
        },
        {
          id: examBoardId,
          schoolId,
          academicYearId,
          examTypeId: ISOLATION_IDS.schoolA.examTypeId,
          name: `CBSE Pre-Board ${tag}`,
          startDate: new Date("2027-01-10T00:00:00Z"),
          endDate: new Date("2027-01-20T00:00:00Z"),
          isBoardExam: true,
        },
      ]);

      await tx.insert(examAdmitCardSettings).values([
        {
          schoolId,
          examId: examRegularId,
          isReleased: true,
          feeLockMode: "SOFT",
          feeLockThresholdAmount: "100.00",
          attendanceLockMode: "HARD",
          minAttendancePct: "75.00",
        },
        {
          schoolId,
          examId: examBoardId,
          isReleased: true,
          feeLockMode: "HARD",
          feeLockThresholdAmount: "0.00",
          attendanceLockMode: "HARD",
          minAttendancePct: "75.00",
        },
      ]);

      const specs = [
        { id: stuLowAttId, adm: `ELIG-${tag}-1`, prevPresent: 0, prevWork: 0, eff: "2026-04-01" },
        { id: stuTransferOkId, adm: `ELIG-${tag}-2`, prevPresent: 60, prevWork: 60, eff: "2026-10-01" },
        { id: stuZeroDaysId, adm: `ELIG-${tag}-3`, prevPresent: 0, prevWork: 0, eff: "2026-04-01" },
        { id: stuFeeDueId, adm: `ELIG-${tag}-4`, prevPresent: 100, prevWork: 100, eff: "2026-04-01" },
      ];

      for (const sp of specs) {
        await tx.insert(students).values({
          id: sp.id,
          schoolId,
          academicYearId,
          admissionNumber: sp.adm,
          firstNameEncrypted: encryptData("Elig"),
          lastNameEncrypted: encryptData(sp.adm),
          dateOfBirth: new Date("2010-02-02T00:00:00Z"),
          gender: "MALE",
          category: "GENERAL",
          admissionDate: new Date("2026-04-01T00:00:00Z"),
          currentClassId: classId,
          currentSectionId: secId,
          previousSchoolDaysPresent: sp.prevPresent,
          previousSchoolWorkingDays: sp.prevWork,
          effectiveFromDate: sp.eff,
          isActive: true,
        });
      }

      // Attendance for stuLowAttId: 2 PRESENT + 1 HALF_DAY + 2 ABSENT + 1 HOLIDAY = 2.5 / 5 working = 50% (<75%)
      await tx.insert(studentAttendance).values([
        { schoolId, sectionId: secId, studentId: stuLowAttId, academicYearId, attendanceDate: new Date("2026-10-01T00:00:00Z"), status: "PRESENT" as const, markedById: ISOLATION_IDS.schoolA.adminUserId },
        { schoolId, sectionId: secId, studentId: stuLowAttId, academicYearId, attendanceDate: new Date("2026-10-02T00:00:00Z"), status: "PRESENT" as const, markedById: ISOLATION_IDS.schoolA.adminUserId },
        { schoolId, sectionId: secId, studentId: stuLowAttId, academicYearId, attendanceDate: new Date("2026-10-03T00:00:00Z"), status: "HALF_DAY" as const, markedById: ISOLATION_IDS.schoolA.adminUserId },
        { schoolId, sectionId: secId, studentId: stuLowAttId, academicYearId, attendanceDate: new Date("2026-10-04T00:00:00Z"), status: "ABSENT" as const, markedById: ISOLATION_IDS.schoolA.adminUserId },
        { schoolId, sectionId: secId, studentId: stuLowAttId, academicYearId, attendanceDate: new Date("2026-10-05T00:00:00Z"), status: "ABSENT" as const, markedById: ISOLATION_IDS.schoolA.adminUserId },
        { schoolId, sectionId: secId, studentId: stuLowAttId, academicYearId, attendanceDate: new Date("2026-10-06T00:00:00Z"), status: "HOLIDAY" as const, markedById: ISOLATION_IDS.schoolA.adminUserId },
        // For stuTransferOkId: 1 pre-effective ABSENT record ignored, 1 post-effective ABSENT => (60+0)/(60+1)=98.36% CLEAR
        { schoolId, sectionId: secId, studentId: stuTransferOkId, academicYearId, attendanceDate: new Date("2026-09-10T00:00:00Z"), status: "ABSENT" as const, markedById: ISOLATION_IDS.schoolA.adminUserId },
        { schoolId, sectionId: secId, studentId: stuTransferOkId, academicYearId, attendanceDate: new Date("2026-10-05T00:00:00Z"), status: "ABSENT" as const, markedById: ISOLATION_IDS.schoolA.adminUserId },
      ]);

      await tx.insert(feeInvoices).values({
        invoiceNumber: `INV-${tag}-1`,
        schoolId,
        studentId: stuFeeDueId,
        academicYearId,
        feeStructureId: feeStructId,
        grossAmount: "1500.00",
        netAmount: "1500.00",
        paidAmount: "0.00",
        balanceAmount: "1500.00",
        dueDate: new Date("2026-10-01T00:00:00Z"),
        status: "OVERDUE",
        term: "QUARTERLY",
      });
    });
  });

  afterAll(async () => {
    await withTenant(schoolId, async (tx) => {
      await tx.delete(examAdmitCardHolds).where(inArray(examAdmitCardHolds.examId, [examRegularId, examBoardId]));
      await tx.delete(examAdmitCardSettings).where(inArray(examAdmitCardSettings.examId, [examRegularId, examBoardId]));
      await tx.delete(studentAttendance).where(inArray(studentAttendance.studentId, createdStudentIds));
      await tx.delete(feeInvoices).where(eq(feeInvoices.studentId, stuFeeDueId));
      await tx.delete(feeStructures).where(eq(feeStructures.id, feeStructId));
      await tx.delete(feeHeads).where(eq(feeHeads.id, feeHeadId));
      await tx.delete(exams).where(inArray(exams.id, [examRegularId, examBoardId]));
      await tx.delete(students).where(inArray(students.id, createdStudentIds));
      await tx.delete(sections).where(eq(sections.id, secId));
      await tx.delete(classes).where(eq(classes.id, classId));
      await tx.delete(academicYears).where(eq(academicYears.id, academicYearId));
    });
  });

  it("handles cumulative attendance formula, HOLIDAY exclusion, effectiveFromDate, NO_ATTENDANCE_DATA (0 days), and SOFT/HARD Fee Lock", async () => {
    const batch = await evaluateHallTicketEligibilityBatch(
      schoolId,
      examRegularId,
      createdStudentIds,
      { persistHolds: true, actorUserId: ISOLATION_IDS.schoolA.adminUserId, asOfDate: "2026-12-01", chunkSize: 2 },
    );

    const low = batch.get(stuLowAttId)!;
    expect(low.eligible).toBe(false);
    expect(low.attendancePercentage).toBe(50);
    expect(low.attendanceStatus).toBe("BELOW_THRESHOLD");
    expect(low.blockedCategories).toContain("ATTENDANCE_BELOW_75");

    const xfer = batch.get(stuTransferOkId)!;
    expect(xfer.eligible).toBe(true);
    expect(xfer.attendancePercentage).toBe(98.36);

    const zero = batch.get(stuZeroDaysId)!;
    expect(zero.eligible).toBe(true);
    expect(zero.attendanceStatus).toBe("NO_ATTENDANCE_DATA");
    expect(zero.attendancePercentage).toBeNull();

    const feeSoft = batch.get(stuFeeDueId)!;
    expect(feeSoft.eligible).toBe(true);
    expect(feeSoft.watermarkTexts).toContain("DUES PENDING");

    // In HARD fee lock mode (examBoardId), stuFeeDueId is blocked with FEE_DUES
    const feeHard = await evaluateHallTicketEligibility(schoolId, stuFeeDueId, examBoardId, {
      persistHolds: true,
      actorUserId: ISOLATION_IDS.schoolA.adminUserId,
    });
    expect(feeHard.eligible).toBe(false);
    expect(feeHard.blockedCategories).toContain("FEE_DUES");
  });

  it("enforces PRINCIPAL-only condonation, allows SCHOOL_INTERNAL_APPROVED on non-board exams, and requires BOARD_CONDONATION_REF_LOGGED on board exams", async () => {
    // EXAM_COORDINATOR cannot condone attendance
    await expect(
      recordAttendanceCondonation({
        schoolId,
        examId: examRegularId,
        studentId: stuLowAttId,
        condonationStatus: "SCHOOL_INTERNAL_APPROVED",
        condonationReason: "Medical recovery documentation submitted",
        actor: coordinatorActor,
      }),
    ).rejects.toMatchObject({ code: "PRINCIPAL_ONLY_CONDONATION" });

    // Non-board exam: Principal approves internal condonation
    const resRegular = await recordAttendanceCondonation({
      schoolId,
      examId: examRegularId,
      studentId: stuLowAttId,
      condonationStatus: "SCHOOL_INTERNAL_APPROVED",
      condonationReason: "Long hospital stay verified by medical certificate",
      actor: principalActor,
    });
    expect(resRegular.eligibility.eligible).toBe(true);
    expect(resRegular.eligibility.attendanceStatus).toBe("CONDONED");

    // Board exam rejects internal condonation
    await expect(
      recordAttendanceCondonation({
        schoolId,
        examId: examBoardId,
        studentId: stuLowAttId,
        condonationStatus: "SCHOOL_INTERNAL_APPROVED",
        condonationReason: "Attempted internal waiver",
        actor: principalActor,
      }),
    ).rejects.toMatchObject({ code: "BOARD_EXAM_REQUIRES_BOARD_REF" });

    // Board exam accepts logged Board/RO reference number
    const resBoard = await recordAttendanceCondonation({
      schoolId,
      examId: examBoardId,
      studentId: stuLowAttId,
      condonationStatus: "BOARD_CONDONATION_REF_LOGGED",
      condonationRef: "CBSE/RO-DEL/2027/COND-102",
      condonationReason: "CBSE Regional Office medical waiver letter received",
      actor: principalActor,
    });
    expect(resBoard.eligibility.eligible).toBe(true);
    expect(resBoard.eligibility.condonationRef).toBe("CBSE/RO-DEL/2027/COND-102");
  });
});
