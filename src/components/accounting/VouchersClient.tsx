"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cancelVoucherAction, createManualVoucherAction } from "./actions";

export interface VoucherItemView {
  id: string;
  voucherNumber: string;
  voucherType: string;
  voucherDate: string;
  narration: string;
  amount: string;
  status: string;
  sourceType: string;
  rejectionReason: string | null;
}

interface AccountOption {
  id: string;
  code: string;
  name: string;
  type: string;
}

interface Props {
  initialVouchers: VoucherItemView[];
  accounts: AccountOption[];
  canCancel: boolean;
}

export function VouchersClient({ initialVouchers, accounts, canCancel }: Props) {
  const router = useRouter();
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [showModal, setShowModal] = useState(false);

  const [voucherType, setVoucherType] = useState<
    "RECEIPT" | "PAYMENT" | "CONTRA" | "JOURNAL" | "SALES" | "PURCHASE"
  >("JOURNAL");
  const [voucherDate, setVoucherDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [narration, setNarration] = useState("");
  const [lines, setLines] = useState([
    { accountId: accounts[0]?.id || "", side: "DEBIT" as "DEBIT" | "CREDIT", amount: "0" },
    { accountId: accounts[1]?.id || accounts[0]?.id || "", side: "CREDIT" as "DEBIT" | "CREDIT", amount: "0" },
  ]);
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const totals = useMemo(() => {
    let dr = 0;
    let cr = 0;
    for (const l of lines) {
      const amt = Number(l.amount || 0);
      if (l.side === "DEBIT") dr += amt;
      else cr += amt;
    }
    return { dr, cr, balanced: dr > 0 && Math.round(dr * 100) === Math.round(cr * 100) };
  }, [lines]);

  const filtered = useMemo(
    () =>
      initialVouchers.filter((v) => {
        if (typeFilter !== "ALL" && v.voucherType !== typeFilter) return false;
        if (statusFilter !== "ALL" && v.status !== statusFilter) return false;
        return true;
      }),
    [initialVouchers, typeFilter, statusFilter],
  );

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!totals.balanced) return;
    setMessage(null);
    startTransition(async () => {
      const res = await createManualVoucherAction({
        voucherType,
        voucherDate,
        narration,
        amount: totals.dr,
        tdsRate: 0,
        submitForApproval: true,
        attachments: [],
        lines: lines.map((l) => ({
          accountId: l.accountId,
          debitAmount: l.side === "DEBIT" ? Number(l.amount) : 0,
          creditAmount: l.side === "CREDIT" ? Number(l.amount) : 0,
          taxRate: 0,
          taxAmount: 0,
        })),
      });
      if (res.success) {
        setMessage(`Voucher ${res.voucherNumber} saved (${res.status}).`);
        setShowModal(false);
        setNarration("");
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  function handleCancel(voucherId: string) {
    const reason = window.prompt("Enter reversal reason:");
    if (!reason) return;
    startTransition(async () => {
      const res = await cancelVoucherAction(voucherId, reason);
      if (res.success) {
        setMessage(`Cancelled via reversal ${res.reversalVoucherNumber}.`);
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
          <h1 className="text-2xl font-bold text-slate-900">Record school transactions</h1>
          <p className="text-sm text-slate-600">
            Create balanced double-entry vouchers. Manual vouchers from accountants enter PENDING_APPROVAL.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowModal((v) => !v)}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
        >
          {showModal ? "Close Form" : "New Voucher"}
        </button>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      {showModal && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-xl border border-slate-200 p-5 space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
              <select
                value={voucherType}
                onChange={(e) => setVoucherType(e.target.value as typeof voucherType)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                {["JOURNAL", "RECEIPT", "PAYMENT", "CONTRA", "SALES", "PURCHASE"].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                value={voucherDate}
                onChange={(e) => setVoucherDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Narration
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                placeholder="Transaction details"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 md:grid-cols-4 gap-2 items-center">
                <select
                  value={line.accountId}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx] = { ...line, accountId: e.target.value };
                    setLines(next);
                  }}
                  className="md:col-span-2 px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name} ({a.type})
                    </option>
                  ))}
                </select>
                <select
                  value={line.side}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx] = { ...line, side: e.target.value as "DEBIT" | "CREDIT" };
                    setLines(next);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                >
                  <option value="DEBIT">Debit</option>
                  <option value="CREDIT">Credit</option>
                </select>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={line.amount}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx] = { ...line, amount: e.target.value };
                    setLines(next);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            ))}
            <div className="flex items-center justify-between pt-2 text-sm">
              <button
                type="button"
                onClick={() =>
                  setLines([
                    ...lines,
                    { accountId: accounts[0]?.id || "", side: "DEBIT", amount: "0" },
                  ])
                }
                className="text-indigo-600 font-medium hover:underline"
              >
                + Add Line
              </button>
              <div className={totals.balanced ? "text-emerald-700 font-semibold" : "text-rose-700 font-semibold"}>
                Debit ₹{totals.dr.toFixed(2)} = Credit ₹{totals.cr.toFixed(2)}{" "}
                {totals.balanced ? "(Balanced)" : "(Unbalanced)"}
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={isPending || !totals.balanced}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
          >
            {isPending ? "Submitting..." : "Submit for Approval"}
          </button>
        </form>
      )}

      <div className="flex flex-wrap gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
        >
          <option value="ALL">All Types</option>
          {["RECEIPT", "PAYMENT", "CONTRA", "JOURNAL", "SALES", "PURCHASE"].map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
        >
          <option value="ALL">All Statuses</option>
          {["DRAFT", "PENDING_APPROVAL", "POSTED", "CANCELLED"].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-medium">Number</th>
              <th className="px-4 py-3 font-medium">Date</th>
              <th className="px-4 py-3 font-medium">Type</th>
              <th className="px-4 py-3 font-medium">Narration</th>
              <th className="px-4 py-3 font-medium text-right">Amount</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((v) => (
              <tr key={v.id}>
                <td className="px-4 py-3 font-mono text-xs text-slate-800">
                  {v.voucherNumber}
                </td>
                <td className="px-4 py-3 text-slate-700">{v.voucherDate}</td>
                <td className="px-4 py-3 text-slate-700">{v.voucherType}</td>
                <td className="px-4 py-3 text-slate-800">
                  {v.narration}
                  {v.rejectionReason && (
                    <div className="text-xs text-rose-600">Rejected: {v.rejectionReason}</div>
                  )}
                </td>
                <td className="px-4 py-3 text-right font-semibold">
                  ₹{Number(v.amount).toLocaleString("en-IN")}
                </td>
                <td className="px-4 py-3">
                  <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-800">
                    {v.status}
                  </span>
                </td>
                <td className="px-4 py-3 text-right">
                  {canCancel && v.status === "POSTED" && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleCancel(v.id)}
                      className="text-xs text-rose-600 hover:underline"
                    >
                      Reverse
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
