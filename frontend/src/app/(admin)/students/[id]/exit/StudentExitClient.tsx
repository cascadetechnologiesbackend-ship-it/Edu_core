"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  initiateExitAction,
  checkExitAction,
  issueTcAction,
  issueDuplicateTcAction,
  revokeTcAction,
} from "./actions";

interface ExitWorkspaceData {
  student: {
    id: string;
    admissionNumber: string;
    name: string;
    isActive: boolean;
    leavingDate: string | null;
    leavingReason: string | null;
    penNumber: string | null;
  };
  exitRequests: Array<{
    id: string;
    exitType: string;
    effectiveLeavingDate: string;
    reason: string;
    tcDuesPolicy: string;
    outstandingFeesPaise: string;
    feeCapApplied: boolean;
    preparedById: string;
    checkedById: string | null;
    status: string;
    libraryNoc: boolean;
    transportNoc: boolean;
    hostelNoc: boolean;
  }>;
  certificates: Array<{
    id: string;
    tcNumber: string;
    verificationHash: string;
    issueDate: string;
    classAtLeaving: string;
    duesCleared: boolean;
    isDuplicate: boolean;
    isRevoked: boolean;
    revocationReason: string | null;
  }>;
  scholarRegisterSerial: number | null;
  noc: {
    libraryPendingBooks: number;
    transportActivePasses: number;
    hostelActiveAllocations: number;
    allCleared: boolean;
  };
  tcDuesPolicy: string;
  schoolSlug: string | null;
}

export default function StudentExitClient({
  workspace,
  userRole,
  currentUserId,
}: {
  workspace: ExitWorkspaceData;
  userRole: string;
  currentUserId: string;
}) {
  const router = useRouter();
  const [exitType, setExitType] = useState<"TRANSFER" | "GRADUATION" | "DROPOUT" | "DECEASED" | "EXPULSION">("TRANSFER");
  const [effectiveLeavingDate, setEffectiveLeavingDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [reason, setReason] = useState("");
  const [libraryNoc, setLibraryNoc] = useState(workspace.noc.libraryPendingBooks === 0);
  const [transportNoc, setTransportNoc] = useState(workspace.noc.transportActivePasses === 0);
  const [hostelNoc, setHostelNoc] = useState(workspace.noc.hostelActiveAllocations === 0);

  const [conductGrade, setConductGrade] = useState<"A" | "B" | "C" | "D">("A");
  const [promotionStatus, setPromotionStatus] = useState<"PROMOTED" | "DETAINED" | "COMPLETING">("PROMOTED");
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const isPrincipal = userRole === "PRINCIPAL" || userRole === "SUPER_ADMIN";
  const openRequest = workspace.exitRequests.find((r) =>
    ["DRAFT", "FEES_CHECKED", "TC_PREPARED"].includes(r.status),
  );

  async function handleInitiate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const res = await initiateExitAction({
      studentId: workspace.student.id,
      exitType,
      effectiveLeavingDate,
      reason,
      libraryNoc,
      transportNoc,
      hostelNoc,
    });
    setBusy(false);
    if (!res.success) {
      setMessage({ type: "err", text: res.error });
      return;
    }
    setMessage({ type: "ok", text: "Exit request initiated. Ready for maker-checker verification." });
    router.refresh();
  }

  async function handleCheck(exitRequestId: string) {
    setBusy(true);
    setMessage(null);
    const res = await checkExitAction(workspace.student.id, exitRequestId);
    setBusy(false);
    if (!res.success) {
      setMessage({ type: "err", text: res.error });
      return;
    }
    setMessage({ type: "ok", text: "Exit clearance verified. Ready for Principal TC issuance." });
    router.refresh();
  }

  async function handleIssueTc(exitRequestId: string) {
    setBusy(true);
    setMessage(null);
    const res = await issueTcAction(workspace.student.id, {
      exitRequestId,
      conductGrade,
      promotionStatus,
      ...(remarks ? { remarks } : {}),
    });
    setBusy(false);
    if (!res.success) {
      setMessage({ type: "err", text: res.error });
      return;
    }
    setMessage({ type: "ok", text: `Transfer Certificate ${res.tcNumber} issued.` });
    router.refresh();
  }

  async function handleDuplicate(tcId: string) {
    const dupReason = window.prompt("Reason for issuing duplicate TC (min 5 chars):");
    if (!dupReason) return;
    setBusy(true);
    const res = await issueDuplicateTcAction(workspace.student.id, tcId, dupReason);
    setBusy(false);
    if (!res.success) {
      setMessage({ type: "err", text: res.error });
      return;
    }
    setMessage({ type: "ok", text: `Duplicate TC ${res.tcNumber} issued.` });
    router.refresh();
  }

  async function handleRevoke(tcId: string) {
    const revReason = window.prompt("Reason for revoking TC (min 5 chars):");
    if (!revReason) return;
    setBusy(true);
    const res = await revokeTcAction(workspace.student.id, tcId, revReason);
    setBusy(false);
    if (!res.success) {
      setMessage({ type: "err", text: res.error });
      return;
    }
    setMessage({ type: "ok", text: "Transfer Certificate revoked." });
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <Link
            href={`/students/${workspace.student.id}`}
            className="text-sm font-medium text-blue-700 hover:underline"
          >
            &larr; Back to Student 360
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            Student Exit &amp; Transfer Certificate — {workspace.student.name}
          </h1>
          <p className="text-sm text-slate-600">
            Admission No: {workspace.student.admissionNumber}
            {workspace.student.penNumber ? ` | PEN: ${workspace.student.penNumber}` : ""}
            {workspace.scholarRegisterSerial ? ` | Scholar Reg #${workspace.scholarRegisterSerial}` : ""}
          </p>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-xs font-semibold ${
            workspace.student.isActive
              ? "bg-emerald-100 text-emerald-800"
              : "bg-slate-200 text-slate-700"
          }`}
        >
          {workspace.student.isActive ? "ACTIVE" : `EXITED (${workspace.student.leavingDate || ""})`}
        </span>
      </div>

      {message && (
        <div
          className={`rounded-lg border p-3 text-sm ${
            message.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">Department NOC &amp; Statutory Policy</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Library Pending Books</p>
            <p className="font-semibold text-slate-900">{workspace.noc.libraryPendingBooks}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Active Bus Passes</p>
            <p className="font-semibold text-slate-900">{workspace.noc.transportActivePasses}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Active Hostel</p>
            <p className="font-semibold text-slate-900">{workspace.noc.hostelActiveAllocations}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="text-xs text-slate-500">TC Dues Policy</p>
            <p className="font-semibold text-slate-900">{workspace.tcDuesPolicy}</p>
          </div>
        </div>
      </div>

      {!openRequest && workspace.student.isActive && (
        <form onSubmit={handleInitiate} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-slate-900">Step 1: Initiate Exit Request (Maker)</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-700">Exit Type</label>
              <select
                value={exitType}
                onChange={(e) => setExitType(e.target.value as any)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="TRANSFER">Transfer (TC)</option>
                <option value="GRADUATION">Graduation / Pass-out</option>
                <option value="DROPOUT">Dropout</option>
                <option value="DECEASED">Deceased</option>
                <option value="EXPULSION">Expulsion</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Effective Leaving Date</label>
              <input
                type="date"
                value={effectiveLeavingDate}
                onChange={(e) => setEffectiveLeavingDate(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">Reason for Leaving</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              placeholder="Parent transfer / relocation"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex flex-wrap gap-6 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={libraryNoc} onChange={(e) => setLibraryNoc(e.target.checked)} />
              Library NOC Confirmed
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={transportNoc} onChange={(e) => setTransportNoc(e.target.checked)} />
              Transport NOC Confirmed
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={hostelNoc} onChange={(e) => setHostelNoc(e.target.checked)} />
              Hostel NOC Confirmed
            </label>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {busy ? "Submitting..." : "Initiate Exit Request"}
          </button>
        </form>
      )}

      {openRequest && (
        <div className="space-y-4 rounded-xl border border-blue-200 bg-blue-50/40 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              Active Exit Request ({openRequest.status})
            </h2>
            <span className="text-xs font-medium text-slate-600">
              Leaving Date: {openRequest.effectiveLeavingDate}
            </span>
          </div>
          <p className="text-sm text-slate-700">
            Type: <strong>{openRequest.exitType}</strong> | Reason: {openRequest.reason}
          </p>
          <p className="text-sm text-slate-700">
            Outstanding Fees: ₹{(Number(openRequest.outstandingFeesPaise) / 100).toFixed(2)}
            {openRequest.feeCapApplied ? " (Capped under RTE Act Sec 5)" : ""}
          </p>

          {openRequest.status === "DRAFT" && (
            <div className="pt-2">
              {openRequest.preparedById === currentUserId ? (
                <p className="text-sm font-medium text-amber-800">
                  Maker-checker rule: A different staff member or Principal must verify this exit request.
                </p>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleCheck(openRequest.id)}
                  className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
                >
                  Verify Clearance &amp; Apply Dues Policy (Checker)
                </button>
              )}
            </div>
          )}

          {openRequest.status === "FEES_CHECKED" && (
            <div className="space-y-3 border-t border-blue-200 pt-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Step 3: Issue 23-Field Transfer Certificate (Principal Only)
              </h3>
              {!isPrincipal ? (
                <p className="text-sm text-amber-800">
                  Awaiting Principal sign-off to issue Transfer Certificate.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Conduct Grade</label>
                      <select
                        value={conductGrade}
                        onChange={(e) => setConductGrade(e.target.value as any)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      >
                        <option value="A">A (Excellent)</option>
                        <option value="B">B (Good)</option>
                        <option value="C">C (Satisfactory)</option>
                        <option value="D">D (Needs Improvement)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Promotion Status</label>
                      <select
                        value={promotionStatus}
                        onChange={(e) => setPromotionStatus(e.target.value as any)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      >
                        <option value="PROMOTED">Promoted</option>
                        <option value="DETAINED">Detained</option>
                        <option value="COMPLETING">Completing Course</option>
                      </select>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Optional TC remarks"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleIssueTc(openRequest.id)}
                    className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {busy ? "Issuing..." : "Issue Official Transfer Certificate"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {workspace.certificates.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">
            Issued Transfer Certificates
          </h2>
          <div className="space-y-3">
            {workspace.certificates.map((tc) => (
              <div
                key={tc.id}
                className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    {tc.tcNumber}
                    {tc.isDuplicate ? " (DUPLICATE)" : ""}
                    {tc.isRevoked ? " [REVOKED]" : ""}
                  </p>
                  <p className="text-xs text-slate-600">
                    Issued: {tc.issueDate} | Class: {tc.classAtLeaving} | Hash: {tc.verificationHash.slice(0, 12)}…
                  </p>
                  {workspace.schoolSlug && (
                    <Link
                      href={`/verify-tc/${workspace.schoolSlug}?h=${tc.verificationHash}`}
                      target="_blank"
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      Open Public Verification Link
                    </Link>
                  )}
                </div>
                {isPrincipal && !tc.isRevoked && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDuplicate(tc.id)}
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Issue Duplicate
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRevoke(tc.id)}
                      className="rounded-md border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      Revoke
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
