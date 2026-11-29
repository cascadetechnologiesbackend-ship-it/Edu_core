import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockTx, mockWithTenant } = vi.hoisted(() => {
  const tx: any = {
    query: {
      chartOfAccounts: { findFirst: vi.fn(), findMany: vi.fn() },
      bankAccounts: { findMany: vi.fn() },
      incomeHeads: { findMany: vi.fn() },
      expenseHeads: { findMany: vi.fn() },
      accountLedgerTransactions: { findMany: vi.fn() },
      accountingVendors: { findFirst: vi.fn(), findMany: vi.fn() },
      costCentres: { findFirst: vi.fn(), findMany: vi.fn() },
      budgets: { findFirst: vi.fn(), findMany: vi.fn() },
      academicYears: { findFirst: vi.fn(), findMany: vi.fn() },
      vouchers: { findMany: vi.fn() },
      feeInvoices: { findMany: vi.fn() },
      students: { findMany: vi.fn() },
      rteReimbursementClaims: { findMany: vi.fn() },
      feeCarryForwards: { findMany: vi.fn() },
    },
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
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
import {
  createAccountingVendor,
  listAccountingVendors,
  createCostCentre,
  listCostCentres,
  upsertBudgetAllocation,
} from "../tallyMastersService";
import { getSubLedgerReport } from "../subLedgerService";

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

describe("Phase T3: Vendors, Cost Centres P&L, Budgets CRUD & Creditor Sub-Ledger", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTx.insert.mockImplementation(() =>
      makeInsertChain([{ id: "rec-1", vendorCode: "VND-LAB", name: "Apex Science Supplies", tdsApplicable: true }]),
    );
    mockTx.update.mockImplementation(() => makeUpdateChain([{ id: "rec-1" }]));
  });

  it("creates vendor with duplicate vendorCode guard and computes net creditor balance", async () => {
    mockTx.query.accountingVendors.findFirst.mockResolvedValueOnce({ id: "v-dup" });
    await expect(
      createAccountingVendor(
        "sch-1",
        { vendorCode: "VND-LAB", name: "Apex Science Supplies" },
        { userId: "u-1", email: "acc@s.test", role: "ACCOUNTANT" },
      ),
    ).rejects.toThrow("already exists");

    mockTx.query.accountingVendors.findFirst.mockResolvedValueOnce(null);
    const created = await createAccountingVendor(
      "sch-1",
      { vendorCode: "vnd-lab", name: "Apex Science Supplies", tdsApplicable: true, defaultTdsSection: "194C", defaultTdsRate: 2 },
      { userId: "u-1", email: "acc@s.test", role: "ACCOUNTANT" },
    );
    expect(created.vendorCode).toBe("VND-LAB");

    mockTx.query.accountingVendors.findMany.mockResolvedValueOnce([
      {
        id: "vnd-1",
        vendorCode: "VND-LAB",
        name: "Apex Science Supplies",
        legalName: "Apex Pvt Ltd",
        category: "SUPPLIER",
        gstin: "27AABCA1234D1Z5",
        pan: "AABCA1234D",
        tdsApplicable: true,
        defaultTdsSection: "194C",
        defaultTdsRate: "2.00",
        creditDays: 30,
        contactPhone: null,
        contactEmail: null,
        bankAccountNumber: null,
        bankIfsc: null,
        openingBalance: "5000.00",
        isActive: true,
      },
    ]);
    mockTx.query.vouchers.findMany.mockResolvedValueOnce([
      { partyId: "vnd-1", voucherType: "PURCHASE", amount: "12000.00" },
      { partyId: "vnd-1", voucherType: "PAYMENT", amount: "4000.00" },
    ]);

    const vendors = await listAccountingVendors("sch-1");
    expect(vendors).toHaveLength(1);
    expect(vendors[0]?.outstandingBalance).toBe("13000.00");
  });

  it("creates cost centre and aggregates department income, expense, and net surplus", async () => {
    mockTx.query.costCentres.findFirst.mockResolvedValueOnce(null);
    mockTx.insert.mockImplementationOnce(() =>
      makeInsertChain([{ id: "cc-bus", code: "BUS-01", name: "Transport Fleet", category: "TRANSPORT", isActive: true }]),
    );
    const cc = await createCostCentre(
      "sch-1",
      { code: "bus-01", name: "Transport Fleet", category: "TRANSPORT" },
      { userId: "u-1", email: "acc@s.test", role: "ACCOUNTANT" },
    );
    expect(cc.code).toBe("BUS-01");

    mockTx.query.costCentres.findMany.mockResolvedValueOnce([
      { id: "cc-bus", code: "BUS-01", name: "Transport Fleet", category: "TRANSPORT", isActive: true },
    ]);
    mockTx.query.chartOfAccounts.findMany.mockResolvedValueOnce([
      { id: "rev-trans", type: "REVENUE" },
      { id: "exp-fuel", type: "EXPENSE" },
    ]);
    mockTx.query.vouchers.findMany.mockResolvedValueOnce([
      {
        id: "v-1",
        costCentreId: "cc-bus",
        lines: [
          { accountId: "rev-trans", costCentreId: null, debitAmount: "0.00", creditAmount: "50000.00" },
          { accountId: "exp-fuel", costCentreId: "cc-bus", debitAmount: "18000.00", creditAmount: "0.00" },
        ],
      },
    ]);

    const list = await listCostCentres("sch-1");
    expect(list[0]).toMatchObject({
      code: "BUS-01",
      totalIncome: "50000.00",
      totalExpense: "18000.00",
      netSurplus: "32000.00",
      lineCount: 2,
    });
  });

  it("upserts budget allocations cleanly for an academic year and account", async () => {
    mockTx.query.budgets.findFirst.mockResolvedValueOnce(null);
    mockTx.insert.mockImplementationOnce(() => makeInsertChain([{ id: "b-1" }]));

    const inserted = await upsertBudgetAllocation(
      "sch-1",
      { academicYearId: "ay-26", accountId: "exp-1", budgetAmount: 250000 },
      { userId: "u-1", email: "acc@s.test", role: "SCHOOL_ADMIN" },
    );
    expect(inserted).toEqual({ id: "b-1", budgetAmount: "250000.00" });

    mockTx.query.budgets.findFirst.mockResolvedValueOnce({ id: "b-1", budgetAmount: "250000.00" });
    const updated = await upsertBudgetAllocation(
      "sch-1",
      { academicYearId: "ay-26", accountId: "exp-1", budgetAmount: 300000 },
      { userId: "u-1", email: "acc@s.test", role: "SCHOOL_ADMIN" },
    );
    expect(updated).toEqual({ id: "b-1", budgetAmount: "300000.00" });
  });

  it("resolves real vendor names and opening balances on Creditor sub-ledger report", async () => {
    mockTx.query.feeInvoices.findMany.mockResolvedValue([]);
    mockTx.query.students.findMany.mockResolvedValue([]);
    mockTx.query.rteReimbursementClaims.findMany.mockResolvedValue([]);
    mockTx.query.feeCarryForwards.findMany.mockResolvedValue([]);
    mockTx.query.vouchers.findMany.mockResolvedValueOnce([
      {
        id: "v-pur-1",
        partyType: "VENDOR",
        partyId: "vnd-1",
        voucherType: "PURCHASE",
        voucherNumber: "PUR-001",
        voucherDate: "2026-11-15",
        amount: "15000.00",
        narration: "Science lab glassware",
      },
      {
        id: "v-pay-1",
        partyType: "VENDOR",
        partyId: "vnd-1",
        voucherType: "PAYMENT",
        voucherNumber: "PAY-001",
        voucherDate: "2026-11-20",
        amount: "5000.00",
        narration: "Part payment",
      },
    ]);
    mockTx.query.accountingVendors.findMany.mockResolvedValueOnce([
      {
        id: "vnd-1",
        vendorCode: "VND-SCI",
        name: "Vikram Scientific Works",
        gstin: "07AABCV1234L1Z2",
        openingBalance: "2000.00",
      },
    ]);

    const sub = await getSubLedgerReport("sch-1", "2026-11-29");
    expect(sub.creditors).toHaveLength(1);
    expect(sub.creditors[0]?.partyLabel).toBe("Vikram Scientific Works (VND-SCI)");
    expect(sub.creditors[0]?.referenceCode).toBe("07AABCV1234L1Z2");
    expect(sub.creditors[0]?.totalOutstanding).toBe("12000.00");
  });
});
