import { db, withPlatformContext, withTenant } from "@/db";
import {
  feeAuditLogs,
  feeInvoices,
  feePayments,
  feeRefunds,
  paymentGatewayLogs,
} from "@/db/schema";
import { and, eq, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import crypto from "crypto";
import {
  extractRazorpayPaymentId,
  finalizeOnlineSettlementPostCommit,
  findExistingPaymentsForGatewayTx,
  parseGatewayMetadata,
  safeRevalidateFinancePaths,
  settleOnlineGatewayOrder,
} from "@/lib/onlinePaymentSettlementService";

function appendEventId(
  existing: unknown,
  eventId: string | null | undefined,
): string[] {
  const prev = Array.isArray(existing)
    ? existing.filter((x): x is string => typeof x === "string")
    : [];
  if (!eventId) return prev;
  if (prev.includes(eventId)) return prev;
  return [...prev.slice(-24), eventId];
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get("x-razorpay-signature");
    const eventId = req.headers.get("x-razorpay-event-id");

    if (!signature) {
      return NextResponse.json({ error: "Missing signature" }, { status: 400 });
    }

    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret || secret === "change-me") {
      console.error("[Razorpay Webhook] CRITICAL: RAZORPAY_WEBHOOK_SECRET is not configured.");
      return NextResponse.json({ error: "Webhook signature verification service unavailable" }, { status: 503 });
    }

    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    const expectedBuf = Buffer.from(expectedSignature, "utf8");
    const sigBuf = Buffer.from(signature, "utf8");

    if (
      expectedBuf.length !== sigBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, sigBuf)
    ) {
      return NextResponse.json(
        { error: "Invalid signature" },
        { status: 400 },
      );
    }

    const event = JSON.parse(rawBody);
    const eventName: string | undefined = event?.event;

    if (eventName === "payment.authorized") {
      const payment = event?.payload?.payment?.entity;
      if (!payment?.order_id) {
        return NextResponse.json({ success: true, message: "Missing order_id" });
      }

      const log = await withPlatformContext(async (tx) => {
        const client = tx?.query?.paymentGatewayLogs ? tx : db;
        return await client.query.paymentGatewayLogs.findFirst({
          where: eq(paymentGatewayLogs.gatewayOrderId, payment.order_id),
        });
      });

      if (!log) {
        return NextResponse.json({ success: true, message: "Unrelated order" });
      }

      const meta = parseGatewayMetadata(log.webhookPayload);
      if (eventId && Array.isArray(meta.processedEventIds) && meta.processedEventIds.includes(eventId)) {
        return NextResponse.json({ success: true, deduplicated: true, message: "Duplicate event ignored" });
      }

      if (log.status === "PAID" || log.status === "REFUNDED") {
        return NextResponse.json({ success: true, message: "Order already fulfilled" });
      }

      await withTenant(log.schoolId, async (tx) => {
        await tx
          .update(paymentGatewayLogs)
          .set({
            status: "ATTEMPTED",
            gatewayPaymentId: payment.id || log.gatewayPaymentId,
            webhookPayload: JSON.stringify({
              ...meta,
              lastEvent: "payment.authorized",
              authorizedPaymentId: payment.id,
              method: payment.method || meta.method,
              ...(eventId ? { processedEventIds: appendEventId(meta.processedEventIds, eventId) } : {}),
            }),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(paymentGatewayLogs.id, log.id),
              sql`${paymentGatewayLogs.status} NOT IN ('PAID', 'REFUNDED')`,
            ),
          );
      });

      safeRevalidateFinancePaths(["/school/online-payments"]);
      return NextResponse.json({ success: true, status: "ATTEMPTED" });
    }

    if (eventName === "payment.captured" || eventName === "order.paid") {
      const payment = event?.payload?.payment?.entity;
      const orderEntity = event?.payload?.order?.entity;
      const orderId = payment?.order_id || orderEntity?.id;

      if (!orderId || !payment?.id) {
        return NextResponse.json({ success: true, message: "Missing payment or order entity" });
      }

      const log = await withPlatformContext(async (tx) => {
        const client = tx?.query?.paymentGatewayLogs ? tx : db;
        return await client.query.paymentGatewayLogs.findFirst({
          where: eq(paymentGatewayLogs.gatewayOrderId, orderId),
        });
      });

      const logMeta = log ? parseGatewayMetadata(log.webhookPayload) : {};
      const hasTargets = Boolean(
        log && (log.feeInvoiceId || (Array.isArray(logMeta.invoiceIds) && logMeta.invoiceIds.length > 0)),
      );

      if (!log || !hasTargets) {
        return NextResponse.json({ success: true, message: "Unrelated order" });
      }

      if (eventId && Array.isArray(logMeta.processedEventIds) && logMeta.processedEventIds.includes(eventId)) {
        return NextResponse.json({ success: true, deduplicated: true, message: "Duplicate event ignored" });
      }

      // Idempotency guard: prevent duplicate payment crediting on webhook retries
      if (
        log.status === "PAID" ||
        log.status === "REFUNDED" ||
        log.gatewayPaymentId === payment.id
      ) {
        return NextResponse.json({ success: true, message: "Order already fulfilled" });
      }

      const existingPayment = await withTenant(log.schoolId, async (tx) => {
        const client = tx?.query?.feePayments ? tx : db;
        return await client.query.feePayments.findFirst({
          where: or(
            eq(feePayments.transactionReference, payment.id),
            eq(feePayments.receiptGroupId, payment.id),
          ),
        });
      });
      if (existingPayment) {
        return NextResponse.json({ success: true, message: "Payment already recorded" });
      }

      let primaryInvoiceSchoolId = log.schoolId;
      if (!Array.isArray(logMeta.invoiceIds) || logMeta.invoiceIds.length <= 1) {
        const invoice = await withTenant(log.schoolId, async (tx) => {
          const client = tx?.query?.feeInvoices ? tx : db;
          return await client.query.feeInvoices.findFirst({
            where: eq(feeInvoices.id, log.feeInvoiceId!),
          });
        });
        if (!invoice) return NextResponse.json({ success: true });
        primaryInvoiceSchoolId = invoice.schoolId || log.schoolId;
      }

      // Extract gateway processing fee and tax (AZ-04)
      let feeAmount = 0;
      if (typeof payment.fee === "number" && !isNaN(payment.fee)) {
        feeAmount = payment.fee / 100;
      } else if (typeof payment.fee_amount === "number" && !isNaN(payment.fee_amount)) {
        feeAmount = payment.fee_amount;
      }

      if (feeAmount === 0 && typeof payment.tax === "number" && !isNaN(payment.tax)) {
        feeAmount = payment.tax / 100;
      }

      const settlement = await withTenant(log.schoolId, (tx) =>
        settleOnlineGatewayOrder({
          tx,
          log,
          paymentId: payment.id,
          signature,
          feeAmountInr: feeAmount,
          webhookData: {
            id: payment.id,
            order_id: payment.order_id,
            amount: payment.amount,
            fee: payment.fee,
            tax: payment.tax,
            method: payment.method,
            currency: payment.currency,
            lastEvent: eventName,
            ...(eventId ? { processedEventIds: appendEventId(logMeta.processedEventIds, eventId) } : {}),
          },
          sourceChannel: "WEBHOOK",
          methodLabel: payment.method || null,
        }),
      );

      if (!settlement || settlement.alreadyProcessed) {
        return NextResponse.json({ success: true, message: "Order already fulfilled" });
      }

      await finalizeOnlineSettlementPostCommit({
        schoolId: primaryInvoiceSchoolId,
        paymentIds: settlement.paymentIds,
        invoiceIds: settlement.invoiceIds,
      });

      return NextResponse.json({
        success: true,
        paymentId: settlement.paymentId,
        receiptNumber: settlement.receiptNumber,
        receiptAvailable: true,
        downloadUrl: settlement.paymentId ? `/api/receipt/${settlement.paymentId}` : undefined,
        voucherNumber: settlement.voucherNumber,
      });
    }

    if (eventName === "payment.failed") {
      const payment = event?.payload?.payment?.entity;
      if (!payment?.order_id) {
        return NextResponse.json({ success: true, message: "Missing order_id" });
      }

      const log = await withPlatformContext(async (tx) => {
        const client = tx?.query?.paymentGatewayLogs ? tx : db;
        return await client.query.paymentGatewayLogs.findFirst({
          where: eq(paymentGatewayLogs.gatewayOrderId, payment.order_id),
        });
      });

      if (!log) {
        return NextResponse.json({ success: true, message: "Unrelated order" });
      }

      const meta = parseGatewayMetadata(log.webhookPayload);
      if (eventId && Array.isArray(meta.processedEventIds) && meta.processedEventIds.includes(eventId)) {
        return NextResponse.json({ success: true, deduplicated: true, message: "Duplicate event ignored" });
      }

      if (log.status === "PAID" || log.status === "REFUNDED") {
        return NextResponse.json({ success: true, message: "Order already fulfilled" });
      }

      await withTenant(log.schoolId, async (tx) => {
        await tx
          .update(paymentGatewayLogs)
          .set({
            status: "FAILED",
            gatewayPaymentId: payment.id || log.gatewayPaymentId,
            webhookPayload: JSON.stringify({
              ...meta,
              lastEvent: "payment.failed",
              failedPaymentId: payment.id,
              error_code: payment.error_code ?? null,
              error_description: payment.error_description ?? null,
              error_reason: payment.error_reason ?? null,
              ...(eventId ? { processedEventIds: appendEventId(meta.processedEventIds, eventId) } : {}),
            }),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(paymentGatewayLogs.id, log.id),
              sql`${paymentGatewayLogs.status} NOT IN ('PAID', 'REFUNDED')`,
            ),
          );
      });

      safeRevalidateFinancePaths(["/school/online-payments"]);
      return NextResponse.json({ success: true, status: "FAILED" });
    }

    if (eventName === "refund.processed") {
      const payment = event?.payload?.payment?.entity;
      const refund = event?.payload?.refund?.entity;
      const orderId: string | undefined = payment?.order_id;
      const paymentId: string | undefined =
        payment?.id || refund?.payment_id;

      if (!orderId && !paymentId) {
        return NextResponse.json({ success: true, message: "Missing refund identifiers" });
      }

      const log = await withPlatformContext(async (tx) => {
        const client = tx?.query?.paymentGatewayLogs ? tx : db;
        return await client.query.paymentGatewayLogs.findFirst({
          where: orderId
            ? eq(paymentGatewayLogs.gatewayOrderId, orderId)
            : eq(paymentGatewayLogs.gatewayPaymentId, paymentId!),
        });
      });

      if (!log) {
        return NextResponse.json({ success: true, message: "Unrelated refund" });
      }

      const meta = parseGatewayMetadata(log.webhookPayload);
      if (eventId && Array.isArray(meta.processedEventIds) && meta.processedEventIds.includes(eventId)) {
        return NextResponse.json({ success: true, deduplicated: true, message: "Duplicate event ignored" });
      }

      const refundId: string | null = refund?.id ?? null;
      const alreadySyncedRefund =
        refundId &&
        Array.isArray(meta.refundSyncedIds) &&
        meta.refundSyncedIds.includes(refundId);

      const refundedInr =
        typeof refund?.amount === "number"
          ? refund.amount / 100
          : typeof payment?.amount_refunded === "number"
            ? payment.amount_refunded / 100
            : parseFloat(log.amount || "0");

      const nextRefundSyncedIds = Array.isArray(meta.refundSyncedIds)
        ? [...meta.refundSyncedIds]
        : [];
      if (refundId && !nextRefundSyncedIds.includes(refundId)) {
        nextRefundSyncedIds.push(refundId);
      }

      await withTenant(log.schoolId, async (tx) => {
        await tx
          .update(paymentGatewayLogs)
          .set({
            status: "REFUNDED",
            gatewayPaymentId: paymentId || log.gatewayPaymentId,
            webhookPayload: JSON.stringify({
              ...meta,
              lastEvent: "refund.processed",
              lastRefundId: refundId,
              refundedAmountInr: refundedInr,
              refundSyncedIds: nextRefundSyncedIds.slice(-20),
              ...(eventId ? { processedEventIds: appendEventId(meta.processedEventIds, eventId) } : {}),
            }),
            updatedAt: new Date(),
          })
          .where(eq(paymentGatewayLogs.id, log.id));

        if (!alreadySyncedRefund && paymentId) {
          const matchingPayments = await findExistingPaymentsForGatewayTx(
            log.schoolId,
            extractRazorpayPaymentId(paymentId, paymentId) || paymentId,
            tx,
          );
          const primaryPmt = matchingPayments[0] ?? null;

          if (primaryPmt && tx?.query?.feeRefunds?.findFirst) {
            const existingRefundRow = await tx.query.feeRefunds.findFirst({
              where: and(
                eq(feeRefunds.schoolId, log.schoolId),
                eq(feeRefunds.feePaymentId, primaryPmt.id),
              ),
            });

            if (!existingRefundRow) {
              try {
                await tx.insert(feeRefunds).values({
                  schoolId: log.schoolId,
                  feePaymentId: primaryPmt.id,
                  refundAmount: refundedInr.toFixed(2),
                  reason: `External Razorpay gateway refund (${refundId || "webhook"})`,
                  status: "PENDING",
                });
              } catch (rfErr) {
                console.error("[Razorpay Webhook] feeRefunds insert warning:", rfErr);
              }
            }
          }

          if (primaryPmt) {
            try {
              await tx.insert(feeAuditLogs).values({
                schoolId: log.schoolId,
                action: "GATEWAY_REFUND_WEBHOOK",
                entityType: "FEE_PAYMENT",
                entityId: primaryPmt.id,
                newData: JSON.stringify({
                  gatewayOrderId: log.gatewayOrderId,
                  gatewayPaymentId: paymentId,
                  refundId,
                  refundedAmountInr: refundedInr,
                }),
                reason: `Razorpay refund.processed received for ${paymentId}`,
                performedById: null,
              });
            } catch (auditErr) {
              console.error("[Razorpay Webhook] refund audit log warning:", auditErr);
            }
          }
        }
      });

      safeRevalidateFinancePaths();
      return NextResponse.json({
        success: true,
        status: "REFUNDED",
        refundId,
        alreadySyncedRefund: Boolean(alreadySyncedRefund),
      });
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Razorpay Webhook Error:", error);
    return NextResponse.json(
      { error: "Webhook processing failed. Please contact support." },
      { status: 500 },
    );
  }
}
