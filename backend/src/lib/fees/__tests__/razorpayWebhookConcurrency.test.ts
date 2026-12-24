import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "node:crypto";
import {
  handleRazorpayWebhookRaw,
  verifyRazorpayPaymentForActor,
} from "../razorpayHttpService";

vi.mock("@/lib/chartOfAccountsEngine", () => ({
  assertAcademicYearNotLocked: vi.fn().mockResolvedValue(undefined),
  getBankAccountChartAccountId: vi.fn().mockResolvedValue("coa-bank-acc-id"),
  getCashMainChartAccountId: vi.fn().mockResolvedValue("coa-cash-acc-id"),
  getStudentReceivableChartAccountId: vi.fn().mockResolvedValue("coa-rec-acc-id"),
  getCautionDepositChartAccountId: vi.fn().mockResolvedValue("coa-caution-acc-id"),
}));

vi.mock("@/workers/financeAutomation", () => ({
  archiveReceiptPdfToS3: vi.fn().mockResolvedValue({ success: true, s3Key: "test.pdf" }),
}));

vi.mock("@/lib/rateLimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue(true),
}));

vi.mock("@/lib/financeCache", () => ({
  invalidateFinanceOnPayment: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/feeCarryForwardService", () => ({
  syncCarryForwardStatusForStudents: vi.fn().mockResolvedValue(0),
}));

vi.mock("@/lib/feeHardeningService", () => ({
  allocatePaymentToInstallmentsOldestFirst: vi.fn().mockResolvedValue({
    allocatedPaise: 0n,
    planCompleted: false,
  }),
}));

vi.mock("@/lib/auditLogger", () => ({
  logFeeAuditEvent: vi.fn().mockResolvedValue(undefined),
}));

let activeLedgerRef: any[] | null = null;
vi.mock("@/lib/voucherPostingService", () => ({
  postSystemVoucher: vi.fn(async (params: any) => {
    if (activeLedgerRef) activeLedgerRef.push(params);
    return {
      voucher: { id: "v-mock-concur", voucherNumber: "RCPT-CONCUR-1" },
      voucherId: "v-mock-concur",
      voucherNumber: "RCPT-CONCUR-1",
    };
  }),
}));

let state: {
  log: any;
  invoice: any;
  payments: any[];
  ledger: any[];
  bank: any;
};

function createMockTx() {
  return {
    query: {
      paymentGatewayLogs: {
        findFirst: vi.fn(async () => ({ ...state.log })),
      },
      feeInvoices: {
        findFirst: vi.fn(async () => ({ ...state.invoice })),
      },
      feePayments: {
        findFirst: vi.fn(async () => state.payments[0] || null),
        findMany: vi.fn(async () => [...state.payments]),
      },
      bankAccounts: {
        findFirst: vi.fn(async () => ({ ...state.bank })),
      },
    },
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          for: vi.fn(async () => [{ ...state.invoice }]),
        })),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn((vals: any) => ({
        where: vi.fn(() => {
          const p = Promise.resolve([{ ...state.bank }]) as any;
          p.returning = vi.fn(async () => {
            if (vals.status === "PAID") {
              if (state.log.status === "PAID") return [];
              state.log.status = "PAID";
              state.log.gatewayPaymentId = vals.gatewayPaymentId ?? state.log.gatewayPaymentId;
              state.log.webhookPayload = vals.webhookPayload ?? state.log.webhookPayload;
              return [{ ...state.log }];
            }
            if (vals.balanceAmount !== undefined) {
              state.invoice.paidAmount = vals.paidAmount;
              state.invoice.balanceAmount = vals.balanceAmount;
              state.invoice.status = vals.status;
              return [{ ...state.invoice }];
            }
            return [{ ...state.bank }];
          });
          return p;
        }),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn((vals: any) => {
        if (vals.receiptNumber) {
          const exists = state.payments.some(
            (p) =>
              p.schoolId === vals.schoolId &&
              p.transactionReference === vals.transactionReference,
          );
          if (exists) {
            const err = new Error("duplicate key") as any;
            err.code = "23505";
            throw err;
          }
          const rec = { id: `pmt_${state.payments.length + 1}`, ...vals };
          state.payments.push(rec);
          return { returning: vi.fn().mockResolvedValue([rec]) };
        }
        return { returning: vi.fn().mockResolvedValue([]) };
      }),
    })),
  };
}

const mockTxRef = { current: null as any };
vi.mock("@schoolmitra/database", () => ({
  db: {
    query: {
      paymentGatewayLogs: { findFirst: vi.fn(async () => ({ ...state.log })) },
      feeInvoices: { findFirst: vi.fn(async () => ({ ...state.invoice })) },
      feePayments: { findFirst: vi.fn(async () => state.payments[0] || null) },
    },
  },
  withTenant: vi.fn(async (_schoolId: string, cb: any) => cb(mockTxRef.current)),
  withPlatformContext: vi.fn(async (cb: any) => cb(mockTxRef.current)),
}));

describe("Razorpay Verify & Webhook Raw-Body Idempotency", () => {
  const secretKey = "u43q6hmds0h51Ri7qkkI8Bru";
  const webhookSecret = "test-webhook-secret-key-concurrency";
  const mockSchoolId = "sch_concurrency_test_001";
  const orderId = "order_concur_999";
  const paymentId = "pay_concur_999";

  beforeEach(() => {
    delete process.env.RAZORPAY_API_BASE_URL;
    process.env.RAZORPAY_KEY_SECRET = secretKey;
    process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;
    state = {
      log: {
        id: "log_c1",
        schoolId: mockSchoolId,
        feeInvoiceId: "inv_c1",
        gatewayOrderId: orderId,
        amount: "5000.00",
        feeAmount: "100.00",
        status: "CREATED",
        gatewayPaymentId: null,
        webhookPayload: JSON.stringify({ invoiceIds: ["inv_c1"] }),
      },
      invoice: {
        id: "inv_c1",
        schoolId: mockSchoolId,
        studentId: "stu_c1",
        grossAmount: "5000.00",
        paidAmount: "0.00",
        netAmount: "5000.00",
        balanceAmount: "5000.00",
        status: "PENDING",
      },
      payments: [],
      ledger: [],
      bank: {
        id: "bank_c1",
        schoolId: mockSchoolId,
        currentBalance: "10000.00",
        isActive: true,
      },
    };
    activeLedgerRef = state.ledger;
    mockTxRef.current = createMockTx();
    vi.clearAllMocks();
  });

  it("rejects tampered raw webhook body and handles duplicate captured webhook delivery idempotently", async () => {
    const rawBody =
      '{"event":  "payment.captured", "payload": {"payment": {"entity": {"id": "pay_concur_999", "order_id": "order_concur_999", "amount": 500000, "fee": 10000, "method": "upi"}}}}';
    const validSig = crypto
      .createHmac("sha256", webhookSecret)
      .update(Buffer.from(rawBody, "utf8"))
      .digest("hex");

    // Re-serialized compact JSON would fail signature if raw bytes weren't preserved
    const compactBody = JSON.stringify(JSON.parse(rawBody));
    const badRes = await handleRazorpayWebhookRaw(
      Buffer.from(compactBody, "utf8"),
      validSig,
      "evt_bad_1",
    );
    expect(badRes.status).toBe(400);

    // First valid raw webhook delivery settles order once
    const res1 = await handleRazorpayWebhookRaw(
      Buffer.from(rawBody, "utf8"),
      validSig,
      "evt_concur_1",
    );
    expect(res1.status).toBe(200);
    expect(state.payments).toHaveLength(1);
    expect(state.ledger).toHaveLength(1);

    // Duplicate delivery returns 200 without creating duplicate payment or voucher
    const res2 = await handleRazorpayWebhookRaw(
      Buffer.from(rawBody, "utf8"),
      validSig,
      "evt_concur_1",
    );
    expect(res2.status).toBe(200);
    expect(state.payments).toHaveLength(1);
    expect(state.ledger).toHaveLength(1);
  });

  it("handles concurrent verifyRazorpayPaymentForActor calls with a single payment and ledger entry", async () => {
    const sig = crypto
      .createHmac("sha256", secretKey)
      .update(`${orderId}|${paymentId}`)
      .digest("hex");

    const results = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        verifyRazorpayPaymentForActor(
          { id: "usr_parent_1", role: "PARENT", schoolId: mockSchoolId },
          {
            razorpay_order_id: orderId,
            razorpay_payment_id: paymentId,
            razorpay_signature: sig,
          },
        ),
      ),
    );

    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(state.payments).toHaveLength(1);
    expect(state.ledger).toHaveLength(1);
  });
});
