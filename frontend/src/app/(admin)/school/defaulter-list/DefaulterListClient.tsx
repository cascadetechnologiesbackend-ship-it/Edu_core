"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { triggerFeeRemindersAction } from "./actions";

export interface DefaulterRow {
  invoiceId: string;
  invoiceNumber: string;
  studentId: string;
  admissionNumber: string;
  studentName: string;
  className: string;
  dueDate: string;
  balanceAmount: string;
  status: string;
  reminderSentD7: boolean;
  reminderSentD15: boolean;
  reminderSentD30: boolean;
}

interface Props {
  initialRows: DefaulterRow[];
  classes: Array<{ id: string; displayName: string }>;
  selectedClassId: string;
}

export default function DefaulterListClient({
  initialRows,
  classes,
  selectedClassId,
}: Props) {
  const router = useRouter();
  const [tierFilter, setTierFilter] = useState<"ALL" | "OVERDUE" | "D7" | "D15" | "D30">("ALL");
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    return initialRows.filter((row) => {
      if (tierFilter === "OVERDUE") return row.status === "OVERDUE";
      if (tierFilter === "D7") return row.reminderSentD7;
      if (tierFilter === "D15") return row.reminderSentD15;
      if (tierFilter === "D30") return row.reminderSentD30;
      return true;
    });
  }, [initialRows, tierFilter]);

  const totalOutstanding = useMemo(
    () => filtered.reduce((acc, r) => acc + Number(r.balanceAmount || 0), 0),
    [filtered],
  );

  function handleExportCsv() {
    // Export strictly non-sensitive fee follow-up fields (no Aadhaar, DOB, address, or phone PII).
    const header = [
      "Admission Number",
      "Student Name",
      "Class",
      "Invoice Number",
      "Due Date",
      "Balance (INR)",
      "Status",
    ];
    const lines = [
      header.join(","),
      ...filtered.map((r) =>
        [
          `"${r.admissionNumber.replace(/"/g, '""')}"`,
          `"${r.studentName.replace(/"/g, '""')}"`,
          `"${r.className.replace(/"/g, '""')}"`,
          `"${r.invoiceNumber.replace(/"/g, '""')}"`,
          r.dueDate,
          r.balanceAmount,
          r.status,
        ].join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fee-dues-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleTriggerReminders() {
    setMessage(null);
    startTransition(async () => {
      const res = await triggerFeeRemindersAction();
      if (res.success) {
        setMessage(`Reminders processed: ${res.sent} sent, ${res.skipped} skipped.`);
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Follow up on fee dues</h1>
          <p className="text-sm text-slate-600">
            Track pending & overdue invoices, filter by reminder tier, and send polite reminders.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Export CSV
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={handleTriggerReminders}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
          >
            {isPending ? "Sending..." : "Send Fee Reminders"}
          </button>
        </div>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-4 rounded-xl border border-slate-200">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedClassId}
            onChange={(e) => {
              const val = e.target.value;
              router.push(val ? `/school/defaulter-list?classId=${val}` : "/school/defaulter-list");
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
          >
            <option value="">All Classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName}
              </option>
            ))}
          </select>

          {(["ALL", "OVERDUE", "D7", "D15", "D30"] as const).map((tier) => (
            <button
              key={tier}
              type="button"
              onClick={() => setTierFilter(tier)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border ${
                tierFilter === tier
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              {tier === "ALL"
                ? "All Dues"
                : tier === "OVERDUE"
                  ? "Overdue Only"
                  : `Tier ${tier}`}
            </button>
          ))}
        </div>
        <div className="text-sm font-semibold text-slate-800">
          {filtered.length} invoices • Total ₹{totalOutstanding.toLocaleString("en-IN")}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-medium">Student</th>
              <th className="px-4 py-3 font-medium">Class</th>
              <th className="px-4 py-3 font-medium">Invoice</th>
              <th className="px-4 py-3 font-medium">Due Date</th>
              <th className="px-4 py-3 font-medium text-right">Balance</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Reminder Tiers</th>
              <th className="px-4 py-3 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  No pending or overdue invoices match this filter.
                </td>
              </tr>
            ) : (
              filtered.map((row) => (
                <tr key={row.invoiceId} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{row.studentName}</div>
                    <div className="text-xs text-slate-500">{row.admissionNumber}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">{row.className}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-700">
                    {row.invoiceNumber}
                  </td>
                  <td className="px-4 py-3 text-slate-700">{row.dueDate}</td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-900">
                    ₹{Number(row.balanceAmount).toLocaleString("en-IN")}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        row.status === "OVERDUE"
                          ? "bg-rose-100 text-rose-800"
                          : row.status === "PARTIAL"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 space-x-1">
                    {row.reminderSentD7 && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                        D7
                      </span>
                    )}
                    {row.reminderSentD15 && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                        D15
                      </span>
                    )}
                    {row.reminderSentD30 && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                        D30
                      </span>
                    )}
                    {!row.reminderSentD7 &&
                      !row.reminderSentD15 &&
                      !row.reminderSentD30 && <span>—</span>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/school/collect-fees?studentId=${encodeURIComponent(row.studentId)}&invoiceId=${encodeURIComponent(row.invoiceId)}` as any}
                      className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#248A3D] hover:bg-[#1f7232] text-white text-xs font-semibold transition"
                    >
                      Collect
                    </Link>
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
