"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createInstallmentPlanAction, decideInstallmentPlanAction } from "./actions";

interface InstallmentItemView {
  id: string;
  installmentNo: number;
  dueDate: string;
  amountDue: string;
  amountPaid: string;
  status: string;
}

interface PlanView {
  id: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  invoiceId: string;
  invoiceNumber: string;
  totalInstallments: number;
  status: string;
  items: InstallmentItemView[];
}

interface OpenInvoiceOption {
  invoiceId: string;
  invoiceNumber: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  balanceAmount: string;
  dueDate: string;
}

interface Props {
  initialPlans: PlanView[];
  openInvoices: OpenInvoiceOption[];
  canApprove: boolean;
}

export default function InstallmentPlansClient({
  initialPlans,
  openInvoices,
  canApprove,
}: Props) {
  const router = useRouter();
  const [selectedInvoiceId, setSelectedInvoiceId] = useState(
    openInvoices[0]?.invoiceId || "",
  );
  const [totalInstallments, setTotalInstallments] = useState(2);
  const [dueDates, setDueDates] = useState<string[]>(() => {
    const today = new Date();
    const d1 = new Date(today.getTime() + 15 * 86400000).toISOString().slice(0, 10);
    const d2 = new Date(today.getTime() + 45 * 86400000).toISOString().slice(0, 10);
    return [d1, d2];
  });
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const selectedInvoice = useMemo(
    () => openInvoices.find((i) => i.invoiceId === selectedInvoiceId) || null,
    [openInvoices, selectedInvoiceId],
  );

  // Exact BigInt paise split preview matching backend splitInvoiceIntoInstallmentsPaise
  const splitPreview = useMemo(() => {
    if (!selectedInvoice) return [];
    const totalPaise = BigInt(Math.round(Number(selectedInvoice.balanceAmount) * 100));
    const count = BigInt(totalInstallments);
    const base = totalPaise / count;
    const rem = Number(totalPaise % count);
    return Array.from({ length: totalInstallments }, (_, idx) => {
      const paise = base + (idx === 0 ? BigInt(rem) : 0n);
      return (Number(paise) / 100).toFixed(2);
    });
  }, [selectedInvoice, totalInstallments]);

  function handleCountChange(nextCount: number) {
    const clamped = Math.max(2, Math.min(12, nextCount));
    setTotalInstallments(clamped);
    setDueDates((prev) => {
      const copy = [...prev];
      while (copy.length < clamped) {
        const last = copy[copy.length - 1] || new Date().toISOString().slice(0, 10);
        const nextDate = new Date(new Date(last).getTime() + 30 * 86400000)
          .toISOString()
          .slice(0, 10);
        copy.push(nextDate);
      }
      return copy.slice(0, clamped);
    });
  }

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedInvoice) return;
    setMessage(null);
    startTransition(async () => {
      const res = await createInstallmentPlanAction({
        studentId: selectedInvoice.studentId,
        invoiceId: selectedInvoice.invoiceId,
        totalInstallments,
        dueDates,
      });
      if (res.success) {
        setMessage(
          res.requiresPrincipalApproval
            ? "Plan created and queued for Principal approval (> 3 installments)."
            : "Installment plan activated.",
        );
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  function handleDecision(planId: string, decision: "APPROVE" | "REJECT") {
    setMessage(null);
    startTransition(async () => {
      const res = await decideInstallmentPlanAction({ planId, decision });
      if (res.success) {
        setMessage(`Plan ${decision === "APPROVE" ? "approved" : "rejected"}.`);
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Manage installment plans</h1>
        <p className="text-sm text-slate-600">
          Split pending invoices into scheduled installments. Plans with more than 3 installments require Principal approval.
        </p>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="bg-white rounded-xl border border-slate-200 p-5 space-y-4"
      >
        <h2 className="text-base font-semibold text-slate-900">Create Installment Plan</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Open Invoice
            </label>
            <select
              value={selectedInvoiceId}
              onChange={(e) => setSelectedInvoiceId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            >
              {openInvoices.length === 0 ? (
                <option value="">No open invoices available</option>
              ) : (
                openInvoices.map((inv) => (
                  <option key={inv.invoiceId} value={inv.invoiceId}>
                    {inv.studentName} ({inv.admissionNumber}) — {inv.invoiceNumber} — ₹
                    {Number(inv.balanceAmount).toLocaleString("en-IN")}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Number of Installments (2–12)
            </label>
            <input
              type="number"
              min={2}
              max={12}
              value={totalInstallments}
              onChange={(e) => handleCountChange(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            {totalInstallments > 3 && (
              <p className="text-xs text-amber-700 mt-1">
                Plans with &gt; 3 installments enter PENDING_APPROVAL for the Principal.
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {dueDates.map((d, idx) => (
            <div key={idx} className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center justify-between text-xs text-slate-600 mb-1">
                <span>Installment #{idx + 1}</span>
                <span className="font-semibold text-slate-900">
                  ₹{splitPreview[idx] || "0.00"}
                </span>
              </div>
              <input
                type="date"
                value={d}
                onChange={(e) => {
                  const next = [...dueDates];
                  next[idx] = e.target.value;
                  setDueDates(next);
                }}
                className="w-full px-2 py-1 rounded border border-slate-300 text-sm"
              />
            </div>
          ))}
        </div>

        <button
          type="submit"
          disabled={isPending || !selectedInvoice}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
        >
          {isPending ? "Creating..." : "Create Installment Plan"}
        </button>
      </form>

      <div className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Existing Plans</h2>
        {initialPlans.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-sm text-slate-500">
            No installment plans created yet.
          </div>
        ) : (
          initialPlans.map((plan) => (
            <div
              key={plan.id}
              className="bg-white rounded-xl border border-slate-200 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">
                    {plan.studentName}{" "}
                    <span className="text-xs font-normal text-slate-500">
                      ({plan.admissionNumber})
                    </span>
                  </div>
                  <div className="text-xs text-slate-600">
                    Invoice {plan.invoiceNumber} • {plan.totalInstallments} installments
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-medium ${
                      plan.status === "ACTIVE"
                        ? "bg-emerald-100 text-emerald-800"
                        : plan.status === "PENDING_APPROVAL"
                          ? "bg-amber-100 text-amber-800"
                          : plan.status === "DEFAULTED" || plan.status === "CANCELLED"
                            ? "bg-rose-100 text-rose-800"
                            : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {plan.status}
                  </span>
                  {plan.status === "PENDING_APPROVAL" && canApprove && (
                    <>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleDecision(plan.id, "APPROVE")}
                        className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleDecision(plan.id, "REJECT")}
                        className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700"
                      >
                        Reject
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {plan.items.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex items-center justify-between"
                  >
                    <div>
                      <div className="font-medium text-slate-800">
                        #{item.installmentNo} • {item.dueDate}
                      </div>
                      <div className="text-slate-500">
                        Paid ₹{Number(item.amountPaid).toLocaleString("en-IN")} / ₹
                        {Number(item.amountDue).toLocaleString("en-IN")}
                      </div>
                    </div>
                    <span className="font-medium text-slate-700">{item.status}</span>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
