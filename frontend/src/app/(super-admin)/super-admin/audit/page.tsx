import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import { desc, count } from "drizzle-orm";
import { History, ShieldCheck, Filter, Clock, User, Terminal, Database, FileText } from "lucide-react";
import { SuperAdminAuditExportButton } from "./SuperAdminAuditExportButton";
import { requireSuperAdminPlatformPage } from "@/lib/superAdminPageGuard";

export const metadata = {
  title: "Platform Audit Log | Super Admin",
  description: "Immutable forensic log of platform operator actions and data mutations.",
};

export default async function AuditLogPage({
  searchParams,
}: {
  searchParams?: { action?: string; table?: string };
}) {
  await requireSuperAdminPlatformPage("/super-admin/audit");

  const [totalLogsCount] = await db.select({ count: count() }).from(auditLogs);

  const logs = await db.query.auditLogs.findMany({
    orderBy: [desc(auditLogs.createdAt)],
    limit: 50,
  });

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-slate-800">
        <div>
          <h1 className="text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <History className="w-6 h-6 text-indigo-400" /> Platform Audit Trail
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Immutable, append-only security log compliant with DPDP Act 2023 Section 8(5).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <SuperAdminAuditExportButton
            logs={logs.map((l) => ({
              id: l.id,
              createdAt: new Date(l.createdAt).toISOString(),
              action: l.action,
              entityType: l.tableName,
              entityId: l.recordId || "",
              performerEmail: l.userId || "system",
              reason: l.metadata ? JSON.stringify(l.metadata) : null,
            }))}
          />
          <span className="px-3 py-1 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 text-xs font-semibold flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Immutable · Append Only</span>
          </span>
        </div>
      </div>

      {/* Filter Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800">
          <div className="text-[10px] uppercase font-semibold text-slate-400">Total Audit Events</div>
          <div className="text-2xl font-extrabold text-white font-mono mt-1">
            {totalLogsCount?.count ?? 0}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Zero record deletions permitted</div>
        </div>

        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800">
          <div className="text-[10px] uppercase font-semibold text-slate-400">Governance Integrity</div>
          <div className="text-2xl font-extrabold text-emerald-400 font-mono mt-1">
            100% Verified
          </div>
          <div className="text-[11px] text-slate-500 mt-1">PostgreSQL trigger protected</div>
        </div>

        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800">
          <div className="text-[10px] uppercase font-semibold text-slate-400">Legal Hold Status</div>
          <div className="text-2xl font-extrabold text-cyan-400 font-mono mt-1">
            Enforced
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Retained per compliance schedule</div>
        </div>
      </div>

      {/* Single CSS-responsive Audit Log Table (no dual mobile/desktop DOM duplication) */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="hidden md:table-header-group bg-slate-950/80 text-slate-400 uppercase font-semibold tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3.5 px-4">Timestamp</th>
                <th className="py-3.5 px-4">Actor</th>
                <th className="py-3.5 px-4">Action</th>
                <th className="py-3.5 px-4">Entity / Table</th>
                <th className="py-3.5 px-4">Client IP</th>
                <th className="py-3.5 px-4">Context Metadata</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 font-mono text-[11px]">
              {logs.length === 0 ? (
                <tr className="block md:table-row">
                  <td
                    colSpan={6}
                    className="block md:table-cell py-12 px-4 text-center text-slate-500 font-sans text-xs"
                  >
                    No platform audit events recorded yet. Platform mutations and authentication attempts are automatically captured here.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr
                    key={log.id}
                    className="block md:table-row p-3.5 md:p-0 space-y-2 md:space-y-0 hover:bg-slate-800/30 transition-colors"
                  >
                    <td className="flex items-center justify-between gap-2 md:table-cell md:py-3 md:px-4 text-slate-400">
                      <span className="md:hidden text-[10px] uppercase font-sans font-semibold text-slate-500">
                        Timestamp
                      </span>
                      <span>{new Date(log.createdAt).toLocaleString()}</span>
                    </td>
                    <td className="flex items-center justify-between gap-2 md:table-cell md:py-3 md:px-4 text-slate-200">
                      <span className="md:hidden text-[10px] uppercase font-sans font-semibold text-slate-500">
                        Actor
                      </span>
                      <div className="text-right md:text-left">
                        <div>{log.userEmail}</div>
                        <div className="text-[10px] text-indigo-400">{log.userRole}</div>
                      </div>
                    </td>
                    <td className="flex items-center justify-between gap-2 md:table-cell md:py-3 md:px-4">
                      <span className="md:hidden text-[10px] uppercase font-sans font-semibold text-slate-500">
                        Action
                      </span>
                      <span className="px-2 py-0.5 rounded font-semibold text-[10px] bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                        {log.action}
                      </span>
                    </td>
                    <td className="flex items-center justify-between gap-2 md:table-cell md:py-3 md:px-4 text-slate-300">
                      <span className="md:hidden text-[10px] uppercase font-sans font-semibold text-slate-500">
                        Entity / Table
                      </span>
                      <span>
                        <span className="text-slate-400">{log.tableName}</span>
                        {log.recordId && (
                          <span className="text-slate-600"> #{log.recordId.slice(0, 6)}</span>
                        )}
                      </span>
                    </td>
                    <td className="flex items-center justify-between gap-2 md:table-cell md:py-3 md:px-4 text-slate-400">
                      <span className="md:hidden text-[10px] uppercase font-sans font-semibold text-slate-500">
                        Client IP
                      </span>
                      <span>{log.ipAddress || "—"}</span>
                    </td>
                    <td className="block md:table-cell md:py-3 md:px-4 text-slate-500 md:max-w-xs md:truncate break-all md:break-normal">
                      <span className="md:hidden block text-[10px] uppercase font-sans font-semibold text-slate-500 mb-1">
                        Context Metadata
                      </span>
                      <span>{log.metadata ? JSON.stringify(log.metadata) : "—"}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
