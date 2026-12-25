"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Compass, ShieldCheck } from "lucide-react";
import {
  DAY_ONE_TOUR,
  SCHOOL_GO_LIVE_MILESTONES,
} from "./guideCatalog";
import { SetupGuideTrigger } from "./SetupGuideTrigger";

export interface DayOneCheckSummary {
  id: string;
  status: "READY" | "IN_PROGRESS" | "NOT_STARTED" | "UNKNOWN";
}

export interface SchoolSetupGuideCardProps {
  checks: DayOneCheckSummary[];
}

function isMilestoneDone(milestoneId: string, checkMap: Map<string, string>): boolean {
  switch (milestoneId) {
    case "school-identity":
      return checkMap.get("academic_year") === "READY" && checkMap.get("classes_sections") === "READY";
    case "appoint-leadership":
      return checkMap.get("staff") === "READY";
    case "bell-schedule-geofence":
      return checkMap.get("timetable") === "READY";
    case "departments-and-staff":
      return checkMap.get("staff") === "READY";
    case "assign-teachers":
      return checkMap.get("subjects") === "READY" && checkMap.get("staff") === "READY";
    case "fee-matrix":
      return checkMap.get("fees") === "READY";
    case "admit-students-parents":
      return checkMap.get("students") === "READY";
    default:
      return false;
  }
}

export function SchoolSetupGuideCard({ checks }: SchoolSetupGuideCardProps) {
  const checkMap = new Map<string, string>(checks.map((c) => [c.id, c.status]));
  const completedCount = SCHOOL_GO_LIVE_MILESTONES.filter((m) =>
    isMilestoneDone(m.id, checkMap),
  ).length;

  return (
    <section
      data-tour-id="cta-day-one-milestones"
      aria-label="Complete 7-Milestone School Setup Guide"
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
                Role-to-Role Setup Order
              </span>
              <span className="text-[11px] font-semibold text-muted-foreground">
                · {completedCount} of {SCHOOL_GO_LIVE_MILESTONES.length} milestones complete
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-foreground mt-0.5">
              Complete School Go-Live Setup Chain
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
              Follow these 7 steps in order so Principal, HR, Teachers, Finance, and Parents unlock cleanly without dead ends.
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

      {/* Milestone List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {SCHOOL_GO_LIVE_MILESTONES.map((milestone) => {
          const done = isMilestoneDone(milestone.id, checkMap);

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
                      {milestone.ownerRole}
                    </span>
                  </div>
                  {done && (
                    <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                      Done
                    </span>
                  )}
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
                <Link
                  href={milestone.href}
                  data-tour-id={milestone.targetId}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 transition-colors ${
                    done
                      ? "bg-muted text-foreground hover:bg-muted/80"
                      : "bg-semantic-interactive text-white hover:bg-semantic-interactive/90"
                  }`}
                >
                  <span>{done ? "Review" : milestone.ctaLabel}</span>
                  <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
