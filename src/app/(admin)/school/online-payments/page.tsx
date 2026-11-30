export const dynamic = "force-dynamic";

import { withTenant } from "@/db";
import { paymentGatewayLogs, accountLedgerTransactions, feePayments } from "@/db/schema";
import { eq, desc, and } from "drizzle-orm";
import { getCachedSession as auth } from "@/lib/serverAuth";
import { redirect } from "next/navigation";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import {
  ReconciliationClient,
  GatewayLogRow,
} from "./ReconciliationClient";
import {
  extractRazorpayPaymentId,
  parseGatewayMetadata,
} from "@/lib/onlinePaymentSettlementService";
import { DollarSign } from "lucide-react";

export default async function OnlinePaymentsPage() {
  const session = await auth();
  if (!session?.user?.schoolId) redirect("/login");

  const schoolId = session.user.schoolId;

  const { logs, reconciledLedgers, onlinePayments } = await withTenant(
    schoolId,
    async (tx) => {
      const [gatewayRows, ledgerRows, paymentRows] = await Promise.all([
        tx.query.paymentGatewayLogs.findMany({
          where: eq(paymentGatewayLogs.schoolId, schoolId),
          with: {
            invoice: true,
          },
          orderBy: [desc(paymentGatewayLogs.createdAt)],
          limit: 200,
        }),
        tx.query.accountLedgerTransactions.findMany({
          where: eq(accountLedgerTransactions.schoolId, schoolId),
          columns: {
            sourceId: true,
          },
        }),
        tx.query.feePayments.findMany({
          where: and(
            eq(feePayments.schoolId, schoolId),
            eq(feePayments.paymentMethod, "ONLINE"),
          ),
          columns: {
            id: true,
            transactionReference: true,
            receiptGroupId: true,
            receiptNumber: true,
          },
        }),
      ]);

      return {
        logs: gatewayRows,
        reconciledLedgers: ledgerRows,
        onlinePayments: paymentRows,
      };
    },
  );

  const reconciledSourceIds = new Set(
    reconciledLedgers.map((r) => r.sourceId).filter(Boolean),
  );
  const paymentIdsByGatewayRef = new Map<string, string[]>();

  for (const pmt of onlinePayments) {
    const gwPaymentId = extractRazorpayPaymentId(
      pmt.transactionReference,
      pmt.receiptGroupId,
    );
    if (!gwPaymentId) continue;
    const list = paymentIdsByGatewayRef.get(gwPaymentId) || [];
    list.push(pmt.id);
    paymentIdsByGatewayRef.set(gwPaymentId, list);
  }

  const mappedLogs: GatewayLogRow[] = logs.map((log) => {
    const meta = parseGatewayMetadata(log.webhookPayload);
    const matchedPaymentIds = log.gatewayPaymentId
      ? paymentIdsByGatewayRef.get(log.gatewayPaymentId) || []
      : [];
    const metaPaymentIds = Array.isArray(meta.paymentIds)
      ? meta.paymentIds.filter((id: unknown): id is string => typeof id === "string")
      : [];

    const isReconciled =
      reconciledSourceIds.has(log.id) ||
      matchedPaymentIds.some((pid) => reconciledSourceIds.has(pid)) ||
      metaPaymentIds.some((pid: string) => reconciledSourceIds.has(pid)) ||
      Boolean(meta.ledgerSynced);

    return {
      id: log.id,
      gateway: log.gateway,
      gatewayOrderId: log.gatewayOrderId || undefined,
      gatewayPaymentId: log.gatewayPaymentId || undefined,
      invoiceNumber: log.invoice?.invoiceNumber || undefined,
      voucherNumber:
        typeof meta.voucherNumber === "string" ? meta.voucherNumber : undefined,
      amount: parseFloat(log.amount || "0"),
      status: log.status,
      isReconciled,
      webhookPayload: log.webhookPayload || undefined,
      createdAt: log.createdAt
        ? new Date(log.createdAt).toISOString()
        : new Date().toISOString(),
    };
  });

  return (
    <div className="space-y-6">
      {/* Finance Navigation Tabs */}
      <FinanceTabs activeSection="finance" userRole={session.user.role} />

      {/* Header Banner & Quick Actions */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            <DollarSign className="w-3.5 h-3.5" /> Operations & Reconciliation
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Payment Gateway Reconciliation Queue
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Real-time audit log of Razorpay and online webhook settlements with one-click general ledger posting.
          </p>
        </div>

        <QuickActionBar userRole={session.user.role} />
      </div>

      {/* Interactive Reconciliation Client */}
      <ReconciliationClient logs={mappedLogs} userRole={session.user.role} />
    </div>
  );
}
