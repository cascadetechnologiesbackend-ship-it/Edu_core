"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  decideConcessionAction,
  requestConcessionAction,
  settleRteClaimFromApprovalsAction,
} from "./actions";

interface ConcessionView {
  id: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  concessionName: string;
  concessionCategory: string;
  concessionType: string;
  discountPercentage: string | null;
  discountAmount: string | null;
  approvalStatus: string;
  decisionNotes: string | null;
  currentPendingBalance: string;
}

interface RteClaimView {
  id: string;
  studentName: string;
  admissionNumber: string;
  exemptedAmount: string;
  claimStatus: string;
}

interface Props {
  concessions: ConcessionView[];
  students: Array<{ id: string; admissionNumber: string; name: string }>;
  academicYearId: string;
  rteClaims: RteClaimView[];
  bankAccounts?: Array<{ id: string; bankName: string; accountName: string }>;
  canApprove: boolean;
  canSettleRte?: boolean;
}

export default function ConcessionApprovalsClient({
  concessions,
  students,
  academicYearId,
  rteClaims,
  bankAccounts = [],
  canApprove,
  canSettleRte = false,
}: Props) {
  const router = useRouter();
  const [settlingClaim, setSettlingClaim] = useState<RteClaimView | null>(null);
  const [settleAmount, setSettleAmount] = useState("");
  const [settleBankId, setSettleBankId] = useState("");
  const [settleRef, setSettleRef] = useState("");
  const [tab, setTab] = useState<"APPROVALS" | "RTE">("APPROVALS");
  const [studentId, setStudentId] = useState(students[0]?.id || "");
  const [concessionName, setConcessionName] = useState("");
  const [concessionCategory, setConcessionCategory] = useState<
    "GENERAL" | "RTE_STATUTORY" | "SIBLING" | "STAFF_WARD" | "SCHOLARSHIP"
  >("GENERAL");
  const [concessionType, setConcessionType] = useState<
    "STAFF_WARD" | "SIBLING" | "RTE_FREE" | "MERIT_SCHOLARSHIP" | "CUSTOM" | "MANAGEMENT_QUOTA"
  >("CUSTOM");
  const [discountAmount, setDiscountAmount] = useState("1000");
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!studentId || !academicYearId) return;
    setMessage(null);
    startTransition(async () => {
      const res = await requestConcessionAction({
        studentId,
        academicYearId,
        concessionCategory,
        concessionType,
        concessionName: concessionName || "Fee Concession",
        appliesTo: "ALL",
        discountAmount: Number(discountAmount),
        discountPercentage: null,
      });
      if (res.success) {
        setMessage(
          res.approvalStatus === "AUTO_APPLIED"
            ? "RTE statutory exemption auto-applied and claim tracked."
            : "Concession queued for Principal approval.",
        );
        setConcessionName("");
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  function handleDecide(concessionId: string, decision: "APPROVED" | "REJECTED") {
    setMessage(null);
    startTransition(async () => {
      const res = await decideConcessionAction({ concessionId, decision });
      if (res.success) {
        setMessage(`Concession ${decision.toLowerCase()}.`);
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
          <h1 className="text-2xl font-bold text-slate-900">Approve fee concessions</h1>
          <p className="text-sm text-slate-600">
            Discretionary concessions require Principal approval before recalculating invoices. RTE statutory exemptions are auto-applied.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab("APPROVALS")}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
              tab === "APPROVALS"
                ? "bg-indigo-600 text-white"
                : "bg-white border border-slate-300 text-slate-700"
            }`}
          >
            Concession Queue ({concessions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("RTE")}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
              tab === "RTE"
                ? "bg-indigo-600 text-white"
                : "bg-white border border-slate-300 text-slate-700"
            }`}
          >
            RTE Reimbursement Tracker ({rteClaims.length})
          </button>
        </div>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      {tab === "APPROVALS" ? (
        <>
          <form
            onSubmit={handleRequest}
            className="bg-white rounded-xl border border-slate-200 p-5 grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
          >
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Student
              </label>
              <select
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.admissionNumber})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Category
              </label>
              <select
                value={concessionCategory}
                onChange={(e) => {
                  const val = e.target.value as typeof concessionCategory;
                  setConcessionCategory(val);
                  if (val === "RTE_STATUTORY") setConcessionType("RTE_FREE");
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                <option value="GENERAL">Discretionary / General</option>
                <option value="SIBLING">Sibling</option>
                <option value="STAFF_WARD">Staff Ward</option>
                <option value="SCHOLARSHIP">Scholarship</option>
                <option value="RTE_STATUTORY">RTE 25% Statutory</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Amount (₹)
              </label>
              <input
                type="number"
                min={0}
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <input
                type="text"
                placeholder="Reason / Name"
                value={concessionName}
                onChange={(e) => setConcessionName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm mb-2 md:mb-0"
              />
            </div>
            <div className="md:col-span-5 flex justify-end">
              <button
                type="submit"
                disabled={isPending || !studentId || !academicYearId}
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
              >
                {isPending ? "Submitting..." : "Submit Concession"}
              </button>
            </div>
          </form>

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Concession</th>
                  <th className="px-4 py-3 font-medium">Impact Preview</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {concessions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      No fee concessions recorded.
                    </td>
                  </tr>
                ) : (
                  concessions.map((c) => {
                    const currentBal = Number(c.currentPendingBalance || 0);
                    const discAmt = Number(c.discountAmount || 0);
                    const projected = Math.max(0, currentBal - discAmt);
                    return (
                      <tr key={c.id}>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{c.studentName}</div>
                          <div className="text-xs text-slate-500">{c.admissionNumber}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{c.concessionName}</div>
                          <div className="text-xs text-slate-500">
                            {c.concessionCategory} •{" "}
                            {c.discountPercentage
                              ? `${c.discountPercentage}%`
                              : `₹${discAmt.toLocaleString("en-IN")}`}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          Pending: ₹{currentBal.toLocaleString("en-IN")} → Projected: ₹
                          {projected.toLocaleString("en-IN")}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                              c.approvalStatus === "APPROVED" ||
                              c.approvalStatus === "AUTO_APPLIED"
                                ? "bg-emerald-100 text-emerald-800"
                                : c.approvalStatus === "PENDING_APPROVAL"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {c.approvalStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right space-x-2">
                          {c.approvalStatus === "PENDING_APPROVAL" && canApprove && (
                            <>
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => handleDecide(c.id, "APPROVED")}
                                className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => handleDecide(c.id, "REJECTED")}
                                className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700"
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Student</th>
                <th className="px-4 py-3 font-medium text-right">Exempted Amount</th>
                <th className="px-4 py-3 font-medium">Claim Status</th>
                {canSettleRte && <th className="px-4 py-3 font-medium text-right">Settlement</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rteClaims.length === 0 ? (
                <tr>
                  <td colSpan={canSettleRte ? 4 : 3} className="px-4 py-8 text-center text-slate-500">
                    No RTE 25% reimbursement claims recorded yet.
                  </td>
                </tr>
              ) : (
                rteClaims.map((claim) => (
                  <tr key={claim.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{claim.studentName}</div>
                      <div className="text-xs text-slate-500">{claim.admissionNumber}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900 tabular-nums">
                      ₹{Number(claim.exemptedAmount).toLocaleString("en-IN")}
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-indigo-100 text-indigo-800">
                        {claim.claimStatus}
                      </span>
                    </td>
                    {canSettleRte && (
                      <td className="px-4 py-3 text-right">
                        {claim.claimStatus !== "SETTLED" && (
                          <button
                            type="button"
                            onClick={() => {
                              setSettlingClaim(claim);
                              setSettleAmount(String(claim.exemptedAmount || "0"));
                              setSettleBankId(bankAccounts[0]?.id || "");
                              setSettleRef("");
                            }}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium"
                          >
                            Record State Grant
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {settlingClaim && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Record RTE 25% State Reimbursement
            </h3>
            <p className="text-xs text-slate-600">
              Credits 1210 RTE Receivable / 4060 Grants &amp; debits selected Bank or Cash.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Received Amount (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={settleAmount}
                  onChange={(e) => setSettleAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Deposit Into
                </label>
                <select
                  value={settleBankId}
                  onChange={(e) => setSettleBankId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                >
                  <option value="">Cash in Hand (1000)</option>
                  {bankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bankName} • {b.accountName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Govt Sanction / UTR Reference
                </label>
                <input
                  type="text"
                  placeholder="e.g. RTE-GRANT-2026-01"
                  value={settleRef}
                  onChange={(e) => setSettleRef(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSettlingClaim(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending || Number(settleAmount) <= 0}
                onClick={() => {
                  const targetClaim = settlingClaim;
                  startTransition(async () => {
                    const res = await settleRteClaimFromApprovalsAction({
                      claimId: targetClaim.id,
                      receivedAmount: Number(settleAmount),
                      bankAccountId: settleBankId || null,
                      referenceNumber: settleRef.trim() || null,
                    });
                    if (res.success) {
                      setMessage("RTE state reimbursement voucher posted to General Ledger.");
                      setSettlingClaim(null);
                      router.refresh();
                    } else {
                      setMessage(res.error);
                    }
                  });
                }}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium disabled:opacity-50"
              >
                {isPending ? "Recording..." : "Confirm Receipt"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
