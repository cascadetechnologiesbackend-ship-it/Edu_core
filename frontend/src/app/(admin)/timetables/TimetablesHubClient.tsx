"use client";

import React, { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarDays,
  CheckCircle2,
  Clock,
  Printer,
  RefreshCw,
  Sparkles,
  Users,
} from "lucide-react";
import { InfoFlashCard } from "@/components/onboarding/InfoFlashCard";
import TimetableTab from "@/app/(admin)/academics/TimetableTab";
import BellScheduleClient from "@/app/(admin)/academics/setup/bell-schedule/BellScheduleClient";
import TimetableGeneratorClient from "@/app/(admin)/academics/timetable/generator/TimetableGeneratorClient";
import { SubstitutionWorkbenchClient } from "@/app/(admin)/academics/substitutions/SubstitutionWorkbenchClient";

type HubTab = "schedules" | "bell" | "generator" | "substitutions" | "teachers";

const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"] as const;
const DAY_SHORT: Record<string, string> = {
  MONDAY: "Mon",
  TUESDAY: "Tue",
  WEDNESDAY: "Wed",
  THURSDAY: "Thu",
  FRIDAY: "Fri",
  SATURDAY: "Sat",
};

interface TimetablesHubClientProps {
  initialData: any;
  userRole: string;
}

function TimetablesHubInner({ initialData, userRole }: TimetablesHubClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get("tab") as HubTab | null;
  const activeTab: HubTab =
    rawTab && ["schedules", "bell", "generator", "substitutions", "teachers"].includes(rawTab)
      ? rawTab
      : "schedules";

  const canWrite = Boolean(initialData?.canWrite);
  const teacherOverview = initialData?.teacherOverview;
  const totalClashes =
    (teacherOverview?.teacherClashes?.length ?? 0) +
    (teacherOverview?.roomClashes?.length ?? 0);

  const [selectedTeacherId, setSelectedTeacherId] = useState<string>(
    teacherOverview?.teachers?.[0]?.teacherId || "",
  );

  const selectedTeacher = useMemo(
    () =>
      (teacherOverview?.teachers || []).find(
        (t: any) => t.teacherId === selectedTeacherId,
      ) || teacherOverview?.teachers?.[0] || null,
    [teacherOverview, selectedTeacherId],
  );

  const setTab = (tab: HubTab) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", tab);
    router.replace(`/timetables?${params.toString()}`, { scroll: false });
  };

  const tabs: Array<{ id: HubTab; label: string; icon: React.ElementType; badge?: number | undefined }> = [
    { id: "schedules", label: "Class Schedules", icon: CalendarDays },
    { id: "bell", label: "Bell Schedule", icon: Bell, badge: initialData?.bellPeriodsCount || 0 },
    { id: "generator", label: "Auto-Generator", icon: Sparkles },
    {
      id: "substitutions",
      label: "Substitutions",
      icon: RefreshCw,
      badge: initialData?.pendingSubstitutionsCount || undefined,
    },
    {
      id: "teachers",
      label: "Teacher View & Clashes",
      icon: Users,
      badge: totalClashes > 0 ? totalClashes : undefined,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Unified Apple HIG Header (hidden on print) */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 print:hidden">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-9 h-9 rounded-2xl bg-semantic-interactive/12 border border-semantic-interactive/25 text-semantic-interactive flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  Timetables
                </h1>
                {!canWrite && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-muted text-muted-foreground border border-border/60">
                    Read-only
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {initialData?.schoolName || "School"}
                {initialData?.activeYearLabel ? ` · Academic Year ${initialData.activeYearLabel}` : ""}
                {` · ${userRole.replace(/_/g, " ")}`}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border/60 bg-card hover:bg-muted text-xs font-semibold text-foreground transition"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Grid</span>
          </button>
        </div>
      </div>

      {/* Print-only header */}
      <div className="hidden print:block pb-4 border-b border-black/20">
        <h1 className="text-xl font-bold text-black">{initialData?.schoolName} — Timetable</h1>
        <p className="text-xs text-black/70">
          Academic Year {initialData?.activeYearLabel || ""}
        </p>
      </div>

      {/* Compact KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 print:hidden">
        <div className="rounded-2xl border border-border/60 bg-card p-3.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Bell Periods
          </p>
          <p className="text-xl font-bold text-foreground mt-0.5">
            {initialData?.bellPeriodsCount ?? 0}
          </p>
        </div>
        <div className="rounded-2xl border border-border/60 bg-card p-3.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Sections Scheduled
          </p>
          <p className="text-xl font-bold text-foreground mt-0.5">
            {teacherOverview?.sectionsWithTimetableCount ?? 0}
          </p>
        </div>
        <div className="rounded-2xl border border-border/60 bg-card p-3.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Pending Substitutions
          </p>
          <p className="text-xl font-bold text-foreground mt-0.5">
            {initialData?.pendingSubstitutionsCount ?? 0}
          </p>
        </div>
        <div className="rounded-2xl border border-border/60 bg-card p-3.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Schedule Clashes
          </p>
          <p
            className={`text-xl font-bold mt-0.5 ${
              totalClashes > 0
                ? "text-amber-600 dark:text-amber-400"
                : "text-emerald-600 dark:text-emerald-400"
            }`}
          >
            {totalClashes}
          </p>
        </div>
      </div>

      {/* Concise Setup Order Flash Card */}
      <div className="print:hidden">
        <InfoFlashCard
          cardId="timetables-hub-order"
          title="Recommended Order: Bell Schedule → Class Schedules → Substitutions"
          what="Manage bell timings, weekly class grids, auto-generation, daily teacher covers, and clash detection from one single workspace."
          why="Changes publish live to both Teacher PWA and Student PWA immediately."
          tip="Start in Bell Schedule if no period timings are configured yet."
        />
      </div>

      {/* Apple HIG Segmented Tab Strip */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-border/60 bg-muted/40 p-1 print:hidden">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition ${
                active
                  ? "bg-card text-foreground shadow-sm border border-border/50"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
              {typeof tab.badge === "number" && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                    tab.id === "teachers" && totalClashes > 0
                      ? "bg-amber-500/20 text-amber-600 dark:text-amber-400"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active-Tab-Only Mounted Panels */}
      {activeTab === "schedules" && (
        <div>
          {(initialData?.bellPeriodsCount ?? 0) === 0 ? (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-8 text-center space-y-3">
              <Bell className="w-8 h-8 text-amber-500 mx-auto" />
              <h2 className="text-base font-bold text-foreground">
                Configure your Bell Schedule first
              </h2>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Add daily period timings before assigning class subjects and teachers.
              </p>
              <button
                type="button"
                onClick={() => setTab("bell")}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-semantic-interactive text-white text-xs font-semibold hover:bg-semantic-interactive/90 transition"
              >
                <span>Set Up Bell Schedule</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <TimetableTab
              classrooms={initialData.classrooms || []}
              subjects={initialData.subjects || []}
              teachers={initialData.teachers || []}
              rooms={initialData.rooms || []}
              isAdmin={canWrite}
            />
          )}
        </div>
      )}

      {activeTab === "bell" && initialData?.bellScheduleData && (
        <BellScheduleClient
          embedded
          readOnly={!canWrite}
          initialPeriods={initialData.bellScheduleData.periods || []}
          initialSource={initialData.bellScheduleData.source || "SCHOOL_DEFAULT"}
          initialClassId={initialData.bellScheduleData.classId || null}
          initialDayPattern={initialData.bellScheduleData.dayPattern || "WEEKDAY"}
          classes={initialData.bellScheduleData.classes || []}
          schoolBoard={initialData.bellScheduleData.schoolBoard || "CBSE"}
          isAdmin={canWrite}
        />
      )}

      {activeTab === "generator" && initialData?.generatorData && (
        <TimetableGeneratorClient
          embedded
          readOnly={!canWrite}
          academicYears={initialData.generatorData.years || []}
          sections={initialData.generatorData.sections || []}
          bellPeriodsCount={initialData.generatorData.bellPeriodsCount || 0}
          latestRun={initialData.generatorData.latestRun || null}
        />
      )}

      {activeTab === "substitutions" && initialData?.substitutionsData && (
        <SubstitutionWorkbenchClient
          readOnly={!canWrite}
          todayIso={initialData.substitutionsData.todayIso}
          uncoveredPeriods={initialData.substitutionsData.uncoveredPeriods || []}
          existingSubstitutions={initialData.substitutionsData.existingSubstitutions || []}
          availableTeachers={initialData.substitutionsData.availableTeachers || []}
        />
      )}

      {activeTab === "teachers" && (
        <div className="space-y-6">
          {/* Clash Summary */}
          <div className="rounded-2xl border border-border/60 bg-card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {totalClashes > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                )}
                <h2 className="text-sm font-bold text-foreground">
                  Double-Booking Clash Check ({teacherOverview?.academicYearLabel || "Active Year"})
                </h2>
              </div>
              <span className="text-xs text-muted-foreground">
                {teacherOverview?.teacherClashes?.length ?? 0} teacher ·{" "}
                {teacherOverview?.roomClashes?.length ?? 0} room
              </span>
            </div>

            {totalClashes === 0 ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400">
                No teacher or shared room clashes detected across active published periods.
              </p>
            ) : (
              <div className="space-y-2">
                {[
                  ...(teacherOverview?.teacherClashes || []),
                  ...(teacherOverview?.roomClashes || []),
                ].map((clash: any) => (
                  <div
                    key={`${clash.type}-${clash.key}`}
                    className="rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-foreground">
                        [{clash.type}] {clash.entityLabel}
                      </span>{" "}
                      <span className="text-muted-foreground">
                        · {DAY_SHORT[clash.dayOfWeek] || clash.dayOfWeek} Period {clash.periodNumber}:{" "}
                        {clash.conflictingSections
                          .map((s: any) => `${s.label} (${s.subjectName})`)
                          .join(" vs ")}
                      </span>
                    </div>
                    {clash.conflictingSections[0]?.classId && (
                      <Link
                        href={`/academics/classes/${clash.conflictingSections[0].classId}?tab=timetable`}
                        className="text-semantic-interactive font-semibold hover:underline shrink-0"
                      >
                        Fix in Class Hub →
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Teacher Weekly Load & Grid */}
          <div className="rounded-2xl border border-border/60 bg-card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-foreground">Teacher Weekly Schedule</h2>
                <p className="text-xs text-muted-foreground">
                  Inspect any teacher&apos;s period load across Monday – Saturday.
                </p>
              </div>
              <select
                value={selectedTeacher?.teacherId || ""}
                onChange={(e) => setSelectedTeacherId(e.target.value)}
                className="px-3 py-2 rounded-xl border border-border/60 bg-muted/40 text-xs font-semibold text-foreground min-w-[220px]"
              >
                {(teacherOverview?.teachers || []).map((t: any) => (
                  <option key={t.teacherId} value={t.teacherId}>
                    {t.teacherName} ({t.weeklyPeriods} periods/wk)
                  </option>
                ))}
              </select>
            </div>

            {selectedTeacher ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {DAYS.map((day) => {
                  const daySlots = (selectedTeacher.slots || [])
                    .filter((s: any) => s.dayOfWeek === day)
                    .sort((a: any, b: any) => a.periodNumber - b.periodNumber);
                  return (
                    <div
                      key={day}
                      className="rounded-xl border border-border/50 bg-muted/20 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between border-b border-border/40 pb-1.5">
                        <span className="text-[11px] font-bold uppercase text-foreground">
                          {DAY_SHORT[day]}
                        </span>
                        <span className="text-[10px] font-mono text-muted-foreground">
                          {daySlots.length}
                        </span>
                      </div>
                      {daySlots.length === 0 ? (
                        <p className="text-[11px] text-muted-foreground">Free</p>
                      ) : (
                        daySlots.map((slot: any) => (
                          <div
                            key={slot.id}
                            className="rounded-lg bg-card border border-border/50 p-2 text-[11px] space-y-0.5"
                          >
                            <p className="font-bold text-foreground truncate">
                              P{slot.periodNumber} · {slot.subjectName}
                            </p>
                            <p className="text-[10px] text-muted-foreground truncate">
                              {slot.className} {slot.sectionName}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No teachers available yet.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function TimetablesHubClient(props: TimetablesHubClientProps) {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-xs text-muted-foreground">
          Loading timetables…
        </div>
      }
    >
      <TimetablesHubInner {...props} />
    </Suspense>
  );
}
