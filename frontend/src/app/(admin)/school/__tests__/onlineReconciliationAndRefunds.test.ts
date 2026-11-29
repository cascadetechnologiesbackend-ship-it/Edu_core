import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  syncGatewayOrderStatus,
  reconcileOnlinePayment,
} from "../online-payments/actions";
import { processFeeRefund } from "../refunds/actions";
import { postSystemVoucher } from "@schoolmitra/backend/lib/voucherPostingService";

const mockTx = {
  select: vi.fn(),
  update: vi.fn(),
  insert: vi.fn(),
  query: {
    paymentGatewayLogs: {
      findFirst: vi.fn(),
    },
    accountLedgerTransactions: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    bankAccounts: {
      findFirst: vi.fn(),
    },
    feeInvoices: {
      findFirst: vi.fn(),
    },
    feePayments: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    feeRefunds: {
      findFirst: vi.fn(),
    },
  },
};

vi.mock("@/lib/serverAuth", () => ({
  requireAuth: vi.fn(),
  requireSchool: vi.fn(),
}));

vi.mock("@/lib/auditLogger", () => ({
  logFeeAuditEvent: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/financeCache", () => ({
  invalidateFinanceOnPayment: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/workers/financeAutomation", () => ({
  archiveReceiptPdfToS3: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock("@schoolmitra/backend/lib/chartOfAccountsEngine", () => ({
  assertAcademicYearNotLocked: vi.fn().mockResolvedValue(undefined),
  getBankAccountChartAccountId: vi.fn().mockResolvedValue("coa-bank-1"),
  getCashMainChartAccountId: vi.fn().mockResolvedValue("coa-cash-1"),
  getStudentReceivableChartAccountId: vi.fn().mockResolvedValue("coa-ar-1"),
  getGatewayFeesExpenseChartAccountId: vi.fn().mockResolvedValue("coa-gw-fee-1"),
}));

vi.mock("@/lib/chartOfAccountsEngine", () => ({
  assertAcademicYearNotLocked: vi.fn().mockResolvedValue(undefined),
  getBankAccountChartAccountId: vi.fn().mockResolvedValue("coa-bank-1"),
  getCashMainChartAccountId: vi.fn().mockResolvedValue("coa-cash-1"),
  getStudentReceivableChartAccountId: vi.fn().mockResolvedValue("coa-ar-1"),
  getGatewayFeesExpenseChartAccountId: vi.fn().mockResolvedValue("coa-gw-fee-1"),
}));

vi.mock("@schoolmitra/backend/lib/voucherPostingService", () => ({
  postSystemVoucher: vi.fn().mockResolvedValue({
    voucher: { id: "vch-1", voucherNumber: "RCPT-2026-001" },
    voucherId: "vch-1",
    voucherNumber: "RCPT-2026-001",
  }),
}));

vi.mock("@/db", () => ({
  db: {},
  withTenant: vi.fn(async (_schoolId: string, cb: (tx: typeof mockTx) => any) => cb(mockTx)),
}));

describe("Cross-Role Online Reconciliation, Sync & Gateway Refunds", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    process.env = { ...originalEnv };
    process.env.RAZORPAY_API_BASE_URL = "http://localhost:3100";
    process.env.RAZORPAY_KEY_ID = "rzp_test_TlW4pDX3FlFmRx";
    process.env.RAZORPAY_KEY_SECRET = "u43q6hmds0h51Ri7qkkI8Bru";
    vi.clearAllMocks();

    const { requireAuth, requireSchool } = await import("@/lib/serverAuth");
    (requireAuth as any).mockResolvedValue({
      userId: "usr-admin-1",
      role: "SCHOOL_ADMIN",
      email: "admin@school.test",
    });
    (requireSchool as any).mockResolvedValue({
      id: "sch-1",
      name: "Oakridge Global Academy",
    });

    mockTx.query.bankAccounts.findFirst.mockResolvedValue({
      id: "bank-1",
      currentBalance: "10000.00",
    });
    mockTx.insert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: "pmt-new-1", receiptNumber: "RZR-2026-ABCDEF" }]),
      }),
    });
    mockTx.update.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockImplementation(() => {
          const p = Promise.resolve([{ id: "bank-1", currentBalance: "15000.00" }]) as any;
          p.returning = vi.fn().mockResolvedValue([{ id: "log-1", status: "PAID", currentBalance: "15000.00" }]);
          return p;
        }),
      }),
    });
    mockTx.select.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          for: vi.fn().mockResolvedValue([
            {
              id: "inv-1",
              schoolId: "sch-1",
              studentId: "stu-1",
              paidAmount: "0.00",
              netAmount: "5000.00",
              balanceAmount: "5000.00",
              status: "PENDING",
            },
          ]),
        }),
      }),
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
  });

  it("syncGatewayOrderStatus pulls captured payment from Razorpay emulator and settles ERP end-to-end", async () => {
    mockTx.query.paymentGatewayLogs.findFirst.mockResolvedValue({
      id: "log-sync-1",
      schoolId: "sch-1",
      feeInvoiceId: "inv-1",
      gateway: "RAZORPAY",
      gatewayOrderId: "order_sync_001",
      amount: "5000.00",
      status: "CREATED",
      webhookPayload: JSON.stringify({ invoiceIds: ["inv-1"] }),
    });
    mockTx.query.feePayments.findMany.mockResolvedValue([]);

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              id: "pay_sync_001",
              order_id: "order_sync_001",
              amount: 500000,
              currency: "INR",
              status: "captured",
              method: "upi",
              fee: 0,
              tax: 0,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ) as any;

    const result = await syncGatewayOrderStatus("log-sync-1");
    expect(result.success).toBe(true);
    expect(result.status).toBe("PAID");
    expect(postSystemVoucher).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolId: "sch-1",
        voucherType: "RECEIPT",
        bankAccountId: "bank-1",
      }),
    );
  });

  it("reconcileOnlinePayment prevents double-posting if gateway log was already synced to ledger via fee_payments", async () => {
    mockTx.query.paymentGatewayLogs.findFirst.mockResolvedValue({
      id: "log-settled-1",
      schoolId: "sch-1",
      feeInvoiceId: "inv-1",
      gateway: "RAZORPAY",
      gatewayOrderId: "order_settled_1",
      gatewayPaymentId: "pay_settled_1",
      amount: "5000.00",
      status: "PAID",
      webhookPayload: JSON.stringify({ ledgerSynced: true, paymentIds: ["pmt-1"] }),
    });
    mockTx.select.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          for: vi.fn().mockResolvedValue([
            {
              id: "log-settled-1",
              schoolId: "sch-1",
              feeInvoiceId: "inv-1",
              gatewayPaymentId: "pay_settled_1",
              amount: "5000.00",
              status: "PAID",
            },
          ]),
        }),
      }),
    });
    mockTx.query.feePayments.findMany.mockResolvedValue([{ id: "pmt-1" }]);
    mockTx.query.accountLedgerTransactions.findFirst.mockResolvedValue({
      id: "ltx-1",
      sourceId: "pmt-1",
    });

    const result = await reconcileOnlinePayment("log-settled-1");
    expect(result.success).toBe(false);
    expect(result.message).toContain("already reconciled");
    expect(postSystemVoucher).not.toHaveBeenCalled();
  });

  it("processFeeRefund triggers Razorpay gateway refund API before posting ledger reversal and syncs gateway log", async () => {
    mockTx.query.feeRefunds.findFirst.mockResolvedValue({
      id: "rfnd-erp-1",
      schoolId: "sch-1",
      status: "APPROVED",
      refundAmount: "2000.00",
      reason: "Overpayment adjustment",
      payment: {
        id: "pmt-online-1",
        studentId: "stu-1",
        receiptNumber: "RZR-2026-AA11",
        paymentMethod: "ONLINE",
        transactionReference: "pay_online_999",
        receiptGroupId: "pay_online_999",
        invoice: {
          id: "inv-1",
          schoolId: "sch-1",
          paidAmount: "5000.00",
          balanceAmount: "0.00",
          dueDate: new Date("2026-12-31"),
        },
      },
    });
    mockTx.query.paymentGatewayLogs.findFirst.mockResolvedValue({
      id: "log-rfnd-1",
      schoolId: "sch-1",
      gatewayPaymentId: "pay_online_999",
      amount: "2000.00",
      status: "PAID",
      webhookPayload: "{}",
    });

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "pay_online_999",
            amount: 500000,
            amount_refunded: 0,
            refund_status: null,
            status: "captured",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "rfnd_rzp_777",
            entity: "refund",
            amount: 200000,
            currency: "INR",
            payment_id: "pay_online_999",
            status: "processed",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    globalThis.fetch = mockFetch as any;

    const result = await processFeeRefund("rfnd-erp-1");
    expect(result.success).toBe(true);
    expect(result.message).toContain("rfnd_rzp_777");
    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      "http://localhost:3100/v1/payments/pay_online_999/refund",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ amount: 200000 }),
      }),
    );
    expect(postSystemVoucher).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolId: "sch-1",
        voucherType: "PAYMENT",
        sourceType: "REFUND",
      }),
    );
  });
});
