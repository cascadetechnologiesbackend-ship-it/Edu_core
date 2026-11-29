import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import { POST } from "../route";
import { db } from "@/db";
import { archiveReceiptPdfToS3 } from "@/workers/financeAutomation";

const mockSet = vi.fn().mockReturnThis();
const createUpdateResult = () => {
  const p = Promise.resolve([]) as any;
  p.returning = vi.fn().mockResolvedValue([{ id: "log_1", status: "PAID" }]);
  return p;
};
const mockWhere = vi.fn().mockImplementation(() => createUpdateResult());
const mockReturning = vi.fn().mockResolvedValue([{ id: "mock-payment-uuid" }]);
const mockValues = vi.fn().mockReturnValue({ returning: mockReturning });

const mockFor = vi.fn().mockResolvedValue([
  {
    id: "inv_1",
    schoolId: "sch_12345678_school",
    studentId: "stu_1",
    paidAmount: "0.00",
    netAmount: "5000.00",
    balanceAmount: "5000.00",
    status: "PENDING",
  },
]);
const mockSelectWhere = vi.fn().mockReturnValue({ for: mockFor });
const mockFrom = vi.fn().mockReturnValue({ where: mockSelectWhere });

const mockTx = {
  update: vi.fn().mockReturnValue({ set: mockSet, where: mockWhere }),
  insert: vi.fn().mockReturnValue({ values: mockValues }),
  select: vi.fn().mockReturnValue({ from: mockFrom }),
  query: {
    bankAccounts: {
      findFirst: vi.fn().mockResolvedValue({ id: "bank_01", currentBalance: "1000.00" }),
    },
    feePayments: {
      findFirst: vi.fn().mockResolvedValue(undefined),
    },
  },
};

vi.mock("@/lib/chartOfAccountsEngine", () => ({
  getBankAccountChartAccountId: vi.fn().mockResolvedValue("coa-bank-acc-id"),
  getCashMainChartAccountId: vi.fn().mockResolvedValue("coa-cash-acc-id"),
  getStudentReceivableChartAccountId: vi.fn().mockResolvedValue("coa-rec-acc-id"),
}));

vi.mock("@/db", () => ({
  db: {
    query: {
      paymentGatewayLogs: {
        findFirst: vi.fn(),
      },
      feePayments: {
        findFirst: vi.fn(),
      },
      feeInvoices: {
        findFirst: vi.fn(),
      },
      bankAccounts: {
        findFirst: vi.fn().mockResolvedValue({ id: "bank_01", currentBalance: "1000.00" }),
      },
    },
    transaction: vi.fn(async (cb: any) => cb(mockTx)),
  },
  withTenant: vi.fn(async (_schoolId: string, cb: any) => cb(mockTx)),
  withAuthContext: vi.fn(async (cb: any) => cb(mockTx)),
  withPlatformContext: vi.fn(async (cb: any) => cb(mockTx)),
}));

vi.mock("@/workers/financeAutomation", () => ({
  archiveReceiptPdfToS3: vi.fn().mockResolvedValue({ success: true, s3Key: "test.pdf" }),
}));

vi.mock("@schoolmitra/backend/lib/voucherPostingService", () => ({
  postSystemVoucher: vi.fn().mockResolvedValue({ voucherId: "v-mock-1", voucherNumber: "RCPT-0001" }),
}));

describe("Razorpay Webhook Handler", () => {
  const secret = "test-razorpay-webhook-secret-key-1234";
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.RAZORPAY_WEBHOOK_SECRET = secret;
    vi.clearAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  function createSignedRequest(
    body: object,
    secretKey: string,
    tamperedSig = false,
    extraHeaders: Record<string, string> = {},
  ): Request {
    const rawBody = JSON.stringify(body);
    let signature = crypto
      .createHmac("sha256", secretKey)
      .update(rawBody)
      .digest("hex");

    if (tamperedSig) {
      signature = signature.replace(/^[0-9a-f]/, "z");
    }

    return new Request("http://localhost:3000/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": signature,
        ...extraHeaders,
      },
      body: rawBody,
    });
  }

  it("returns 400 when x-razorpay-signature header is missing", async () => {
    const req = new Request("http://localhost:3000/api/webhooks/razorpay", {
      method: "POST",
      body: JSON.stringify({ event: "payment.captured" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe("Missing signature");
  });

  it("returns 503 when RAZORPAY_WEBHOOK_SECRET is unset or default 'change-me'", async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = "change-me";
    const req = createSignedRequest({ event: "payment.captured" }, "change-me");

    const res = await POST(req);
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toContain("unavailable");
  });

  it("returns 400 when signature verification fails (tampered payload or sig)", async () => {
    const req = createSignedRequest(
      { event: "payment.captured", id: "pay_123" },
      secret,
      true // tampered
    );

    const res = await POST(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe("Invalid signature");
  });

  it("AZ-04: processes payment.captured, extracts feeAmount & tax, sanitizes payload, and initiates S3 archival", async () => {
    const mockLog = {
      id: "log-uuid-001",
      schoolId: "school-uuid-001",
      feeInvoiceId: "inv-uuid-001",
      status: "CREATED",
      gatewayOrderId: "order_test_999",
      gatewayPaymentId: null,
      amount: "1000.00",
      feeAmount: "0.00",
    };

    const mockInvoice = {
      id: "inv-uuid-001",
      schoolId: "school-uuid-001",
      studentId: "stu-uuid-001",
      invoiceNumber: "INV-2026-001",
      paidAmount: "0.00",
      netAmount: "1000.00",
      balanceAmount: "1000.00",
      status: "PENDING",
    };

    vi.mocked(db.query.paymentGatewayLogs.findFirst).mockResolvedValueOnce(mockLog as any);
    vi.mocked(db.query.feePayments.findFirst).mockResolvedValueOnce(undefined);
    vi.mocked(db.query.feeInvoices.findFirst).mockResolvedValueOnce(mockInvoice as any);

    const payload = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_rzr_12345",
            order_id: "order_test_999",
            amount: 100000, // 1000.00 INR in paise
            fee: 2360,     // 23.60 INR fee in paise (inclusive of tax)
            tax: 360,      // 3.60 INR GST component
            currency: "INR",
            method: "upi",
          },
        },
      },
    };

    const req = createSignedRequest(payload, secret);
    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.receiptAvailable).toBe(true);
    expect(body.downloadUrl).toBe("/api/receipt/mock-payment-uuid");
    expect(body.paymentId).toBe("mock-payment-uuid");

    // Verify feeAmount is wired correctly to 23.60
    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "PAID",
        gatewayPaymentId: "pay_rzr_12345",
        feeAmount: "23.60",
        webhookPayload: expect.stringContaining('"fee":2360'),
      })
    );

    // Verify S3 archival was triggered
    expect(archiveReceiptPdfToS3).toHaveBeenCalledWith(
      "school-uuid-001",
      "mock-payment-uuid"
    );
  });

  it("AZ-04: idempotency guard skips processing if log is already PAID or fulfilled", async () => {
    const fulfilledLog = {
      id: "log-uuid-002",
      feeInvoiceId: "inv-uuid-002",
      status: "PAID",
      gatewayOrderId: "order_test_888",
      gatewayPaymentId: "pay_rzr_88888",
      amount: "500.00",
    };

    vi.mocked(db.query.paymentGatewayLogs.findFirst).mockResolvedValueOnce(fulfilledLog as any);

    const payload = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_rzr_88888",
            order_id: "order_test_888",
            amount: 50000,
          },
        },
      },
    };

    const req = createSignedRequest(payload, secret);
    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.message).toBe("Order already fulfilled");
  });

  it("handles payment.authorized by moving gateway log status to ATTEMPTED", async () => {
    vi.mocked(db.query.paymentGatewayLogs.findFirst).mockResolvedValueOnce({
      id: "log-auth-1",
      schoolId: "school-uuid-001",
      feeInvoiceId: "inv-uuid-001",
      status: "CREATED",
      gatewayOrderId: "order_auth_1",
      amount: "1000.00",
    } as any);

    const req = createSignedRequest(
      {
        event: "payment.authorized",
        payload: {
          payment: {
            entity: {
              id: "pay_auth_1",
              order_id: "order_auth_1",
              amount: 100000,
              method: "card",
            },
          },
        },
      },
      secret,
      false,
      { "x-razorpay-event-id": "evt_auth_001" },
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ATTEMPTED");
    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "ATTEMPTED",
        gatewayPaymentId: "pay_auth_1",
      }),
    );
  });

  it("handles order.paid identically to payment.captured", async () => {
    vi.mocked(db.query.paymentGatewayLogs.findFirst).mockResolvedValueOnce({
      id: "log-order-paid-1",
      schoolId: "school-uuid-001",
      feeInvoiceId: "inv-uuid-001",
      status: "CREATED",
      gatewayOrderId: "order_paid_1",
      amount: "5000.00",
    } as any);
    vi.mocked(db.query.feePayments.findFirst).mockResolvedValueOnce(undefined);
    vi.mocked(db.query.feeInvoices.findFirst).mockResolvedValueOnce({
      id: "inv-uuid-001",
      schoolId: "school-uuid-001",
      studentId: "stu-uuid-001",
      paidAmount: "0.00",
      netAmount: "5000.00",
      balanceAmount: "5000.00",
      status: "PENDING",
    } as any);

    const req = createSignedRequest(
      {
        event: "order.paid",
        payload: {
          payment: {
            entity: {
              id: "pay_order_paid_1",
              order_id: "order_paid_1",
              amount: 500000,
              fee: 0,
              tax: 0,
              currency: "INR",
              method: "netbanking",
            },
          },
          order: {
            entity: { id: "order_paid_1", status: "paid" },
          },
        },
      },
      secret,
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.paymentId).toBe("mock-payment-uuid");
  });

  it("handles payment.failed by updating status to FAILED with error reason", async () => {
    vi.mocked(db.query.paymentGatewayLogs.findFirst).mockResolvedValueOnce({
      id: "log-fail-1",
      schoolId: "school-uuid-001",
      feeInvoiceId: "inv-uuid-001",
      status: "ATTEMPTED",
      gatewayOrderId: "order_fail_1",
      amount: "1000.00",
    } as any);

    const req = createSignedRequest(
      {
        event: "payment.failed",
        payload: {
          payment: {
            entity: {
              id: "pay_fail_1",
              order_id: "order_fail_1",
              amount: 100000,
              error_code: "BAD_REQUEST_ERROR",
              error_description: "Card declined by test bank",
              error_reason: "payment_failed",
            },
          },
        },
      },
      secret,
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("FAILED");
    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "FAILED",
        gatewayPaymentId: "pay_fail_1",
      }),
    );
  });

  it("handles refund.processed and deduplicates repeated x-razorpay-event-id deliveries", async () => {
    const refundedLog = {
      id: "log-ref-1",
      schoolId: "school-uuid-001",
      feeInvoiceId: "inv-uuid-001",
      status: "PAID",
      gatewayOrderId: "order_ref_1",
      gatewayPaymentId: "pay_ref_1",
      amount: "1000.00",
      webhookPayload: JSON.stringify({ refundSyncedIds: ["rfnd_already_1"] }),
    };

    vi.mocked(db.query.paymentGatewayLogs.findFirst).mockResolvedValueOnce(refundedLog as any);

    const req = createSignedRequest(
      {
        event: "refund.processed",
        payload: {
          payment: { entity: { id: "pay_ref_1", order_id: "order_ref_1", amount_refunded: 100000 } },
          refund: { entity: { id: "rfnd_already_1", payment_id: "pay_ref_1", amount: 100000 } },
        },
      },
      secret,
      false,
      { "x-razorpay-event-id": "evt_rfnd_1" },
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("REFUNDED");
    expect(body.alreadySyncedRefund).toBe(true);

    // Duplicate delivery of the exact same x-razorpay-event-id
    vi.mocked(db.query.paymentGatewayLogs.findFirst).mockResolvedValueOnce({
      ...refundedLog,
      status: "REFUNDED",
      webhookPayload: JSON.stringify({ processedEventIds: ["evt_rfnd_1"] }),
    } as any);

    const dupRes = await POST(
      createSignedRequest(
        {
          event: "refund.processed",
          payload: {
            payment: { entity: { id: "pay_ref_1", order_id: "order_ref_1", amount_refunded: 100000 } },
            refund: { entity: { id: "rfnd_already_1", payment_id: "pay_ref_1", amount: 100000 } },
          },
        },
        secret,
        false,
        { "x-razorpay-event-id": "evt_rfnd_1" },
      ),
    );
    expect(dupRes.status).toBe(200);
    const dupBody = await dupRes.json();
    expect(dupBody.deduplicated).toBe(true);
  });
});
