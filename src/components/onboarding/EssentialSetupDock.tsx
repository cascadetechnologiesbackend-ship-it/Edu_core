"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { trpcQuery } from "@/lib/apiClient";

export type SetupStageKey =
  | "FOUNDATION"
  | "PEOPLE"
  | "ACADEMICS"
  | "FINANCE_STUDENTS"
  | "MODULES";

export interface DockSetupMilestone {
  id: string;
  order: number;
  stage: SetupStageKey;
  required: boolean;
  completed: boolean;
  ownerRoles: string[];
  title: string;
  what: string;
  why: string;
  unlocksNext: string;
  route: string;
  navTourId: string;
  ctaTourId: string;
  ctaLabel: string;
  count?: number;
}

export interface DockReadinessPayload {
  schoolId: string;
  firstClassId: string | null;
  schoolEssentialComplete: boolean;
  completedRequiredCount: number;
  totalRequiredCount: number;
  percent: number;
  milestones: DockSetupMilestone[];
  roleSummary: {
    role: string;
    completedCount: number;
    totalRequiredCount: number;
    percent: number;
    essentialComplete: boolean;
    nextStep: DockSetupMilestone | null;
  };
}

const STAGE_LABELS: Record<SetupStageKey, string> = {
  FOUNDATION: "1. Foundation",
  PEOPLE: "2. Users & Roles",
  ACADEMICS: "3. Academics",
  FINANCE_STUDENTS: "4. Finance & Students",
  MODULES: "5. Optional Modules",
};

const STAGE_ORDER: SetupStageKey[] = [
  "FOUNDATION",
  "PEOPLE",
  "ACADEMICS",
  "FINANCE_STUDENTS",
  "MODULES",
];

export const SETUP_UPDATED_EVENT = "schoolmitra:setup-updated";
export const SETUP_SPOTLIGHT_EVENT = "schoolmitra:spotlight-target";
export const SETUP_PENDING_STORAGE_KEY = "schoolmitra_pending_cta_spotlight";

export function dispatchSetupUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SETUP_UPDATED_EVENT));
  }
}

export function triggerCtaSpotlight(targetId: string, route?: string, title?: string, what?: string, why?: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      SETUP_PENDING_STORAGE_KEY,
      JSON.stringify({
        pendingTargetId: targetId,
        pendingRoute: route || window.location.pathname,
        title,
        what,
        why,
        createdAt: Date.now(),
      }),
    );
  } catch {
    // Ignore restricted storage
  }
  window.dispatchEvent(
    new CustomEvent(SETUP_SPOTLIGHT_EVENT, {
      detail: { targetId, route, title, what, why },
    }),
  );
}

const DAILY_EXCLUDED_ROLES = new Set(["TEACHER", "DRIVER", "PARENT", "STUDENT"]);
const OPTIONAL_MODULE_IDS = new Set(["staff-geofence", "library-ready", "transport-ready"]);

export interface EssentialSetupDockProps {
  role?: string | null | undefined;
}

export function EssentialSetupDock({ role }: EssentialSetupDockProps) {
  const pathname = usePathname();
  const router = useRouter();
  const normalizedRole = (role || "").toUpperCase();

  const [data, setData] = useState<DockReadinessPayload | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [pausedHint, setPausedHint] = useState<string | null>(null);
  const [celebrationHidden, setCelebrationHidden] = useState(false);
  const prevCompletedRef = useRef<Set<string> | null>(null);

  const isExcludedRole = DAILY_EXCLUDED_ROLES.has(normalizedRole);

  const fetchReadiness = useCallback(async () => {
    if (isExcludedRole) return;
    try {
      const res = await trpcQuery<DockReadinessPayload>(
        "adminOps.getEssentialSetupReadiness",
        undefined,
      );
      if (!res?.roleSummary) return;

      // Detect newly completed milestones for calm celebration toast
      const currentDone = new Set(
        res.milestones.filter((m) => m.completed).map((m) => m.id),
      );
      if (prevCompletedRef.current) {
        const newlyDone = res.milestones.find(
          (m) => m.completed && !prevCompletedRef.current!.has(m.id),
        );
        if (newlyDone) {
          setPausedHint(null);
          const next = res.roleSummary.nextStep;
          toast.success(
            next
              ? `Done: ${newlyDone.title} · Next: ${next.title}`
              : `Done: ${newlyDone.title} · Essential setup complete!`,
          );
        }
      }
      prevCompletedRef.current = currentDone;
      setData(res);
    } catch {
      // Silently ignore transient network/unauth errors inside passive dock
    }
  }, [isExcludedRole]);

  useEffect(() => {
    void fetchReadiness();
  }, [fetchReadiness, pathname]);

  useEffect(() => {
    if (isExcludedRole) return;
    const onUpdated = () => {
      void fetchReadiness();
    };
    const onPaused = (e: Event) => {
      const detail = (e as CustomEvent<{ message?: string }>).detail;
      setPausedHint(detail?.message || "Complete this form & save — progress updates automatically.");
      setExpanded(false);
    };
    window.addEventListener(SETUP_UPDATED_EVENT, onUpdated);
    window.addEventListener("schoolmitra:spotlight-paused", onPaused);
    return () => {
      window.removeEventListener(SETUP_UPDATED_EVENT, onUpdated);
      window.removeEventListener("schoolmitra:spotlight-paused", onPaused);
    };
  }, [fetchReadiness, isExcludedRole]);

  const roleSummaryForEffect = data?.roleSummary;
  const milestonesForEffect = data?.milestones ?? [];
  const optionalForEffect = milestonesForEffect.filter((m) => OPTIONAL_MODULE_IDS.has(m.id));
  const optionalDoneForEffect = optionalForEffect.filter((m) => m.completed).length;
  const allCompleteForEffect =
    Boolean(roleSummaryForEffect?.essentialComplete) &&
    (optionalForEffect.length === 0 || optionalDoneForEffect === optionalForEffect.length);

  useEffect(() => {
    if (!allCompleteForEffect || celebrationHidden) return;
    const timer = window.setTimeout(() => {
      setCelebrationHidden(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [allCompleteForEffect, celebrationHidden]);

  if (isExcludedRole || !data) return null;

  const { roleSummary, milestones } = data;
  // Never distract roles with 0 required setup tasks
  if (roleSummary.totalRequiredCount === 0) return null;

  const optionalMilestones = milestones.filter((m) => OPTIONAL_MODULE_IDS.has(m.id));
  const optionalDoneCount = optionalMilestones.filter((m) => m.completed).length;
  const optionalTotalCount = optionalMilestones.length;
  const optionalPercent =
    optionalTotalCount > 0 ? Math.round((optionalDoneCount / optionalTotalCount) * 100) : 100;
  const allComplete =
    roleSummary.essentialComplete &&
    (optionalTotalCount === 0 || optionalDoneCount === optionalTotalCount);

  // When essential setup is complete, show a compact dismissible celebration (auto-retires when 100% optional too)
  if (roleSummary.essentialComplete) {
    if (celebrationHidden) return null;
    return (
      <div className="fixed bottom-20 md:bottom-5 right-4 z-[55] max-w-xs print:hidden">
        <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/35 bg-card/95 backdrop-blur-xl px-3.5 py-2.5 shadow-xl text-foreground">
          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          <div className="flex flex-col">
            <span className="text-xs font-semibold">
              {allComplete ? "School Setup 100% Complete" : "Required Setup 100% Complete"}
            </span>
            {!allComplete && optionalTotalCount > 0 && (
              <span className="text-[10px] text-muted-foreground">
                Optional modules: {optionalDoneCount}/{optionalTotalCount} ({optionalPercent}%)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCelebrationHidden(true)}
            aria-label="Dismiss completion notice"
            className="p-0.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  const nextStep = roleSummary.nextStep;

  const handleGoAndShow = (step: DockSetupMilestone) => {
    setExpanded(false);
    setPausedHint(null);
    const targetPath = step.route.split("?")[0] || step.route;
    triggerCtaSpotlight(step.ctaTourId, targetPath, step.title, step.what, step.why);
    if (pathname !== targetPath || step.route.includes("?")) {
      router.push(step.route as any);
    }
  };

  return (
    <div
      className="fixed bottom-20 md:bottom-5 right-4 z-[55] flex flex-col items-end gap-2 max-w-[calc(100vw-2rem)] print:hidden"
      role="region"
      aria-label="Essential Setup Progress"
    >
      {/* Expanded Stage Drawer */}
      {expanded && (
        <div className="w-[340px] max-w-[calc(100vw-2rem)] max-h-[68vh] flex flex-col rounded-3xl border border-border/60 bg-card/95 backdrop-blur-xl text-foreground shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-200">
          <div className="p-4 border-b border-border/50 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-semantic-interactive/12 border border-semantic-interactive/25 text-semantic-interactive flex items-center justify-center shrink-0">
                  <Compass className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-foreground truncate">
                    Essential School Setup
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {roleSummary.completedCount} of {roleSummary.totalRequiredCount} required done ({roleSummary.percent}%)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label="Minimize setup dock"
                className="p-1.5 rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted transition"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>

            {/* Dual Dynamic Progress Bars */}
            <div className="space-y-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-semibold">
                  <span className="text-foreground/85">Required Core Setup</span>
                  <span className="tabular-nums text-semantic-interactive">
                    {roleSummary.completedCount}/{roleSummary.totalRequiredCount} · {roleSummary.percent}%
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuenow={roleSummary.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Required Core Setup Progress">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ease-out ${
                      roleSummary.percent >= 100 ? "bg-emerald-500" : "bg-semantic-interactive"
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, roleSummary.percent))}%` }}
                  />
                </div>
              </div>

              {optionalTotalCount > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-medium">
                    <span className="text-muted-foreground">Optional Modules (Geofence · Library · Transport)</span>
                    <span className="tabular-nums text-muted-foreground">
                      {optionalDoneCount}/{optionalTotalCount} · {optionalPercent}%
                    </span>
                  </div>
                  <div className="h-1 w-full rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuenow={optionalPercent} aria-valuemin={0} aria-valuemax={100} aria-label="Optional Modules Progress">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ease-out ${
                        optionalPercent >= 100 ? "bg-emerald-500" : "bg-amber-500"
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, optionalPercent))}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Active Next Step Highlight */}
          {nextStep && (
            <div className="px-4 py-3 bg-semantic-interactive/[0.06] border-b border-border/40 space-y-2">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-semantic-interactive">
                <Sparkles className="w-3 h-3" />
                <span>Next Required Step</span>
              </div>
              <p className="text-xs font-bold text-foreground leading-snug">
                {nextStep.title}
              </p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {nextStep.what}
              </p>
              <button
                type="button"
                onClick={() => handleGoAndShow(nextStep)}
                className="w-full py-2 px-3 rounded-xl bg-semantic-interactive hover:bg-semantic-interactive/90 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition"
              >
                <span>Go &amp; Show Me</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Stage-grouped checklist */}
          <div className="overflow-y-auto p-3 space-y-3 flex-1">
            {STAGE_ORDER.map((stage) => {
              const items = milestones.filter(
                (m) =>
                  m.stage === stage &&
                  (m.ownerRoles.includes(normalizedRole) || normalizedRole === "SCHOOL_ADMIN" || normalizedRole === "SUPER_ADMIN"),
              );
              if (items.length === 0) return null;

              return (
                <div key={stage} className="space-y-1">
                  <p className="px-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    {STAGE_LABELS[stage]}
                  </p>
                  {items.map((step) => {
                    const isNext = nextStep?.id === step.id;
                    return (
                      <button
                        key={step.id}
                        type="button"
                        onClick={() => handleGoAndShow(step)}
                        className={`w-full text-left px-2.5 py-2 rounded-xl border transition-colors flex items-start gap-2.5 ${
                          step.completed
                            ? "border-emerald-500/20 bg-emerald-500/[0.04] hover:bg-emerald-500/[0.08]"
                            : isNext
                              ? "border-semantic-interactive/40 bg-semantic-interactive/[0.06]"
                              : "border-transparent hover:bg-muted/60"
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 mt-0.5 text-[9px] font-bold ${
                            step.completed
                              ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {step.completed ? <CheckCircle2 className="w-3 h-3" /> : step.order}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`text-[11px] font-semibold truncate ${
                                step.completed
                                  ? "text-muted-foreground line-through"
                                  : "text-foreground"
                              }`}
                            >
                              {step.title}
                            </span>
                            {!step.required && !step.completed && (
                              <span className="text-[9px] font-medium px-1.5 py-0.2 rounded bg-muted text-muted-foreground shrink-0">
                                Opt
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Optional subtle paused hint while filling a form */}
      {pausedHint && !expanded && (
        <div className="rounded-xl border border-semantic-interactive/30 bg-card/95 backdrop-blur-xl px-3 py-1.5 text-[11px] text-foreground shadow-lg flex items-center gap-2 max-w-[290px]">
          <Sparkles className="w-3.5 h-3.5 text-semantic-interactive shrink-0" />
          <span className="leading-snug">{pausedHint}</span>
          <button
            type="button"
            onClick={() => setPausedHint(null)}
            aria-label="Dismiss hint"
            className="p-0.5 text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Persistent Compact Floating Pill */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex items-center gap-2.5 rounded-full border border-semantic-interactive/40 bg-card/95 backdrop-blur-xl px-3.5 py-2 shadow-xl hover:border-semantic-interactive transition-all text-xs font-semibold text-foreground min-h-[40px]"
      >
        <span className="inline-flex items-center justify-center px-2 h-6 rounded-full bg-semantic-interactive/12 text-semantic-interactive text-[10px] font-bold font-mono tabular-nums shrink-0">
          {roleSummary.percent}%
        </span>
        <div className="flex flex-col items-start min-w-0">
          <span className="truncate max-w-[160px] sm:max-w-[200px] leading-tight">
            {nextStep ? `Next: ${nextStep.title}` : "Setup"}
          </span>
          <span className="w-28 h-1 rounded-full bg-muted overflow-hidden mt-1">
            <span
              className="block h-full rounded-full bg-semantic-interactive transition-all duration-500 ease-out"
              style={{ width: `${Math.min(100, Math.max(0, roleSummary.percent))}%` }}
            />
          </span>
        </div>
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        ) : (
          <ChevronUp className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        )}
      </button>
    </div>
  );
}
