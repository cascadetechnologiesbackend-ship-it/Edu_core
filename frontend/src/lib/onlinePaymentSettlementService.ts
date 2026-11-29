import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  bankAccounts,
  domainEvents,
  feeAuditLogs,
  feeInvoices,
  feePayments,
  paymentGatewayLogs,
} from "@/db/schema";
import { archiveReceiptPdfToS3 } from "@/workers/financeAutomation";
import {
  getBankAccountChartAccountId,
  getCashMainChartAccountId,
  getStudentReceivableChartAccountId,
} from "@/lib/chartOfAccountsEngine";
import { allocatePaymentToInstallmentsOldestFirst } from "@schoolmitra/backend/lib/feeHardeningService";
import { postSystemVoucher } from "@schoolmitra/backend/lib/voucherPostingService";
import { syncCarryForwardStatusForStudents } from "@schoolmitra/backend/lib/feeCarryForwardService";
import { invalidateFinanceOnPayment } from "@/lib/financeCache";

export interface GatewayOrderAllocation {
  invoiceId: string;
  amountPaise: number;
}

export interface GatewayLogLike {
  id: string;
  schoolId: string;
  feeInvoiceId: string | null;
  gatewayOrderId: string | null;
  gatewayPaymentId?: string | null;
  amount: string;
  feeAmount?: string | null;
  status: string;
  webhookPayload?: string | null;
}

export interface SettleOnlineGatewayOrderParams {
  tx: any;
  log: GatewayLogLike;
  paymentId: string;
  signature: string | null;
  feeAmountInr?: number | undefined;
  webhookData?: Record<string, unknown> | undefined;
  sourceChannel: "VERIFY" | "WEBHOOK" | "SYNC";
  actorUserId?: string | null | undefined;
  actorRole?: string | null | undefined;
  methodLabel?: string | null | undefined;
}

export interface SettleOnlineGatewayOrderResult {
  alreadyProcessed: boolean;
  paymentId: string | null;
  paymentIds: string[];
  receiptNumber: string;
  invoiceIds: string[];
  studentIds: string[];
  voucherId: string | null;
  voucherNumber: string | null;
  totalSettledInr: number;
}

const STAFF_COLLECTOR_ROLES = new Set([
  "ACCOUNTANT",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "SUPER_ADMIN",
]);

const CROSS_ROLE_REVALIDATE_PATHS = [
  "/portal",
  "/parent/dashboard",
  "/parent/fees",
  "/student/dashboard",
  "/student/fees",
  "/fees",
  "/fees/collect",
  "/fees/reports",
  "/school/fees-dashboard",
  "/school/collect-fees",
  "/school/online-payments",
  "/school/transactions",
  "/school/due-fees",
  "/school/defaulter-list",
  "/school/fees-carry-forward",
  "/school/fee-audit",
  "/school/refunds",
  "/academics/rollover",
  "/school/accounts/bank-accounts",
  "/school/accounts/bank-reconciliation",
  "/school/accounting/dashboard",
  "/school/accounting/day-book",
  "/school/accounting/vouchers",
  "/school/accounting/sub-ledgers",
  "/school/accounting/bank-reconciliation",
  "/school/accounting/reports",
  "/school/accounting/reports/concessions",
  "/school/accounting/audit",
  "/accountant/dashboard",
  "/accountant/day-book",
  "/accountant/vouchers",
  "/accountant/sub-ledgers",
  "/accountant/bank-reconciliation",
  "/accountant/reports",
  "/accountant/audit",
] as const;

export function safeRevalidateFinancePaths(extraPaths: string[] = []): void {
  const allPaths = Array.from(
    new Set<string>([...CROSS_ROLE_REVALIDATE_PATHS, ...extraPaths]),
  );
  for (const path of allPaths) {
    try {
      revalidatePath(path);
    } catch {
      // Safe no-op outside Next.js request render/action store (e.g. Vitest or worker script)
    }
  }
}

export function parseGatewayMetadata(
  webhookPayload: string | null | undefined,
): Record<string, any> {
  if (!webhookPayload || typeof webhookPayload !== "string") {
    return {};
  }
  try {
    const parsed = JSON.parse(webhookPayload);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, any>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Multi-invoice online orders record Row 0 with `transactionReference = pay_...` and
 * secondary rows with `pay_...#2` + `receiptGroupId = pay_...` so Postgres unique index
 * `fee_payments_txn_ref_unique_idx` prevents duplicate inserts while preserving receipt grouping.
 */
export function extractRazorpayPaymentId(
  transactionReference?: string | null,
  receiptGroupId?: string | null,
): string | null {
  if (receiptGroupId && receiptGroupId.startsWith("pay_")) {
    return receiptGroupId;
  }
  if (transactionReference && transactionReference.startsWith("pay_")) {
    return transactionReference.split("#")[0] || null;
  }
  return null;
}

export async function resolveGatewayOrderAllocations(
  log: GatewayLogLike,
  txOrDb: any,
): Promise<GatewayOrderAllocation[]> {
  const meta = parseGatewayMetadata(log.webhookPayload);
  const totalOrderPaise = Math.max(
    0,
    Math.round(parseFloat(log.amount || "0") * 100),
  );

  if (Array.isArray(meta.allocations) && meta.allocations.length > 0) {
    const normalized: GatewayOrderAllocation[] = [];
    for (const item of meta.allocations) {
      if (
        item &&
        typeof item.invoiceId === "string" &&
        typeof item.amountPaise === "number" &&
        item.amountPaise > 0
      ) {
        normalized.push({
          invoiceId: item.invoiceId,
          amountPaise: Math.round(item.amountPaise),
        });
      }
    }
    if (normalized.length > 0) {
      return normalized.sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
    }
  }

  const candidateIds = Array.isArray(meta.invoiceIds)
    ? Array.from(
        new Set(
          meta.invoiceIds.filter(
            (id: unknown): id is string => typeof id === "string" && id.length > 0,
          ),
        ),
      )
    : [];

  if (candidateIds.length > 1 && txOrDb?.query?.feeInvoices?.findMany) {
    const invRows = await txOrDb.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, log.schoolId),
        inArray(feeInvoices.id, candidateIds),
      ),
    });

    if (invRows.length > 0) {
      const sorted = [...invRows].sort((a: any, b: any) => {
        const dueA = a.dueDate ? new Date(a.dueDate).getTime() : 0;
        const dueB = b.dueDate ? new Date(b.dueDate).getTime() : 0;
        return dueA !== dueB
          ? dueA - dueB
          : String(a.id).localeCompare(String(b.id));
      });

      let remaining = totalOrderPaise;
      const allocations: GatewayOrderAllocation[] = [];
      for (let i = 0; i < sorted.length && remaining > 0; i++) {
        const inv = sorted[i];
        const invDuePaise = Math.max(
          0,
          Math.round(parseFloat(inv.balanceAmount || "0") * 100),
        );
        const isLast = i === sorted.length - 1;
        const applyPaise = isLast
          ? remaining
          : Math.min(remaining, invDuePaise || remaining);
        if (applyPaise > 0) {
          allocations.push({ invoiceId: inv.id, amountPaise: applyPaise });
          remaining -= applyPaise;
        }
      }

      if (allocations.length > 0) {
        return allocations.sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
      }
    }
  }

  const fallbackInvoiceId = log.feeInvoiceId || candidateIds[0];
  if (!fallbackInvoiceId) {
    return [];
  }

  return [
    {
      invoiceId: fallbackInvoiceId,
      amountPaise: totalOrderPaise,
    },
  ];
}

export async function findExistingPaymentsForGatewayTx(
  schoolId: string,
  paymentId: string,
  txOrDb: any,
) {
  if (txOrDb?.query?.feePayments?.findMany) {
    const rows = await txOrDb.query.feePayments.findMany({
      where: and(
        eq(feePayments.schoolId, schoolId),
        or(
          eq(feePayments.transactionReference, paymentId),
          eq(feePayments.receiptGroupId, paymentId),
        ),
      ),
    });
    if (Array.isArray(rows) && rows.length > 0) {
      return rows;
    }
  }

  if (txOrDb?.query?.feePayments?.findFirst) {
    const row = await txOrDb.query.feePayments.findFirst({
      where: eq(feePayments.transactionReference, paymentId),
    });
    return row ? [row] : [];
  }

  return [];
}

/**
 * Atomically settles a Razorpay gateway order inside an active `withTenant` transaction:
 * 1. CAS flip `payment_gateway_logs.status` -> `'PAID'` (prevents double settlement across verify/webhook/sync)
 * 2. Locks target `fee_invoices` FOR UPDATE in deterministic order & inserts `fee_payments`
 * 3. Updates invoice balances, installment plans (`allocatePaymentToInstallmentsOldestFirst`), and `fee_audit_logs`
 * 4. Posts a balanced double-entry `RECEIPT` voucher (`vouchers`, `voucher_lines`, `account_ledger_transactions`) & updates `bank_accounts`
 * 5. Records `ledgerSynced` metadata in `payment_gateway_logs.webhookPayload` and emits `FeePaidEvent` into `domain_events`
 */
export async function settleOnlineGatewayOrder(
  params: SettleOnlineGatewayOrderParams,
): Promise<SettleOnlineGatewayOrderResult> {
  const {
    tx,
    log,
    paymentId,
    signature,
    feeAmountInr,
    webhookData,
    sourceChannel,
    actorUserId = null,
    actorRole = null,
    methodLabel = null,
  } = params;

  const existingMeta = parseGatewayMetadata(log.webhookPayload);
  const initialMergedMeta: Record<string, unknown> = {
    ...existingMeta,
    ...(webhookData || {}),
    lastSettlementChannel: sourceChannel,
  };

  const baseReceiptNumber = `RZR-${new Date().getFullYear()}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;

  const [casLog] = await tx
    .update(paymentGatewayLogs)
    .set({
      status: "PAID",
      gatewayPaymentId: paymentId,
      gatewaySignature: signature,
      ...(feeAmountInr !== undefined ? { feeAmount: feeAmountInr.toFixed(2) } : {}),
      webhookPayload: JSON.stringify(initialMergedMeta),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(paymentGatewayLogs.id, log.id),
        sql`${paymentGatewayLogs.status} <> 'PAID'`,
      ),
    )
    .returning();

  if (!casLog) {
    const existingRows = await findExistingPaymentsForGatewayTx(
      log.schoolId,
      paymentId,
      tx,
    );
    const first = existingRows[0] ?? null;
    return {
      alreadyProcessed: true,
      paymentId: first?.id ?? null,
      paymentIds: existingRows.map((p: any) => p.id).filter(Boolean),
      receiptNumber: first?.receiptNumber ?? "RECORDED",
      invoiceIds: existingRows.map((p: any) => p.feeInvoiceId).filter(Boolean),
      studentIds: existingRows.map((p: any) => p.studentId).filter(Boolean),
      voucherId: null,
      voucherNumber: null,
      totalSettledInr: 0,
    };
  }

  const targets = await resolveGatewayOrderAllocations(log, tx);
  if (targets.length === 0) {
    throw new Error("Invoice record not found for gateway order");
  }

  const collectedById =
    actorUserId && STAFF_COLLECTOR_ROLES.has(actorRole || "")
      ? actorUserId
      : null;

  const remarkChannel =
    sourceChannel === "VERIFY"
      ? `Verified Razorpay payment (Role: ${actorRole || "PARENT"})`
      : sourceChannel === "SYNC"
        ? `Reconciled Razorpay payment via Sync${methodLabel ? ` (${methodLabel})` : ""}`
        : `Online Payment via Razorpay${methodLabel ? ` (${methodLabel})` : ""}`;

  const recordedPaymentIds: string[] = [];
  const recordedInvoiceIds: string[] = [];
  const recordedStudentIds = new Set<string>();
  let primaryPaymentId: string | null = null;
  let primaryStudentId: string | null = null;
  let primaryReceiptNumber = baseReceiptNumber;
  let totalSettledPaise = 0;

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i]!;
    const [lockedInvoice] = await tx
      .select()
      .from(feeInvoices)
      .where(
        and(
          eq(feeInvoices.id, target.invoiceId),
          eq(feeInvoices.schoolId, log.schoolId),
        ),
      )
      .for("update");

    if (!lockedInvoice) {
      throw new Error("Invoice record not found under lock");
    }

    const lockedPaidPaise = Math.round(
      parseFloat(lockedInvoice.paidAmount || "0") * 100,
    );
    const lockedNetPaise = Math.round(
      parseFloat(lockedInvoice.netAmount || "0") * 100,
    );
    const applyPaise = target.amountPaise;
    const newPaidPaise = lockedPaidPaise + applyPaise;
    const newBalancePaise = Math.max(0, lockedNetPaise - newPaidPaise);
    const applyInrStr = (applyPaise / 100).toFixed(2);

    let newStatus = lockedInvoice.status;
    if (newBalancePaise <= 1) {
      newStatus = "PAID";
    } else if (newPaidPaise > 0) {
      newStatus = "PARTIAL";
    }

    const itemReceiptNumber =
      targets.length === 1 ? baseReceiptNumber : `${baseReceiptNumber}-${i + 1}`;
    const itemTxnRef = i === 0 ? paymentId : `${paymentId}#${i + 1}`;

    let insertedPayment: any = null;
    try {
      const [row] = await tx
        .insert(feePayments)
        .values({
          receiptNumber: itemReceiptNumber,
          receiptGroupId: paymentId,
          schoolId: lockedInvoice.schoolId,
          studentId: lockedInvoice.studentId,
          feeInvoiceId: lockedInvoice.id,
          amountPaid: applyInrStr,
          paymentMethod: "ONLINE",
          transactionReference: itemTxnRef,
          paymentDate: new Date(),
          remarks: remarkChannel,
          collectedById,
        })
        .returning();
      insertedPayment = row ?? null;
    } catch (insertErr: any) {
      if (
        insertErr?.code === "23505" ||
        String(insertErr?.message || "").includes("unique")
      ) {
        const existingRows = await findExistingPaymentsForGatewayTx(
          log.schoolId,
          paymentId,
          tx,
        );
        const first = existingRows[0] ?? null;
        return {
          alreadyProcessed: true,
          paymentId: first?.id ?? null,
          paymentIds: existingRows.map((p: any) => p.id).filter(Boolean),
          receiptNumber: first?.receiptNumber ?? "RECORDED",
          invoiceIds: existingRows.map((p: any) => p.feeInvoiceId).filter(Boolean),
          studentIds: existingRows.map((p: any) => p.studentId).filter(Boolean),
          voucherId: null,
          voucherNumber: null,
          totalSettledInr: 0,
        };
      }
      throw insertErr;
    }

    const insertedId: string | null = insertedPayment?.id ?? null;
    if (insertedId) {
      recordedPaymentIds.push(insertedId);
      if (!primaryPaymentId) {
        primaryPaymentId = insertedId;
        primaryReceiptNumber = insertedPayment?.receiptNumber || itemReceiptNumber;
      }
    }
    if (!primaryStudentId) {
      primaryStudentId = lockedInvoice.studentId;
    }
    recordedInvoiceIds.push(lockedInvoice.id);
    recordedStudentIds.add(lockedInvoice.studentId);
    totalSettledPaise += applyPaise;

    await tx
      .update(feeInvoices)
      .set({
        paidAmount: (newPaidPaise / 100).toFixed(2),
        balanceAmount: (newBalancePaise / 100).toFixed(2),
        status: newStatus,
      })
      .where(eq(feeInvoices.id, lockedInvoice.id));

    if (tx?.query?.feeInstallmentPlans?.findFirst) {
      await allocatePaymentToInstallmentsOldestFirst(
        lockedInvoice.schoolId,
        lockedInvoice.id,
        BigInt(applyPaise),
        tx,
      );
    }

    if (insertedId) {
      try {
        await tx.insert(feeAuditLogs).values({
          schoolId: lockedInvoice.schoolId,
          action: "FEE_COLLECTED",
          entityType: "FEE_PAYMENT",
          entityId: insertedId,
          previousData: JSON.stringify({
            invoiceId: lockedInvoice.id,
            paidAmount: lockedInvoice.paidAmount,
            balanceAmount: lockedInvoice.balanceAmount,
            status: lockedInvoice.status,
          }),
          newData: JSON.stringify({
            paymentId: insertedId,
            receiptNumber: itemReceiptNumber,
            transactionReference: itemTxnRef,
            amountPaid: applyInrStr,
            newPaidAmount: (newPaidPaise / 100).toFixed(2),
            newBalanceAmount: (newBalancePaise / 100).toFixed(2),
            newStatus,
            sourceChannel,
          }),
          reason: `${remarkChannel} — ₹${applyInrStr}`,
          performedById: actorUserId || null,
        });
      } catch (auditErr) {
        console.error("[OnlinePaymentSettlement] Audit log write warning:", auditErr);
      }
    }
  }

  const totalSettledInr = totalSettledPaise / 100;
  const totalSettledStr = totalSettledInr.toFixed(2);
  const preferredBankId =
    typeof existingMeta.bankAccountId === "string"
      ? existingMeta.bankAccountId
      : null;

  const primaryBank = preferredBankId
    ? (await tx.query.bankAccounts.findFirst({
        where: and(
          eq(bankAccounts.id, preferredBankId),
          eq(bankAccounts.schoolId, log.schoolId),
          eq(bankAccounts.isActive, true),
        ),
      })) ||
      (await tx.query.bankAccounts.findFirst({
        where: and(
          eq(bankAccounts.schoolId, log.schoolId),
          eq(bankAccounts.isActive, true),
        ),
      }))
    : await tx.query.bankAccounts.findFirst({
        where: and(
          eq(bankAccounts.schoolId, log.schoolId),
          eq(bankAccounts.isActive, true),
        ),
      });

  const resolvedBankId = primaryBank ? primaryBank.id : null;
  const bankChartAccountId = resolvedBankId
    ? await getBankAccountChartAccountId(log.schoolId, resolvedBankId, tx)
    : await getCashMainChartAccountId(log.schoolId, tx);
  const studentReceivableAccountId = await getStudentReceivableChartAccountId(
    log.schoolId,
    tx,
  );

  const channelTag =
    sourceChannel === "WEBHOOK"
      ? "Razorpay Webhook"
      : sourceChannel === "SYNC"
        ? "Razorpay Sync"
        : "Razorpay";

  const voucherRes = await postSystemVoucher({
    schoolId: log.schoolId,
    voucherType: "RECEIPT",
    voucherDate: new Date(),
    narration: `Online Gateway Settlement (${channelTag}) - Payment ID: ${paymentId}`,
    partyType: "STUDENT",
    partyId: primaryStudentId,
    sourceType: "FEE_PAYMENT",
    sourceId: primaryPaymentId || log.id,
    bankAccountId: resolvedBankId,
    actorUserId: actorUserId || null,
    lines: [
      {
        accountId: bankChartAccountId,
        debitAmount: totalSettledStr,
        particulars: `${channelTag} ${paymentId}`,
      },
      {
        accountId: studentReceivableAccountId,
        creditAmount: totalSettledStr,
        particulars:
          recordedInvoiceIds.length > 1
            ? `Student Receivable Settlement (${recordedInvoiceIds.length} invoices)`
            : "Student Receivable Settlement",
      },
    ],
    tx,
  });

  if (resolvedBankId) {
    await tx
      .update(bankAccounts)
      .set({
        currentBalance: sql`${bankAccounts.currentBalance} + ${totalSettledStr}`,
        updatedAt: new Date(),
      })
      .where(eq(bankAccounts.id, resolvedBankId));
  }

  const resolvedVoucherId: string | null =
    (voucherRes as any)?.voucher?.id ?? (voucherRes as any)?.voucherId ?? null;
  const resolvedVoucherNumber: string | null =
    (voucherRes as any)?.voucher?.voucherNumber ??
    (voucherRes as any)?.voucherNumber ??
    null;

  // Non-returning metadata enrichment so /school/online-payments reflects exact settlement state
  await tx
    .update(paymentGatewayLogs)
    .set({
      webhookPayload: JSON.stringify({
        ...initialMergedMeta,
        ledgerSynced: true,
        voucherId: resolvedVoucherId,
        voucherNumber: resolvedVoucherNumber,
        paymentIds: recordedPaymentIds,
        invoiceIds: recordedInvoiceIds,
        receiptNumber: baseReceiptNumber,
        settledAt: new Date().toISOString(),
      }),
      updatedAt: new Date(),
    })
    .where(eq(paymentGatewayLogs.id, log.id));

  await syncCarryForwardStatusForStudents(
    log.schoolId,
    Array.from(recordedStudentIds),
    tx,
  );

  try {
    await tx.insert(domainEvents).values({
      schoolId: log.schoolId,
      aggregateId: primaryPaymentId || log.id,
      eventType: "FeePaidEvent",
      payload: {
        paymentId: primaryPaymentId || log.id,
        receiptNumber: primaryReceiptNumber,
        studentId: primaryStudentId,
        invoiceIds: recordedInvoiceIds,
        amountPaid: totalSettledInr,
        paymentMode: "ONLINE",
        transactionReference: paymentId,
      },
      status: "PENDING",
    });
  } catch (evtErr) {
    console.error("[OnlinePaymentSettlement] domainEvents warning:", evtErr);
  }

  return {
    alreadyProcessed: false,
    paymentId: primaryPaymentId,
    paymentIds: recordedPaymentIds,
    receiptNumber:
      targets.length > 1 ? baseReceiptNumber : primaryReceiptNumber,
    invoiceIds: recordedInvoiceIds,
    studentIds: Array.from(recordedStudentIds),
    voucherId: resolvedVoucherId,
    voucherNumber: resolvedVoucherNumber,
    totalSettledInr,
  };
}

export async function finalizeOnlineSettlementPostCommit(params: {
  schoolId: string;
  paymentIds: string[];
  invoiceIds: string[];
  extraRevalidatePaths?: string[];
}): Promise<void> {
  for (const pid of params.paymentIds) {
    if (!pid) continue;
    Promise.resolve(archiveReceiptPdfToS3(params.schoolId, pid)).catch((err) => {
      console.error("[OnlinePaymentSettlement] Async S3 archival failed:", err);
    });
  }

  try {
    await invalidateFinanceOnPayment(params.schoolId, params.invoiceIds);
  } catch (cacheErr) {
    console.error("[OnlinePaymentSettlement] Cache invalidation warning:", cacheErr);
  }

  safeRevalidateFinancePaths(params.extraRevalidatePaths || []);
}
