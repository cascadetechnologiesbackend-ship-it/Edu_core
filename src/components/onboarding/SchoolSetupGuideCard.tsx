"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CheckCircle2, Compass, ShieldCheck } from "lucide-react";
import { trpcQuery } from "@/lib/apiClient";
import { DAY_ONE_TOUR } from "./guideCatalog";
import { SetupGuideTrigger } from "./SetupGuideTrigger";
import {
  SETUP_UPDATED_EVENT,
  triggerCtaSpotlight,
  type DockReadinessPayload,
  type DockSetupMilestone,
} from "./EssentialSetupDock";

export interface DayOneCheckSummary {
  id: string;
  status: "READY" | "IN_PROGRESS" | "NOT_STARTED" | "UNKNOWN";
}

export interface SchoolSetupGuideCardProps {
  checks: DayOneCheckSummary[];
}

export function SchoolSetupGuideCard({ checks: _initialChecks }: SchoolSetupGuideCardProps) {
  const router = useRouter();
  const [readiness, setReadiness] = useState<DockReadinessPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadReadiness = React.useCallback(() => {
    setLoadError(null);
    trpcQuery<DockReadinessPayload>("adminOps.getEssentialSetupReadiness", undefined)
      .then((res) => {
        if (res?.milestones) setReadiness(res);
      })
      .catch((err: unknown) => {
        setLoadError(
          err instanceof Error ? err.message : "Could not load live setup readiness.",
        );
      });
  }, []);

  useEffect(() => {
    loadReadiness();
    window.addEventListener(SETUP_UPDATED_EVENT, loadReadiness);
    return () => {
      window.removeEventListener(SETUP_UPDATED_EVENT, loadReadiness);
    };
  }, [loadReadiness]);

  const milestones: DockSetupMilestone[] = readiness?.milestones ?? [];
  const completedCount = readiness?.completedRequiredCount ?? 0;
  const totalRequiredCount = readiness?.totalRequiredCount ?? 0;
  const requiredPercent = readiness?.percent ?? 0;
  const optionalIds = new Set(["staff-geofence", "library-ready", "transport-ready"]);
  const optionalMilestones = milestones.filter((m) => optionalIds.has(m.id));
  const optionalCompletedCount = optionalMilestones.filter((m) => m.completed).length;
  const optionalTotalCount = optionalMilestones.length;
  const optionalPercent =
    optionalTotalCount > 0 ? Math.round((optionalCompletedCount / optionalTotalCount) * 100) : 100;

  const handleGoAndShow = (milestone: DockSetupMilestone) => {
    const targetPath = milestone.route.split("?")[0] || milestone.route;
    triggerCtaSpotlight(
      milestone.ctaTourId,
      targetPath,
      milestone.title,
      milestone.what,
      milestone.why,
    );
    router.push(milestone.route as any);
  };

  return (
    <section
      data-tour-id="cta-day-one-milestones"
      aria-label="Live Essential School Setup Chain"
      className="rounded-3xl border border-border/60 bg-card text-foreground shadow-sm p-5 sm:p-6 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border/50">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-semantic-interactive/12 border border-semantic-interactive/25 text-semantic-interactive flex items-center justify-center shrink-0">
            <Compass className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-semantic-interactive">
                Live Database Progress
              </span>
              {readiness && (
                <span className="text-[11px] font-semibold text-muted-foreground">
                  · {completedCount} of {totalRequiredCount} required steps complete ({readiness.percent}%)
                </span>
              )}
            </div>
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-foreground mt-0.5">
              Essential School Setup Roadmap
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
              One single source of truth shared with your floating Setup Dock. Click any step to jump straight to the exact button.
            </p>
          </div>
        </div>

        <SetupGuideTrigger
          tourId="day-one-setup-guide"
          steps={DAY_ONE_TOUR}
          label="Walkthrough Guide"
          autoOpenFirstVisit
        />
      </div>

      {/* Dual Dynamic Progress Bars */}
      {readiness && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl border border-border/50 bg-muted/20 p-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-foreground">Required Core Setup</span>
              <span className={`tabular-nums ${requiredPercent >= 100 ? "text-emerald-600 dark:text-emerald-400" : "text-semantic-interactive"}`}>
                {completedCount}/{totalRequiredCount} · {requiredPercent}%
              </span>
            </div>
            <div
              className="h-2.5 w-full rounded-full bg-muted overflow-hidden"
              role="progressbar"
              aria-valuenow={requiredPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Required Core Setup Progress"
            >
              <div
                className={`h-full rounded-full transition-all duration-500 ease-out ${
                  requiredPercent >= 100 ? "bg-emerald-500" : "bg-semantic-interactive"
                }`}
                style={{ width: `${Math.min(100, Math.max(0, requiredPercent))}%` }}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-foreground">Optional Modules</span>
              <span className={`tabular-nums ${optionalPercent >= 100 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
                {optionalCompletedCount}/{optionalTotalCount} · {optionalPercent}%
              </span>
            </div>
            <div
              className="h-2.5 w-full rounded-full bg-muted overflow-hidden"
              role="progressbar"
              aria-valuenow={optionalPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Optional Modules Progress"
            >
              <div
                className={`h-full rounded-full transition-all duration-500 ease-out ${
                  optionalPercent >= 100 ? "bg-emerald-500" : "bg-amber-500"
                }`}
                style={{ width: `${Math.min(100, Math.max(0, optionalPercent))}%` }}
              />
            </div>
            <p className="text-[10px] text-muted-foreground">
              Staff Geofence · Library Catalog · Transport Fleet
            </p>
          </div>
        </div>
      )}

      {/* Milestone List */}
      {loadError ? (
        <div className="py-6 px-4 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-foreground">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={loadReadiness}
            className="px-3 py-1.5 rounded-xl bg-semantic-interactive text-white font-semibold hover:bg-semantic-interactive/90 transition shrink-0"
          >
            Retry
          </button>
        </div>
      ) : !readiness ? (
        <div className="py-8 text-center text-xs text-muted-foreground">
          Loading live readiness checklist from database…
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {milestones.map((milestone) => {
            const done = milestone.completed;
            return (
              <div
                key={milestone.id}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                  done
                    ? "border-emerald-500/30 bg-emerald-500/[0.04]"
                    : "border-border/50 bg-muted/20 hover:border-semantic-interactive/40"
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-6 h-6 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                          done
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : "bg-semantic-interactive/12 text-semantic-interactive"
                        }`}
                      >
                        {done ? <CheckCircle2 className="w-3.5 h-3.5" /> : milestone.order}
                      </span>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3 text-semantic-interactive" />
                        {milestone.ownerRoles.slice(0, 2).join(" / ")}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-semibold ${
                        done
                          ? "text-emerald-600 dark:text-emerald-400"
                          : milestone.required
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-muted-foreground"
                      }`}
                    >
                      {done ? "Done" : milestone.required ? "Required" : "Optional"}
                    </span>
                  </div>

                  <h3 className="text-sm font-bold text-foreground leading-snug">
                    {milestone.title}
                  </h3>
                  <p className="text-xs text-foreground/85 leading-relaxed">
                    {milestone.what}
                  </p>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    <span className="font-semibold text-semantic-interactive mr-1">Why:</span>
                    {milestone.why}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-border/40">
                  <span className="text-[10px] font-medium text-muted-foreground truncate">
                    Unlocks: <strong className="text-foreground">{milestone.unlocksNext}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleGoAndShow(milestone)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 transition-colors ${
                      done
                        ? "bg-muted text-foreground hover:bg-muted/80"
                        : "bg-semantic-interactive text-white hover:bg-semantic-interactive/90"
                    }`}
                  >
                    <span>{done ? "Review" : "Go & Show Me"}</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
