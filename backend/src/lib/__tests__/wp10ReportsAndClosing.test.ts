import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockTx, mockWithTenant, mockPostSystemVoucher } = vi.hoisted(() => {
  const tx = {
    query: {
      schools: { findFirst: vi.fn() },
      chartOfAccounts: { findFirst: vi.fn(), findMany: vi.fn() },
      accountLedgerTransactions: { findFirst: vi.fn(), findMany: vi.fn() },
      vouchers: { findMany: vi.fn() },
      users: { findMany: vi.fn() },
      students: { findMany: vi.fn() },
      feeInvoices: { findMany: vi.fn() },
      rteReimbursementClaims: { findMany: vi.fn() },
      bankAccounts: { findFirst: vi.fn() },
      bankReconciliationItems: { findFirst: vi.fn(), findMany: vi.fn() },
      fiscalPeriods: { findFirst: vi.fn() },
      academicYears: { findFirst: vi.fn() },
      budgets: { findMany: vi.fn() },
    },
    insert: vi.fn(),
    update: vi.fn(),
    execute: vi.fn(),
  };
  return {
    mockTx: tx,
    mockWithTenant: vi.fn(async (_s: string, fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
    mockPostSystemVoucher: vi.fn().mockResolvedValue({
      voucher: { id: "v-close", voucherNumber: "JOU-2026-27-0001" },
      alreadyExisted: false,
    }),
  };
});

vi.mock("@schoolmitra/database", () => ({
  db: mockTx,
  withTenant: mockWithTenant,
}));

vi.mock("../voucherPostingService", () => ({
  postSystemVoucher: mockPostSystemVoucher,
  createFiscalPeriod: vi.fn().mockResolvedValue({ id: "fp-next" }),
}));

vi.mock("@/lib/encryption", () => ({
  decryptData: (v: string) => v,
}));

import { getDayBook } from "../dayBookService";
import { getAccountLedgerStatement } from "../ledgerStatementService";
import { getSubLedgerReport } from "../subLedgerService";
import {
  computeStatementLineHash,
  autoMatchBankStatementItems,
} from "../bankReconciliationService";
import { executeYearEndClosing } from "../yearEndClosingService";
import {
  generateTallyXml,
  sanitizeForSpreadsheet,
  exportRowsToCsv,
} from "../exportService";

function makeInsertChain(returningRows: unknown[] = [{ id: "row-1" }]) {
  const chain: Record<string, unknown> = {
    values: vi.fn(() => chain),
    onConflictDoNothing: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

function makeUpdateChain() {
  const chain: Record<string, unknown> = {
    set: vi.fn(() => chain),
    where: vi.fn().mockResolvedValue([]),
  };
  return chain;
}

describe("WP10b Reports, Exports, BRS & Year-End Closing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTx.insert.mockImplementation(() => makeInsertChain());
    mockTx.update.mockImplementation(() => makeUpdateChain());
  });

  it("computes Day Book without double-subtracting CANCELLED vouchers whose reversal is posted", async () => {
    mockTx.query.accountLedgerTransactions.findMany.mockResolvedValue([
      {
        id: "tx-1",
        transactionDate: new Date("2026-11-01T00:00:00Z"),
        transactionNumber: "RCP-1-L1",
        voucherId: "v-1",
        sourceType: "FEE_PAYMENT",
        debitAccountId: "acc-bank",
        creditAccountId: null,
        amount: "500.00",
        description: "Original receipt",
        createdById: "u-1",
      },
      {
        id: "tx-2",
        transactionDate: new Date("2026-11-01T00:00:00Z"),
        transactionNumber: "RCP-1-L2",
        voucherId: "v-1",
        sourceType: "FEE_PAYMENT",
        debitAccountId: null,
        creditAccountId: "acc-ar",
        amount: "500.00",
        description: "Original receipt",
        createdById: "u-1",
      },
      {
        id: "tx-3",
        transactionDate: new Date("2026-11-02T00:00:00Z"),
        transactionNumber: "JOU-1-L1",
        voucherId: "v-rev",
        sourceType: "ADJUSTMENT",
        debitAccountId: "acc-ar",
        creditAccountId: null,
        amount: "500.00",
        description: "Reversal",
        createdById: "u-1",
      },
      {
        id: "tx-4",
        transactionDate: new Date("2026-11-02T00:00:00Z"),
        transactionNumber: "JOU-1-L2",
        voucherId: "v-rev",
        sourceType: "ADJUSTMENT",
        debitAccountId: null,
        creditAccountId: "acc-bank",
        amount: "500.00",
        description: "Reversal",
        createdById: "u-1",
      },
    ]);
    mockTx.query.chartOfAccounts.findMany.mockResolvedValue([
      { id: "acc-bank", code: "1010", name: "Bank" },
      { id: "acc-ar", code: "1200", name: "AR" },
    ]);
    mockTx.query.vouchers.findMany.mockResolvedValue([
      { id: "v-1", voucherNumber: "RCP-1", voucherType: "RECEIPT", status: "CANCELLED", preparedById: "u-1" },
      { id: "v-rev", voucherNumber: "JOU-1", voucherType: "JOURNAL", status: "POSTED", preparedById: "u-1" },
    ]);
    mockTx.query.users.findMany.mockResolvedValue([]);

    const dbRes = await getDayBook("sch-1", {
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    });

    expect(dbRes.totalDebits).toBe("1000.00");
    expect(dbRes.totalCredits).toBe("1000.00");
    expect(dbRes.isBalanced).toBe(true);
  });

  it("carries Bank/Equity balances on Day 1 of new FY equal to exact Day-365 closing balances (no double-count)", async () => {
    mockTx.query.chartOfAccounts.findFirst.mockResolvedValue({
      id: "acc-bank",
      code: "1010",
      name: "HDFC Bank",
      type: "ASSET",
    });
    mockTx.query.vouchers.findMany.mockResolvedValue([]);
    mockTx.query.accountLedgerTransactions.findMany.mockResolvedValue([
      {
        id: "tx-fy1",
        transactionDate: new Date("2026-06-15T00:00:00Z"),
        transactionNumber: "RCP-10",
        voucherId: null,
        debitAccountId: "acc-bank",
        creditAccountId: null,
        amount: "25000.00",
        description: "FY26-27 Deposit",
      },
    ]);

    const fyEndStatement = await getAccountLedgerStatement(
      "sch-1",
      "acc-bank",
      "2026-04-01",
      "2027-03-31",
    );
    const fyNewDay1Statement = await getAccountLedgerStatement(
      "sch-1",
      "acc-bank",
      "2027-04-01",
      "2027-04-01",
    );

    expect(fyEndStatement.closingBalance).toBe("25000.00");
    expect(fyNewDay1Statement.openingBalance).toBe("25000.00");
    expect(fyNewDay1Statement.closingBalance).toBe("25000.00");
  });

  it("generates distinct hashes for same-day identical BRS deposits and matches inverted bank/book sides", async () => {
    const line = {
      statementDate: "2026-11-28",
      reference: "UPI-123",
      description: "Fee Deposit",
      amount: "5000.00",
      direction: "CREDIT" as const,
    };
    const h0 = computeStatementLineHash(line, 0);
    const h1 = computeStatementLineHash(line, 1);
    expect(h0).not.toBe(h1);
    expect(computeStatementLineHash(line, 0)).toBe(h0);

    mockTx.query.bankReconciliationItems.findMany.mockResolvedValue([
      {
        id: "stmt-1",
        bankAccountId: "bank-1",
        statementDate: "2026-11-28",
        reference: "UPI-123",
        description: "Fee Deposit",
        amount: "5000.00",
        direction: "CREDIT",
        ledgerTransactionId: null,
      },
    ]);
    mockTx.query.accountLedgerTransactions.findMany.mockResolvedValue([
      {
        id: "gl-1",
        bankAccountId: "bank-1",
        transactionDate: new Date("2026-11-26T00:00:00Z"),
        transactionType: "DEBIT", // Inverted: Statement CREDIT <-> Book DEBIT
        debitAccountId: "acc-bank",
        creditAccountId: null,
        amount: "5000.00",
        bankReconciliationStatus: "UNRECONCILED",
      },
    ]);

    const matched = await autoMatchBankStatementItems("sch-1", "bank-1", "u-1");
    expect(matched.matchedCount).toBe(1);
  });

  it("strips DPDP PII from sub-ledgers and includes GOVERNMENT_RTE receivables", async () => {
    mockTx.query.feeInvoices.findMany.mockResolvedValue([]);
    mockTx.query.students.findMany.mockResolvedValue([
      {
        id: "stu-1",
        admissionNumber: "ADM-1",
        firstNameEncrypted: "Aarav",
        lastNameEncrypted: "Sharma",
      },
    ]);
    mockTx.query.rteReimbursementClaims.findMany.mockResolvedValue([
      {
        id: "rte-1",
        studentId: "stu-1",
        academicYearId: "ay-1",
        tuitionExemptedAmount: "12000.00",
        claimStatus: "ACCRUED",
        createdAt: new Date("2026-11-01T00:00:00Z"),
      },
    ]);
    mockTx.query.vouchers.findMany.mockResolvedValue([]);

    const sub = await getSubLedgerReport("sch-1", "2026-11-28");
    expect(sub.rteReceivables).toHaveLength(1);
    expect(sub.rteReceivables[0]!.totalOutstanding).toBe("12000.00");
    const serialized = JSON.stringify(sub);
    expect(serialized).not.toContain("aadhaarLast4");
    expect(serialized).not.toContain("cwsn");
  });

  it("blocks Year-End Closing if PENDING_APPROVAL vouchers exist and restricts lock to PRINCIPAL/SUPER_ADMIN", async () => {
    await expect(
      executeYearEndClosing("sch-1", "fp-1", "2027-04-01", "2028-03-31", {
        userId: "u-acc",
        email: "acc@school.test",
        role: "ACCOUNTANT",
      }),
    ).rejects.toThrow("PRINCIPAL or SUPER_ADMIN");

    mockTx.execute.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [
        {
          id: "fp-1",
          status: "OPEN",
          financial_year_start: "2026-04-01",
          financial_year_end: "2027-03-31",
        },
      ],
    });
    mockTx.query.fiscalPeriods.findFirst.mockResolvedValue({
      id: "fp-1",
      financialYearStart: "2026-04-01",
      financialYearEnd: "2027-03-31",
      status: "OPEN",
    });
    mockTx.query.vouchers.findMany.mockResolvedValue([{ id: "pending-v" }]);
    mockTx.query.chartOfAccounts.findMany.mockResolvedValue([]);
    mockTx.query.accountLedgerTransactions.findMany.mockResolvedValue([]);

    await expect(
      executeYearEndClosing("sch-1", "fp-1", "2027-04-01", "2028-03-31", {
        userId: "u-prin",
        email: "prin@school.test",
        role: "PRINCIPAL",
      }),
    ).rejects.toThrow("PENDING_APPROVAL");
  });

  it("exports valid Tally XML (POSTED only, XML-escaped, Debit negative / Credit positive) and sanitizes CSV formulas", () => {
    const xml = generateTallyXml({
      schoolName: "St. Xavier's & Co <High>",
      accounts: [
        { code: "1001", name: "Cash & Bank", type: "ASSET" },
        { code: "4001", name: "Tuition Fee", type: "REVENUE" },
      ],
      vouchers: [
        {
          voucherNumber: "RCP-1",
          voucherType: "RECEIPT",
          voucherDate: "2026-11-28",
          narration: "Fee <Term 1>",
          status: "POSTED",
          lines: [
            { accountName: "Cash & Bank", debitAmount: "1500.00", creditAmount: "0.00" },
            { accountName: "Tuition Fee", debitAmount: "0.00", creditAmount: "1500.00" },
          ],
        },
        {
          voucherNumber: "DRF-1",
          voucherType: "JOURNAL",
          voucherDate: "2026-11-28",
          narration: "Draft excluded",
          status: "DRAFT",
          lines: [],
        },
      ],
    });

    expect(xml).toContain("St. Xavier&apos;s &amp; Co &lt;High&gt;");
    expect(xml).toContain("<AMOUNT>-1500.00</AMOUNT>");
    expect(xml).toContain("<AMOUNT>1500.00</AMOUNT>");
    expect(xml).not.toContain("DRF-1");

    expect(sanitizeForSpreadsheet("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    const csv = exportRowsToCsv("Day Book", "2026", ["Note"], [["+cmd|'/C calc'!A0"]]);
    expect(csv).toContain("'+cmd");
  });
});
