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
  markUdiseDropboxReleasedAction,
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
    apaarId?: string | null;
  };
  schoolUdiseCode?: string | null;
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
    udiseDropboxReleased?: boolean;
    udiseDropboxReleasedAt?: string | Date | null;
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
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href={`/students/${workspace.student.id}`}
            className="text-sm font-medium text-[#007AFF] dark:text-[#0A84FF] hover:underline"
          >
            &larr; Back to Student 360
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground">
            Student Exit &amp; Transfer Certificate — {workspace.student.name}
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Admission No: {workspace.student.admissionNumber}
            {workspace.student.penNumber ? ` | PEN: ${workspace.student.penNumber}` : " | PEN: Not Recorded"}
            {workspace.student.apaarId ? ` | APAAR: ${workspace.student.apaarId}` : ""}
            {workspace.schoolUdiseCode ? ` | School UDISE: ${workspace.schoolUdiseCode}` : ""}
            {workspace.scholarRegisterSerial ? ` | Scholar Reg #${workspace.scholarRegisterSerial}` : ""}
          </p>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-xs font-semibold border ${
            workspace.student.isActive
              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
              : "bg-muted text-muted-foreground border-border/60"
          }`}
        >
          {workspace.student.isActive ? "ACTIVE" : `EXITED (${workspace.student.leavingDate || ""})`}
        </span>
      </div>

      {message && (
        <div
          className={`rounded-xl border p-3.5 text-sm font-medium ${
            message.type === "ok"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="rounded-2xl border border-border/50 bg-card p-5 shadow-xs">
        <h2 className="text-base font-semibold text-foreground">Department NOC &amp; Statutory Policy</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div className="rounded-xl bg-muted/40 border border-border/40 p-3">
            <p className="text-xs text-muted-foreground">Library Pending Books</p>
            <p className="font-semibold text-foreground mt-0.5">{workspace.noc.libraryPendingBooks}</p>
          </div>
          <div className="rounded-xl bg-muted/40 border border-border/40 p-3">
            <p className="text-xs text-muted-foreground">Active Bus Passes</p>
            <p className="font-semibold text-foreground mt-0.5">{workspace.noc.transportActivePasses}</p>
          </div>
          <div className="rounded-xl bg-muted/40 border border-border/40 p-3">
            <p className="text-xs text-muted-foreground">Active Hostel</p>
            <p className="font-semibold text-foreground mt-0.5">{workspace.noc.hostelActiveAllocations}</p>
          </div>
          <div className="rounded-xl bg-muted/40 border border-border/40 p-3">
            <p className="text-xs text-muted-foreground">TC Dues Policy</p>
            <p className="font-semibold text-foreground text-xs break-all mt-0.5">{workspace.tcDuesPolicy}</p>
          </div>
        </div>
      </div>

      {!openRequest && workspace.student.isActive && (
        <form onSubmit={handleInitiate} className="space-y-4 rounded-2xl border border-border/50 bg-card p-5 shadow-xs">
          <h2 className="text-base font-semibold text-foreground">Step 1: Initiate Exit Request (Maker)</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-foreground">Exit Type</label>
              <select
                value={exitType}
                onChange={(e) => setExitType(e.target.value as any)}
                className="mt-1.5 w-full rounded-xl border border-border/60 bg-background text-foreground px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
              >
                <option value="TRANSFER">Transfer (TC)</option>
                <option value="GRADUATION">Graduation / Pass-out</option>
                <option value="DROPOUT">Dropout</option>
                <option value="DECEASED">Deceased</option>
                <option value="EXPULSION">Expulsion</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground">Effective Leaving Date</label>
              <input
                type="date"
                value={effectiveLeavingDate}
                onChange={(e) => setEffectiveLeavingDate(e.target.value)}
                required
                className="mt-1.5 w-full rounded-xl border border-border/60 bg-background text-foreground px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground">Reason for Leaving</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              placeholder="Parent transfer / relocation"
              className="mt-1.5 w-full rounded-xl border border-border/60 bg-background text-foreground placeholder:text-muted-foreground px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
            />
          </div>

          <div className="flex flex-wrap gap-6 text-sm text-foreground pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={libraryNoc}
                onChange={(e) => setLibraryNoc(e.target.checked)}
                className="w-4 h-4 rounded accent-[#007AFF]"
              />
              <span>Library NOC Confirmed</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={transportNoc}
                onChange={(e) => setTransportNoc(e.target.checked)}
                className="w-4 h-4 rounded accent-[#007AFF]"
              />
              <span>Transport NOC Confirmed</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hostelNoc}
                onChange={(e) => setHostelNoc(e.target.checked)}
                className="w-4 h-4 rounded accent-[#007AFF]"
              />
              <span>Hostel NOC Confirmed</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50 transition shadow-xs"
          >
            {busy ? "Submitting..." : "Initiate Exit Request"}
          </button>
        </form>
      )}

      {openRequest && (
        <div className="space-y-4 rounded-2xl border border-[#007AFF]/30 bg-[#007AFF]/5 dark:bg-[#0A84FF]/10 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">
              Active Exit Request ({openRequest.status})
            </h2>
            <span className="text-xs font-medium text-muted-foreground">
              Leaving Date: {openRequest.effectiveLeavingDate}
            </span>
          </div>
          <p className="text-sm text-foreground/90">
            Type: <strong>{openRequest.exitType}</strong> | Reason: {openRequest.reason}
          </p>
          <p className="text-sm text-foreground/90">
            Outstanding Fees: ₹{(Number(openRequest.outstandingFeesPaise) / 100).toFixed(2)}
            {openRequest.feeCapApplied ? " (Capped under RTE Act Sec 5)" : ""}
          </p>

          {openRequest.status === "DRAFT" && (
            <div className="pt-2">
              {openRequest.preparedById === currentUserId ? (
                <p className="text-sm font-medium text-amber-600 dark:text-amber-400">
                  Maker-checker rule: A different staff member or Principal must verify this exit request.
                </p>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleCheck(openRequest.id)}
                  className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 transition"
                >
                  Verify Clearance &amp; Apply Dues Policy (Checker)
                </button>
              )}
            </div>
          )}

          {openRequest.status === "FEES_CHECKED" && (
            <div className="space-y-3 border-t border-border/40 pt-3">
              <h3 className="text-sm font-semibold text-foreground">
                Step 3: Issue 23-Field Transfer Certificate (Principal Only)
              </h3>
              {!isPrincipal ? (
                <p className="text-sm text-amber-600 dark:text-amber-400">
                  Awaiting Principal sign-off to issue Transfer Certificate.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-foreground">Conduct Grade</label>
                      <select
                        value={conductGrade}
                        onChange={(e) => setConductGrade(e.target.value as any)}
                        className="mt-1 w-full rounded-xl border border-border/60 bg-background text-foreground px-3 py-2 text-sm"
                      >
                        <option value="A">A (Excellent)</option>
                        <option value="B">B (Good)</option>
                        <option value="C">C (Satisfactory)</option>
                        <option value="D">D (Needs Improvement)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-foreground">Promotion Status</label>
                      <select
                        value={promotionStatus}
                        onChange={(e) => setPromotionStatus(e.target.value as any)}
                        className="mt-1 w-full rounded-xl border border-border/60 bg-background text-foreground px-3 py-2 text-sm"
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
                    className="w-full rounded-xl border border-border/60 bg-background text-foreground placeholder:text-muted-foreground px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleIssueTc(openRequest.id)}
                    className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition"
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
        <div className="rounded-2xl border border-border/50 bg-card p-5 shadow-xs">
          <h2 className="text-base font-semibold text-foreground mb-3">
            Issued Transfer Certificates
          </h2>
          <div className="space-y-3">
            {workspace.certificates.map((tc) => (
              <div
                key={tc.id}
                className="flex flex-col gap-2 rounded-xl border border-border/40 bg-muted/25 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-bold text-foreground">
                      {tc.tcNumber}
                      {tc.isDuplicate ? " (DUPLICATE)" : ""}
                      {tc.isRevoked ? " [REVOKED]" : ""}
                    </p>
                    {!tc.isRevoked && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold border ${
                          tc.udiseDropboxReleased
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                            : "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30"
                        }`}
                      >
                        {tc.udiseDropboxReleased
                          ? "Released in UDISE+ Dropbox"
                          : "Unreleased in UDISE+ Dropbox"}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Issued: {tc.issueDate} | Class: {tc.classAtLeaving} | Hash: {tc.verificationHash.slice(0, 12)}…
                  </p>
                  {isPrincipal && !tc.isRevoked && (
                    <label className="mt-2 inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={Boolean(tc.udiseDropboxReleased)}
                        onChange={async (e) => {
                          const checked = e.target.checked;
                          setBusy(true);
                          const res = await markUdiseDropboxReleasedAction(tc.id, checked);
                          setBusy(false);
                          if (!res.success) {
                            setMessage({ type: "err", text: res.error });
                            return;
                          }
                          setMessage({
                            type: "ok",
                            text: checked
                              ? "Marked as 'Left School with TC' in UDISE+ Dropbox."
                              : "Marked as unreleased in UDISE+ Dropbox.",
                          });
                          router.refresh();
                        }}
                        className="w-4 h-4 rounded accent-[#007AFF]"
                      />
                      <span>Marked as &ldquo;Left School with TC&rdquo; in UDISE+ Dropbox</span>
                    </label>
                  )}
                  <div className="mt-1">
                    {workspace.schoolSlug && (
                      <Link
                        href={`/verify-tc/${workspace.schoolSlug}?h=${tc.verificationHash}`}
                        target="_blank"
                        className="text-xs font-medium text-[#007AFF] dark:text-[#0A84FF] hover:underline"
                      >
                        Open Public Verification Link
                      </Link>
                    )}
                  </div>
                </div>
                {isPrincipal && !tc.isRevoked && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDuplicate(tc.id)}
                      className="rounded-lg border border-border/60 bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition"
                    >
                      Issue Duplicate
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRevoke(tc.id)}
                      className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 transition"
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
