import { describe, it, expect, vi, beforeEach } from "vitest";
import ExcelJS from "exceljs";

const {
  mockTx,
  mockWithTenant,
  mockAutoAssignFees,
  mockApplyRteExemption,
  makeSelectChain,
} = vi.hoisted(() => {
  const selectChain = (rows: unknown[] = []) => {
    const c: Record<string, unknown> = {
      from: vi.fn(() => c),
      innerJoin: vi.fn(() => c),
      where: vi.fn(() => c),
      limit: vi.fn().mockResolvedValue(rows),
      then: (resolve: (v: unknown[]) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(rows).then(resolve, reject),
    };
    return c;
  };
  const tx = {
    query: {
      rolloverRuns: { findFirst: vi.fn() },
      rolloverStudentDecisions: { findMany: vi.fn() },
      academicYears: { findFirst: vi.fn() },
      classes: { findMany: vi.fn() },
      sections: { findMany: vi.fn() },
      classSubjects: { findMany: vi.fn() },
      classBoards: { findMany: vi.fn() },
      feeStructures: { findMany: vi.fn() },
      feeInvoices: { findMany: vi.fn() },
      feeCarryForwards: { findFirst: vi.fn() },
      students: { findMany: vi.fn() },
      schools: { findFirst: vi.fn() },
      streams: { findFirst: vi.fn() },
      vouchers: { findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
      studentAttendance: { findFirst: vi.fn() },
    },
    execute: vi.fn(),
    select: vi.fn(() => selectChain([])),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(() => ({ where: vi.fn().mockResolvedValue([]) })),
  };
  return {
    mockTx: tx,
    mockWithTenant: vi.fn(
      async (_s: string, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    ),
    mockAutoAssignFees: vi.fn().mockResolvedValue(1),
    mockApplyRteExemption: vi.fn().mockResolvedValue({ applied: true }),
    makeSelectChain: selectChain,
  };
});

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    db: mockTx,
    withTenant: mockWithTenant,
  };
});

vi.mock("../feeAssignmentEngine", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    autoAssignFeeStructuresToStudent: mockAutoAssignFees,
    applyRteStatutoryExemption: mockApplyRteExemption,
  };
});

import {
  applyFeeUpliftPaise,
  executeRolloverRun,
  exportUdiseProgressionXlsx,
  mulDivHalfUp,
  overrideRolloverStudentDecision,
  rollbackRolloverRun,
  runRolloverDryRun,
  sanitizeUdiseProgressionMetrics,
} from "../rolloverEngine";

function makeInsertChain(returningRows: unknown[] = [{ id: "row-1" }]) {
  const chain: Record<string, unknown> = {
    values: vi.fn(() => chain),
    onConflictDoNothing: vi.fn(() => chain),
    onConflictDoUpdate: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

function makeUpdateChain(returningRows: unknown[] = [{ id: "run-1" }]) {
  const chain: Record<string, unknown> = {
    set: vi.fn(() => chain),
    where: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

describe("WP11 Academic Year Rollover Orchestrator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("computes exact BigInt paise uplift via mulDivHalfUp and preserves 0..300 UDISE+ progression bounds", () => {
    expect(mulDivHalfUp(10005n, 1n, 2n)).toBe(5003n); // half-up
    expect(applyFeeUpliftPaise("1000.00", 5.5)).toBe("1055.00");
    expect(applyFeeUpliftPaise("333.33", 10)).toBe("366.66");

    // Zero attendance days MUST NOT clamp to 1
    expect(
      sanitizeUdiseProgressionMetrics("PROMOTED_BY_EXAM", 0, 82.5),
    ).toEqual({
      attendanceDaysInSession: 0,
      finalMarksPercentage: "82.50",
    });

    // Final marks cleared for PROMOTED_WITHOUT_EXAM and DISCONTINUED_BEFORE_EXAM
    expect(
      sanitizeUdiseProgressionMetrics("PROMOTED_WITHOUT_EXAM", 320, 75),
    ).toEqual({
      attendanceDaysInSession: 300,
      finalMarksPercentage: null,
    });
    expect(
      sanitizeUdiseProgressionMetrics("DISCONTINUED_BEFORE_EXAM", 10, 40),
    ).toEqual({
      attendanceDaysInSession: 10,
      finalMarksPercentage: null,
    });
  });

  it("executes SAVEPOINT DRY_RUN and persists dryRunDiff outside savepoint without leaving mutated rows", async () => {
    mockTx.query.rolloverRuns.findFirst.mockResolvedValue(null);
    mockTx.insert.mockImplementation(() =>
      makeInsertChain([{ id: "run-1", fromYearId: "ay-from", idMapJson: {} }]),
    );
    mockTx.query.students.findMany.mockResolvedValue([{ id: "stu-1", currentClassId: "cls-1" }]);
    mockTx.query.academicYears.findFirst.mockResolvedValue(null);
    mockTx.query.classes.findMany.mockResolvedValue([]);
    mockTx.query.feeStructures.findMany.mockResolvedValue([]);
    mockTx.update.mockReturnValue(
      makeUpdateChain([
        {
          id: "run-1",
          status: "DRY_RUN_DONE",
          dryRunDiff: { toYearLabel: "2027-28", projectedStudentsCount: 1 },
        },
      ]),
    );

    const saved = await runRolloverDryRun(
      "school-1",
      "ay-from",
      {
        toYearLabel: "2027-28",
        startDate: "2027-04-01",
        endDate: "2028-03-31",
        feeUpliftPercent: 5,
      },
      { userId: "u-adm", email: "adm@school.test", role: "SCHOOL_ADMIN" },
    );

    expect(saved?.status).toBe("DRY_RUN_DONE");
    const execSqlCalls = mockTx.execute.mock.calls.map((c) => JSON.stringify(c[0]));
    expect(execSqlCalls.some((s) => s.includes("SAVEPOINT wp11_dry_run"))).toBe(true);
    expect(execSqlCalls.some((s) => s.includes("ROLLBACK TO SAVEPOINT wp11_dry_run"))).toBe(true);
  });

  it("enforces PRINCIPAL | SUPER_ADMIN gates on override, executeRolloverRun, and fail-closed rollback", async () => {
    await expect(
      overrideRolloverStudentDecision(
        "school-1",
        {
          runId: "run-1",
          studentId: "stu-1",
          udiseProgressionCode: "REPEAT_SAME_CLASS",
          udiseProgressionStatus: "NOT_PROMOTED_REPEATER",
          isGraduating: false,
          overrideReason: "Guardian consent",
        },
        { userId: "u-adm", email: "adm@school.test", role: "SCHOOL_ADMIN" },
      ),
    ).rejects.toThrow(/FORBIDDEN/);

    await expect(
      executeRolloverRun("school-1", "run-1", {
        userId: "u-adm",
        email: "adm@school.test",
        role: "SCHOOL_ADMIN",
      }),
    ).rejects.toThrow(/FORBIDDEN/);

    await expect(
      rollbackRolloverRun("school-1", "run-1", "2027-28", {
        userId: "u-adm",
        email: "adm@school.test",
        role: "SCHOOL_ADMIN",
      }),
    ).rejects.toThrow(/FORBIDDEN/);

    // Fail-closed rollback when live vouchers exist in toYear
    mockTx.query.rolloverRuns.findFirst.mockResolvedValue({
      id: "run-1",
      fromYearId: "ay-from",
      toYearId: "ay-to",
    });
    mockTx.query.academicYears.findFirst.mockResolvedValue({
      id: "ay-to",
      label: "2027-28",
    });
    mockTx.query.vouchers.findMany.mockResolvedValue([
      {
        id: "vch-live-1",
        voucherType: "PAYMENT",
        sourceType: "ADJUSTMENT",
        sourceId: null,
        status: "POSTED",
        reversedVoucherId: null,
      },
    ]);

    await expect(
      rollbackRolloverRun("school-1", "run-1", "2027-28", {
        userId: "u-prin",
        email: "prin@school.test",
        role: "PRINCIPAL",
      }),
    ).rejects.toThrow(/ROLLBACK_BLOCKED/);
  });

  it("executes in-place student promotion, alumni graduation, RTE auto-reapplication, and WP12a board switch activation", async () => {
    mockTx.query.rolloverRuns.findFirst.mockResolvedValue({
      id: "run-1",
      schoolId: "school-1",
      fromYearId: "ay-from",
      toYearId: "ay-to",
      config: { toYearLabel: "2027-28", feeUpliftPercent: 10 },
      idMapJson: {
        classes: { "cls-1": "cls-1-new", "cls-2": "cls-2-new" },
        sections: { "sec-1": "sec-1-new" },
        feeStructures: {},
      },
    });
    mockTx.query.classes.findMany
      .mockResolvedValueOnce([]) // cloneYearConfigStep (idMap already mapped)
      .mockResolvedValueOnce([
        { id: "cls-1", gradeLevel: "CLASS_1", sortOrder: 1 },
        { id: "cls-2", gradeLevel: "CLASS_12", sortOrder: 12 },
      ]);
    mockTx.query.feeStructures.findMany.mockResolvedValue([]);
    mockTx.query.students.findMany.mockResolvedValue([
      {
        id: "stu-cont",
        currentClassId: "cls-1",
        currentSectionId: "sec-1",
        rteApplicant: true,
        penNumber: "12345678901",
        isActive: true,
      },
      {
        id: "stu-grad",
        currentClassId: "cls-2",
        currentSectionId: "sec-1",
        rteApplicant: false,
        penNumber: "10987654321",
        isActive: true,
      },
    ]);
    mockTx.query.rolloverStudentDecisions.findMany.mockResolvedValue([]);
    mockTx.query.schools.findFirst.mockResolvedValue({
      id: "school-1",
      board: "CBSE",
      provisioningManifest: {
        pendingBoardSwitch: {
          targetAcademicYearId: "ay-to",
          toBoard: "ICSE",
        },
      },
    });
    mockTx.query.feeInvoices.findMany.mockResolvedValue([
      { studentId: "stu-cont", balanceAmount: "2500.00" },
    ]);
    mockTx.query.feeCarryForwards.findFirst.mockResolvedValue(null);
    mockTx.insert.mockImplementation(() => makeInsertChain());
    mockTx.update.mockImplementation(() => makeUpdateChain());

    const res = await executeRolloverRun("school-1", "run-1", {
      userId: "u-prin",
      email: "prin@school.test",
      role: "PRINCIPAL",
    });

    expect(res).toMatchObject({
      promotedCount: 1,
      graduatedCount: 1,
      carryForwardsCount: 1,
      boardSwitchActivated: true,
    });
    expect(mockApplyRteExemption).toHaveBeenCalledTimes(1);
    expect(mockAutoAssignFees).toHaveBeenCalledTimes(2);
  });

  it("exports sanitized UDISE+ Student Progression XLSX with numFmt = '@' and cleared marks on PROMOTED_WITHOUT_EXAM", async () => {
    const buf = await exportUdiseProgressionXlsx([
      {
        admissionNumber: "=SUM(A1)",
        penNumber: "01234567890",
        apaarIdIfConsented: "098765432109",
        udiseProgressionCode: "PROMOTED",
        udiseProgressionStatus: "PROMOTED_WITHOUT_EXAM",
        attendanceDaysInSession: 0,
        finalMarksPercentage: 88,
        successiveSchoolUdiseCode: "09123456789",
      },
    ]);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    const row = ws.getRow(2);
    expect(String(row.getCell(1).value)).toMatch(/^'=SUM/);
    expect(row.getCell(2).numFmt).toBe("@");
    expect(row.getCell(3).numFmt).toBe("@");
    expect(row.getCell(8).numFmt).toBe("@");
    expect(row.getCell(6).value).toBe(0);
    expect(row.getCell(7).value).toBe("");
  });

  it("allows clean rollback when only system rollover RTE accrual vouchers exist in toYear (AG-04)", async () => {
    mockTx.query.rolloverRuns.findFirst.mockResolvedValue({
      id: "run-clean",
      fromYearId: "ay-from",
      toYearId: "ay-to",
    });
    mockTx.query.academicYears.findFirst.mockResolvedValue({
      id: "ay-to",
      label: "2027-28",
    });
    mockTx.query.studentAttendance.findFirst.mockResolvedValue(null);
    mockTx.query.vouchers.findMany.mockResolvedValue([
      {
        id: "vch-rte-1",
        voucherType: "JOURNAL",
        sourceType: "RTE_REIMBURSEMENT",
        sourceId: "claim-1",
        status: "POSTED",
        reversedVoucherId: null,
      },
    ]);
    mockTx.query.rolloverStudentDecisions.findMany.mockResolvedValue([
      {
        studentId: "stu-1",
        isGraduating: false,
        previousClassId: "cls-1",
        previousSectionId: "sec-1",
        previousStreamId: null,
        previousRollNumber: 1,
        previousStatus: true,
        previousEffectiveFromDate: null,
      },
    ]);
    mockTx.update.mockImplementation(() => makeUpdateChain());
    mockTx.delete.mockImplementation(() => ({ where: vi.fn().mockResolvedValue([]) }));

    let selectIdx = 0;
    mockTx.select.mockImplementation(() => {
      selectIdx++;
      if (selectIdx === 1) return makeSelectChain([]); // feePayments (empty)
      if (selectIdx === 2) return makeSelectChain([{ id: "claim-1" }]); // rteReimbursementClaims
      if (selectIdx === 3) return makeSelectChain([]); // feeInvoices
      return makeSelectChain([]); // reversedVoucherId refs
    });

    const res = await rollbackRolloverRun("school-1", "run-clean", "2027-28", {
      userId: "u-prin",
      email: "prin@school.test",
      role: "PRINCIPAL",
    });
    expect(res).toEqual({ rolledBackStudents: 1, status: "ROLLED_BACK" });
    expect(mockTx.delete).toHaveBeenCalled();
  });
});
