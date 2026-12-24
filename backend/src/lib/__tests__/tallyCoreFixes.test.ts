import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockTx, mockWithTenant, mockGetNextSeq } = vi.hoisted(() => {
  const tx: any = {
    query: {
      chartOfAccounts: { findMany: vi.fn(), findFirst: vi.fn().mockResolvedValue({ id: "sys" }) },
      bankAccounts: { findFirst: vi.fn(), findMany: vi.fn() },
      incomeHeads: { findMany: vi.fn().mockResolvedValue([]) },
      expenseHeads: { findMany: vi.fn().mockResolvedValue([]) },
      vouchers: { findFirst: vi.fn() },
      schools: { findFirst: vi.fn() },
      accountLedgerTransactions: { findMany: vi.fn() },
    },
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    execute: vi.fn(),
  };

  return {
    mockTx: tx,
    mockWithTenant: vi.fn(async (_schoolId: string, fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
    mockGetNextSeq: vi.fn().mockResolvedValue(1),
  };
});

vi.mock("@schoolmitra/database", () => ({
  db: mockTx,
  withTenant: mockWithTenant,
}));

vi.mock("../sequenceGenerator", () => ({
  getNextSequenceValue: mockGetNextSeq,
}));

import {
  approveManualVoucher,
  clearPostDatedVoucher,
  cancelPostedVoucher,
} from "../voucherPostingService";
import { generateTrialBalanceReport } from "../financialReportsEngine";

function makeInsertChain(returningRows: unknown[] = [{ id: "row-1" }]) {
  const chain: Record<string, any> = {
    values: vi.fn(() => chain),
    onConflictDoNothing: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

function makeUpdateChain(returningRows: unknown[] = [{ id: "row-1", status: "POSTED" }]) {
  const chain: Record<string, any> = {
    set: vi.fn(() => chain),
    where: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

describe("Phase T1: Double-Entry Core Bug Fixes & Legacy Normalization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetNextSeq.mockResolvedValue(1);
    mockTx.execute.mockResolvedValue({
      rows: [
        {
          id: "fp-1",
          status: "OPEN",
          financial_year_start: "2026-04-01",
          financial_year_end: "2027-03-31",
        },
      ],
    });
    mockTx.query.chartOfAccounts.findMany.mockResolvedValue([
      { id: "acc-bank", code: "1010-BANK0001", name: "HDFC Bank", type: "ASSET" },
      { id: "acc-cash", code: "1000", name: "Cash-in-Hand", type: "ASSET" },
      { id: "acc-exp", code: "5010-EXP1", name: "Utilities Expense", type: "EXPENSE" },
      { id: "acc-rev", code: "4000", name: "Fee Revenue", type: "REVENUE" },
    ]);
    mockTx.query.bankAccounts.findMany.mockResolvedValue([
      {
        id: "bank0001-1111-2222-3333-444444444444",
        bankName: "HDFC Bank",
        accountNumber: "1234567890",
        isActive: true,
      },
    ]);
    mockTx.insert.mockImplementation(() => makeInsertChain());
    mockTx.update.mockImplementation(() => makeUpdateChain());
  });

  it("defers ledger & bank mutation for PDC (isPostDated) vouchers until clearPostDatedVoucher", async () => {
    mockTx.query.vouchers.findFirst.mockResolvedValueOnce({
      id: "v-pdc-1",
      voucherNumber: "PAY-2026-27-0001",
      voucherDate: "2026-11-29",
      pdcDate: "2026-12-15",
      isPostDated: true,
      bankAccountId: "bank0001-1111-2222-3333-444444444444",
      narration: "PDC to Vendor",
      status: "PENDING_APPROVAL",
      preparedById: "acc-1",
      lines: [
        { id: "l1", accountId: "acc-exp", debitAmount: "2500.00", creditAmount: "0.00", particulars: "Bill" },
        { id: "l2", accountId: "acc-bank", debitAmount: "0.00", creditAmount: "2500.00", particulars: "PDC" },
      ],
    });

    mockTx.update.mockImplementationOnce(() =>
      makeUpdateChain([{ id: "v-pdc-1", voucherNumber: "PAY-2026-27-0001", status: "APPROVED" }]),
    );

    const approved = await approveManualVoucher("sch-1", "v-pdc-1", {
      userId: "admin-1",
      email: "admin@school.test",
      role: "SCHOOL_ADMIN",
    });

    expect(approved?.status).toBe("APPROVED");
    // Ensure only auditLogs insert occurred — NO ledger rows or bank balance update yet
    expect(mockTx.insert).toHaveBeenCalledTimes(1);

    // Now clear the PDC on maturity -> posts ledger + updates bankAccounts
    mockTx.query.vouchers.findFirst.mockResolvedValueOnce({
      id: "v-pdc-1",
      voucherNumber: "PAY-2026-27-0001",
      voucherDate: "2026-11-29",
      pdcDate: "2026-12-15",
      isPostDated: true,
      bankAccountId: "bank0001-1111-2222-3333-444444444444",
      narration: "PDC to Vendor",
      sourceType: "MANUAL",
      sourceId: null,
      status: "APPROVED",
      lines: [
        { id: "l1", accountId: "acc-exp", debitAmount: "2500.00", creditAmount: "0.00", particulars: "Bill" },
        { id: "l2", accountId: "acc-bank", debitAmount: "0.00", creditAmount: "2500.00", particulars: "PDC" },
      ],
    });

    const cleared = await clearPostDatedVoucher("sch-1", "v-pdc-1", {
      userId: "admin-1",
      email: "admin@school.test",
      role: "SCHOOL_ADMIN",
    });
    expect(cleared?.status).toBe("POSTED");
    // 2 ledger inserts + 1 audit log + 1 bank balance update + 1 voucher update
    expect(mockTx.update).toHaveBeenCalledTimes(3);
  });

  it("restores bankAccounts.currentBalance and bankAccountId when cancelling a POSTED bank voucher", async () => {
    mockTx.query.vouchers.findFirst
      .mockResolvedValueOnce({
        id: "v-bank-posted",
        voucherNumber: "RCP-2026-27-0009",
        voucherDate: "2026-11-28",
        bankAccountId: "bank0001-1111-2222-3333-444444444444",
        narration: "Misc Bank Receipt",
        amount: "1500.00",
        tdsRate: "0",
        status: "POSTED",
        lines: [
          { id: "l1", accountId: "acc-bank", debitAmount: "1500.00", creditAmount: "0.00", taxRate: "0", taxAmount: "0", particulars: "Dep" },
          { id: "l2", accountId: "acc-rev", debitAmount: "0.00", creditAmount: "1500.00", taxRate: "0", taxAmount: "0", particulars: "Rev" },
        ],
      })
      .mockResolvedValueOnce(null);

    mockTx.insert
      .mockImplementationOnce(() =>
        makeInsertChain([{ id: "v-rev-9", voucherNumber: "JOU-2026-27-0002", voucherDate: "2026-11-28", narration: "Rev", sourceType: "ADJUSTMENT", sourceId: "v-bank-posted" }]),
      )
      .mockImplementationOnce(() =>
        makeInsertChain([
          { id: "rl-1", accountId: "acc-bank", debitAmount: "0.00", creditAmount: "1500.00", particulars: "Rev" },
          { id: "rl-2", accountId: "acc-rev", debitAmount: "1500.00", creditAmount: "0.00", particulars: "Rev" },
        ]),
      )
      .mockImplementation(() => makeInsertChain([{ id: "gl-r1" }]));

    const revRes = await cancelPostedVoucher(
      "sch-1",
      "v-bank-posted",
      "Duplicate entry",
      { userId: "admin-1", email: "admin@school.test", role: "SCHOOL_ADMIN" },
    );

    expect(revRes.cancelledVoucherId).toBe("v-bank-posted");
    // bankAccounts balance update + reversal voucher ledgerTransactionId update + original CANCELLED update = 3 updates
    expect(mockTx.update).toHaveBeenCalledTimes(3);
  });

  it("prevents double-counting legacy dual-account JOURNAL_VOUCHER ledger rows in Trial Balance", async () => {
    mockTx.query.schools.findFirst.mockResolvedValueOnce({ id: "sch-1", name: "Test School" });
    mockTx.query.accountLedgerTransactions.findMany.mockResolvedValueOnce([
      // Legacy JOURNAL_VOUCHER pair where both debitAccountId and creditAccountId were populated
      {
        id: "tx-legacy-1",
        voucherLineId: null,
        sourceType: "JOURNAL_VOUCHER",
        transactionType: "DEBIT",
        amount: "1000.00",
        debitAccountId: "acc-exp",
        creditAccountId: "acc-cash",
      },
      {
        id: "tx-legacy-2",
        voucherLineId: null,
        sourceType: "JOURNAL_VOUCHER",
        transactionType: "CREDIT",
        amount: "1000.00",
        debitAccountId: "acc-exp",
        creditAccountId: "acc-cash",
      },
    ]);

    const tb = await generateTrialBalanceReport("sch-1", {}, mockTx);
    expect(tb.totalDebits).toBe(1000);
    expect(tb.totalCredits).toBe(1000);
    expect(tb.isBalanced).toBe(true);
  });
});
