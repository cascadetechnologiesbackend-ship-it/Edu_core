import { describe, it, expect, vi, beforeEach } from "vitest";
import ExcelJS from "exceljs";
import React from "react";

const {
  mockTx,
  mockWithTenant,
  mockPostSystemVoucher,
  mockComputeSearchHash,
} = vi.hoisted(() => {
  const tx = {
    query: {
      boardRegistrations: { findFirst: vi.fn() },
      students: { findMany: vi.fn() },
      reportCardSetups: { findFirst: vi.fn() },
      studentClassHistory: { findFirst: vi.fn() },
    },
    execute: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
  };
  return {
    mockTx: tx,
    mockWithTenant: vi.fn(
      async (_s: string, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    ),
    mockPostSystemVoucher: vi.fn(),
    mockComputeSearchHash: vi.fn((s: string) => `hash:${s.trim().toLowerCase()}`),
  };
});

vi.mock("@schoolmitra/database", () => ({
  db: mockTx,
  withTenant: mockWithTenant,
}));

vi.mock("@/lib/encryption", () => ({
  decryptData: (v: string) => v,
  computeSearchHash: mockComputeSearchHash,
}));

vi.mock("../voucherPostingService", () => ({
  postSystemVoucher: mockPostSystemVoucher,
}));

vi.mock("../apaarConsentService", () => ({
  getLatestApaarConsentRecord: vi.fn(),
}));

vi.mock("../hallTicketEligibility", () => ({
  computeCumulativeAttendanceBatch: vi.fn(),
}));

vi.mock("../boardProfileService", () => ({
  getBoardIdentityForClass: vi.fn(),
}));

import { UDISE_PROGRESSION_CODES } from "@schoolmitra/validators";
import { evaluateBoardPassPolicy } from "../boardPassPolicy";
import {
  resolveApaarLocStatus,
  collectLocFeeAndLinkVoucher,
  confirmBoardRegistration,
  exportLocXlsxBuffer,
} from "../boardRegistrationService";
import { commitBoardResultImport } from "../boardResultImportService";
import { buildDigiLockerAbcMetadata } from "../digilockerMetadata";
import { ParakhHpcTemplate } from "../pdf/templates/ParakhHpcTemplate";

function makeInsertChain() {
  const chain: Record<string, unknown> = {
    values: vi.fn(() => chain),
    onConflictDoNothing: vi.fn(() => chain),
    onConflictDoUpdate: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue([{ id: "row-1" }]),
  };
  return chain;
}

function makeUpdateChain(returningRows: unknown[] = [{ id: "reg-1" }]) {
  const chain: Record<string, unknown> = {
    set: vi.fn(() => chain),
    where: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

describe("WP12b Board Operations, Pass Policy, LOC, Result Import & PARAKH HPC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exports shared UDISE_PROGRESSION_CODES from @schoolmitra/validators", () => {
    expect(UDISE_PROGRESSION_CODES).toEqual([
      "PROMOTED",
      "NOT_PASSED",
      "PROMOTED_WITHOUT_EXAM",
      "DISCONTINUED_BEFORE_EXAM",
      "REPEAT_SAME_CLASS",
    ]);
  });

  it("enforces CBSE Class 10 (<=2 compartment) vs Class 12 (1 compartment) and configurable RTE cutoff", () => {
    const c10TwoFail = evaluateBoardPassPolicy({
      board: "CBSE",
      gradeNumber: 10,
      subjects: [
        { subjectCode: "ENG", obtainedMarks: 70, maxMarks: 100 },
        { subjectCode: "MAT", obtainedMarks: 25, maxMarks: 100 },
        { subjectCode: "SCI", obtainedMarks: 28, maxMarks: 100 },
      ],
    });
    expect(c10TwoFail.result).toBe("COMPARTMENT");
    expect(c10TwoFail.udiseProgressionCode).toBe("NOT_PASSED");

    const c12TwoFail = evaluateBoardPassPolicy({
      board: "CBSE",
      gradeNumber: 12,
      subjects: [
        { subjectCode: "ENG", obtainedMarks: 70, maxMarks: 100 },
        { subjectCode: "PHY", obtainedMarks: 25, maxMarks: 100 },
        { subjectCode: "CHE", obtainedMarks: 28, maxMarks: 100 },
      ],
    });
    expect(c12TwoFail.result).toBe("DETAINED");
    expect(c12TwoFail.udiseProgressionCode).toBe("REPEAT_SAME_CLASS");

    const c6Rte8 = evaluateBoardPassPolicy({
      board: "CBSE",
      gradeNumber: 6,
      rteNoDetentionCutoff: 8,
      subjects: [{ subjectCode: "MAT", obtainedMarks: 18, maxMarks: 100 }],
    });
    expect(c6Rte8.result).toBe("PROMOTED_RTE");
    expect(c6Rte8.eligibleForPromotion).toBe(true);

    const c6Rte5 = evaluateBoardPassPolicy({
      board: "CBSE",
      gradeNumber: 6,
      rteNoDetentionCutoff: 5,
      subjects: [{ subjectCode: "MAT", obtainedMarks: 18, maxMarks: 100 }],
    });
    expect(c6Rte5.result).toBe("COMPARTMENT");
    expect(c6Rte5.eligibleForPromotion).toBe(false);
  });

  it("maps WITHDRAWN consent to OPTIONAL_OMITTED with null apaarIdSnapshot and never emits REFUSED in DigiLocker/PARAKH", () => {
    const withdrawn = resolveApaarLocStatus({
      apaarId: "123456789012",
      apaarIdStatus: "GENERATED",
      latestConsentChoice: "WITHDRAWN",
      aadhaarNameParityVerified: true,
    });
    expect(withdrawn).toEqual({ status: "OPTIONAL_OMITTED", apaarIdSnapshot: null });

    const refused = resolveApaarLocStatus({
      apaarId: null,
      apaarIdStatus: "CONSENT_DENIED",
      latestConsentChoice: "OPTION_B_REFUSED",
      aadhaarNameParityVerified: false,
    });
    expect(refused).toEqual({ status: "REFUSED", apaarIdSnapshot: null });

    const provided = resolveApaarLocStatus({
      apaarId: "123456789012",
      apaarIdStatus: "GENERATED",
      latestConsentChoice: "OPTION_A_CONSENT",
      aadhaarNameParityVerified: true,
    });
    expect(provided).toEqual({ status: "PROVIDED", apaarIdSnapshot: "123456789012" });

    const dlPayload = buildDigiLockerAbcMetadata({
      schoolName: "Sunrise Public School",
      udiseCode: "09123456789",
      board: "CBSE",
      affiliationCode: "2130999",
      academicYear: "2026-27",
      admissionNumber: "ADM-101",
      penNumber: "12345678901",
      boardRollNumber: "12345678",
      apaarReportingStatus: "REFUSED",
      apaarIdSnapshot: "123456789012",
      result: "PASS",
      aggregatePercent: 88.5,
      udiseProgressionCode: "PROMOTED",
    });
    expect(dlPayload.student.apaarId).toBeNull();
    expect(dlPayload.student.abcAccountLinked).toBe(false);
    expect(JSON.stringify(dlPayload)).not.toContain("REFUSED");

    const hpcTree = React.createElement(ParakhHpcTemplate, {
      data: {
        school: {
          name: "Sunrise Public School",
          board: "CBSE",
          udiseCode: "09123456789",
          affiliationCode: "2130999",
        },
        student: {
          name: "Aarav Sharma",
          admissionNumber: "ADM-101",
          className: "Class 10-A",
          consentedApaarId: null,
        },
        academicYearLabel: "2026-27",
        domains: [
          {
            domainName: "Cognitive",
            remarks: "Analytical reasoning",
            competencyLevel: "PROFICIENT",
          },
        ],
      },
    });
    expect(JSON.stringify(hpcTree)).not.toContain("REFUSED");
  });

  it("collects LOC fee via postSystemVoucher (BOARD_EXAM_FEE) and links feeVoucherId", async () => {
    mockTx.query.boardRegistrations.findFirst.mockResolvedValue({
      id: "reg-1",
      schoolId: "school-1",
      academicYearId: "ay-1",
      studentId: "stu-1",
      registrationType: "CLASS_10_LOC",
    });
    mockPostSystemVoucher.mockResolvedValue({
      voucher: { id: "vch-101", voucherNumber: "RCPT-2026-001" },
    });
    mockTx.update.mockReturnValue(makeUpdateChain());

    const res = await collectLocFeeAndLinkVoucher(
      "school-1",
      "reg-1",
      1500,
      "acc-cash",
      "acc-board-fee",
      { userId: "u-1", email: "coord@school.test", role: "EXAM_COORDINATOR" },
    );

    expect(mockPostSystemVoucher).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: "BOARD_EXAM_FEE",
        sourceId: "reg-1",
        partyType: "STUDENT",
        partyId: "stu-1",
      }),
    );
    expect(res).toEqual({
      feeVoucherId: "vch-101",
      voucherNumber: "RCPT-2026-001",
    });
  });

  it("locks confirmed board roll numbers unless overridden by PRINCIPAL/SUPER_ADMIN with reason", async () => {
    mockTx.query.boardRegistrations.findFirst.mockResolvedValue({
      id: "reg-1",
      schoolId: "school-1",
      studentId: "stu-1",
      status: "CONFIRMED",
      boardRollNumber: "11223344",
      submittedAt: new Date(),
    });

    await expect(
      confirmBoardRegistration("school-1", "reg-1", "99887766", {
        userId: "u-coord",
        email: "coord@school.test",
        role: "EXAM_COORDINATOR",
      }),
    ).rejects.toThrow(/PRINCIPAL or SUPER_ADMIN/);

    mockTx.update.mockImplementation(() => makeUpdateChain([{ id: "reg-1", boardRollNumber: "99887766" }]));
    mockTx.insert.mockImplementation(() => makeInsertChain());

    const overridden = await confirmBoardRegistration(
      "school-1",
      "reg-1",
      "99887766",
      { userId: "u-prin", email: "prin@school.test", role: "PRINCIPAL" },
      "CBSE regional office correction",
    );
    expect(overridden).toMatchObject({ boardRollNumber: "99887766" });
    expect(mockTx.update).toHaveBeenCalledTimes(2); // boardRegistrations + students.boardRollNumber
  });

  it("enforces PRINCIPAL | SUPER_ADMIN gate, idempotency, and auto-flags COMPARTMENT on result import commit", async () => {
    await expect(
      commitBoardResultImport("school-1", "imp-1", "CBSE", 10, {
        userId: "u-coord",
        email: "coord@school.test",
        role: "EXAM_COORDINATOR",
      }),
    ).rejects.toThrow(/PRINCIPAL or SUPER_ADMIN/);

    mockTx.execute
      .mockResolvedValueOnce({ rows: [] }) // set_config
      .mockResolvedValueOnce({
        rows: [{ id: "imp-1", status: "COMMITTED" }],
      });

    await expect(
      commitBoardResultImport("school-1", "imp-1", "CBSE", 10, {
        userId: "u-prin",
        email: "prin@school.test",
        role: "PRINCIPAL",
      }),
    ).rejects.toThrow(/already been committed/);

    mockTx.execute
      .mockResolvedValueOnce({ rows: [] }) // set_config
      .mockResolvedValueOnce({
        rows: [
          {
            id: "imp-1",
            status: "STAGED",
            academic_year_id: "ay-1",
            class_id: "cls-10",
            file_name: "cbse_10.csv",
            import_batch_id: "BATCH-1",
            parsed_payload: [
              {
                rollNumber: "12345678",
                penNumber: "12345678901",
                candidateName: "Aarav Sharma",
                dateOfBirth: "2010-05-10",
                percentage: 42.5,
                failedCount: 1,
                resultStatus: "COMPARTMENT",
              },
            ],
          },
        ],
      });

    mockTx.query.students.findMany.mockResolvedValue([
      {
        id: "stu-1",
        boardRollNumber: "12345678",
        penNumber: "12345678901",
        dateOfBirth: new Date("2010-05-10T00:00:00.000Z"),
        firstNameSearchHash: "hash:aarav",
        lastNameSearchHash: "hash:sharma",
        currentSectionId: "sec-1",
      },
    ]);
    mockTx.query.reportCardSetups.findFirst.mockResolvedValue({ id: "rcs-1" });
    mockTx.query.studentClassHistory.findFirst.mockResolvedValue(null);
    mockTx.insert.mockImplementation(() => makeInsertChain());
    mockTx.update.mockImplementation(() => makeUpdateChain());

    const commitRes = await commitBoardResultImport("school-1", "imp-1", "CBSE", 10, {
      userId: "u-prin",
      email: "prin@school.test",
      role: "PRINCIPAL",
    });

    expect(commitRes).toMatchObject({
      committedCount: 1,
      compartmentFlaggedCount: 1,
      errors: [],
    });
  });

  it("forces text numFmt = '@' on PEN/APAAR/Roll columns and sanitizes formula injection in LOC XLSX export", async () => {
    const buf = await exportLocXlsxBuffer([
      {
        admissionNumber: "=CMD()",
        studentName: "Aarav Sharma",
        penNumber: "01234567890",
        apaarReportingStatus: "PROVIDED",
        apaarId: "098765432109",
        boardRollNumber: "00123456",
        attendancePercentage: "88.50",
        status: "CONFIRMED",
      },
    ]);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    const dataRow = ws.getRow(2);
    expect(String(dataRow.getCell(1).value)).toMatch(/^'=CMD/);
    expect(dataRow.getCell(3).numFmt).toBe("@");
    expect(dataRow.getCell(5).numFmt).toBe("@");
    expect(dataRow.getCell(6).numFmt).toBe("@");
    expect(dataRow.getCell(3).value).toBe("01234567890");
  });
});
