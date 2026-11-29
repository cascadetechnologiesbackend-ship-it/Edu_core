"use client";

import React, { useMemo, useState } from "react";
import { Download, Search, ShieldCheck } from "lucide-react";

interface AuditRow {
  id: string;
  createdAt: string;
  userEmail: string;
  userRole: string;
  purposeId: string | null;
  recordId: string | null;
  metadata: unknown;
}

function escapeCsvCell(val: string): string {
  const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function VoucherAuditClient({ rows }: { rows: AuditRow[] }) {
  const [search, setSearch] = useState("");
  const [purposeFilter, setPurposeFilter] = useState("ALL");

  const purposeOptions = useMemo(() => {
    const s = new Set<string>();
    for (const r of rows) {
      if (r.purposeId) s.add(r.purposeId);
    }
    return Array.from(s).sort();
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (purposeFilter !== "ALL" && r.purposeId !== purposeFilter) return false;
      if (!q) return true;
      return (
        r.userEmail.toLowerCase().includes(q) ||
        r.userRole.toLowerCase().includes(q) ||
        (r.purposeId || "").toLowerCase().includes(q) ||
        (r.recordId || "").toLowerCase().includes(q) ||
        JSON.stringify(r.metadata ?? {}).toLowerCase().includes(q)
      );
    });
  }, [rows, search, purposeFilter]);

  function handleExportCsv() {
    const header = ["Timestamp", "User Email", "Role", "Action", "Record ID", "Metadata"].map(
      escapeCsvCell,
    );
    const body = filtered.map((r) =>
      [
        r.createdAt,
        r.userEmail,
        r.userRole,
        r.purposeId || "",
        r.recordId || "",
        JSON.stringify(r.metadata ?? {}),
      ]
        .map(escapeCsvCell)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...body].join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `voucher-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card p-6 rounded-2xl border border-border/40 shadow-xs">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] border border-emerald-500/20">
            <ShieldCheck className="w-3.5 h-3.5" /> Immutable Ledger Trail
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Trace Voucher Audit History
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Tamper-evident audit trail of voucher entries, approvals, rejections, BRS matches, and fiscal period locks.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Export Audit CSV ({filtered.length})
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3 bg-card p-3.5 rounded-2xl border border-border/40">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search actor email, record ID, voucher number..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
          />
        </div>
        <select
          value={purposeFilter}
          onChange={(e) => setPurposeFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
        >
          <option value="ALL">All Audit Actions</option>
          {purposeOptions.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-card rounded-2xl border border-border/40 overflow-x-auto shadow-xs">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="bg-muted/40 text-muted-foreground border-b border-border/40 uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3 font-semibold">Timestamp</th>
              <th className="px-4 py-3 font-semibold">Actor</th>
              <th className="px-4 py-3 font-semibold">Action</th>
              <th className="px-4 py-3 font-semibold">Record</th>
              <th className="px-4 py-3 font-semibold">Metadata</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  No audit entries match the current filters.
                </td>
              </tr>
            ) : (
              filtered.map((r) => (
                <tr key={r.id} className="hover:bg-muted/20">
                  <td className="px-4 py-2.5 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                    {r.createdAt}
                  </td>
                  <td className="px-4 py-2.5 text-foreground whitespace-nowrap">
                    {r.userEmail}{" "}
                    <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-mono">
                      {r.userRole}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-[#00875A] dark:text-[#63E6BE]">
                    {r.purposeId}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-muted-foreground">{r.recordId}</td>
                  <td className="px-4 py-2.5 font-mono text-muted-foreground max-w-md break-all">
                    {JSON.stringify(r.metadata)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
