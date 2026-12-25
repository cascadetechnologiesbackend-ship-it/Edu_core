"use client";

import { useEffect, useState, useTransition } from "react";
import { MapPin, CheckCircle2, AlertTriangle, Loader2 } from "lucide-react";
import { trpcMutation, trpcQuery } from "@/lib/apiClient";

interface PunchStatusResponse {
  staffLinked: boolean;
  istDateKey: string;
  geofenceEnabled: boolean;
  radiusMeters: number;
  allowOutsideOverride: boolean;
  today: {
    id: string;
    status: string;
    clockIn: string | null;
    clockOut: string | null;
    clockInDistanceM: number | null;
    geofenceVerified: boolean;
    clockOutDistanceM: number | null;
    clockOutGeofenceVerified: boolean | null;
    punchOverrideStatus: string | null;
  } | null;
}

export function StaffPunchCard() {
  const [status, setStatus] = useState<PunchStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [outsideReason, setOutsideReason] = useState("");
  const [showReasonBox, setShowReasonBox] = useState(false);

  const loadStatus = async () => {
    try {
      const data = await trpcQuery<PunchStatusResponse>(
        "attendance.getMyPunchStatus",
        undefined,
      );
      setStatus(data);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  if (loading || !status || !status.staffLinked) {
    return null;
  }

  const handlePunch = (action: "CLOCK_IN" | "CLOCK_OUT") => {
    setError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Location services are not available in this browser.");
      return;
    }

    startTransition(async () => {
      try {
        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 12000,
            maximumAge: 0,
          });
        });

        await trpcMutation("attendance.submitStaffGeoPunch", {
          action,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
          ...(outsideReason.trim() ? { outsideReason: outsideReason.trim() } : {}),
        });
        setShowReasonBox(false);
        setOutsideReason("");
        await loadStatus();
      } catch (err: any) {
        if (err?.code === 1) {
          setError(
            "Location permission denied. Enable GPS access for this site in your browser settings to punch in.",
          );
        } else if (err?.code === 2 || err?.code === 3) {
          setError("Could not acquire GPS signal. Move near a window or open area and retry.");
        } else {
          const msg = String(err?.message || "Punch failed.");
          if (msg.includes("Provide a brief reason")) {
            setShowReasonBox(true);
          }
          setError(msg);
        }
      }
    });
  };

  const punchedIn = Boolean(status.today?.clockIn);
  const punchedOut = Boolean(status.today?.clockOut);

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4 space-y-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="h-9 w-9 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <MapPin className="w-4 h-4" />
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">
              Daily Staff Attendance
            </p>
            <p className="text-xs text-muted-foreground">
              {status.istDateKey}
              {status.geofenceEnabled
                ? ` · Campus radius ${status.radiusMeters}m`
                : " · Geofence Disabled"}
            </p>
          </div>
        </div>
        {(() => {
          const overrideStatus = status.today?.punchOverrideStatus;
          if (!status.geofenceEnabled) {
            return (
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-muted text-muted-foreground border border-border/60 shrink-0">
                Geofence Disabled
              </span>
            );
          }
          if (overrideStatus === "REJECTED") {
            return (
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/30 shrink-0">
                Override Rejected
              </span>
            );
          }
          if (overrideStatus === "PENDING_REVIEW") {
            return (
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-200 border border-amber-500/30 shrink-0">
                Outside Campus · Review Pending
              </span>
            );
          }
          if (status.today?.clockIn && status.today.geofenceVerified) {
            return (
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 shrink-0">
                Inside Campus
              </span>
            );
          }
          return null;
        })()}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {showReasonBox && status.allowOutsideOverride && !punchedIn && (
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-foreground block">
            Outside-Campus Reason (HR Review)
          </label>
          <input
            type="text"
            maxLength={300}
            value={outsideReason}
            onChange={(e) => setOutsideReason(e.target.value)}
            placeholder="e.g. Morning bus route duty / Field visit"
            className="w-full min-h-[40px] rounded-xl border border-border/60 bg-background px-3 text-xs text-foreground"
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        {punchedIn && (
          <div className="text-xs text-muted-foreground space-y-0.5">
            <p className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                In:{" "}
                {new Date(status.today!.clockIn!).toLocaleTimeString("en-IN", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                {status.today?.clockInDistanceM != null
                  ? ` (${Math.round(status.today.clockInDistanceM)}m)`
                  : ""}
              </span>
            </p>
            {punchedOut && (
              <p>
                Out:{" "}
                {new Date(status.today!.clockOut!).toLocaleTimeString("en-IN", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </p>
            )}
          </div>
        )}

        <div className="ml-auto">
          {!punchedIn ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => handlePunch("CLOCK_IN")}
              className="min-h-[42px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 active:scale-[0.98] transition"
            >
              {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Punch In</span>
            </button>
          ) : !punchedOut ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => handlePunch("CLOCK_OUT")}
              className="min-h-[42px] px-4 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-foreground text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 active:scale-[0.98] transition"
            >
              {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Punch Out</span>
            </button>
          ) : (
            <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              Complete for today
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
