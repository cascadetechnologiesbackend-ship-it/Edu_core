import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  mockTx,
  mockWithTenant,
  mockPostSystemVoucher,
  updateCalls,
  insertCalls,
  schoolState,
  payrollState,
  rteClaimState,
} = vi.hoisted(() => {
  const updCalls: Array<{ table: any; values: any }> = [];
  const insCalls: Array<{ table: any; values: any }> = [];
  const schoolRef: { row: any } = {
    row: {
      id: "school-1",
      featureFlags: {},
    },
  };
  const payrollRef: { row: any } = { row: null };
  const rteClaimRef: { row: any } = { row: null };

  const tx: any = {
    query: {
      schools: {
        findFirst: vi.fn(async () => schoolRef.row),
      },
      chartOfAccounts: {
        findFirst: vi.fn(async () => ({ id: "coa-any" })),
      },
      vouchers: {
        findFirst: vi.fn(async () => null),
      },
      payrollRuns: {
        findFirst: vi.fn(async () => payrollRef.row),
      },
      rteReimbursementClaims: {
        findFirst: vi.fn(async () => rteClaimRef.row),
      },
    },
    insert: vi.fn((table: any) => {
      const chain: Record<string, any> = {
        values: vi.fn((vals: any) => {
          insCalls.push({ table, values: vals });
          return chain;
        }),
        returning: vi.fn().mockResolvedValue([{ id: "ins-1" }]),
      };
      return chain;
    }),
    update: vi.fn((table: any) => {
      const chain: Record<string, any> = {
        set: vi.fn((vals: any) => {
          updCalls.push({ table, values: vals });
          return chain;
        }),
        where: vi.fn(() => chain),
        returning: vi.fn().mockResolvedValue([{ id: "upd-1" }]),
      };
      return chain;
    }),
  };

  return {
    mockTx: tx,
    mockWithTenant: vi.fn(
      async (_schoolId: string, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    ),
    mockPostSystemVoucher: vi.fn(async (input: any) => ({
      voucher: { id: "v-sys-1", voucherNumber: `SYS-${input.sourceType}` },
      alreadyExisted: false,
    })),
    updateCalls: updCalls,
    insertCalls: insCalls,
    schoolState: schoolRef,
    payrollState: payrollRef,
    rteClaimState: rteClaimRef,
  };
});

vi.mock("@/db", () => ({
  db: mockTx,
  withTenant: mockWithTenant,
}));

vi.mock("../voucherPostingService", () => ({
  postSystemVoucher: mockPostSystemVoucher,
}));

vi.mock("../chartOfAccountsEngine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../chartOfAccountsEngine")>();
  return {
    ...actual,
    assertAcademicYearNotLocked: vi.fn().mockResolvedValue(undefined),
    getAccumulatedDepreciationChartAccountId: vi.fn().mockResolvedValue("coa-1590"),
    getBankAccountChartAccountId: vi.fn().mockResolvedValue("coa-bank-1"),
    getCashMainChartAccountId: vi.fn().mockResolvedValue("coa-1000"),
    getCautionDepositChartAccountId: vi.fn().mockResolvedValue("coa-2100"),
    getCautionForfeitedIncomeChartAccountId: vi.fn().mockResolvedValue("coa-5600"),
    getCreditorsControlChartAccountId: vi.fn().mockResolvedValue("coa-2200"),
    getDepreciationExpenseChartAccountId: vi.fn().mockResolvedValue("coa-5500"),
    getEmployerStatutoryExpenseChartAccountId: vi.fn().mockResolvedValue("coa-5110"),
    getEpfPayableChartAccountId: vi.fn().mockResolvedValue("coa-2410"),
    getEsiPayableChartAccountId: vi.fn().mockResolvedValue("coa-2420"),
    getFeeRevenueClearingChartAccountId: vi.fn().mockResolvedValue("coa-4000"),
    getGstInputChartAccountId: vi.fn().mockResolvedValue("coa-1300"),
    getGstOutputChartAccountId: vi.fn().mockResolvedValue("coa-2500"),
    getLibraryFineIncomeChartAccountId: vi.fn().mockResolvedValue("coa-4050"),
    getPtPayableChartAccountId: vi.fn().mockResolvedValue("coa-2430"),
    getRteReceivableChartAccountId: vi.fn().mockResolvedValue("coa-1210"),
    getSalaryExpenseChartAccountId: vi.fn().mockResolvedValue("coa-5100"),
    getSalaryPayableChartAccountId: vi.fn().mockResolvedValue("coa-2300"),
    getStaffLoanReceivableChartAccountId: vi.fn().mockResolvedValue("coa-1220"),
    getStudentReceivableChartAccountId: vi.fn().mockResolvedValue("coa-1200"),
    getTdsPayableChartAccountId: vi.fn().mockResolvedValue("coa-2400"),
    resolveOrProvisionSystemAccountByCode: vi.fn(
      async (_schoolId: string, code: string) => `coa-${code}`,
    ),
  };
});

import {
  getSchoolAccountingSettings,
  updateSchoolAccountingSettings,
  postPayrollApprovalVoucher,
  postLibraryFineReceiptVoucher,
  postRteClaimAccrualVoucher,
  postRteClaimSettlementVoucher,
  postPurchaseOrderOrAssetVoucher,
  postFixedAssetDepreciationVoucher,
  postFeeInvoiceAccrualVoucher,
  postLateFeeAccrualVoucher,
  postTcExitSettlementVoucher,
} from "../erpAccountingPostingService";
import {
  auditLogs,
  bankAccounts,
  rteReimbursementClaims,
  schools,
} from "@/db/schema";

function sumVoucherLines(lines: Array<{ debitAmount?: string; creditAmount?: string }>) {
  let dr = 0;
  let cr = 0;
  for (const l of lines) {
    dr += Math.round(Number(l.debitAmount || 0) * 100);
    cr += Math.round(Number(l.creditAmount || 0) * 100);
  }
  return { dr, cr };
}

describe("Phase T7: ERP Auto-Posting, Accounting Mode & Statutory Settlement", () => {
  const schoolId = "school-1";
  const actorId = "user-admin-1";

  beforeEach(() => {
    vi.clearAllMocks();
    updateCalls.length = 0;
    insertCalls.length = 0;
    schoolState.row = {
      id: schoolId,
      featureFlags: {},
    };
    payrollState.row = null;
    rteClaimState.row = null;
  });

  it("1. Default RECEIPT_BASIS mode skips fee invoice & late-fee accrual journals", async () => {
    const settings = await getSchoolAccountingSettings(schoolId);
    expect(settings).toEqual({
      feeAccountingMode: "RECEIPT_BASIS",
      autoPostErpVouchers: true,
    });

    const invRes = await postFeeInvoiceAccrualVoucher(schoolId, {
      invoiceId: "inv-1",
      studentId: "stu-1",
      invoiceNumber: "INV-2026-001",
      netAmount: 15000,
    });
    const lateRes = await postLateFeeAccrualVoucher(schoolId, {
      invoiceId: "inv-1",
      studentId: "stu-1",
      invoiceNumber: "INV-2026-001",
      lateFeeAmount: 250,
    });

    expect(invRes).toBeNull();
    expect(lateRes).toBeNull();
    expect(mockPostSystemVoucher).not.toHaveBeenCalled();
  });

  it("2. ACCRUAL_ON_INVOICE posts balanced SALES (1200 Dr / 4000 or 2100 + 2500 GST Cr) & DEBIT_NOTE late fee", async () => {
    schoolState.row = {
      id: schoolId,
      featureFlags: {
        accounting: {
          feeAccountingMode: "ACCRUAL_ON_INVOICE",
          autoPostErpVouchers: true,
        },
      },
    };

    await postFeeInvoiceAccrualVoucher(
      schoolId,
      {
        invoiceId: "inv-tax-1",
        studentId: "stu-1",
        invoiceNumber: "INV-2026-101",
        netAmount: 11800,
        taxAmount: 1800,
        isRefundable: false,
      },
      actorId,
    );

    const salesCall = mockPostSystemVoucher.mock.calls[0]?.[0];
    expect(salesCall.voucherType).toBe("SALES");
    expect(salesCall.sourceType).toBe("FEE_PAYMENT");
    expect(sumVoucherLines(salesCall.lines)).toEqual({ dr: 1180000, cr: 1180000 });
    expect(salesCall.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "coa-1200", debitAmount: "11800.00" }),
        expect.objectContaining({ accountId: "coa-4000", creditAmount: "10000.00" }),
        expect.objectContaining({ accountId: "coa-2500", creditAmount: "1800.00" }),
      ]),
    );

    await postFeeInvoiceAccrualVoucher(
      schoolId,
      {
        invoiceId: "inv-caution-1",
        studentId: "stu-1",
        invoiceNumber: "INV-2026-102",
        netAmount: 5000,
        isRefundable: true,
      },
      actorId,
    );
    const cautionCall = mockPostSystemVoucher.mock.calls[1]?.[0];
    expect(cautionCall.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "coa-2100", creditAmount: "5000.00" }),
      ]),
    );

    await postLateFeeAccrualVoucher(
      schoolId,
      {
        invoiceId: "inv-tax-1",
        studentId: "stu-1",
        invoiceNumber: "INV-2026-101",
        lateFeeAmount: 500,
      },
      actorId,
    );
    const lateCall = mockPostSystemVoucher.mock.calls[2]?.[0];
    expect(lateCall.voucherType).toBe("DEBIT_NOTE");
    expect(lateCall.sourceType).toBe("LATE_FEE_ACCRUAL");
    expect(sumVoucherLines(lateCall.lines)).toEqual({ dr: 50000, cr: 50000 });
  });

  it("3. postPayrollApprovalVoucher balances Gross + Employer PF against Net Salary + EPF + ESI + PT + TDS + Loan EMI", async () => {
    payrollState.row = {
      id: "run-2026-11",
      schoolId,
      month: "2026-11",
      payslips: [
        {
          grossSalary: "60000.00",
          pfEmployee: "3600.00",
          pfEmployer: "3600.00",
          esi: "0.00",
          professionalTax: "200.00",
          tds: "2500.00",
          loanDeduction: "1500.00",
        },
        {
          grossSalary: "20000.00",
          pfEmployee: "1800.00",
          pfEmployer: "1800.00",
          esi: "150.00",
          professionalTax: "200.00",
          tds: "0.00",
          loanDeduction: "0.00",
        },
      ],
    };

    await postPayrollApprovalVoucher(schoolId, "run-2026-11", actorId);
    expect(mockPostSystemVoucher).toHaveBeenCalledTimes(1);

    const payload = mockPostSystemVoucher.mock.calls[0]?.[0];
    expect(payload.voucherType).toBe("JOURNAL");
    expect(payload.sourceType).toBe("PAYROLL");

    // Dr: 80000 + 5400 = 85400.00; Cr: 70050 (Net) + 10800 (EPF) + 150 (ESI) + 400 (PT) + 2500 (TDS) + 1500 (Loan) = 85400.00
    expect(sumVoucherLines(payload.lines)).toEqual({ dr: 8540000, cr: 8540000 });
    expect(payload.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "coa-5100", debitAmount: "80000.00" }),
        expect.objectContaining({ accountId: "coa-5110", debitAmount: "5400.00" }),
        expect.objectContaining({ accountId: "coa-2300", creditAmount: "70050.00" }),
        expect.objectContaining({ accountId: "coa-2410", creditAmount: "10800.00" }),
        expect.objectContaining({ accountId: "coa-2420", creditAmount: "150.00" }),
        expect.objectContaining({ accountId: "coa-2430", creditAmount: "400.00" }),
        expect.objectContaining({ accountId: "coa-2400", creditAmount: "2500.00" }),
        expect.objectContaining({ accountId: "coa-1220", creditAmount: "1500.00" }),
      ]),
    );
  });

  it("4. postPurchaseOrderOrAssetVoucher splits Asset + GST Input (1300) vs TDS (2400) + Sundry Creditors (2200)", async () => {
    await postPurchaseOrderOrAssetVoucher(
      schoolId,
      {
        referenceId: "PO-001",
        mode: "FIXED_ASSET",
        fixedAssetCode: "1520",
        baseAmount: 100000,
        gstInputAmount: 18000,
        tdsAmount: 2000,
        vendorId: "vendor-1",
        vendorName: "EdTech Boards Pvt Ltd",
        billReference: "INV-ET-99",
        narration: "Interactive Flat Panels for Smart Classes",
      },
      actorId,
    );

    const payload = mockPostSystemVoucher.mock.calls[0]?.[0];
    expect(payload.voucherType).toBe("PURCHASE");
    expect(payload.sourceType).toBe("INVENTORY");
    expect(sumVoucherLines(payload.lines)).toEqual({ dr: 11800000, cr: 11800000 });
    expect(payload.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "coa-1520", debitAmount: "100000.00" }),
        expect.objectContaining({ accountId: "coa-1300", debitAmount: "18000.00" }),
        expect.objectContaining({ accountId: "coa-2400", creditAmount: "2000.00" }),
        expect.objectContaining({ accountId: "coa-2200", creditAmount: "116000.00" }),
      ]),
    );

    await expect(
      postPurchaseOrderOrAssetVoucher(
        schoolId,
        {
          referenceId: "PO-BAD",
          mode: "PURCHASE_EXPENSE",
          baseAmount: 1000,
          tdsAmount: 2000,
          narration: "Over-deducted TDS",
        },
        actorId,
      ),
    ).rejects.toThrow("TDS deduction cannot exceed invoice gross total.");
  });

  it("5. postFixedAssetDepreciationVoucher & postLibraryFineReceiptVoucher post balanced entries", async () => {
    await postFixedAssetDepreciationVoucher(
      schoolId,
      {
        runKey: "DEP-2026-11",
        depreciationAmount: 24500,
        periodDate: "2026-11-30",
      },
      actorId,
    );

    const depCall = mockPostSystemVoucher.mock.calls[0]?.[0];
    expect(depCall.voucherType).toBe("JOURNAL");
    expect(depCall.lines).toEqual([
      expect.objectContaining({ accountId: "coa-5500", debitAmount: "24500.00" }),
      expect.objectContaining({ accountId: "coa-1590", creditAmount: "24500.00" }),
    ]);

    await postLibraryFineReceiptVoucher(
      schoolId,
      {
        fineId: "fine-1",
        issueId: "issue-12345678",
        amount: 150,
      },
      actorId,
    );

    const fineCall = mockPostSystemVoucher.mock.calls[1]?.[0];
    expect(fineCall.voucherType).toBe("RECEIPT");
    expect(fineCall.sourceType).toBe("LIBRARY_FINE");
    expect(fineCall.lines).toEqual([
      expect.objectContaining({ accountId: "coa-1000", debitAmount: "150.00" }),
      expect.objectContaining({ accountId: "coa-4050", creditAmount: "150.00" }),
    ]);
  });

  it("6. RTE accrual (1210/4060) and settlement (Bank/1210) update claim status & bank balance", async () => {
    await postRteClaimAccrualVoucher(
      schoolId,
      {
        claimId: "rte-1",
        studentId: "stu-rte-1",
        amount: 24000,
        academicYearId: "ay-1",
      },
      null,
    );

    const accCall = mockPostSystemVoucher.mock.calls[0]?.[0];
    expect(accCall.voucherType).toBe("JOURNAL");
    expect(accCall.lines).toEqual([
      expect.objectContaining({ accountId: "coa-1210", debitAmount: "24000.00" }),
      expect.objectContaining({ accountId: "coa-4060", creditAmount: "24000.00" }),
    ]);

    rteClaimState.row = {
      id: "rte-1",
      schoolId,
      academicYearId: "ay-1",
      studentId: "stu-rte-1",
      claimStatus: "ACCRUED",
    };

    await postRteClaimSettlementVoucher(
      schoolId,
      {
        claimId: "rte-1",
        receivedAmount: 24000,
        bankAccountId: "bank-1",
        referenceNumber: "TREASURY-UTR-99",
      },
      actorId,
    );

    const setCall = mockPostSystemVoucher.mock.calls[1]?.[0];
    expect(setCall.voucherType).toBe("RECEIPT");
    expect(setCall.lines).toEqual([
      expect.objectContaining({ accountId: "coa-bank-1", debitAmount: "24000.00" }),
      expect.objectContaining({ accountId: "coa-1210", creditAmount: "24000.00" }),
    ]);
    expect(
      updateCalls.some(
        (u) =>
          u.table === rteReimbursementClaims &&
          u.values.claimStatus === "SETTLED" &&
          u.values.reimbursedAmount === "24000.00",
      ),
    ).toBe(true);
    expect(updateCalls.some((u) => u.table === bankAccounts)).toBe(true);
  });

  it("7. postTcExitSettlementVoucher handles Caution Refund, Forfeit & Accrual Exit Waiver", async () => {
    schoolState.row = {
      id: schoolId,
      featureFlags: {
        accounting: {
          feeAccountingMode: "ACCRUAL_ON_INVOICE",
          autoPostErpVouchers: true,
        },
      },
    };

    const res = await postTcExitSettlementVoucher(
      schoolId,
      {
        tcId: "tc-1",
        studentId: "stu-exit-1",
        tcNumber: "TC-2026-0042",
        cautionRefundAmount: 3500,
        cautionForfeitAmount: 500,
        cappedFeeWaiverAmount: 1200,
      },
      actorId,
    );

    expect(res).toHaveLength(3);
    expect(mockPostSystemVoucher).toHaveBeenCalledTimes(3);

    const refundCall = mockPostSystemVoucher.mock.calls[0]?.[0];
    expect(refundCall.voucherType).toBe("PAYMENT");
    expect(refundCall.lines).toEqual([
      expect.objectContaining({ accountId: "coa-2100", debitAmount: "3500.00" }),
      expect.objectContaining({ accountId: "coa-1000", creditAmount: "3500.00" }),
    ]);

    const forfeitCall = mockPostSystemVoucher.mock.calls[1]?.[0];
    expect(forfeitCall.voucherType).toBe("JOURNAL");
    expect(forfeitCall.lines).toEqual([
      expect.objectContaining({ accountId: "coa-2100", debitAmount: "500.00" }),
      expect.objectContaining({ accountId: "coa-5600", creditAmount: "500.00" }),
    ]);

    const waiverCall = mockPostSystemVoucher.mock.calls[2]?.[0];
    expect(waiverCall.voucherType).toBe("CREDIT_NOTE");
    expect(waiverCall.lines).toEqual([
      expect.objectContaining({ accountId: "coa-4000", debitAmount: "1200.00" }),
      expect.objectContaining({ accountId: "coa-1200", creditAmount: "1200.00" }),
    ]);
  });

  it("8. updateSchoolAccountingSettings enforces admin roles and persists audit log", async () => {
    await expect(
      updateSchoolAccountingSettings(
        schoolId,
        { feeAccountingMode: "ACCRUAL_ON_INVOICE", autoPostErpVouchers: true },
        { userId: "acc-1", email: "acc@school.edu", role: "ACCOUNTANT" },
      ),
    ).rejects.toThrow("FORBIDDEN");

    const updated = await updateSchoolAccountingSettings(
      schoolId,
      { feeAccountingMode: "ACCRUAL_ON_INVOICE", autoPostErpVouchers: false },
      { userId: actorId, email: "admin@school.edu", role: "SCHOOL_ADMIN" },
    );

    expect(updated).toEqual({
      feeAccountingMode: "ACCRUAL_ON_INVOICE",
      autoPostErpVouchers: false,
    });
    expect(
      updateCalls.some(
        (u) =>
          u.table === schools &&
          u.values.featureFlags?.accounting?.feeAccountingMode === "ACCRUAL_ON_INVOICE" &&
          u.values.featureFlags?.accounting?.autoPostErpVouchers === false,
      ),
    ).toBe(true);
    expect(insertCalls.some((i) => i.table === auditLogs)).toBe(true);
  });
});
