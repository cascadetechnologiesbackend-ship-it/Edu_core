export const dynamic = "force-dynamic";

import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { redirect } from "next/navigation";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import {
  ShieldAlert,
  ShieldCheck,
  Activity,
  FileCheck2,
  AlertTriangle,
  History,
} from "lucide-react";
import { AuditLogClient, AuditLogRow } from "./AuditLogClient";

export default async function FeeAuditPage({
  searchParams,
}: {
  searchParams?:
    | Promise<{ action?: string; entityType?: string; q?: string }>
    | { action?: string; entityType?: string; q?: string };
}) {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");

  const role = session.user.role;
  if (role !== "SUPER_ADMIN" && role !== "SCHOOL_ADMIN") {
    redirect("/school/fees-dashboard");
  }

  const resolvedParams = searchParams ? await Promise.resolve(searchParams) : {};
  const data = await serverTrpcQuery<{
    userRole: string;
    schoolName: string;
    mappedLogs: Array<{
      id: string;
      action: string;
      entityType: string;
      entityId: string;
      previousData: any;
      newData: any;
      reason?: string;
      performedByName?: string;
      createdAt: string;
    }>;
    totalInvoicesAudited: number;
    arithmeticMismatchCount: number;
    balanceMismatchCount: number;
  }>("fees.getFeeAuditPage", {
    action: resolvedParams.action,
    entityType: resolvedParams.entityType,
    q: resolvedParams.q,
  });

  const activeSchool = { name: data.schoolName };
  const auditLogs = data.mappedLogs;
  const totalInvoicesAudited = data.totalInvoicesAudited;
  const arithmeticMismatchCount = data.arithmeticMismatchCount;
  const balanceMismatchCount = data.balanceMismatchCount;
  const totalIssues = arithmeticMismatchCount + balanceMismatchCount;
  const integrityScore =
    totalInvoicesAudited > 0
      ? Math.round(((totalInvoicesAudited - totalIssues) / totalInvoicesAudited) * 100)
      : 100;

  const mappedAuditLogs: AuditLogRow[] = data.mappedLogs.map((log) => ({
    id: log.id,
    createdAt: log.createdAt,
    action: log.action,
    entityType: log.entityType,
    entityId: log.entityId,
    reason: log.reason ?? null,
    previousData: log.previousData,
    newData: log.newData,
    performerEmail: log.performedByName || "System / Automated",
  }));

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" />

      {/* Header Banner */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-2xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
            <Activity className="w-3.5 h-3.5" /> Immutable Audit Trail & Health Monitor
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Fee Data Audit & Compliance Log
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Real-time automated reconciliation checker, orphan transaction detection, and immutable administrative audit trail.
          </p>
        </div>
      </div>

      {/* System Health Metric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-card p-5 rounded-2xl border border-border/40 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Integrity Score
            </span>
            <div
              className={`p-2 rounded-xl ${
                integrityScore >= 99
                  ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400"
                  : "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400"
              }`}
            >
              {integrityScore >= 99 ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <ShieldAlert className="w-5 h-5" />
              )}
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold text-foreground">
              {integrityScore}%
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Across {totalInvoicesAudited} invoices
            </p>
          </div>
        </div>

        <div className="bg-card p-5 rounded-2xl border border-border/40 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Arithmetic Discrepancies
            </span>
            <div className="p-2 rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
              <FileCheck2 className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold text-foreground">
              {arithmeticMismatchCount}
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Net vs. Head Sum deviations
            </p>
          </div>
        </div>

        <div className="bg-card p-5 rounded-2xl border border-border/40 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Balance Variance Issues
            </span>
            <div className="p-2 rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold text-foreground">
              {balanceMismatchCount}
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              (Paid + Due) ≠ Net discrepancies
            </p>
          </div>
        </div>

        <div className="bg-card p-5 rounded-2xl border border-border/40 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Audit Events Captured
            </span>
            <div className="p-2 rounded-xl bg-purple-50 text-purple-600 dark:bg-purple-950/50 dark:text-purple-400">
              <History className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold text-foreground">
              {auditLogs.length}
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Administrative adjustments logged
            </p>
          </div>
        </div>
      </div>

      {/* Client Audit Log Table with FilterBar & Export */}
      <div className="bg-card p-6 rounded-2xl border border-border/40 shadow-sm">
        <AuditLogClient logs={mappedAuditLogs} schoolName={activeSchool?.name || "School"} />
      </div>
    </div>
  );
}
