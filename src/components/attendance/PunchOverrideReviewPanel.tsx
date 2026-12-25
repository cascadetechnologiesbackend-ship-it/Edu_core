"use client";

import { useEffect, useState, useTransition } from "react";
import { CheckCircle2, XCircle, MapPin, Loader2 } from "lucide-react";
import { trpcMutation, trpcQuery } from "@/lib/apiClient";

interface PendingOverrideRow {
  id: string;
  staffId: string;
  attendanceDate: string;
  clockIn: string | null;
  clockInDistanceM: string | null;
  outsideGeofenceReason: string | null;
  punchOverrideStatus: string | null;
}

export function PunchOverrideReviewPanel() {
  const [rows, setRows] = useState<PendingOverrideRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [isPending, startTransition] = useTransition();

  const load = async () => {
    try {
      const data = await trpcQuery<PendingOverrideRow[]>(
        "attendance.getPendingPunchOverrides",
        undefined,
      );
      setRows(Array.isArray(data) ? data : []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const decide = (attendanceId: string, decision: "APPROVED" | "REJECTED") => {
    startTransition(async () => {
      await trpcMutation("attendance.reviewPunchOverride", {
        attendanceId,
        decision,
      });
      await load();
    });
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-border/60 bg-card p-4 text-xs text-muted-foreground flex items-center gap-2">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        <span>Checking pending outside-geofence punches…</span>
      </div>
    );
  }

  if (rows.length === 0) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-3">
      <div className="flex items-center gap-2 text-sm font-bold text-amber-900 dark:text-amber-200">
        <MapPin className="w-4 h-4" />
        <span>Outside-Geofence Punch Review ({rows.length})</span>
      </div>
      <div className="divide-y divide-amber-500/20">
        {rows.map((r) => (
          <div
            key={r.id}
            className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
          >
            <div className="space-y-0.5">
              <p className="font-semibold text-foreground">
                Staff ID: <span className="font-mono">{r.staffId.slice(0, 8)}</span> ·{" "}
                {r.clockInDistanceM ? `${Math.round(Number(r.clockInDistanceM))}m away` : "Outside radius"}
              </p>
              <p className="text-muted-foreground">
                Reason: {r.outsideGeofenceReason || "No reason provided"}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isPending}
                onClick={() => decide(r.id, "APPROVED")}
                className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Approve</span>
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={() => decide(r.id, "REJECTED")}
                className="min-h-[34px] px-3 rounded-lg border border-red-500/40 bg-background text-red-600 dark:text-red-400 font-semibold inline-flex items-center gap-1"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Reject</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
