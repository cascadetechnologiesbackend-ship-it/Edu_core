"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  approveFullExportAction,
  cancelExportJobAction,
  estimateExportAction,
  requestAndStartExportAction,
  retryResumeExportAction,
} from "./actions";

interface ExportJobProgress {
  completedTables: number;
  totalTables: number;
  percentage: number;
  exportedRows: number;
  stageLabel: string;
}

interface ExportJobRow {
  id: string;
  mode: string;
  purpose: string;
  scopeYears: unknown;
  status: string;
  attemptCount: number;
  currentModule: string | null;
  errorMessage?: string | null;
  estimateJson: Record<string, number> | null;
  verificationReport: {
    verifiedAt: string;
    totalDiscrepancies: number;
    discrepancies: Array<{
      module: string;
      table: string;
      expectedDbCount: number;
      exportedCount: number;
      delta: number;
    }>;
  } | null;
  checksumSha256: string | null;
  fileSizeBytes: number | null;
  expiresAt: string;
  createdAt: string;
  progress: ExportJobProgress;
}

interface AcademicYearOption {
  id: string;
  label: string;
  isActive: boolean;
}

const ACTIVE_JOB_STATUSES = new Set(["QUEUED", "RUNNING", "VERIFYING"]);

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

function getStatusBadgeStyle(status: string): string {
  switch (status) {
    case "COMPLETED":
      return "bg-emerald-500/15 text-emerald-500 border-emerald-500/30";
    case "PARTIAL":
      return "bg-amber-500/15 text-amber-500 border-amber-500/30";
    case "RUNNING":
    case "VERIFYING":
      return "bg-indigo-500/15 text-indigo-400 border-indigo-500/30";
    case "QUEUED":
    case "PENDING_APPROVAL":
      return "bg-amber-500/15 text-amber-400 border-amber-500/30";
    case "FAILED":
      return "bg-rose-500/15 text-rose-400 border-rose-500/30";
    default:
      return "bg-muted text-muted-foreground border-border";
  }
}

export default function DataExportClient({
  userRole,
  academicYears,
  initialJobs,
}: {
  userRole: string;
  academicYears: AcademicYearOption[];
  initialJobs: ExportJobRow[];
}) {
  const router = useRouter();
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const [isPending, startTransition] = useTransition();
  const [jobs, setJobs] = useState<ExportJobRow[]>(initialJobs);
  const [scopeAll, setScopeAll] = useState(true);
  const [selectedYearIds, setSelectedYearIds] = useState<string[]>([]);
  const [mode, setMode] = useState<"SAFE" | "FULL">("SAFE");
  const [purpose, setPurpose] = useState("data portability under DPDP Act 2023");
  const [estimate, setEstimate] = useState<Record<string, number> | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "info" | "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    setJobs(initialJobs);
  }, [initialJobs]);

  const hasActiveJob = jobs.some((j) => ACTIVE_JOB_STATUSES.has(j.status));

  useEffect(() => {
    if (!hasActiveJob) return;

    let cancelled = false;
    async function pollStatus() {
      try {
        const res = await fetch(`${basePath}/api/settings/export-archive`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as { jobs?: ExportJobRow[] };
        if (!cancelled && Array.isArray(data.jobs)) {
          setJobs(data.jobs);
        }
      } catch {
        // Silent retry on next poll tick
      }
    }

    const timer = setInterval(pollStatus, 1200);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasActiveJob, basePath]);

  const isPrincipalOrSuper =
    userRole === "PRINCIPAL" || userRole === "SUPER_ADMIN";

  const activeScope: "ALL" | string[] = scopeAll
    ? "ALL"
    : selectedYearIds.length > 0
      ? selectedYearIds
      : "ALL";

  const pendingApprovals = jobs.filter((j) => j.status === "PENDING_APPROVAL");

  async function refreshJobsNow() {
    try {
      const res = await fetch(`${basePath}/api/settings/export-archive`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as { jobs?: ExportJobRow[] };
        if (Array.isArray(data.jobs)) setJobs(data.jobs);
      }
    } catch {
      router.refresh();
    }
  }

  function handleEstimate() {
    setFeedback(null);
    startTransition(async () => {
      try {
        const res = await estimateExportAction(activeScope);
        setEstimate(res);
      } catch (err) {
        setFeedback({
          type: "error",
          text: err instanceof Error ? err.message : "Estimate failed.",
        });
      }
    });
  }

  function handleRequestExport(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      try {
        const res = await requestAndStartExportAction({
          mode,
          purpose,
          scopeYears: activeScope,
        });
        if (!res.success) {
          setFeedback({
            type: "error",
            text: `An export job is already active (${res.activeJobId.slice(0, 8)}). Wait for completion or cancel it below.`,
          });
          await refreshJobsNow();
          return;
        }
        setFeedback({
          type: "success",
          text:
            res.job.status === "PENDING_APPROVAL"
              ? "FULL export requested. Waiting for Principal DPDP approval below."
              : "Archive export started. Live progress is tracked below.",
        });
        await refreshJobsNow();
        router.refresh();
      } catch (err) {
        setFeedback({
          type: "error",
          text: err instanceof Error ? err.message : "Export request failed.",
        });
      }
    });
  }

  function handleApprove(jobId: string) {
    setFeedback(null);
    startTransition(async () => {
      try {
        await approveFullExportAction(jobId);
        setFeedback({
          type: "success",
          text: "FULL PII export approved and started. Live progress is tracked below.",
        });
        await refreshJobsNow();
        router.refresh();
      } catch (err) {
        setFeedback({
          type: "error",
          text: err instanceof Error ? err.message : "Approval failed.",
        });
      }
    });
  }

  function handleRetry(jobId: string) {
    setFeedback(null);
    startTransition(async () => {
      try {
        await retryResumeExportAction(jobId);
        setFeedback({
          type: "info",
          text: "Archive rebuild started. Tracking live progress below.",
        });
        await refreshJobsNow();
        router.refresh();
      } catch (err) {
        setFeedback({
          type: "error",
          text: err instanceof Error ? err.message : "Failed to restart export.",
        });
      }
    });
  }

  function handleCancel(jobId: string) {
    setFeedback(null);
    startTransition(async () => {
      try {
        await cancelExportJobAction(jobId);
        setFeedback({
          type: "info",
          text: "Export job cancelled.",
        });
        await refreshJobsNow();
        router.refresh();
      } catch (err) {
        setFeedback({
          type: "error",
          text: err instanceof Error ? err.message : "Failed to cancel export job.",
        });
      }
    });
  }

  async function handleDownload(job: ExportJobRow) {
    setFeedback(null);
    setDownloadingId(job.id);
    const downloadEndpoint = `${basePath}/api/settings/export-archive/${job.id}/download`;
    const fileName = `schoolmitra-export-${job.mode.toLowerCase()}-${job.id.slice(0, 8)}.zip`;

    try {
      const checkRes = await fetch(downloadEndpoint, {
        method: "HEAD",
        cache: "no-store",
      });
      if (!checkRes.ok) {
        const errRes = await fetch(`${downloadEndpoint}?format=json`, {
          cache: "no-store",
        }).catch(() => null);
        const errJson = errRes ? await errRes.json().catch(() => null) : null;
        throw new Error(
          errJson?.error || `Download unavailable (HTTP ${checkRes.status}).`,
        );
      }

      const link = document.createElement("a");
      link.href = downloadEndpoint;
      link.download = fileName;
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();

      setFeedback({
        type: "success",
        text: `Downloading ${fileName}. Archive access audit-logged.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Archive download failed.",
      });
    } finally {
      setDownloadingId(null);
    }
  }

  const totalEstimatedRows = estimate
    ? Object.values(estimate).reduce((a, b) => a + b, 0)
    : 0;

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Full School Data Export
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Export a complete, integrity-verified ZIP64 archive (CSV tables, JSON sidecars, schema dictionary, and SHA-256 checksums) for statutory archival or institutional portability.
        </p>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border p-3 text-sm ${
            feedback.type === "error"
              ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
              : feedback.type === "success"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : "border-border bg-card text-foreground"
          }`}
        >
          {feedback.text}
        </div>
      )}

      <form
        onSubmit={handleRequestExport}
        className="rounded-xl border bg-card p-5 space-y-4"
      >
        <div className="space-y-2">
          <label className="text-sm font-semibold">1. Academic Year Scope</label>
          <div className="flex flex-wrap gap-3 text-xs">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={scopeAll}
                onChange={(e) => setScopeAll(e.target.checked)}
              />
              All Academic Years + Global Tables (Recommended)
            </label>
            {!scopeAll &&
              academicYears.map((ay) => (
                <label key={ay.id} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={selectedYearIds.includes(ay.id)}
                    onChange={(e) =>
                      setSelectedYearIds((prev) =>
                        e.target.checked
                          ? [...prev, ay.id]
                          : prev.filter((id) => id !== ay.id),
                      )
                    }
                  />
                  {ay.label}
                </label>
              ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-sm font-semibold">2. DPDP Privacy Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as "SAFE" | "FULL")}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            >
              <option value="SAFE">
                SAFE Mode (Default — Masked PII, Instant Queue)
              </option>
              <option value="FULL">
                FULL Mode (Decrypted PII — Requires Principal Approval)
              </option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-semibold">
              3. DPDP Purpose Note
            </label>
            <input
              type="text"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              required={mode === "FULL"}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-3 pt-1">
          <button
            type="button"
            disabled={isPending}
            onClick={handleEstimate}
            className="rounded-md border px-4 py-2 text-sm font-medium hover:bg-muted/40 transition"
          >
            {isPending ? "Estimating..." : "Estimate Row Counts"}
          </button>
          <button
            type="submit"
            disabled={isPending || hasActiveJob}
            className="rounded-md bg-indigo-600 text-white px-4 py-2 text-sm font-medium hover:bg-indigo-500 disabled:opacity-50 transition"
          >
            {hasActiveJob
              ? "Export Currently Running..."
              : mode === "FULL"
                ? "Request FULL Archive (Principal Approval)"
                : "Start SAFE Archive Export"}
          </button>
        </div>

        {estimate && (
          <div className="rounded-lg bg-muted/40 border p-3 text-xs space-y-2">
            <div className="font-semibold">
              Estimated Export Volume: {totalEstimatedRows.toLocaleString()} total rows across{" "}
              {Object.keys(estimate).length} tables
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 max-h-40 overflow-y-auto">
              {Object.entries(estimate).map(([tbl, cnt]) => (
                <div key={tbl} className="truncate">
                  {tbl}: <span className="font-mono">{cnt}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </form>

      {isPrincipalOrSuper && pendingApprovals.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-card p-5 space-y-3">
          <h2 className="text-base font-semibold">
            Pending FULL PII Export Approvals (Principal / Super Admin)
          </h2>
          {pendingApprovals.map((job) => (
            <div
              key={job.id}
              className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-lg border p-3 text-xs"
            >
              <div className="space-y-1">
                <div className="font-semibold">
                  Job {job.id.slice(0, 8)} · Purpose: {job.purpose}
                </div>
                <div className="text-muted-foreground">
                  Scope: {JSON.stringify(job.scopeYears)} · Estimated rows:{" "}
                  {job.estimateJson
                    ? Object.values(job.estimateJson).reduce((a, b) => a + b, 0).toLocaleString()
                    : "N/A"}
                </div>
              </div>
              <button
                type="button"
                disabled={isPending}
                onClick={() => handleApprove(job.id)}
                className="rounded-md bg-emerald-600 text-white px-3 py-1.5 font-medium shrink-0 hover:bg-emerald-500 transition"
              >
                Approve &amp; Queue Export
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border bg-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Export Jobs &amp; Checksums</h2>
          {hasActiveJob && (
            <span className="text-xs text-indigo-400 animate-pulse font-medium">
              Live progress updating...
            </span>
          )}
        </div>
        {jobs.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No export jobs created yet.
          </p>
        ) : (
          <div className="space-y-3">
            {jobs.map((job) => {
              const daysLeft = Math.max(
                0,
                Math.ceil(
                  (new Date(job.expiresAt).getTime() - Date.now()) /
                    (1000 * 60 * 60 * 24),
                ),
              );
              const isJobActive = ACTIVE_JOB_STATUSES.has(job.status);
              const pct = job.progress?.percentage ?? 0;

              return (
                <div
                  key={job.id}
                  className="rounded-lg border p-3.5 text-xs space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold">{job.mode}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${getStatusBadgeStyle(job.status)}`}
                      >
                        {job.status}
                      </span>
                      <span className="text-muted-foreground font-mono">
                        v{job.attemptCount || 1} · {job.id.slice(0, 8)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {(isJobActive || job.status === "PENDING_APPROVAL") && (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleCancel(job.id)}
                          className="rounded border border-rose-500/40 text-rose-400 px-2.5 py-1 font-medium hover:bg-rose-500/10 transition"
                        >
                          Cancel
                        </button>
                      )}
                      {(job.status === "FAILED" || job.status === "PARTIAL") && (
                        <button
                          type="button"
                          disabled={isPending || hasActiveJob}
                          onClick={() => handleRetry(job.id)}
                          className="rounded border px-2.5 py-1 font-medium hover:bg-muted/40 disabled:opacity-50 transition"
                        >
                          Retry / Rebuild Archive
                        </button>
                      )}
                      {(job.status === "COMPLETED" ||
                        job.status === "PARTIAL") && (
                        <button
                          type="button"
                          disabled={downloadingId === job.id}
                          onClick={() => handleDownload(job)}
                          className="rounded bg-indigo-600 text-white px-3 py-1 font-medium hover:bg-indigo-500 disabled:opacity-50 transition"
                        >
                          {downloadingId === job.id ? "Preparing ZIP..." : "Download ZIP"}
                        </button>
                      )}
                    </div>
                  </div>

                  {isJobActive && (
                    <div className="space-y-1.5 pt-0.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-foreground/90 font-medium capitalize">
                          {job.progress.stageLabel}
                        </span>
                        <span className="font-mono text-muted-foreground">
                          {pct}% · {job.progress.completedTables}/{job.progress.totalTables} tables ·{" "}
                          {job.progress.exportedRows.toLocaleString()} rows
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={pct}
                        className="w-full h-2 rounded-full bg-muted overflow-hidden"
                      >
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            job.status === "VERIFYING"
                              ? "bg-emerald-500"
                              : job.status === "QUEUED"
                                ? "bg-amber-500"
                                : "bg-indigo-500"
                          }`}
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {job.status === "FAILED" && job.errorMessage && (
                    <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-rose-300 text-[11px]">
                      {job.errorMessage}
                    </div>
                  )}

                  <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
                    <span>
                      Checksum:{" "}
                      <span className="font-mono">
                        {job.checksumSha256
                          ? `${job.checksumSha256.slice(0, 16)}…`
                          : "Pending"}
                      </span>
                    </span>
                    {job.fileSizeBytes ? (
                      <span>Archive Size: {formatBytes(job.fileSizeBytes)}</span>
                    ) : null}
                    {job.progress?.exportedRows > 0 && !isJobActive && (
                      <span>
                        Rows Exported: {job.progress.exportedRows.toLocaleString()}
                      </span>
                    )}
                    <span>
                      Retention:{" "}
                      {job.status === "EXPIRED"
                        ? "Expired & Purged"
                        : `${daysLeft}d remaining`}
                    </span>
                    {job.verificationReport && (
                      <span>
                        Verify Count Delta:{" "}
                        {job.verificationReport.totalDiscrepancies} discrepancy
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
