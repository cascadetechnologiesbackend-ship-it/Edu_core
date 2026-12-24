import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockTx, mockWithTenant, mockGetNextSeq } = vi.hoisted(() => {
  const tx = {
    query: {
      chartOfAccounts: { findMany: vi.fn() },
      bankAccounts: { findFirst: vi.fn() },
      vouchers: { findFirst: vi.fn() },
    },
    insert: vi.fn(),
    update: vi.fn(),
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
  postSystemVoucher,
  createManualVoucher,
  approveManualVoucher,
  rejectManualVoucher,
  cancelPostedVoucher,
  createFiscalPeriod,
  lockFiscalPeriod,
} from "../voucherPostingService";

function makeInsertChain(returningRows: unknown[] = [{ id: "row-1" }]) {
  const chain: Record<string, unknown> = {
    values: vi.fn(() => chain),
    onConflictDoNothing: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

function makeUpdateChain(returningRows: unknown[] = [{ id: "row-1", status: "POSTED" }]) {
  const chain: Record<string, unknown> = {
    set: vi.fn(() => chain),
    where: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

describe("WP10a Voucher & Posting Core", () => {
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
      { id: "acc-cash", type: "ASSET", code: "1001" },
      { id: "acc-ar", type: "ASSET", code: "1200" },
      { id: "acc-rev", type: "REVENUE", code: "4001" },
      { id: "acc-exp", type: "EXPENSE", code: "5200" },
    ]);
    mockTx.insert.mockImplementation(() => makeInsertChain());
    mockTx.update.mockImplementation(() => makeUpdateChain());
  });

  it("posts N>=2 compound voucher lines with exact BigInt paise balance and 1 ledger row per line", async () => {
    mockTx.query.vouchers.findFirst.mockResolvedValueOnce(null);

    const voucherRow = {
      id: "v-1",
      voucherNumber: "RCP-2026-27-0001",
      voucherDate: "2026-11-28",
      narration: "Gateway settlement",
      sourceType: "FEE_PAYMENT",
      sourceId: "src-1",
    };
    const insertedLines = [
      { id: "vl-1", accountId: "acc-cash", debitAmount: "980.00", creditAmount: "0.00", particulars: "Net" },
      { id: "vl-2", accountId: "acc-exp", debitAmount: "20.00", creditAmount: "0.00", particulars: "Fee" },
      { id: "vl-3", accountId: "acc-ar", debitAmount: "0.00", creditAmount: "1000.00", particulars: "AR" },
    ];

    mockTx.insert
      .mockImplementationOnce(() => makeInsertChain([voucherRow])) // vouchers
      .mockImplementationOnce(() => makeInsertChain(insertedLines)) // voucher_lines
      .mockImplementationOnce(() => makeInsertChain([{ id: "gl-1" }]))
      .mockImplementationOnce(() => makeInsertChain([{ id: "gl-2" }]))
      .mockImplementationOnce(() => makeInsertChain([{ id: "gl-3" }]));

    const res = await postSystemVoucher({
      schoolId: "sch-1",
      voucherType: "RECEIPT",
      voucherDate: "2026-11-28",
      narration: "Gateway settlement",
      sourceType: "FEE_PAYMENT",
      sourceId: "src-1",
      lines: [
        { accountId: "acc-cash", debitAmount: "980.00" },
        { accountId: "acc-exp", debitAmount: "20.00" },
        { accountId: "acc-ar", creditAmount: "1000.00" },
      ],
    });

    expect(res.alreadyExisted).toBe(false);
    expect(res.voucher.lines).toHaveLength(3);
    // 1 vouchers + 1 voucher_lines + 3 account_ledger_transactions = 5 inserts
    expect(mockTx.insert).toHaveBeenCalledTimes(5);
  });

  it("is idempotent on (sourceType, sourceId, voucherType) across FEE_PAYMENT, BOARD_EXAM_FEE, TC_SETTLEMENT, RTE_REIMBURSEMENT", async () => {
    for (const sourceType of [
      "FEE_PAYMENT",
      "BOARD_EXAM_FEE",
      "TC_SETTLEMENT",
      "RTE_REIMBURSEMENT",
    ] as const) {
      mockTx.query.vouchers.findFirst.mockResolvedValueOnce({
        id: `existing-${sourceType}`,
        sourceType,
        lines: [],
      });

      const res = await postSystemVoucher({
        schoolId: "sch-1",
        voucherType: "JOURNAL",
        voucherDate: "2026-11-28",
        narration: `Idempotent ${sourceType}`,
        sourceType,
        sourceId: "src-99",
        lines: [
          { accountId: "acc-cash", debitAmount: 100 },
          { accountId: "acc-rev", creditAmount: 100 },
        ],
      });

      expect(res.alreadyExisted).toBe(true);
      expect(mockTx.insert).not.toHaveBeenCalled();
    }
  });

  it("rejects unbalanced vouchers and posting into LOCKED fiscal periods", async () => {
    mockTx.query.vouchers.findFirst.mockResolvedValueOnce(null);
    await expect(
      postSystemVoucher({
        schoolId: "sch-1",
        voucherType: "JOURNAL",
        voucherDate: "2026-11-28",
        narration: "Unbalanced",
        sourceType: "ADJUSTMENT",
        sourceId: "src-bad",
        lines: [
          { accountId: "acc-cash", debitAmount: 100 },
          { accountId: "acc-rev", creditAmount: 90 },
        ],
      }),
    ).rejects.toThrow("Unbalanced voucher");

    mockTx.query.vouchers.findFirst.mockResolvedValueOnce(null);
    mockTx.execute
      .mockResolvedValueOnce({ rows: [] }) // set_config
      .mockResolvedValueOnce({
        rows: [
          {
            id: "fp-locked",
            status: "LOCKED",
            financial_year_start: "2025-04-01",
            financial_year_end: "2026-03-31",
          },
        ],
      });

    await expect(
      postSystemVoucher({
        schoolId: "sch-1",
        voucherType: "JOURNAL",
        voucherDate: "2026-03-15",
        narration: "Locked period write",
        sourceType: "ADJUSTMENT",
        sourceId: "src-locked",
        lines: [
          { accountId: "acc-cash", debitAmount: 100 },
          { accountId: "acc-rev", creditAmount: 100 },
        ],
      }),
    ).rejects.toThrow("LOCKED");
  });

  it("enforces strict maker-checker on manual vouchers and returns rejected vouchers to DRAFT", async () => {
    mockTx.insert
      .mockImplementationOnce(() => makeInsertChain([{ id: "mv-1", status: "PENDING_APPROVAL" }]))
      .mockImplementationOnce(() => makeInsertChain([]))
      .mockImplementationOnce(() => makeInsertChain([]));

    const draft = await createManualVoucher(
      "sch-1",
      {
        voucherType: "JOURNAL",
        voucherDate: "2026-11-28",
        narration: "Manual accrual",
        amount: 500,
        lines: [
          { accountId: "acc-exp", debitAmount: 500 },
          { accountId: "acc-ar", creditAmount: 500 },
        ],
      },
      { userId: "acc-user", email: "acc@school.test", role: "ACCOUNTANT" },
    );
    expect(draft.voucher.status).toBe("PENDING_APPROVAL");

    // Same user trying to approve must fail
    mockTx.query.vouchers.findFirst.mockResolvedValueOnce({
      id: "mv-1",
      voucherNumber: "JOU-2026-27-0001",
      voucherDate: "2026-11-28",
      status: "PENDING_APPROVAL",
      preparedById: "acc-user",
      lines: [],
    });

    await expect(
      approveManualVoucher("sch-1", "mv-1", {
        userId: "acc-user",
        email: "acc@school.test",
        role: "SCHOOL_ADMIN",
      }),
    ).rejects.toThrow("Maker-checker violation");

    // Reject returns to DRAFT
    mockTx.query.vouchers.findFirst.mockResolvedValueOnce({
      id: "mv-1",
      voucherNumber: "JOU-2026-27-0001",
      status: "PENDING_APPROVAL",
    });
    mockTx.update.mockImplementationOnce(() =>
      makeUpdateChain([{ id: "mv-1", status: "DRAFT", rejectionReason: "Missing invoice" }]),
    );

    const rejected = await rejectManualVoucher(
      "sch-1",
      "mv-1",
      "Missing invoice",
      { userId: "principal-1", email: "prin@school.test", role: "PRINCIPAL" },
    );
    expect(rejected?.status).toBe("DRAFT");
  });

  it("cancels POSTED vouchers via reversal JOURNAL voucher and prevents double reversal", async () => {
    mockTx.query.vouchers.findFirst
      .mockResolvedValueOnce({
        id: "v-posted",
        voucherNumber: "RCP-2026-27-0001",
        voucherDate: "2026-11-28",
        narration: "Fee receipt",
        amount: "500.00",
        tdsRate: "0",
        status: "POSTED",
        lines: [
          { accountId: "acc-cash", debitAmount: "500.00", creditAmount: "0.00", taxRate: "0", taxAmount: "0", particulars: "Cash" },
          { accountId: "acc-rev", debitAmount: "0.00", creditAmount: "500.00", taxRate: "0", taxAmount: "0", particulars: "Rev" },
        ],
      })
      .mockResolvedValueOnce(null); // no existing reversal

    mockTx.insert
      .mockImplementationOnce(() => makeInsertChain([{ id: "v-rev", voucherNumber: "JOU-2026-27-0001", voucherDate: "2026-11-28", narration: "Rev", sourceType: "ADJUSTMENT", sourceId: "v-posted" }]))
      .mockImplementationOnce(() =>
        makeInsertChain([
          { id: "rl-1", accountId: "acc-cash", debitAmount: "0.00", creditAmount: "500.00", particulars: "Rev" },
          { id: "rl-2", accountId: "acc-rev", debitAmount: "500.00", creditAmount: "0.00", particulars: "Rev" },
        ]),
      )
      .mockImplementationOnce(() => makeInsertChain([{ id: "gl-r1" }]))
      .mockImplementationOnce(() => makeInsertChain([{ id: "gl-r2" }]))
      .mockImplementationOnce(() => makeInsertChain([])); // audit logs

    const revRes = await cancelPostedVoucher(
      "sch-1",
      "v-posted",
      "Wrong entry",
      { userId: "admin-1", email: "admin@school.test", role: "SCHOOL_ADMIN" },
    );
    expect(revRes.cancelledVoucherId).toBe("v-posted");
    expect(revRes.reversalVoucher.id).toBe("v-rev");

    // Second reversal fails
    mockTx.query.vouchers.findFirst
      .mockResolvedValueOnce({ id: "v-posted", status: "POSTED", lines: [] })
      .mockResolvedValueOnce({ id: "v-rev" });

    await expect(
      cancelPostedVoucher("sch-1", "v-posted", "Double try", {
        userId: "admin-1",
        email: "admin@school.test",
        role: "SCHOOL_ADMIN",
      }),
    ).rejects.toThrow("already been reversed");
  });

  it("rejects overlapping fiscal periods and restricts fiscal lock to PRINCIPAL/SUPER_ADMIN", async () => {
    mockTx.execute.mockResolvedValueOnce({
      rows: [{ id: "fp-1", financial_year_start: "2026-04-01", financial_year_end: "2027-03-31" }],
    });

    await expect(
      createFiscalPeriod("sch-1", "2026-10-01", "2027-09-30"),
    ).rejects.toThrow("overlaps existing period");

    await expect(
      lockFiscalPeriod(
        "sch-1",
        "fp-1",
        { userId: "acc-1", email: "acc@school.test", role: "ACCOUNTANT" },
        "Year end",
      ),
    ).rejects.toThrow("PRINCIPAL or SUPER_ADMIN");
  });
});
