"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  createPreRolloverSnapshotAction,
  downloadUdiseProgressionXlsxAction,
  executeRolloverFromConsoleAction,
  runRolloverDryRunAction,
} from "./actions";

interface Props {
  userRole: string;
  activeYearId: string | null;
  runs: Array<{
    id: string;
    fromYearId: string;
    toYearId: string | null;
    status: string;
    config?: Record<string, unknown> | null;
    dryRunDiff: Record<string, unknown> | null;
  }>;
  initialReadyCheck: {
    openDuesAmount: string;
    openInvoicesCount: number;
    unfinishedTermsCount: number;
    unlockedExamsCount: number;
    activeLibraryIssuesCount: number;
    activeBusPassesCount: number;
    missingPenCount: number;
    demographicMismatchCount: number;
    turning18ApaarHandoffCount: number;
  } | null;
}

export default function RolloverClient({
  userRole,
  activeYearId,
  runs,
  initialReadyCheck,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [toYearLabel, setToYearLabel] = useState("2027-28");
  const [startDate, setStartDate] = useState("2027-04-01");
  const [endDate, setEndDate] = useState("2028-03-31");
  const [feeUpliftPercent, setFeeUpliftPercent] = useState(5);
  const [message, setMessage] = useState<string | null>(null);

  const canExecute = userRole === "PRINCIPAL" || userRole === "SUPER_ADMIN";
  const latestRun = runs[0] || null;

  function handleDryRun(e: React.FormEvent) {
    e.preventDefault();
    if (!activeYearId) return;
    setMessage(null);
    startTransition(async () => {
      try {
        await runRolloverDryRunAction(activeYearId, {
          toYearLabel,
          startDate,
          endDate,
          feeUpliftPercent,
        });
        setMessage("Savepoint Dry-Run complete. Ready for Principal approval.");
        router.refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Dry-run failed.");
      }
    });
  }

  function handleExecute(runId: string) {
    setMessage(null);
    startTransition(async () => {
      try {
        const res = await executeRolloverFromConsoleAction(runId);
        setMessage(
          `Academic year active: ${res.promotedCount} students promoted, ${res.graduatedCount} graduated, ${res.newInvoicesCount} invoices generated.`,
        );
        router.refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Execution failed.");
      }
    });
  }

  function handleDownloadUdise(runId: string) {
    startTransition(async () => {
      const b64 = await downloadUdiseProgressionXlsxAction(runId);
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const blob = new Blob([arr], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "udise_progression.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Roll over the academic year
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Checkpointed readiness audit, savepoint dry-run simulation, Principal approval, student promotion, and UDISE+ Progression export.
        </p>
      </div>

      {message && <div className="rounded-lg border bg-card p-3 text-sm">{message}</div>}

      {initialReadyCheck && (
        <div className="rounded-xl border bg-card p-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <div>Open Dues: ₹{initialReadyCheck.openDuesAmount}</div>
          <div>Open Terms: {initialReadyCheck.unfinishedTermsCount}</div>
          <div>Unlocked Exams: {initialReadyCheck.unlockedExamsCount}</div>
          <div>Missing 11-digit PEN: {initialReadyCheck.missingPenCount}</div>
          <div>Library Issues: {initialReadyCheck.activeLibraryIssuesCount}</div>
          <div>Active Bus Passes: {initialReadyCheck.activeBusPassesCount}</div>
          <div>Demographic Mismatches: {initialReadyCheck.demographicMismatchCount}</div>
          <div>18+ APAAR Handoff: {initialReadyCheck.turning18ApaarHandoffCount}</div>
        </div>
      )}

      <form
        onSubmit={handleDryRun}
        className="rounded-xl border bg-card p-4 grid grid-cols-1 md:grid-cols-4 gap-3"
      >
        <input
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={toYearLabel}
          onChange={(e) => setToYearLabel(e.target.value)}
          placeholder="YYYY-YY (2027-28)"
          required
        />
        <input
          type="date"
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
        />
        <input
          type="date"
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
        />
        <input
          type="number"
          step="0.5"
          min={0}
          max={100}
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={feeUpliftPercent}
          onChange={(e) => setFeeUpliftPercent(Number(e.target.value))}
          placeholder="Fee Uplift %"
        />
        <button
          type="submit"
          disabled={isPending || !activeYearId}
          className="rounded-md bg-indigo-600 text-white px-4 py-2 text-sm font-medium md:col-span-4"
        >
          {isPending ? "Running Dry-Run..." : "Run Savepoint Dry-Run"}
        </button>
      </form>

      {latestRun && (
        <div className="rounded-xl border bg-card p-4 space-y-3 text-sm">
          <div className="flex items-center justify-between">
            <span className="font-semibold">
              Latest Run Status: {latestRun.status}
              {latestRun.config && (latestRun.config as any).snapshotChecksum
                ? ` · Snapshot complete (checksum ${(latestRun.config as any).snapshotChecksum.slice(0, 10)}…)`
                : " · Snapshot complete (checksum): Pending"}
            </span>
            <div className="flex gap-2">
              {latestRun.status !== "COMPLETED" && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    setMessage(null);
                    startTransition(async () => {
                      try {
                        const s = await createPreRolloverSnapshotAction(latestRun.id);
                        setMessage(`Pre-rollover snapshot ready (${s.checksumSha256.slice(0, 12)}…)`);
                        router.refresh();
                      } catch (err) {
                        setMessage(err instanceof Error ? err.message : "Snapshot failed.");
                      }
                    });
                  }}
                  className="rounded-md border px-3 py-1.5 text-xs font-medium"
                >
                  Create Pre-Rollover Archive Snapshot
                </button>
              )}
              {canExecute && latestRun.status !== "COMPLETED" && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleExecute(latestRun.id)}
                  className="rounded-md bg-emerald-600 text-white px-3 py-1.5 text-xs font-medium"
                >
                  Commit Promotion &amp; Switch Year
                </button>
              )}
              {latestRun.status === "COMPLETED" && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleDownloadUdise(latestRun.id)}
                  className="rounded-md border px-3 py-1.5 text-xs font-medium"
                >
                  Download UDISE+ Progression XLSX
                </button>
              )}
            </div>
          </div>
          {latestRun.dryRunDiff && (
            <pre className="text-xs bg-muted rounded p-3 overflow-x-auto">
              {JSON.stringify(latestRun.dryRunDiff, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
