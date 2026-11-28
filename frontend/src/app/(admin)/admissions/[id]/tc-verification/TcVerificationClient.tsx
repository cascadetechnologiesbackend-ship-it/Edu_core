"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Printer,
  Copy,
  FileText,
  RotateCcw,
  Loader2,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import type {
  PreviousTcVerificationMethodValue,
  SdmsDropboxStatusValue,
} from "@schoolmitra/validators";
import { SDMS_DROPBOX_STATUSES } from "@schoolmitra/validators";
import { verifyTransferCertificateAction } from "./actions";

export interface TcVerificationDoc {
  id: string;
  documentType: string;
  originalFileName: string;
  mimeType: string;
  isVerified: boolean;
  signedUrl: string | null;
}

export interface TcVerificationClientProps {
  application: {
    id: string;
    applicationNumber: string;
    status: string;
    enrolledStudentId: string | null;
    studentName: string;
    gradeAppliedFor: string;
    joiningDate: string | null;
    lastClassCompleted: string | null;
    previousSchoolName: string | null;
    previousSchoolUdiseCode: string | null;
    previousSchoolBoard: string | null;
    previousSchoolTcNumber: string | null;
    previousTcPortalUrl: string | null;
    previousTcVerificationMethod: string;
    previousSchoolWorkingDays: number;
    previousSchoolDaysPresent: number;
    previousMarksPercentage: string | null;
    pendingDuesAtPreviousSchool: string | null;
    tcVerifiedAt: string | null;
    sdmsDropboxStatus: string;
    knownPenNumber: string | null;
    knownApaarId: string | null;
  };
  documents: TcVerificationDoc[];
  releaseNoticeTemplate: string;
  viewerRole: string;
}

function isSafeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export function TcVerificationClient({
  application,
  documents,
  releaseNoticeTemplate,
  viewerRole,
}: TcVerificationClientProps) {
  const router = useRouter();
  const canManualOverride =
    viewerRole === "PRINCIPAL" || viewerRole === "SUPER_ADMIN";
  const isAlreadyEnrolled =
    application.status === "ENROLLED" || Boolean(application.enrolledStudentId);

  const initialMethod: PreviousTcVerificationMethodValue =
    application.previousTcVerificationMethod !== "UNVERIFIED"
      ? (application.previousTcVerificationMethod as PreviousTcVerificationMethodValue)
      : "SCHOOL_WEBSITE_PORTAL";

  const [method, setMethod] =
    useState<PreviousTcVerificationMethodValue>(initialMethod);
  const [portalUrl, setPortalUrl] = useState(
    application.previousTcPortalUrl || "",
  );
  const [dropboxStatus, setDropboxStatus] = useState<SdmsDropboxStatusValue>(
    application.sdmsDropboxStatus as SdmsDropboxStatusValue,
  );
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentVerifiedAt, setCurrentVerifiedAt] = useState<string | null>(
    application.tcVerifiedAt,
  );
  const [currentMethod, setCurrentMethod] = useState<string>(
    application.previousTcVerificationMethod,
  );
  const [currentDropbox, setCurrentDropbox] = useState<string>(
    application.sdmsDropboxStatus,
  );

  const isVerified = currentMethod !== "UNVERIFIED" && Boolean(currentVerifiedAt);
  const safeExternalUrl = isSafeHttpUrl(portalUrl);
  const tcDoc =
    documents.find((d) => d.documentType === "PREVIOUS_TC") || documents[0];

  async function handleVerify() {
    setErrorMsg(null);
    setSaving(true);
    try {
      const res = await verifyTransferCertificateAction({
        applicationId: application.id,
        action: "VERIFY",
        previousTcVerificationMethod: method,
        previousTcPortalUrl: portalUrl.trim() || null,
        sdmsDropboxStatus: dropboxStatus,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      if (!res.success) {
        setErrorMsg(res.error);
        return;
      }
      setCurrentVerifiedAt(res.tcVerifiedAt);
      setCurrentMethod(res.previousTcVerificationMethod);
      setCurrentDropbox(res.sdmsDropboxStatus);
      toast.success("Transfer Certificate verified and saved.");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateDropboxOnly() {
    setErrorMsg(null);
    setSaving(true);
    try {
      const res = await verifyTransferCertificateAction({
        applicationId: application.id,
        action: "UPDATE_DROPBOX",
        sdmsDropboxStatus: dropboxStatus,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      if (!res.success) {
        setErrorMsg(res.error);
        return;
      }
      setCurrentDropbox(res.sdmsDropboxStatus);
      toast.success("UDISE+ SDMS Dropbox status updated.");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleRequestCorrection() {
    setErrorMsg(null);
    if (reason.trim().length < 5) {
      setErrorMsg(
        "Enter an audit reason (at least 5 characters) to request TC correction or reversal.",
      );
      return;
    }
    setSaving(true);
    try {
      const res = await verifyTransferCertificateAction({
        applicationId: application.id,
        action: "REQUEST_CORRECTION",
        reason: reason.trim(),
      });
      if (!res.success) {
        setErrorMsg(res.error);
        return;
      }
      setCurrentVerifiedAt(null);
      setCurrentMethod("UNVERIFIED");
      toast.success("TC marked UNVERIFIED for correction.");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleCopyNotice() {
    try {
      await navigator.clipboard.writeText(releaseNoticeTemplate);
      toast.success("SDMS release notice copied to clipboard.");
    } catch {
      toast.error("Unable to copy notice text.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="font-mono text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25">
              {application.applicationNumber}
            </span>
            {isVerified ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                <CheckCircle2 className="w-3.5 h-3.5" />
                TC verified
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                Verification Required
              </span>
            )}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Verify transfer certificate
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {application.studentName} &bull; Joining{" "}
            <span className="font-mono">{application.joiningDate || "N/A"}</span>{" "}
            &bull; Target Grade {application.gradeAppliedFor.replace("_", " ")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/admissions/${application.id}`}
            prefetch={false}
            className="min-h-[40px] inline-flex items-center px-4 py-2 rounded-xl border border-border bg-card hover:bg-muted/60 text-xs font-semibold text-foreground"
          >
            Back to Application →
          </Link>
        </div>
      </div>

      {isVerified && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>
              Verified via <strong>{currentMethod}</strong>
              {currentVerifiedAt
                ? ` on ${new Date(currentVerifiedAt).toLocaleString()}`
                : ""}
              . SDMS Dropbox: <strong>{currentDropbox}</strong>.
            </span>
          </div>
          <Link
            href={`/admissions/${application.id}`}
            prefetch={false}
            className="text-xs font-semibold underline text-emerald-800 dark:text-emerald-200"
          >
            Proceed to Offer / Enrollment →
          </Link>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Uploaded TC & Report Card Viewer */}
        <div className="lg:col-span-6 space-y-4">
          <div className="bg-card rounded-2xl border border-border/50 p-5 space-y-3 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#007AFF]" />
                Uploaded Transfer Documents
              </h2>
              <span className="text-xs text-muted-foreground">
                {documents.length} file(s)
              </span>
            </div>

            {documents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                No scanned TC or Report Card uploaded yet. Use official portal /
                QR verification or Board countersigned check on the right.
              </div>
            ) : (
              <div className="space-y-4">
                {tcDoc?.signedUrl && (
                  <div className="rounded-xl border border-border/60 overflow-hidden bg-muted/20">
                    {tcDoc.mimeType.startsWith("image/") ? (
                      <img
                        src={tcDoc.signedUrl}
                        alt={tcDoc.originalFileName}
                        className="w-full max-h-[420px] object-contain"
                      />
                    ) : (
                      <iframe
                        src={tcDoc.signedUrl}
                        title={tcDoc.originalFileName}
                        className="w-full h-[420px] border-0"
                      />
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  {documents.map((doc) => {
                    const safeDocUrl = isSafeHttpUrl(doc.signedUrl) || (doc.signedUrl?.startsWith("/") ? doc.signedUrl : null);
                    return (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between rounded-xl border border-border/50 bg-muted/20 px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-foreground block">
                            {doc.documentType.replace(/_/g, " ")}
                          </span>
                          <span className="text-muted-foreground">
                            {doc.originalFileName}
                          </span>
                        </div>
                        {safeDocUrl ? (
                          <a
                            href={safeDocUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#007AFF] hover:underline"
                          >
                            Open
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        ) : (
                          <span className="text-muted-foreground">Unavailable</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* SDMS Dropbox Release Request Notice */}
          <div className="bg-card rounded-2xl border border-border/50 p-5 space-y-3 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-foreground">
                UDISE+ SDMS Release Request Note
              </h2>
              <div className="flex items-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={handleCopyNotice}
                  className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-border bg-card hover:bg-muted/60 text-xs font-semibold cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-border bg-card hover:bg-muted/60 text-xs font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
              </div>
            </div>
            <pre className="rounded-xl border border-border/60 bg-muted/20 p-3 text-xs font-mono whitespace-pre-wrap text-foreground">
              {releaseNoticeTemplate}
            </pre>
          </div>
        </div>

        {/* Right: Metadata Check, Verification Method, SDMS Dropbox & Reversal Guard */}
        <div className="lg:col-span-6 space-y-4">
          <div className="bg-card rounded-2xl border border-border/50 p-5 space-y-4 shadow-sm">
            <h2 className="text-base font-semibold text-foreground">
              Transfer Metadata & RTE Sec 5 Check
            </h2>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-muted-foreground block">
                  Previous School
                </span>
                <span className="font-semibold text-foreground">
                  {application.previousSchoolName || "N/A"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">
                  Previous School UDISE
                </span>
                <span className="font-mono text-foreground">
                  {application.previousSchoolUdiseCode || "Not provided"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">TC Number</span>
                <span className="font-mono font-semibold text-foreground">
                  {application.previousSchoolTcNumber || "N/A"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">Board</span>
                <span className="text-foreground">
                  {application.previousSchoolBoard || "N/A"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">UDISE+ PEN</span>
                <span className="font-mono text-foreground">
                  {application.knownPenNumber || "Missing"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">APAAR ID</span>
                <span className="font-mono text-foreground">
                  {application.knownApaarId || "Not recorded"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">
                  Prior Attendance
                </span>
                <span className="font-mono text-foreground">
                  {application.previousSchoolDaysPresent} /{" "}
                  {application.previousSchoolWorkingDays} days
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">
                  Pending Dues at Previous School
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-800 dark:text-sky-200 font-mono">
                  ₹{application.pendingDuesAtPreviousSchool || "0.00"} (RTE Sec
                  5: Non-blocking)
                </span>
              </div>
            </div>
          </div>

          <div className="bg-card rounded-2xl border border-border/50 p-5 space-y-4 shadow-sm">
            <h2 className="text-base font-semibold text-foreground">
              Verification & SDMS Dropbox Action
            </h2>

            <div>
              <label className="block text-xs font-medium text-foreground mb-1">
                TC Verification Method
              </label>
              <select
                value={method}
                onChange={(e) =>
                  setMethod(
                    e.target.value as PreviousTcVerificationMethodValue,
                  )
                }
                className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
              >
                <option value="SCHOOL_WEBSITE_PORTAL">
                  SCHOOL WEBSITE PORTAL (CBSE/ICSE Online Check)
                </option>
                <option value="QR_VERIFIED">QR CODE VERIFIED</option>
                <option value="BOARD_COUNTERSIGNED">
                  BOARD COUNTERSIGNED / OFFICIAL STAMP
                </option>
                {canManualOverride && (
                  <option value="MANUAL_OVERRIDE">
                    MANUAL OVERRIDE (Principal Authorization Required)
                  </option>
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-foreground mb-1">
                Official TC Portal / QR Verification URL
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={portalUrl}
                  onChange={(e) => setPortalUrl(e.target.value)}
                  placeholder="https://previous-school.edu.in/tc-verify/..."
                  className="flex-1 min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm font-mono"
                />
                {safeExternalUrl && (
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] inline-flex items-center gap-1 px-3 rounded-xl border border-border bg-muted/40 hover:bg-muted/70 text-xs font-semibold text-foreground"
                  >
                    Open
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-foreground mb-1">
                UDISE+ SDMS Dropbox Status
              </label>
              <select
                value={dropboxStatus}
                onChange={(e) =>
                  setDropboxStatus(e.target.value as SdmsDropboxStatusValue)
                }
                className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
              >
                {SDMS_DROPBOX_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-foreground mb-1">
                Audit Reason / Notes (Required for Manual Override & Correction
                Reversal)
              </label>
              <textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Document portal verification ref, Block MIS ticket number, or correction reason..."
                className="w-full rounded-xl border border-border bg-background p-3 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleVerify}
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                Verify TC & Save Dropbox
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={handleUpdateDropboxOnly}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-border bg-card hover:bg-muted/60 text-xs font-semibold cursor-pointer"
              >
                Update Dropbox Only
              </button>
            </div>

            <div className="border-t border-border/40 pt-4 space-y-2">
              {isAlreadyEnrolled ? (
                <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-amber-600 flex-shrink-0" />
                  TC correction reversal is locked because this student is
                  already ENROLLED.
                </p>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleRequestCorrection}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Request Correction / Revert Verification
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
