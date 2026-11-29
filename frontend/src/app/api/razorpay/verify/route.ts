import { auth } from "@/lib/auth";
import { db } from "@/db";
import { withPlatformContext, withTenant } from "@/lib/tenant";
import { feeInvoices, feePayments, paymentGatewayLogs } from "@/db/schema";
import { and, eq, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import crypto from "crypto";
import {
  captureGatewayPayment,
  fetchGatewayPayment,
  isRazorpayEmulatorConfigured,
} from "@/lib/razorpayGateway";
import {
  extractRazorpayPaymentId,
  finalizeOnlineSettlementPostCommit,
  findExistingPaymentsForGatewayTx,
  settleOnlineGatewayOrder,
} from "@/lib/onlinePaymentSettlementService";

export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Rate limiting: max 15 requests per minute per user
    const { checkRateLimit } = await import("@/lib/rateLimiter");
    const allowed = await checkRateLimit(`rate:razorpay:${session.user.id}`, 15, 60000);
    if (!allowed) {
      return NextResponse.json(
        { error: "Too many payment verification requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": "60" } },
      );
    }

    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = await req.json();

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return NextResponse.json(
        { error: "Missing required Razorpay verification parameters" },
        { status: 400 },
      );
    }

    const secret = process.env.RAZORPAY_KEY_SECRET;
    if (!secret || secret === "change-me") {
      console.error("[Razorpay Verify] CRITICAL: RAZORPAY_KEY_SECRET is not configured.");
      return NextResponse.json(
        { error: "Payment verification service temporarily unavailable" },
        { status: 503 },
      );
    }

    // Verify HMAC-SHA256 signature
    const bodyToSign = `${razorpay_order_id}|${razorpay_payment_id}`;
    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(bodyToSign)
      .digest("hex");

    const expectedBuf = Buffer.from(expectedSignature, "utf8");
    const sigBuf = Buffer.from(razorpay_signature, "utf8");

    if (
      expectedBuf.length !== sigBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, sigBuf)
    ) {
      return NextResponse.json(
        { error: "Invalid payment signature verification failed" },
        { status: 400 },
      );
    }

    // Tenant boundary check
    const userSchoolId = (session.user as any).schoolId;
    const isSuperAdmin = session.user.role === "SUPER_ADMIN";
    if (!isSuperAdmin && (!userSchoolId || typeof userSchoolId !== "string")) {
      return NextResponse.json({ error: "Forbidden: tenant school scope required" }, { status: 403 });
    }

    // Look up gateway order log inside tenant scope (or platform scope for SUPER_ADMIN)
    const log = userSchoolId
      ? await withTenant(userSchoolId, async (tx) => {
        const client = tx?.query?.paymentGatewayLogs ? tx : db;
        return await client.query.paymentGatewayLogs.findFirst({
          where: eq(paymentGatewayLogs.gatewayOrderId, razorpay_order_id),
        });
      })
      : await withPlatformContext(async (tx) => {
        const client = tx?.query?.paymentGatewayLogs ? tx : db;
        return await client.query.paymentGatewayLogs.findFirst({
          where: eq(paymentGatewayLogs.gatewayOrderId, razorpay_order_id),
        });
      });

    if (!log || !log.feeInvoiceId) {
      return NextResponse.json({ error: "Associated invoice order not found" }, { status: 404 });
    }

    const invoice = await withTenant(log.schoolId, async (tx) => {
      const client = tx?.query?.feeInvoices ? tx : db;
      return await client.query.feeInvoices.findFirst({
        where: eq(feeInvoices.id, log.feeInvoiceId!),
      });
    });

    if (!invoice) {
      return NextResponse.json({ error: "Invoice record not found" }, { status: 404 });
    }

    if (!isSuperAdmin && invoice.schoolId !== userSchoolId) {
      return NextResponse.json({ error: "Forbidden: cross-tenant access denied" }, { status: 403 });
    }

    // Idempotency check: if order was already completed (e.g. by concurrent webhook)
    if (log.status === "PAID" || log.gatewayPaymentId === razorpay_payment_id) {
      const existingPayment = await withTenant(log.schoolId, async (tx) => {
        const client = tx?.query?.feePayments ? tx : db;
        return await client.query.feePayments.findFirst({
          where: or(
            eq(feePayments.transactionReference, razorpay_payment_id),
            eq(feePayments.receiptGroupId, razorpay_payment_id),
          ),
        });
      });

      const resolvedPid = existingPayment?.id || null;
      return NextResponse.json({
        success: true,
        alreadyProcessed: true,
        paymentId: resolvedPid,
        receiptNumber: existingPayment?.receiptNumber || "RECORDED",
        downloadUrl: resolvedPid ? `/api/receipt/${resolvedPid}` : undefined,
      });
    }

    // Server-to-server confirmation against Razorpay Emulator when configured
    let verifiedMethod: string | null = null;
    let verifiedFeeAmountInr: number | undefined;
    let verifiedWebhookData: Record<string, unknown> | undefined;

    if (isRazorpayEmulatorConfigured()) {
      let gatewayPayment = await fetchGatewayPayment(razorpay_payment_id);
      if (!gatewayPayment) {
        return NextResponse.json(
          { error: "Payment record not found on payment gateway" },
          { status: 400 },
        );
      }
      if (gatewayPayment.order_id && gatewayPayment.order_id !== razorpay_order_id) {
        return NextResponse.json(
          { error: "Payment does not match Razorpay order" },
          { status: 400 },
        );
      }
      if (gatewayPayment.status === "failed") {
        return NextResponse.json(
          { error: gatewayPayment.error_description || "Payment failed on gateway" },
          { status: 400 },
        );
      }
      if (gatewayPayment.status === "authorized") {
        const orderPaise = Math.round(parseFloat(log.amount) * 100);
        gatewayPayment = await captureGatewayPayment(
          razorpay_payment_id,
          orderPaise,
          "INR",
        );
      }
      if (gatewayPayment.status !== "captured") {
        return NextResponse.json(
          { error: `Unexpected payment status from gateway: ${gatewayPayment.status}` },
          { status: 400 },
        );
      }

      verifiedMethod = gatewayPayment.method || null;
      if (typeof gatewayPayment.fee === "number" && !isNaN(gatewayPayment.fee)) {
        verifiedFeeAmountInr = gatewayPayment.fee / 100;
      }
      verifiedWebhookData = {
        id: gatewayPayment.id,
        order_id: gatewayPayment.order_id,
        amount: gatewayPayment.amount,
        fee: gatewayPayment.fee,
        tax: gatewayPayment.tax,
        method: gatewayPayment.method,
        currency: gatewayPayment.currency,
      };
    }

    const settlement = await withTenant(log.schoolId, (tx) =>
      settleOnlineGatewayOrder({
        tx,
        log,
        paymentId: razorpay_payment_id,
        signature: razorpay_signature,
        feeAmountInr: verifiedFeeAmountInr,
        webhookData: verifiedWebhookData,
        sourceChannel: "VERIFY",
        actorUserId: session.user.id,
        actorRole: session.user.role,
        methodLabel: verifiedMethod,
      }),
    );

    if (!settlement || settlement.alreadyProcessed) {
      const fallbackPayment = settlement?.paymentId
        ? null
        : await withTenant(log.schoolId, async (tx) => {
          const client = tx?.query?.feePayments ? tx : db;
          const rows = await findExistingPaymentsForGatewayTx(
            log.schoolId,
            extractRazorpayPaymentId(razorpay_payment_id, razorpay_payment_id) ||
            razorpay_payment_id,
            client,
          );
          return rows[0] || null;
        });

      const finalId = settlement?.paymentId || fallbackPayment?.id || null;
      const finalReceipt =
        settlement?.receiptNumber || fallbackPayment?.receiptNumber || "RECORDED";

      return NextResponse.json({
        success: true,
        alreadyProcessed: true,
        paymentId: finalId,
        receiptNumber: finalReceipt,
        downloadUrl: finalId ? `/api/receipt/${finalId}` : undefined,
      });
    }

    await finalizeOnlineSettlementPostCommit({
      schoolId: invoice.schoolId,
      paymentIds: settlement.paymentIds,
      invoiceIds: settlement.invoiceIds,
    });

    return NextResponse.json({
      success: true,
      paymentId: settlement.paymentId,
      paymentIds: settlement.paymentIds,
      receiptNumber: settlement.receiptNumber,
      voucherNumber: settlement.voucherNumber,
      downloadUrl: settlement.paymentId ? `/api/receipt/${settlement.paymentId}` : undefined,
    });
  } catch (error: any) {
    console.error("[Razorpay Verify] Verification error:", error);
    return NextResponse.json(
      { error: "Payment verification failed. Please contact support." },
      { status: 500 },
    );
  }
}
