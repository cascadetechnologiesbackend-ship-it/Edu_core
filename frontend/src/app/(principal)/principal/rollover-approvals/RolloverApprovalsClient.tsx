"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  approveAndCommitRolloverAction,
  rollbackRolloverAction,
} from "./actions";

interface Props {
  runs: Array<{
    id: string;
    status: string;
    dryRunDiff: Record<string, unknown> | null;
  }>;
}

export default function RolloverApprovalsClient({ runs }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirmLabel, setConfirmLabel] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  function handleApprove(runId: string) {
    setMessage(null);
    startTransition(async () => {
      try {
        const res = await approveAndCommitRolloverAction(runId);
        setMessage(
          `Year transition approved & executed (${res.promotedCount} promoted, ${res.graduatedCount} graduated).`,
        );
        router.refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Approval failed.");
      }
    });
  }

  function handleRollback(runId: string) {
    setMessage(null);
    startTransition(async () => {
      try {
        const res = await rollbackRolloverAction(runId, confirmLabel);
        setMessage(`Rolled back ${res.rolledBackStudents} students safely.`);
        router.refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Rollback blocked.");
      }
    });
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Approve the year transition
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Review the savepoint dry-run diff, authorize promotions and year switch, or trigger a fail-closed rollback before live operations begin.
        </p>
      </div>

      {message && <div className="rounded-lg border bg-card p-3 text-sm">{message}</div>}

      <div className="space-y-4">
        {runs.map((r) => (
          <div key={r.id} className="rounded-xl border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-semibold">Run {r.id.slice(0, 8)} — {r.status}</span>
              {r.status !== "COMPLETED" && r.status !== "ROLLED_BACK" && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleApprove(r.id)}
                  className="rounded-md bg-emerald-600 text-white px-3 py-1.5 text-xs font-medium"
                >
                  Approve &amp; Execute Switch
                </button>
              )}
            </div>
            {r.dryRunDiff && (
              <pre className="text-xs bg-muted rounded p-3 overflow-x-auto">
                {JSON.stringify(r.dryRunDiff, null, 2)}
              </pre>
            )}
            {r.status === "COMPLETED" && (
              <div className="flex items-center gap-2 pt-2">
                <input
                  className="rounded-md border px-2 py-1 text-xs bg-background"
                  placeholder="Type target year label to confirm rollback"
                  value={confirmLabel}
                  onChange={(e) => setConfirmLabel(e.target.value)}
                />
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleRollback(r.id)}
                  className="rounded-md bg-rose-600 text-white px-3 py-1.5 text-xs font-medium"
                >
                  Rollback Year Switch
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
