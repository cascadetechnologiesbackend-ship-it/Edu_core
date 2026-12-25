"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import {
  saveTimetableConfigAction,
  runTimetableGenerationAction,
  getRunDetailsAction,
  publishTimetableRunAction,
} from "./actions";
import { getSubjectColorToken } from "@/lib/academicsClientHelpers";

interface AcademicYearOption {
  id: string;
  label: string;
  isActive: boolean;
}

interface SectionOption {
  id: string;
  label: string;
}

interface LatestRunSummary {
  id: string;
  configId: string;
  status: string;
  qualityScore: string | null;
  timetableVersion: number;
  conflicts: Record<string, unknown>;
}

const ALL_WEEKDAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
] as const;

export default function TimetableGeneratorClient({
  academicYears,
  sections,
  bellPeriodsCount,
  latestRun,
  embedded = false,
  readOnly = false,
}: {
  academicYears: AcademicYearOption[];
  sections: SectionOption[];
  bellPeriodsCount: number;
  latestRun: LatestRunSummary | null;
  embedded?: boolean;
  readOnly?: boolean;
}) {
  const defaultYear = academicYears.find((y) => y.isActive) || academicYears[0];
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [academicYearId, setAcademicYearId] = useState(defaultYear?.id || "");
  const [effectiveFrom, setEffectiveFrom] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [weekdays, setWeekdays] = useState<Array<(typeof ALL_WEEKDAYS)[number]>>([
    "MONDAY",
    "TUESDAY",
    "WEDNESDAY",
    "THURSDAY",
    "FRIDAY",
  ]);
  const [maxPeriodsPerTeacherDay, setMaxPeriodsPerTeacherDay] = useState(6);
  const [maxPeriodsPerTeacherWeek, setMaxPeriodsPerTeacherWeek] = useState(30);
  const [maxConsecutiveSameSubject, setMaxConsecutiveSameSubject] = useState(2);
  const [labRequiresLabRoom, setLabRequiresLabRoom] = useState(true);
  const [matchLabCategory, setMatchLabCategory] = useState(true);
  const [avoidTeacherGaps, setAvoidTeacherGaps] = useState(true);
  const [avoidFirstLastForHeavySubjects, setAvoidFirstLastForHeavySubjects] =
    useState(false);

  const [configId, setConfigId] = useState<string | null>(latestRun?.configId ?? null);
  const [runId, setRunId] = useState<string | null>(latestRun?.id ?? null);
  const [runStatus, setRunStatus] = useState<string | null>(latestRun?.status ?? null);
  const [qualityScore, setQualityScore] = useState<number>(
    latestRun?.qualityScore ? Number(latestRun.qualityScore) : 0,
  );
  const [unplacedConflicts, setUnplacedConflicts] = useState<any[]>([]);
  const [diagnostics, setDiagnostics] = useState<any[]>([]);
  const [draftSlots, setDraftSlots] = useState<any[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    sections[0]?.id || "",
  );
  const [publishedSummary, setPublishedSummary] = useState<{
    sectionsCount: number;
    effectiveFrom: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleWeekday(day: (typeof ALL_WEEKDAYS)[number]) {
    setWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day],
    );
  }

  async function handleSaveAndGenerate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setPublishedSummary(null);

    const cfgRes = await saveTimetableConfigAction({
      ...(configId ? { configId } : {}),
      academicYearId,
      effectiveFrom,
      weekdays,
      constraints: {
        maxPeriodsPerTeacherDay,
        maxPeriodsPerTeacherWeek,
        maxConsecutiveSameSubject,
        labRequiresLabRoom,
        matchLabCategory,
        avoidTeacherGaps,
        avoidFirstLastForHeavySubjects,
      },
    });

    if (!cfgRes.success) {
      setBusy(false);
      setError(cfgRes.error);
      return;
    }

    setConfigId(cfgRes.configId);
    setStep(2);

    const genRes = await runTimetableGenerationAction(cfgRes.configId);
    if (!genRes.success) {
      setBusy(false);
      setError(genRes.error);
      return;
    }

    setRunId(genRes.runId);
    setRunStatus(genRes.status);
    setQualityScore(genRes.qualityScore);
    setUnplacedConflicts(genRes.unplacedConflicts || []);
    setDiagnostics(genRes.diagnostics || []);

    const details = await getRunDetailsAction(genRes.runId);
    if (details.success) {
      setDraftSlots(details.grid.slots || []);
    }
    setBusy(false);
    setStep(3);
  }

  async function handlePublish() {
    if (!runId) return;
    setBusy(true);
    setError(null);
    const res = await publishTimetableRunAction(runId);
    setBusy(false);
    if (!res.success) {
      setError(res.error);
      return;
    }
    setRunStatus("PUBLISHED");
    setPublishedSummary({
      sectionsCount: res.sectionsCount,
      effectiveFrom: res.effectiveFrom,
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("schoolmitra:setup-updated"));
    }
    setStep(4);
  }

  const sectionSlots = useMemo(
    () => draftSlots.filter((s) => s.sectionId === selectedSectionId),
    [draftSlots, selectedSectionId],
  );

  return (
    <div className={embedded ? "space-y-6 text-foreground" : "mx-auto max-w-6xl space-y-6 p-4 sm:p-6 text-foreground"}>
      {!embedded && (
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Generate the school timetable
          </h1>
          <p className="text-sm text-muted-foreground">
            Configure constraints, run deterministic solver, inspect draft grids, and publish atomically.
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Link
            href="/academics/setup/bell-schedule"
            className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted transition"
          >
            Configure Bell Schedule ({bellPeriodsCount} periods)
          </Link>
          {runId && (
            <Link
              href={`/academics/timetable/compare/${runId}`}
              className="rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary dark:text-[#0A84FF] hover:bg-primary/15 transition"
            >
              Side-by-Side Compare
            </Link>
          )}
        </div>
      </div>
      )}

      {bellPeriodsCount === 0 && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300">
          No active bell schedule found. Please configure period times at{" "}
          <Link href="/academics/setup/bell-schedule" className="font-semibold underline">
            Configure period times
          </Link>{" "}
          before generating.
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Stepper */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-semibold">
        {[
          { n: 1, label: "1. Config" },
          { n: 2, label: "2. Run" },
          { n: 3, label: "3. Draft Review" },
          { n: 4, label: "4. Publish" },
        ].map((s) => (
          <button
            key={s.n}
            type="button"
            onClick={() => setStep(s.n as 1 | 2 | 3 | 4)}
            className={`rounded-xl border px-3 py-2.5 text-left transition ${
              step === s.n
                ? "border-primary/40 bg-primary/10 text-primary dark:text-[#0A84FF]"
                : "border-border/60 bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Step 1: Config */}
      {step === 1 && (
        <form
          data-tour-id="cta-build-timetable"
          onSubmit={handleSaveAndGenerate}
          className="space-y-5 rounded-2xl border border-border/60 bg-card p-6 shadow-xs"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-foreground">
                Academic Year
              </label>
              <select
                value={academicYearId}
                onChange={(e) => setAcademicYearId(e.target.value)}
                required
                className="mt-1 w-full rounded-xl border border-border bg-background text-foreground px-3 py-2 text-sm"
              >
                {academicYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground">
                Effective From
              </label>
              <input
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                required
                className="mt-1 w-full rounded-xl border border-border bg-background text-foreground px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <span className="block text-sm font-medium text-foreground mb-2">
              Instructional Weekdays
            </span>
            <div className="flex flex-wrap gap-2">
              {ALL_WEEKDAYS.map((day) => (
                <button
                  key={day}
                  type="button"
                  onClick={() => toggleWeekday(day)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    weekdays.includes(day)
                      ? "border-primary bg-primary dark:bg-[#0A84FF] text-white"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {day}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-muted-foreground">
                Max Periods / Teacher / Day ({maxPeriodsPerTeacherDay})
              </label>
              <input
                type="range"
                min={1}
                max={10}
                value={maxPeriodsPerTeacherDay}
                onChange={(e) => setMaxPeriodsPerTeacherDay(Number(e.target.value))}
                className="mt-2 w-full accent-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground">
                Max Periods / Teacher / Week ({maxPeriodsPerTeacherWeek})
              </label>
              <input
                type="range"
                min={5}
                max={48}
                value={maxPeriodsPerTeacherWeek}
                onChange={(e) => setMaxPeriodsPerTeacherWeek(Number(e.target.value))}
                className="mt-2 w-full accent-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground">
                Max Consecutive Same Subject ({maxConsecutiveSameSubject})
              </label>
              <input
                type="range"
                min={1}
                max={4}
                value={maxConsecutiveSameSubject}
                onChange={(e) => setMaxConsecutiveSameSubject(Number(e.target.value))}
                className="mt-2 w-full accent-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 text-sm text-foreground sm:grid-cols-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={labRequiresLabRoom}
                onChange={(e) => setLabRequiresLabRoom(e.target.checked)}
              />
              Practical subjects require LAB room
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={matchLabCategory}
                onChange={(e) => setMatchLabCategory(e.target.checked)}
              />
              Match subject lab category to room labCategory (WP1)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={avoidTeacherGaps}
                onChange={(e) => setAvoidTeacherGaps(e.target.checked)}
              />
              Avoid idle teacher gaps
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={avoidFirstLastForHeavySubjects}
                onChange={(e) => setAvoidFirstLastForHeavySubjects(e.target.checked)}
              />
              Avoid first/last period for heavy subjects
            </label>
          </div>

          <button
            type="submit"
            disabled={busy || bellPeriodsCount === 0}
            className="rounded-xl bg-primary dark:bg-[#0A84FF] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50 transition"
          >
            {busy ? "Generating Draft Timetable..." : "Save Config & Generate Draft"}
          </button>
        </form>
      )}

      {/* Step 2 & 3: Run & Draft Review */}
      {(step === 2 || step === 3) && (
        <div className="space-y-5 rounded-2xl border border-border/60 bg-card p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/50 pb-4">
            <div>
              <p className="text-xs font-semibold uppercase text-muted-foreground">
                Run Status: {runStatus || "RUNNING"}
              </p>
              <p className="text-lg font-bold text-foreground tabular-nums">
                Quality Score: {(qualityScore * 100).toFixed(1)}%
              </p>
            </div>
            <div className="flex gap-2 flex-wrap">
              <select
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(e.target.value)}
                className="rounded-xl border border-border bg-background text-foreground px-3 py-2 text-sm"
              >
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              {!readOnly && runStatus === "DRAFT_READY" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePublish}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition"
                >
                  {busy ? "Publishing..." : "Publish Draft Timetable"}
                </button>
              )}
            </div>
          </div>

          {diagnostics.length > 0 && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4">
              <h3 className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                Pre-Flight Diagnostics ({diagnostics.length})
              </h3>
              <ul className="mt-2 list-disc pl-5 text-xs text-amber-700 dark:text-amber-200 space-y-1">
                {diagnostics.map((d, i) => (
                  <li key={i}>{d.message}</li>
                ))}
              </ul>
            </div>
          )}

          {unplacedConflicts.length > 0 && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4">
              <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                Unplaced Subject Slots ({unplacedConflicts.length})
              </h3>
              <ul className="mt-2 list-disc pl-5 text-xs text-rose-600 dark:text-rose-200 space-y-1">
                {unplacedConflicts.map((c, i) => (
                  <li key={i}>
                    {c.sectionName} — {c.subjectName} ({c.placedPeriods}/{c.requiredPeriods}):{" "}
                    {c.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-border/50">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-muted/50 text-left text-muted-foreground border-b border-border/50">
                  <th className="p-2.5 font-semibold">Day</th>
                  <th className="p-2.5 font-semibold">Period</th>
                  <th className="p-2.5 font-semibold">Subject</th>
                  <th className="p-2.5 font-semibold">Teacher</th>
                  <th className="p-2.5 font-semibold">Room</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {sectionSlots.map((slot, idx) => {
                  const palette = getSubjectColorToken(slot.subjectCode || slot.subjectName);
                  return (
                    <tr key={idx} className="hover:bg-muted/20">
                      <td className="p-2.5 font-medium text-foreground">
                        {slot.dayOfWeek}
                      </td>
                      <td className="p-2.5 font-mono tabular-nums text-muted-foreground">
                        P{slot.periodNumber} ({slot.startTime}–{slot.endTime})
                      </td>
                      <td className="p-2.5">
                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg font-semibold ${palette.badge}`}>
                          {slot.subjectName} ({slot.subjectCode})
                        </span>
                        {slot.electiveBlockGroup ? ` [${slot.electiveBlockGroup}]` : ""}
                      </td>
                      <td className="p-2.5 text-foreground">{slot.teacherName}</td>
                      <td className="p-2.5 font-mono text-muted-foreground">
                        {slot.roomNumber || "Home Room"}
                      </td>
                    </tr>
                  );
                })}
                {sectionSlots.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-muted-foreground">
                      No draft slots placed for this section.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Step 4: Published Finished State */}
      {step === 4 && publishedSummary && (
        <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-6">
          <h2 className="text-lg font-bold text-emerald-800 dark:text-emerald-300">
            Timetable published for {publishedSummary.sectionsCount} sections, effective from{" "}
            {publishedSummary.effectiveFrom}
          </h2>
          <p className="mt-1 text-sm text-emerald-700 dark:text-emerald-200">
            All active section schedules have been atomically updated and Teachers can now view their updated weekly schedule.
          </p>
          <div className="mt-4 flex gap-3 flex-wrap">
            <Link
              href="/academics"
              className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 transition"
            >
              View School Timetables
            </Link>
            <button
              type="button"
              onClick={() => setStep(1)}
              className="rounded-xl border border-emerald-500/40 bg-card px-4 py-2 text-sm font-medium text-emerald-700 dark:text-emerald-300"
            >
              Start Another Run
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
