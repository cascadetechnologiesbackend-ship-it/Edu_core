import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockTx, mockWithTenant } = vi.hoisted(() => {
  const tx: any = {
    query: {
      chartOfAccounts: { findFirst: vi.fn(), findMany: vi.fn() },
      bankAccounts: { findMany: vi.fn() },
      incomeHeads: { findMany: vi.fn() },
      expenseHeads: { findMany: vi.fn() },
      accountLedgerTransactions: { findMany: vi.fn() },
    },
    insert: vi.fn(),
    update: vi.fn(),
  };

  return {
    mockTx: tx,
    mockWithTenant: vi.fn(async (_schoolId: string, fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
});

vi.mock("@/db", () => ({
  db: mockTx,
  withTenant: mockWithTenant,
}));

import {
  createCustomLedgerAccount,
  updateLedgerAccount,
  getChartOfAccountsTree,
  inferDefaultTallySubGroup,
} from "../chartOfAccountsEngine";

function makeInsertChain(rows: unknown[] = [{ id: "coa-new", code: "5490", name: "Sports Repairs", type: "EXPENSE", subGroup: "Indirect Expenses" }]) {
  const chain: Record<string, any> = {
    values: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(rows),
  };
  return chain;
}

function makeUpdateChain(rows: unknown[] = [{ id: "coa-custom", code: "5490", isActive: false }]) {
  const chain: Record<string, any> = {
    set: vi.fn(() => chain),
    where: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(rows),
  };
  return chain;
}

describe("Phase T2: Chart of Accounts Hierarchy, CRUD & Balance Aggregation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTx.query.bankAccounts.findMany.mockResolvedValue([]);
    mockTx.query.incomeHeads.findMany.mockResolvedValue([]);
    mockTx.query.expenseHeads.findMany.mockResolvedValue([]);
    mockTx.insert.mockImplementation(() => makeInsertChain());
    mockTx.update.mockImplementation(() => makeUpdateChain());
  });

  it("maps standard school COA codes to authentic Tally.ERP 9 groups", () => {
    expect(inferDefaultTallySubGroup("1000", "ASSET")).toBe("Cash-in-Hand");
    expect(inferDefaultTallySubGroup("1005", "ASSET")).toBe("Cash-in-Hand");
    expect(inferDefaultTallySubGroup("1010-AB12CD34", "ASSET")).toBe("Bank Accounts");
    expect(inferDefaultTallySubGroup("1200", "ASSET")).toBe("Sundry Debtors");
    expect(inferDefaultTallySubGroup("2100", "LIABILITY")).toBe("Deposits (Liability)");
    expect(inferDefaultTallySubGroup("2200", "LIABILITY")).toBe("Sundry Creditors");
    expect(inferDefaultTallySubGroup("2400", "LIABILITY")).toBe("Duties & Taxes");
    expect(inferDefaultTallySubGroup("3110", "EQUITY")).toBe("Reserves & Surplus");
  });

  it("creates custom ledger accounts with duplicate guard and prevents deactivating system control ledgers", async () => {
    mockTx.query.chartOfAccounts.findFirst.mockResolvedValueOnce({ id: "dup", code: "5490" });
    await expect(
      createCustomLedgerAccount(
        "sch-1",
        { code: "5490", name: "Sports Repairs", type: "EXPENSE" },
        { userId: "u-admin", email: "a@s.test", role: "SCHOOL_ADMIN" },
      ),
    ).rejects.toThrow("already exists");

    mockTx.query.chartOfAccounts.findFirst.mockResolvedValueOnce(null);
    const created = await createCustomLedgerAccount(
      "sch-1",
      { code: "5490", name: "Sports Repairs", type: "EXPENSE", tdsSection: "194C" },
      { userId: "u-admin", email: "a@s.test", role: "SCHOOL_ADMIN" },
    );
    expect(created.code).toBe("5490");

    mockTx.query.chartOfAccounts.findFirst.mockResolvedValueOnce({
      id: "sys-1200",
      code: "1200",
      name: "Student Receivable",
      isSystem: true,
    });
    await expect(
      updateLedgerAccount(
        "sch-1",
        "sys-1200",
        { isActive: false },
        { userId: "u-admin", email: "a@s.test", role: "SCHOOL_ADMIN" },
      ),
    ).rejects.toThrow("cannot be deactivated");
  });

  it("aggregates grouped COA balances in BigInt paise without double-counting legacy JOURNAL_VOUCHER entries", async () => {
    mockTx.query.chartOfAccounts.findFirst.mockResolvedValue({ id: "sys-any" });
    mockTx.query.chartOfAccounts.findMany.mockResolvedValue([
      {
        id: "acc-1000",
        code: "1000",
        name: "Cash-in-Hand",
        type: "ASSET",
        subGroup: "Cash-in-Hand",
        isSystem: true,
        isActive: true,
        isPettyCash: false,
        gstApplicability: "EXEMPT",
        gstRate: "0.00",
      },
      {
        id: "acc-4000",
        code: "4000",
        name: "Fee Revenue",
        type: "REVENUE",
        subGroup: "Direct Incomes",
        isSystem: true,
        isActive: true,
        isPettyCash: false,
        gstApplicability: "EXEMPT",
        gstRate: "0.00",
      },
    ]);
    mockTx.query.accountLedgerTransactions.findMany.mockResolvedValueOnce([
      {
        voucherLineId: "vl-1",
        sourceType: "FEE_PAYMENT",
        transactionType: "DEBIT",
        amount: "1500.00",
        debitAccountId: "acc-1000",
        creditAccountId: null,
      },
      {
        voucherLineId: "vl-2",
        sourceType: "FEE_PAYMENT",
        transactionType: "CREDIT",
        amount: "1500.00",
        debitAccountId: null,
        creditAccountId: "acc-4000",
      },
      // Legacy dual-ID JV rows should only count matching side
      {
        voucherLineId: null,
        sourceType: "JOURNAL_VOUCHER",
        transactionType: "DEBIT",
        amount: "500.00",
        debitAccountId: "acc-1000",
        creditAccountId: "acc-4000",
      },
    ]);

    const tree = await getChartOfAccountsTree("sch-1");
    const cash = tree.find((x) => x.code === "1000");
    const rev = tree.find((x) => x.code === "4000");
    expect(cash?.totalDebits).toBe("2000.00");
    expect(cash?.closingBalance).toBe("2000.00");
    expect(rev?.totalCredits).toBe("1500.00");
  });
});
