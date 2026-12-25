"use client";

import { useEffect, useState, useTransition } from "react";
import { MapPin, CheckCircle2, Loader2, SlidersHorizontal, Navigation, AlertTriangle } from "lucide-react";
import { InfoFlashCard } from "@/components/onboarding/InfoFlashCard";
import { dispatchSetupUpdated } from "@/components/onboarding/EssentialSetupDock";
import { trpcMutation, trpcQuery } from "@/lib/apiClient";
import type {
  AttendanceMode,
  AttendancePolicy,
  AttendanceWingKey,
  StaffGeofenceConfig,
} from "@schoolmitra/validators";

const WINGS: Array<{ key: AttendanceWingKey; label: string; hint: string }> = [
  { key: "NURSERY_UKG", label: "Pre-Primary", hint: "Nursery – UKG" },
  { key: "CLASS_1_5", label: "Primary", hint: "Class 1 – 5" },
  { key: "CLASS_6_8", label: "Higher Primary", hint: "Class 6 – 8" },
  { key: "CLASS_9_10", label: "High School", hint: "Class 9 – 10" },
  { key: "CLASS_11_12", label: "Senior Secondary / PUC", hint: "Class 11 – 12" },
];

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 100) / 100;
}

export function AttendanceAndGeofenceSettingsCard() {
  const [policy, setPolicy] = useState<AttendancePolicy>({
    byWing: {
      NURSERY_UKG: "ONCE_DAILY",
      CLASS_1_5: "ONCE_DAILY",
      CLASS_6_8: "ONCE_DAILY",
      CLASS_9_10: "EVERY_PERIOD",
      CLASS_11_12: "EVERY_PERIOD",
    },
  });
  const [geo, setGeo] = useState<StaffGeofenceConfig>({
    enabled: false,
    latitude: null,
    longitude: null,
    radiusMeters: 200,
    maxAccuracyMeters: 150,
    allowOutsideOverride: true,
  });
  const [loading, setLoading] = useState(true);
  const [isPending, startTransition] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [testingDistance, setTestingDistance] = useState(false);
  const [distanceTest, setDistanceTest] = useState<{
    distanceM: number;
    accuracyM: number;
    insideRadius: boolean;
    accuracyOk: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      trpcQuery<AttendancePolicy>("attendance.getPolicy", undefined),
      trpcQuery<StaffGeofenceConfig>("attendance.getGeofenceConfig", undefined),
    ])
      .then(([p, g]) => {
        if (!active) return;
        if (p?.byWing) setPolicy(p);
        if (g) setGeo(g);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSavePolicy = () => {
    setMsg(null);
    setErr(null);
    startTransition(async () => {
      try {
        await trpcMutation("attendance.updatePolicy", policy);
        setMsg("Wing attendance modes saved.");
        dispatchSetupUpdated();
      } catch (e: any) {
        setErr(e?.message || "Failed to save attendance policy.");
      }
    });
  };

  const handleSaveGeofence = () => {
    setMsg(null);
    setErr(null);
    startTransition(async () => {
      try {
        await trpcMutation("attendance.updateGeofenceConfig", geo);
        setMsg("Campus geofence settings saved.");
        dispatchSetupUpdated();
      } catch (e: any) {
        setErr(e?.message || "Failed to save geofence settings.");
      }
    });
  };

  const handleUseCurrentLocation = () => {
    setErr(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setErr("Geolocation is unavailable in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo((prev) => ({
          ...prev,
          latitude: Number(pos.coords.latitude.toFixed(7)),
          longitude: Number(pos.coords.longitude.toFixed(7)),
        }));
      },
      () => {
        setErr("Could not fetch GPS coordinates. Check browser location permission.");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const handleTestDistance = () => {
    setErr(null);
    setDistanceTest(null);
    if (geo.latitude == null || geo.longitude == null) {
      setErr("Capture Campus GPS coordinates first (click Use Current Location or enter Latitude/Longitude).");
      return;
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setErr("Geolocation is unavailable in this browser.");
      return;
    }
    setTestingDistance(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const distanceM = haversineMeters(
          pos.coords.latitude,
          pos.coords.longitude,
          geo.latitude!,
          geo.longitude!,
        );
        const accuracyM = Math.round(pos.coords.accuracy);
        setDistanceTest({
          distanceM,
          accuracyM,
          insideRadius: distanceM <= geo.radiusMeters,
          accuracyOk: accuracyM <= geo.maxAccuracyMeters,
        });
        setTestingDistance(false);
      },
      () => {
        setTestingDistance(false);
        setErr("Could not acquire GPS signal. Check browser location permission and retry.");
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-border/60 bg-card p-6 text-sm text-muted-foreground flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading attendance &amp; geofence settings…</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {msg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
          {err}
        </div>
      )}

      <InfoFlashCard
        cardId="attendance-modes-geofence-guide"
        title="How Wing Attendance Modes & Campus Geofence Work"
        what="Wing modes control whether teachers take a single daily register or mark every period. Campus Geofence verifies staff GPS distance when clocking in/out on their mobile PWA."
        why="Every Period attendance requires a configured Bell Schedule in Academics. Outside-geofence punches queue for Principal/HR override review instead of blocking staff."
        tip="Stand inside your school office and tap Use Current Location, then set a 150–250m radius to account for indoor GPS drift."
      />

      {/* Wing-Wise Attendance Modes */}
      <div className="rounded-2xl border border-border/60 bg-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <div>
            <h2 className="text-base font-bold text-foreground">
              Wing-Wise Attendance Taking Mode
            </h2>
            <p className="text-xs text-muted-foreground">
              Choose whether each school wing takes attendance once per day or every period/subject.
            </p>
          </div>
        </div>

        <div className="divide-y divide-border/40">
          {WINGS.map((wing) => {
            const val: AttendanceMode = policy.byWing[wing.key] || "ONCE_DAILY";
            return (
              <div
                key={wing.key}
                className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div>
                  <p className="text-sm font-semibold text-foreground">{wing.label}</p>
                  <p className="text-xs text-muted-foreground">{wing.hint}</p>
                </div>
                <div className="inline-flex rounded-xl border border-border/60 bg-muted/40 p-1 gap-1 w-full sm:w-auto">
                  {(["ONCE_DAILY", "EVERY_PERIOD"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        setPolicy((prev) => ({
                          ...prev,
                          byWing: { ...prev.byWing, [wing.key]: mode },
                        }))
                      }
                      className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                        val === mode
                          ? "bg-card text-foreground shadow-sm border border-border/50"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {mode === "ONCE_DAILY" ? "Once Daily" : "Every Period"}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            data-tour-id="cta-save-attendance-policy"
            disabled={isPending}
            onClick={handleSavePolicy}
            className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
          >
            Save Attendance Modes
          </button>
        </div>
      </div>

      {/* Staff Campus Geofence Settings */}
      <div className="rounded-2xl border border-border/60 bg-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-base font-bold text-foreground">
                Staff Campus Geofence
              </h2>
              <p className="text-xs text-muted-foreground">
                Verify staff PWA punch-in / punch-out location server-side against your campus boundary.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={geo.enabled}
              onChange={(e) => setGeo((prev) => ({ ...prev, enabled: e.target.checked }))}
            />
            <span>{geo.enabled ? "Enabled" : "Disabled"}</span>
          </label>
        </div>

        {/* 3-Step Geofence Quick Guide */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl border border-border/50 bg-muted/25 p-3 space-y-0.5">
            <p className="font-semibold text-foreground">1. Capture Campus GPS</p>
            <p className="text-[11px] text-muted-foreground">Stand at the main office &amp; click Use Current Location.</p>
          </div>
          <div className="rounded-xl border border-border/50 bg-muted/25 p-3 space-y-0.5">
            <p className="font-semibold text-foreground">2. Set Radius (150–250m)</p>
            <p className="text-[11px] text-muted-foreground">Accounts for normal indoor building GPS drift.</p>
          </div>
          <div className="rounded-xl border border-border/50 bg-muted/25 p-3 space-y-0.5">
            <p className="font-semibold text-foreground">3. Test &amp; Enable</p>
            <p className="text-[11px] text-muted-foreground">Tap Test My Distance before staff punch in on mobile PWAs.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">Campus Latitude</label>
            <input
              type="number"
              step="0.000001"
              value={geo.latitude ?? ""}
              onChange={(e) =>
                setGeo((prev) => ({
                  ...prev,
                  latitude: e.target.value === "" ? null : Number(e.target.value),
                }))
              }
              placeholder="12.971600"
              className="w-full min-h-[40px] rounded-xl border border-border/60 bg-background px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Campus Longitude</label>
            <input
              type="number"
              step="0.000001"
              value={geo.longitude ?? ""}
              onChange={(e) =>
                setGeo((prev) => ({
                  ...prev,
                  longitude: e.target.value === "" ? null : Number(e.target.value),
                }))
              }
              placeholder="77.594600"
              className="w-full min-h-[40px] rounded-xl border border-border/60 bg-background px-3 text-sm font-mono"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleUseCurrentLocation}
              className="min-h-[38px] px-3.5 rounded-xl border border-border/60 bg-background hover:bg-muted/50 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>Use Current Location</span>
            </button>
            <button
              type="button"
              disabled={testingDistance}
              onClick={handleTestDistance}
              className="min-h-[38px] px-3.5 rounded-xl border border-blue-500/30 bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {testingDistance ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Navigation className="w-3.5 h-3.5" />
              )}
              <span>Test My Distance</span>
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <label className="font-semibold">
              Radius: <span className="font-mono">{geo.radiusMeters}m</span>
            </label>
            <input
              type="range"
              min={50}
              max={5000}
              step={50}
              value={geo.radiusMeters}
              onChange={(e) =>
                setGeo((prev) => ({ ...prev, radiusMeters: Number(e.target.value) }))
              }
            />
          </div>
        </div>

        {/* Live Test My Distance Result (shows BOTH distance & GPS accuracy) */}
        {distanceTest && (
          <div
            className={`rounded-xl border p-3 text-xs flex items-start gap-2 ${
              distanceTest.insideRadius && distanceTest.accuracyOk
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200"
            }`}
          >
            {distanceTest.insideRadius && distanceTest.accuracyOk ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <p className="font-semibold">
                {distanceTest.insideRadius ? "Inside campus boundary" : "Outside campus boundary"} ·{" "}
                {Math.round(distanceTest.distanceM)}m of {geo.radiusMeters}m allowed · GPS ±{distanceTest.accuracyM}m{" "}
                {distanceTest.accuracyOk ? "(OK)" : `(exceeds ${geo.maxAccuracyMeters}m limit)`}
              </p>
              {!distanceTest.accuracyOk && (
                <p className="text-[11px] opacity-90">
                  Desktop Wi-Fi/IP location is coarse — test on a mobile phone outdoors for accurate GPS before tightening the radius.
                </p>
              )}
            </div>
          </div>
        )}

        <label className="flex items-center gap-2 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={geo.allowOutsideOverride}
            onChange={(e) =>
              setGeo((prev) => ({ ...prev, allowOutsideOverride: e.target.checked }))
            }
          />
          <span>
            Allow outside-campus punches with a reason for HR / Principal review
          </span>
        </label>

        <div className="flex justify-end">
          <button
            type="button"
            data-tour-id="cta-save-geofence"
            disabled={isPending}
            onClick={handleSaveGeofence}
            className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
          >
            Save Geofence Settings
          </button>
        </div>
      </div>
    </div>
  );
}
