import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  mockTx,
  mockWithTenant,
  mockPostSystemVoucher,
  mockSyncCarryForward,
  updateCalls,
  insertCalls,
} = vi.hoisted(() => {
  const updCalls: Array<{ table: any; values: any }> = [];
  const insCalls: Array<{ table: any; values: any }> = [];

  const tx: any = {
    query: {
      chequeInstruments: { findFirst: vi.fn(), findMany: vi.fn() },
      feePayments: { findFirst: vi.fn(), findMany: vi.fn() },
      feeInvoices: { findFirst: vi.fn(), findMany: vi.fn() },
      feeInstallmentPlans: { findFirst: vi.fn() },
      feeInstallmentItems: { findMany: vi.fn() },
      pettyCashImprests: { findFirst: vi.fn() },
      fiscalPeriods: { findFirst: vi.fn() },
      academicYears: { findFirst: vi.fn() },
      vouchers: { findFirst: vi.fn() },
      feeCarryForwards: { findMany: vi.fn() },
    },
    insert: vi.fn((table: any) => {
      const chain: Record<string, any> = {
        values: vi.fn((vals: any) => {
          insCalls.push({ table, values: vals });
          return chain;
        }),
        returning: vi.fn().mockResolvedValue([{ id: "rec-new-1" }]),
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
        returning: vi.fn().mockResolvedValue([{ id: "rec-upd-1" }]),
      };
      return chain;
    }),
  };

  return {
    mockTx: tx,
    mockWithTenant: vi.fn(async (_schoolId: string, fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
    mockPostSystemVoucher: vi.fn().mockResolvedValue({
      voucher: { id: "v-sys-1", voucherNumber: "SYS-001" },
      alreadyExisted: false,
    }),
    mockSyncCarryForward: vi.fn().mockResolvedValue(1),
    updateCalls: updCalls,
    insertCalls: insCalls,
  };
});

vi.mock("@schoolmitra/database", () => ({
  db: mockTx,
  withTenant: mockWithTenant,
}));

vi.mock("../voucherPostingService", () => ({
  postSystemVoucher: mockPostSystemVoucher,
  clearPostDatedVoucher: vi.fn(),
}));

vi.mock("../feeCarryForwardService", () => ({
  syncCarryForwardStatusForStudents: mockSyncCarryForward,
}));

vi.mock("../chartOfAccountsEngine", () => ({
  assertAcademicYearNotLocked: vi.fn().mockResolvedValue(undefined),
  getBankAccountChartAccountId: vi.fn().mockResolvedValue("coa-bank-1"),
  getBankChargesChartAccountId: vi.fn().mockResolvedValue("coa-5210"),
  getCashMainChartAccountId: vi.fn().mockResolvedValue("coa-1000"),
  getPettyCashChartAccountId: vi.fn().mockResolvedValue("coa-1005"),
  getStudentReceivableChartAccountId: vi.fn().mockResolvedValue("coa-1200"),
}));

import {
  recordChequeInstrument,
  bounceChequeInstrument,
  replenishPettyCashFromBank,
  recordPettyCashVoucher,
} from "../chequeAndPettyCashService";
import {
  chequeInstruments,
  feeInstallmentItems,
  feeInvoices,
  feePayments,
  pettyCashImprests,
} from "@schoolmitra/database/schema";

describe("Phase T5: Cheque Register, Bounce Reversal & Petty Cash Imprest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateCalls.length = 0;
    insertCalls.length = 0;
  });

  it("classifies future-dated cheques as POST_DATED and current cheques as DEPOSITED", async () => {
    await recordChequeInstrument(
      "sch-1",
      {
        direction: "INWARD_FEE",
        chequeNumber: "001999",
        chequeDate: "2099-05-01",
        amount: 12500,
        partyType: "STUDENT",
        partyId: "stu-1",
        partyName: "Pari Singh",
      },
      mockTx,
    );

    expect(insertCalls[0]?.table).toBe(chequeInstruments);
    expect(insertCalls[0]?.values).toMatchObject({
      chequeNumber: "001999",
      isPostDated: true,
      status: "POST_DATED",
      amount: "12500.00",
    });

    const todayIso = new Date().toISOString().slice(0, 10);
    await recordChequeInstrument(
      "sch-1",
      {
        direction: "INWARD_FEE",
        chequeNumber: "002000",
        chequeDate: todayIso,
        amount: 4000,
      },
      mockTx,
    );
    expect(insertCalls[1]?.values).toMatchObject({
      chequeNumber: "002000",
      isPostDated: false,
      status: "DEPOSITED",
    });
  });

  it("atomically bounces an inward fee cheque: reverses payment, reopens invoice & installments, assesses penalty & bank charges", async () => {
    mockTx.query.chequeInstruments.findFirst.mockResolvedValueOnce({
      id: "chq-1",
      direction: "INWARD_FEE",
      chequeNumber: "778899",
      chequeDate: "2026-11-28",
      status: "DEPOSITED",
      amount: "15000.00",
      partyType: "STUDENT",
      partyId: "stu-1",
      bankAccountId: "bank-1",
      paymentId: "pay-1",
      voucherId: null,
    });

    mockTx.query.feePayments.findFirst.mockResolvedValueOnce({
      id: "pay-1",
      receiptNumber: "REC-991",
      receiptGroupId: null,
      studentId: "stu-1",
      feeInvoiceId: "inv-1",
      amountPaid: "15000.00",
      isCancelled: false,
      status: "ACTIVE",
    });

    mockTx.query.feeInvoices.findFirst.mockResolvedValueOnce({
      id: "inv-1",
      academicYearId: "ay-26",
      netAmount: "15000.00",
      paidAmount: "15000.00",
      balanceAmount: "0.00",
      dueDate: new Date("2099-01-01"),
      status: "PAID",
    });

    mockTx.query.feeInstallmentPlans.findFirst.mockResolvedValueOnce({
      id: "plan-1",
      status: "COMPLETED",
    });
    mockTx.query.feeInstallmentItems.findMany.mockResolvedValueOnce([
      { id: "inst-1", sequenceNo: 1, amount: "15000.00", paidAmount: "15000.00", status: "PAID" },
    ]);

    const res = await bounceChequeInstrument(
      "sch-1",
      "chq-1",
      {
        reason: "Insufficient Funds",
        bankCharges: 295,
        penaltyFeeAmount: 500,
      },
      { userId: "u-acc", email: "acc@s.test", role: "ACCOUNTANT" },
    );

    expect(res.reversedFeeAmount).toBe("15000.00");
    expect(mockSyncCarryForward).toHaveBeenCalledWith("sch-1", ["stu-1"], mockTx);

    // Invoice reopened cleanly
    const invUpdate = updateCalls.find((u) => u.table === feeInvoices);
    expect(invUpdate?.values).toMatchObject({
      paidAmount: "0.00",
      balanceAmount: "15000.00",
      status: "PENDING",
    });

    // Installment item reverted cleanly
    const instUpdate = updateCalls.find((u) => u.table === feeInstallmentItems);
    expect(instUpdate?.values).toMatchObject({
      paidAmount: "0.00",
      status: "PENDING",
    });

    // Payment soft-reversed
    const payUpdate = updateCalls.find((u) => u.table === feePayments);
    expect(payUpdate?.values).toMatchObject({
      status: "REVERSED",
      isCancelled: true,
    });

    // Penalty invoice created on student
    const penaltyInsert = insertCalls.find((i) => i.table === feeInvoices);
    expect(penaltyInsert?.values).toMatchObject({
      studentId: "stu-1",
      grossAmount: "500.00",
      netAmount: "500.00",
      balanceAmount: "500.00",
      term: "ONE_TIME",
    });

    // Both fee bounce reversal JOURNAL + bank charges 5210 PAYMENT vouchers posted
    expect(mockPostSystemVoucher).toHaveBeenCalledTimes(2);
    expect(mockPostSystemVoucher.mock.calls[0]?.[0]).toMatchObject({
      voucherType: "JOURNAL",
      sourceType: "REFUND",
    });
    expect(mockPostSystemVoucher.mock.calls[1]?.[0]).toMatchObject({
      voucherType: "PAYMENT",
      lines: expect.arrayContaining([
        expect.objectContaining({ accountId: "coa-5210", debitAmount: "295.00" }),
      ]),
    });
  });

  it("enforces imprest ceiling on petty cash spend and posts Contra on replenishment", async () => {
    mockTx.query.pettyCashImprests.findFirst.mockResolvedValueOnce({
      id: "pc-1",
      floatLimit: "5000.00",
      currentBalance: "1500.00",
    });

    const rep = await replenishPettyCashFromBank(
      "sch-1",
      { bankAccountId: "bank-1", amount: 3500 },
      { userId: "u-acc", email: "acc@s.test", role: "ACCOUNTANT" },
    );
    expect(rep.newBalance).toBe("5000.00");
    expect(mockPostSystemVoucher).toHaveBeenCalledWith(
      expect.objectContaining({
        voucherType: "CONTRA",
        lines: expect.arrayContaining([
          expect.objectContaining({ accountId: "coa-1005", debitAmount: "3500.00" }),
          expect.objectContaining({ accountId: "coa-bank-1", creditAmount: "3500.00" }),
        ]),
      }),
    );

    const pcUpdate = updateCalls.find((u) => u.table === pettyCashImprests);
    expect(pcUpdate?.values).toMatchObject({ currentBalance: "5000.00" });

    // Reject overspend above imprest balance
    mockTx.query.pettyCashImprests.findFirst.mockResolvedValueOnce({
      id: "pc-1",
      floatLimit: "5000.00",
      currentBalance: "200.00",
    });
    await expect(
      recordPettyCashVoucher(
        "sch-1",
        {
          expenseAccountId: "exp-stat",
          amount: 450,
          payeeName: "City Stationery",
          narration: "A4 paper ream",
        },
        { userId: "u-acc", email: "acc@s.test", role: "ACCOUNTANT" },
      ),
    ).rejects.toThrow("Insufficient petty cash balance");

    // Succeed within imprest balance
    mockTx.query.pettyCashImprests.findFirst.mockResolvedValueOnce({
      id: "pc-1",
      floatLimit: "5000.00",
      currentBalance: "800.00",
    });
    const expRes = await recordPettyCashVoucher(
      "sch-1",
      {
        expenseAccountId: "exp-stat",
        amount: 325,
        payeeName: "City Stationery",
        narration: "A4 paper ream",
      },
      { userId: "u-acc", email: "acc@s.test", role: "ACCOUNTANT" },
    );
    expect(expRes.newBalance).toBe("475.00");
  });
});
