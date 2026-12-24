import crypto from "crypto";
import React from "react";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { renderToStream } from "@react-pdf/renderer";
import { db, withPlatformContext, withTenant } from "@schoolmitra/database";
import {
  academicYears,
  classes,
  feeAuditLogs,
  feeInvoices,
  feePayments,
  feeRefunds,
  paymentGatewayLogs,
  schools,
  sections,
  studentClassHistory,
  studentFamilyMembers,
  students,
  users,
} from "@schoolmitra/database/schema";
import { checkRateLimit } from "@/lib/rateLimiter";
import { getPresignedDownloadUrl } from "@/lib/storage";
import { ReceiptPDF, type ReceiptPDFItem } from "@/lib/pdf/templates/ReceiptPDF";
import {
  captureGatewayPayment,
  createGatewayOrder,
  fetchGatewayPayment,
  isRazorpayEmulatorConfigured,
} from "./razorpayGateway";
import {
  extractRazorpayPaymentId,
  finalizeOnlineSettlementPostCommit,
  findExistingPaymentsForGatewayTx,
  parseGatewayMetadata,
  settleOnlineGatewayOrder,
} from "./onlinePaymentSettlementService";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_RECEIPT_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "ACCOUNTANT",
  "PARENT",
  "STUDENT",
]);

function toPaise(val: string | number | null | undefined): number {
  if (val === null || val === undefined) return 0;
  const num = typeof val === "number" ? val : parseFloat(String(val));
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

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

export interface HttpResult {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export interface HttpActor {
  id: string;
  role: string;
  schoolId: string | null;
  email?: string;
}

export async function createRazorpayOrderForActor(
  actor: HttpActor | null,
  body: any,
): Promise<HttpResult> {
  if (!actor?.id) {
    return { status: 401, body: { error: "Unauthorized" } };
  }

  const {
    invoiceId,
    invoiceIds,
    amount,
    allocations: requestedAllocations,
    bankAccountId,
  } = body || {};

  const targetInvoiceIds: string[] = Array.from(
    new Set(
      [
        ...(Array.isArray(invoiceIds) ? invoiceIds : []),
        ...(typeof invoiceId === "string" && invoiceId ? [invoiceId] : []),
      ].filter((id): id is string => typeof id === "string" && id.trim().length > 0),
    ),
  );

  if (targetInvoiceIds.length === 0 || !amount) {
    return { status: 400, body: { error: "Missing invoiceId or amount" } };
  }

  const userSchoolId = actor.schoolId;
  const isSuperAdmin = actor.role === "SUPER_ADMIN";
  if (!isSuperAdmin && (!userSchoolId || typeof userSchoolId !== "string")) {
    return {
      status: 403,
      body: { error: "Forbidden: tenant school scope required" },
    };
  }

  let invoicesList: any[] = [];
  if (targetInvoiceIds.length === 1) {
    const singleId = targetInvoiceIds[0]!;
    const single = userSchoolId
      ? await withTenant(userSchoolId, (tx) =>
          tx.query.feeInvoices.findFirst({
            where: eq(feeInvoices.id, singleId),
          }),
        )
      : await withPlatformContext((tx) =>
          tx.query.feeInvoices.findFirst({
            where: eq(feeInvoices.id, singleId),
          }),
        );
    if (single) invoicesList = [single];
  } else {
    invoicesList = userSchoolId
      ? await withTenant(userSchoolId, (tx) =>
          tx.query.feeInvoices.findMany({
            where: inArray(feeInvoices.id, targetInvoiceIds),
          }),
        )
      : await withPlatformContext((tx) =>
          tx.query.feeInvoices.findMany({
            where: inArray(feeInvoices.id, targetInvoiceIds),
          }),
        );
  }

  if (invoicesList.length !== targetInvoiceIds.length) {
    return { status: 404, body: { error: "Invoice not found" } };
  }

  const primaryInvoice = invoicesList[0]!;
  const schoolIdSet = new Set(invoicesList.map((inv) => inv.schoolId));
  if (schoolIdSet.size !== 1) {
    return {
      status: 400,
      body: { error: "All invoices in a payment order must belong to the same school" },
    };
  }

  if (!isSuperAdmin && primaryInvoice.schoolId !== userSchoolId) {
    return {
      status: 403,
      body: { error: "Forbidden: cross-tenant access denied" },
    };
  }

  const uniqueStudentIds = Array.from(new Set(invoicesList.map((inv) => inv.studentId)));

  if (actor.role === "PARENT") {
    const hasParentAccess = await withTenant(primaryInvoice.schoolId, async (tx) => {
      for (const studentId of uniqueStudentIds) {
        const student = await tx.query.students.findFirst({
          where: eq(students.id, studentId),
        });
        if (!student) return false;
        if (student.primaryParentUserId === actor.id) continue;
        if (tx.query?.studentFamilyMembers?.findFirst) {
          const fam = await tx.query.studentFamilyMembers.findFirst({
            where: and(
              eq(studentFamilyMembers.schoolId, primaryInvoice.schoolId),
              eq(studentFamilyMembers.studentId, student.id),
              eq(studentFamilyMembers.userId, actor.id),
            ),
          });
          if (fam) continue;
        }
        return false;
      }
      return true;
    });
    if (!hasParentAccess) {
      return {
        status: 403,
        body: { error: "Forbidden: invoice does not belong to your ward" },
      };
    }
  } else if (actor.role === "STUDENT") {
    const hasStudentAccess = await withTenant(primaryInvoice.schoolId, async (tx) => {
      for (const studentId of uniqueStudentIds) {
        const student = await tx.query.students.findFirst({
          where: eq(students.id, studentId),
        });
        if (!student || student.userId !== actor.id) return false;
      }
      return true;
    });
    if (!hasStudentAccess) {
      return {
        status: 403,
        body: { error: "Forbidden: invoice does not belong to your student account" },
      };
    }
  }

  const reqAmount = parseFloat(amount);
  const totalBalance = invoicesList.reduce(
    (sum, inv) => sum + Math.max(0, parseFloat(inv.balanceAmount || "0")),
    0,
  );
  if (isNaN(reqAmount) || reqAmount <= 0 || reqAmount > totalBalance + 0.01) {
    return { status: 400, body: { error: "Invalid payment amount requested" } };
  }

  if (
    !process.env.RAZORPAY_KEY_ID ||
    process.env.RAZORPAY_KEY_ID === "change-me"
  ) {
    return { status: 500, body: { error: "Payment Gateway not configured" } };
  }

  const amountInPaise = Math.round(reqAmount * 100);
  const computedAllocations: Array<{ invoiceId: string; amountPaise: number }> = [];

  if (
    Array.isArray(requestedAllocations) &&
    requestedAllocations.length > 0 &&
    requestedAllocations.length === targetInvoiceIds.length
  ) {
    let sumPaise = 0;
    for (const item of requestedAllocations) {
      const inv = invoicesList.find((row) => row.id === item?.invoiceId);
      const itemPaise = Math.round(Number(item?.amount || 0) * 100);
      const maxPaise = inv ? Math.round(parseFloat(inv.balanceAmount || "0") * 100) + 1 : 0;
      if (!inv || itemPaise <= 0 || itemPaise > maxPaise) {
        return {
          status: 400,
          body: { error: "Invalid invoice allocation requested" },
        };
      }
      computedAllocations.push({ invoiceId: inv.id, amountPaise: itemPaise });
      sumPaise += itemPaise;
    }
    if (Math.abs(sumPaise - amountInPaise) > 2) {
      return {
        status: 400,
        body: { error: "Invoice allocation total mismatches order amount" },
      };
    }
  } else if (invoicesList.length === 1) {
    computedAllocations.push({ invoiceId: primaryInvoice.id, amountPaise: amountInPaise });
  } else {
    const sorted = [...invoicesList].sort((a, b) => {
      const dueA = a.dueDate ? new Date(a.dueDate).getTime() : 0;
      const dueB = b.dueDate ? new Date(b.dueDate).getTime() : 0;
      return dueA !== dueB ? dueA - dueB : String(a.id).localeCompare(String(b.id));
    });
    let remaining = amountInPaise;
    for (let i = 0; i < sorted.length && remaining > 0; i++) {
      const inv = sorted[i]!;
      const balPaise = Math.max(0, Math.round(parseFloat(inv.balanceAmount || "0") * 100));
      const isLast = i === sorted.length - 1;
      const apply = isLast ? remaining : Math.min(remaining, balPaise);
      if (apply > 0) {
        computedAllocations.push({ invoiceId: inv.id, amountPaise: apply });
        remaining -= apply;
      }
    }
  }

  const receiptLabel =
    invoicesList.length === 1
      ? `RCPT_${primaryInvoice.invoiceNumber}`
      : `RCPT_GRP_${primaryInvoice.invoiceNumber}_${invoicesList.length}`;

  const order = await createGatewayOrder({
    amountPaise: amountInPaise,
    currency: "INR",
    receipt: receiptLabel,
    ...(isRazorpayEmulatorConfigured() || targetInvoiceIds.length > 1
      ? {
          notes: {
            schoolId: primaryInvoice.schoolId,
            invoiceId: primaryInvoice.id,
            invoiceCount: String(targetInvoiceIds.length),
          },
        }
      : {}),
  });

  const initialMetadata = {
    invoiceIds: targetInvoiceIds,
    allocations: computedAllocations,
    ...(typeof bankAccountId === "string" && bankAccountId ? { bankAccountId } : {}),
    initiatedByUserId: actor.id,
    initiatedByRole: actor.role,
  };

  await withTenant(primaryInvoice.schoolId, (tx) =>
    tx.insert(paymentGatewayLogs).values({
      schoolId: primaryInvoice.schoolId,
      feeInvoiceId: primaryInvoice.id,
      gateway: "RAZORPAY",
      gatewayOrderId: order.id,
      amount: reqAmount.toFixed(2),
      currency: "INR",
      status: "CREATED",
      webhookPayload: JSON.stringify(initialMetadata),
    }),
  );

  return { status: 200, body: order };
}

export async function verifyRazorpayPaymentForActor(
  actor: HttpActor | null,
  body: any,
): Promise<HttpResult> {
  if (!actor?.id) {
    return { status: 401, body: { error: "Unauthorized" } };
  }

  const allowed = await checkRateLimit(`rate:razorpay:${actor.id}`, 15, 60000);
  if (!allowed) {
    return {
      status: 429,
      body: { error: "Too many payment verification requests. Please wait a moment." },
      headers: { "Retry-After": "60" },
    };
  }

  const {
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
  } = body || {};

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return {
      status: 400,
      body: { error: "Missing required Razorpay verification parameters" },
    };
  }

  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret || secret === "change-me") {
    return {
      status: 503,
      body: { error: "Payment verification service temporarily unavailable" },
    };
  }

  const bodyToSign = `${razorpay_order_id}|${razorpay_payment_id}`;
  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(bodyToSign)
    .digest("hex");

  const expectedBuf = Buffer.from(expectedSignature, "utf8");
  const sigBuf = Buffer.from(String(razorpay_signature), "utf8");

  if (
    expectedBuf.length !== sigBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, sigBuf)
  ) {
    return {
      status: 400,
      body: { error: "Invalid payment signature verification failed" },
    };
  }

  const userSchoolId = actor.schoolId;
  const isSuperAdmin = actor.role === "SUPER_ADMIN";
  if (!isSuperAdmin && (!userSchoolId || typeof userSchoolId !== "string")) {
    return {
      status: 403,
      body: { error: "Forbidden: tenant school scope required" },
    };
  }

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
    return { status: 404, body: { error: "Associated invoice order not found" } };
  }

  const invoice = await withTenant(log.schoolId, async (tx) => {
    const client = tx?.query?.feeInvoices ? tx : db;
    return await client.query.feeInvoices.findFirst({
      where: eq(feeInvoices.id, log.feeInvoiceId!),
    });
  });

  if (!invoice) {
    return { status: 404, body: { error: "Invoice record not found" } };
  }

  if (!isSuperAdmin && invoice.schoolId !== userSchoolId) {
    return {
      status: 403,
      body: { error: "Forbidden: cross-tenant access denied" },
    };
  }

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
    return {
      status: 200,
      body: {
        success: true,
        alreadyProcessed: true,
        paymentId: resolvedPid,
        receiptNumber: existingPayment?.receiptNumber || "RECORDED",
        downloadUrl: resolvedPid ? `/api/receipt/${resolvedPid}` : undefined,
      },
    };
  }

  let verifiedMethod: string | null = null;
  let verifiedFeeAmountInr: number | undefined;
  let verifiedWebhookData: Record<string, unknown> | undefined;

  if (isRazorpayEmulatorConfigured()) {
    let gatewayPayment = await fetchGatewayPayment(razorpay_payment_id);
    if (!gatewayPayment) {
      return {
        status: 400,
        body: { error: "Payment record not found on payment gateway" },
      };
    }
    if (gatewayPayment.order_id && gatewayPayment.order_id !== razorpay_order_id) {
      return {
        status: 400,
        body: { error: "Payment does not match Razorpay order" },
      };
    }
    if (gatewayPayment.status === "failed") {
      return {
        status: 400,
        body: { error: gatewayPayment.error_description || "Payment failed on gateway" },
      };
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
      return {
        status: 400,
        body: { error: `Unexpected payment status from gateway: ${gatewayPayment.status}` },
      };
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
      actorUserId: actor.id,
      actorRole: actor.role,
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

    return {
      status: 200,
      body: {
        success: true,
        alreadyProcessed: true,
        paymentId: finalId,
        receiptNumber: finalReceipt,
        downloadUrl: finalId ? `/api/receipt/${finalId}` : undefined,
      },
    };
  }

  await finalizeOnlineSettlementPostCommit({
    schoolId: invoice.schoolId,
    paymentIds: settlement.paymentIds,
    invoiceIds: settlement.invoiceIds,
  });

  return {
    status: 200,
    body: {
      success: true,
      paymentId: settlement.paymentId,
      paymentIds: settlement.paymentIds,
      receiptNumber: settlement.receiptNumber,
      voucherNumber: settlement.voucherNumber,
      downloadUrl: settlement.paymentId ? `/api/receipt/${settlement.paymentId}` : undefined,
    },
  };
}

export async function handleRazorpayWebhookRaw(
  rawBody: Buffer | string,
  signature: string | undefined,
  eventId: string | undefined,
): Promise<HttpResult> {
  if (!signature) {
    return { status: 400, body: { error: "Missing signature" } };
  }

  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || secret === "change-me") {
    console.error("[Razorpay Webhook] CRITICAL: RAZORPAY_WEBHOOK_SECRET is not configured.");
    return {
      status: 503,
      body: { error: "Webhook signature verification service unavailable" },
    };
  }

  const rawBuf = Buffer.isBuffer(rawBody)
    ? rawBody
    : Buffer.from(String(rawBody ?? ""), "utf8");

  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(rawBuf)
    .digest("hex");

  const expectedBuf = Buffer.from(expectedSignature, "utf8");
  const sigBuf = Buffer.from(signature, "utf8");

  if (
    expectedBuf.length !== sigBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, sigBuf)
  ) {
    return { status: 400, body: { error: "Invalid signature" } };
  }

  let event: any;
  try {
    event = JSON.parse(rawBuf.toString("utf8"));
  } catch {
    return { status: 400, body: { error: "Invalid webhook JSON payload" } };
  }

  const eventName: string | undefined = event?.event;

  if (eventName === "payment.authorized") {
    const payment = event?.payload?.payment?.entity;
    if (!payment?.order_id) {
      return { status: 200, body: { success: true, message: "Missing order_id" } };
    }

    const log = await withPlatformContext(async (tx) => {
      const client = tx?.query?.paymentGatewayLogs ? tx : db;
      return await client.query.paymentGatewayLogs.findFirst({
        where: eq(paymentGatewayLogs.gatewayOrderId, payment.order_id),
      });
    });

    if (!log) {
      return { status: 200, body: { success: true, message: "Unrelated order" } };
    }

    const meta = parseGatewayMetadata(log.webhookPayload);
    if (eventId && Array.isArray(meta.processedEventIds) && meta.processedEventIds.includes(eventId)) {
      return {
        status: 200,
        body: { success: true, deduplicated: true, message: "Duplicate event ignored" },
      };
    }

    if (log.status === "PAID" || log.status === "REFUNDED") {
      return { status: 200, body: { success: true, message: "Order already fulfilled" } };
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

    return { status: 200, body: { success: true, status: "ATTEMPTED" } };
  }

  if (eventName === "payment.captured" || eventName === "order.paid") {
    const payment = event?.payload?.payment?.entity;
    const orderEntity = event?.payload?.order?.entity;
    const orderId = payment?.order_id || orderEntity?.id;

    if (!orderId || !payment?.id) {
      return {
        status: 200,
        body: { success: true, message: "Missing payment or order entity" },
      };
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
      return { status: 200, body: { success: true, message: "Unrelated order" } };
    }

    if (eventId && Array.isArray(logMeta.processedEventIds) && logMeta.processedEventIds.includes(eventId)) {
      return {
        status: 200,
        body: { success: true, deduplicated: true, message: "Duplicate event ignored" },
      };
    }

    if (
      log.status === "PAID" ||
      log.status === "REFUNDED" ||
      log.gatewayPaymentId === payment.id
    ) {
      return { status: 200, body: { success: true, message: "Order already fulfilled" } };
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
      return { status: 200, body: { success: true, message: "Payment already recorded" } };
    }

    let primaryInvoiceSchoolId = log.schoolId;
    if (!Array.isArray(logMeta.invoiceIds) || logMeta.invoiceIds.length <= 1) {
      const invoice = await withTenant(log.schoolId, async (tx) => {
        const client = tx?.query?.feeInvoices ? tx : db;
        return await client.query.feeInvoices.findFirst({
          where: eq(feeInvoices.id, log.feeInvoiceId!),
        });
      });
      if (!invoice) return { status: 200, body: { success: true } };
      primaryInvoiceSchoolId = invoice.schoolId || log.schoolId;
    }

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
      return { status: 200, body: { success: true, message: "Order already fulfilled" } };
    }

    await finalizeOnlineSettlementPostCommit({
      schoolId: primaryInvoiceSchoolId,
      paymentIds: settlement.paymentIds,
      invoiceIds: settlement.invoiceIds,
    });

    return {
      status: 200,
      body: {
        success: true,
        paymentId: settlement.paymentId,
        receiptNumber: settlement.receiptNumber,
        receiptAvailable: true,
        downloadUrl: settlement.paymentId ? `/api/receipt/${settlement.paymentId}` : undefined,
        voucherNumber: settlement.voucherNumber,
      },
    };
  }

  if (eventName === "payment.failed") {
    const payment = event?.payload?.payment?.entity;
    if (!payment?.order_id) {
      return { status: 200, body: { success: true, message: "Missing order_id" } };
    }

    const log = await withPlatformContext(async (tx) => {
      const client = tx?.query?.paymentGatewayLogs ? tx : db;
      return await client.query.paymentGatewayLogs.findFirst({
        where: eq(paymentGatewayLogs.gatewayOrderId, payment.order_id),
      });
    });

    if (!log) {
      return { status: 200, body: { success: true, message: "Unrelated order" } };
    }

    const meta = parseGatewayMetadata(log.webhookPayload);
    if (eventId && Array.isArray(meta.processedEventIds) && meta.processedEventIds.includes(eventId)) {
      return {
        status: 200,
        body: { success: true, deduplicated: true, message: "Duplicate event ignored" },
      };
    }

    if (log.status === "PAID" || log.status === "REFUNDED") {
      return { status: 200, body: { success: true, message: "Order already fulfilled" } };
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

    return { status: 200, body: { success: true, status: "FAILED" } };
  }

  if (eventName === "refund.processed") {
    const payment = event?.payload?.payment?.entity;
    const refund = event?.payload?.refund?.entity;
    const orderId: string | undefined = payment?.order_id;
    const paymentId: string | undefined = payment?.id || refund?.payment_id;

    if (!orderId && !paymentId) {
      return { status: 200, body: { success: true, message: "Missing refund identifiers" } };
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
      return { status: 200, body: { success: true, message: "Unrelated refund" } };
    }

    const meta = parseGatewayMetadata(log.webhookPayload);
    if (eventId && Array.isArray(meta.processedEventIds) && meta.processedEventIds.includes(eventId)) {
      return {
        status: 200,
        body: { success: true, deduplicated: true, message: "Duplicate event ignored" },
      };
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
            await tx
              .insert(feeRefunds)
              .values({
                schoolId: log.schoolId,
                feePaymentId: primaryPmt.id,
                refundAmount: refundedInr.toFixed(2),
                reason: `External Razorpay gateway refund (${refundId || "webhook"})`,
                status: "PENDING",
              })
              .catch(() => {});
          }
        }

        if (primaryPmt) {
          await tx
            .insert(feeAuditLogs)
            .values({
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
            })
            .catch(() => {});
        }
      }
    });

    return {
      status: 200,
      body: {
        success: true,
        status: "REFUNDED",
        refundId,
        alreadySyncedRefund: Boolean(alreadySyncedRefund),
      },
    };
  }

  return { status: 200, body: { success: true } };
}

export async function generateReceiptPdfForActor(
  actor: HttpActor | null,
  paymentId: string,
  inline: boolean,
): Promise<
  | { ok: true; stream: NodeJS.ReadableStream; filename: string; contentDisposition: string }
  | { ok: false; status: number; error: string }
> {
  if (!actor?.id) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  if (!ALLOWED_RECEIPT_ROLES.has(actor.role)) {
    return { ok: false, status: 403, error: "Forbidden" };
  }
  if (!paymentId || !UUID_REGEX.test(paymentId)) {
    return { ok: false, status: 404, error: "Receipt not found" };
  }

  const isSuperAdmin = actor.role === "SUPER_ADMIN";
  if (!isSuperAdmin && !actor.schoolId) {
    return { ok: false, status: 403, error: "Forbidden: missing school context" };
  }

  const payment =
    actor.schoolId && !isSuperAdmin
      ? await withTenant(actor.schoolId, (tx) =>
          tx.query.feePayments.findFirst({
            where: and(
              eq(feePayments.id, paymentId),
              eq(feePayments.schoolId, actor.schoolId!),
            ),
          }),
        )
      : await withPlatformContext((tx) =>
          tx.query.feePayments.findFirst({
            where: eq(feePayments.id, paymentId),
          }),
        );

  if (!payment) {
    return { ok: false, status: 404, error: "Receipt not found" };
  }

  if (!isSuperAdmin && actor.schoolId && payment.schoolId !== actor.schoolId) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: cross-tenant access denied",
    };
  }

  const payload = await withTenant(payment.schoolId, async (tx) => {
    const student = await tx.query.students.findFirst({
      where: and(
        eq(students.id, payment.studentId),
        eq(students.schoolId, payment.schoolId),
      ),
    });

    if (!student) {
      return { errorStatus: 404 as const, errorMessage: "Student not found" };
    }

    if (actor.role === "PARENT") {
      let isLinked = student.primaryParentUserId === actor.id;
      if (!isLinked) {
        const fam = await tx.query.studentFamilyMembers.findFirst({
          where: and(
            eq(studentFamilyMembers.schoolId, payment.schoolId),
            eq(studentFamilyMembers.studentId, student.id),
            eq(studentFamilyMembers.userId, actor.id),
          ),
        });
        isLinked = Boolean(fam);
      }
      if (!isLinked) {
        return {
          errorStatus: 403 as const,
          errorMessage: "Forbidden: receipt does not belong to your ward",
        };
      }
    } else if (actor.role === "STUDENT") {
      if (!student.userId || student.userId !== actor.id) {
        return {
          errorStatus: 403 as const,
          errorMessage: "Forbidden: access denied",
        };
      }
    }

    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, payment.schoolId),
    });
    if (!school) {
      return { errorStatus: 404 as const, errorMessage: "School not found" };
    }

    const groupPayments = payment.receiptGroupId
      ? await tx.query.feePayments.findMany({
          where: and(
            eq(feePayments.schoolId, payment.schoolId),
            eq(feePayments.receiptGroupId, payment.receiptGroupId),
          ),
          orderBy: [asc(feePayments.receiptNumber)],
        })
      : [payment];

    const effectivePayments = groupPayments.length > 0 ? groupPayments : [payment];
    const invoiceIds = Array.from(
      new Set(effectivePayments.map((p) => p.feeInvoiceId).filter(Boolean)),
    );

    const invoices =
      invoiceIds.length > 0
        ? await tx.query.feeInvoices.findMany({
            where: and(
              eq(feeInvoices.schoolId, payment.schoolId),
              inArray(feeInvoices.id, invoiceIds),
            ),
            with: {
              feeStructure: {
                with: {
                  feeHead: true,
                },
              },
            },
          })
        : [];

    const invoiceMap = new Map(invoices.map((inv) => [inv.id, inv]));

    const classHistory =
      !student.currentClassId || !student.currentSectionId
        ? await tx.query.studentClassHistory.findFirst({
            where: and(
              eq(studentClassHistory.schoolId, payment.schoolId),
              eq(studentClassHistory.studentId, student.id),
            ),
            orderBy: [desc(studentClassHistory.createdAt)],
          })
        : null;

    const effectiveClassId = student.currentClassId || classHistory?.classId || null;
    const effectiveSectionId =
      student.currentSectionId || classHistory?.sectionId || null;
    const resolvedYearId =
      invoices[0]?.academicYearId || student.academicYearId || null;

    const [classRow, sectionRow, academicYearRow, cashierRow] = await Promise.all([
      effectiveClassId
        ? tx.query.classes.findFirst({
            where: and(
              eq(classes.id, effectiveClassId),
              eq(classes.schoolId, payment.schoolId),
            ),
          })
        : Promise.resolve(null),
      effectiveSectionId
        ? tx.query.sections.findFirst({
            where: and(
              eq(sections.id, effectiveSectionId),
              eq(sections.schoolId, payment.schoolId),
            ),
          })
        : Promise.resolve(null),
      resolvedYearId
        ? tx.query.academicYears.findFirst({
            where: and(
              eq(academicYears.id, resolvedYearId),
              eq(academicYears.schoolId, payment.schoolId),
            ),
          })
        : tx.query.academicYears.findFirst({
            where: and(
              eq(academicYears.schoolId, payment.schoolId),
              eq(academicYears.isActive, true),
            ),
          }),
      payment.collectedById
        ? tx.query.users.findFirst({
            where: eq(users.id, payment.collectedById),
            columns: { id: true, email: true },
          })
        : Promise.resolve(null),
    ]);

    return {
      errorStatus: null,
      student,
      school,
      effectivePayments,
      invoiceMap,
      className: classRow?.displayName || "Class",
      sectionName: sectionRow?.name || null,
      academicYearLabel: academicYearRow?.label,
      cashierName: cashierRow?.email || undefined,
    };
  });

  if (payload.errorStatus) {
    return {
      ok: false,
      status: payload.errorStatus,
      error: payload.errorMessage,
    };
  }

  let logoUrl: string | null = null;
  if (payload.school.logoS3Key && process.env.AWS_ACCESS_KEY_ID) {
    try {
      const signed = await getPresignedDownloadUrl(payload.school.logoS3Key);
      if (signed && signed.startsWith("http")) {
        logoUrl = signed;
      }
    } catch {
      logoUrl = null;
    }
  }

  const pdfItems: ReceiptPDFItem[] = payload.effectivePayments.map((p) => {
    const inv = payload.invoiceMap.get(p.feeInvoiceId);
    return {
      feeHeadName: inv?.feeStructure?.feeHead?.name || "Tuition / School Fee",
      invoiceNumber: inv?.invoiceNumber || "N/A",
      term: inv?.term || "ANNUAL",
      grossAmount: toPaise(inv?.grossAmount ?? p.amountPaid) / 100,
      discountAmount: toPaise(inv?.discountAmount ?? 0) / 100,
      lateFeeAmount: toPaise(inv?.lateFeeAmount ?? 0) / 100,
      amountPaid: toPaise(p.amountPaid) / 100,
      balanceAmount: toPaise(inv?.balanceAmount ?? 0) / 100,
    };
  });

  const stream = await renderToStream(
    React.createElement(ReceiptPDF, {
      payment,
      payments: payload.effectivePayments,
      invoice: payload.invoiceMap.get(payment.feeInvoiceId) || null,
      items: pdfItems,
      student: payload.student,
      className: payload.className,
      sectionName: payload.sectionName,
      school: payload.school,
      logoUrl,
      academicYear: payload.academicYearLabel,
      cashierName: payload.cashierName,
    }) as any,
  );

  const receiptFileNo = payment.receiptGroupId || payment.receiptNumber;
  const filename = `receipt-${receiptFileNo}.pdf`;
  return {
    ok: true,
    stream,
    filename,
    contentDisposition: `${inline ? "inline" : "attachment"}; filename="${filename}"`,
  };
}
