"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import {
  saveTimetableConfigAction,
  runTimetableGenerationAction,
  getRunDetailsAction,
  publishTimetableRunAction,
} from "./actions";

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
}: {
  academicYears: AcademicYearOption[];
  sections: SectionOption[];
  bellPeriodsCount: number;
  latestRun: LatestRunSummary | null;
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
    setStep(4);
  }

  const sectionSlots = useMemo(
    () => draftSlots.filter((s) => s.sectionId === selectedSectionId),
    [draftSlots, selectedSectionId],
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Generate the school timetable
          </h1>
          <p className="text-sm text-slate-600">
            Configure constraints, run deterministic solver, inspect draft grids, and publish atomically.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/academics/setup/bell-schedule"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Configure Bell Schedule ({bellPeriodsCount} periods)
          </Link>
          {runId && (
            <Link
              href={`/academics/timetable/compare/${runId}`}
              className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-100"
            >
              Side-by-Side Compare
            </Link>
          )}
        </div>
      </div>

      {bellPeriodsCount === 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          No active bell schedule found. Please configure period times at{" "}
          <Link href="/academics/setup/bell-schedule" className="font-semibold underline">
            Configure period times
          </Link>{" "}
          before generating.
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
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
            className={`rounded-lg border px-3 py-2 text-left ${
              step === s.n
                ? "border-blue-600 bg-blue-50 text-blue-800"
                : "border-slate-200 bg-white text-slate-600"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Step 1: Config */}
      {step === 1 && (
        <form
          onSubmit={handleSaveAndGenerate}
          className="space-y-5 rounded-xl border border-slate-200 bg-white p-6"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-700">
                Academic Year
              </label>
              <select
                value={academicYearId}
                onChange={(e) => setAcademicYearId(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {academicYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                Effective From
              </label>
              <input
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <span className="block text-sm font-medium text-slate-700 mb-2">
              Instructional Weekdays
            </span>
            <div className="flex flex-wrap gap-2">
              {ALL_WEEKDAYS.map((day) => (
                <button
                  key={day}
                  type="button"
                  onClick={() => toggleWeekday(day)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    weekdays.includes(day)
                      ? "border-blue-600 bg-blue-600 text-white"
                      : "border-slate-300 bg-white text-slate-700"
                  }`}
                >
                  {day}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Max Periods / Teacher / Day ({maxPeriodsPerTeacherDay})
              </label>
              <input
                type="range"
                min={1}
                max={10}
                value={maxPeriodsPerTeacherDay}
                onChange={(e) => setMaxPeriodsPerTeacherDay(Number(e.target.value))}
                className="mt-2 w-full"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Max Periods / Teacher / Week ({maxPeriodsPerTeacherWeek})
              </label>
              <input
                type="range"
                min={5}
                max={48}
                value={maxPeriodsPerTeacherWeek}
                onChange={(e) => setMaxPeriodsPerTeacherWeek(Number(e.target.value))}
                className="mt-2 w-full"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Max Consecutive Same Subject ({maxConsecutiveSameSubject})
              </label>
              <input
                type="range"
                min={1}
                max={4}
                value={maxConsecutiveSameSubject}
                onChange={(e) => setMaxConsecutiveSameSubject(Number(e.target.value))}
                className="mt-2 w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={labRequiresLabRoom}
                onChange={(e) => setLabRequiresLabRoom(e.target.checked)}
              />
              Practical subjects require LAB room
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={matchLabCategory}
                onChange={(e) => setMatchLabCategory(e.target.checked)}
              />
              Match subject lab category to room labCategory (WP1)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={avoidTeacherGaps}
                onChange={(e) => setAvoidTeacherGaps(e.target.checked)}
              />
              Avoid idle teacher gaps
            </label>
            <label className="flex items-center gap-2">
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
            className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {busy ? "Generating Draft Timetable..." : "Save Config & Generate Draft"}
          </button>
        </form>
      )}

      {/* Step 2 & 3: Run & Draft Review */}
      {(step === 2 || step === 3) && (
        <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">
                Run Status: {runStatus || "RUNNING"}
              </p>
              <p className="text-lg font-bold text-slate-900">
                Quality Score: {(qualityScore * 100).toFixed(1)}%
              </p>
            </div>
            <div className="flex gap-2">
              <select
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              {runStatus === "DRAFT_READY" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePublish}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {busy ? "Publishing..." : "Publish Draft Timetable"}
                </button>
              )}
            </div>
          </div>

          {diagnostics.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
              <h3 className="text-sm font-semibold text-amber-900">
                Pre-Flight Diagnostics ({diagnostics.length})
              </h3>
              <ul className="mt-2 list-disc pl-5 text-xs text-amber-800 space-y-1">
                {diagnostics.map((d, i) => (
                  <li key={i}>{d.message}</li>
                ))}
              </ul>
            </div>
          )}

          {unplacedConflicts.length > 0 && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4">
              <h3 className="text-sm font-semibold text-red-900">
                Unplaced Subject Slots ({unplacedConflicts.length})
              </h3>
              <ul className="mt-2 list-disc pl-5 text-xs text-red-800 space-y-1">
                {unplacedConflicts.map((c, i) => (
                  <li key={i}>
                    {c.sectionName} — {c.subjectName} ({c.placedPeriods}/{c.requiredPeriods}):{" "}
                    {c.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-slate-600">
                  <th className="border border-slate-200 p-2">Day</th>
                  <th className="border border-slate-200 p-2">Period</th>
                  <th className="border border-slate-200 p-2">Subject</th>
                  <th className="border border-slate-200 p-2">Teacher</th>
                  <th className="border border-slate-200 p-2">Room</th>
                </tr>
              </thead>
              <tbody>
                {sectionSlots.map((slot, idx) => (
                  <tr key={idx} className="border-b border-slate-100">
                    <td className="border border-slate-200 p-2 font-medium">
                      {slot.dayOfWeek}
                    </td>
                    <td className="border border-slate-200 p-2">
                      P{slot.periodNumber} ({slot.startTime}–{slot.endTime})
                    </td>
                    <td className="border border-slate-200 p-2">
                      {slot.subjectName} ({slot.subjectCode})
                      {slot.electiveBlockGroup ? ` [${slot.electiveBlockGroup}]` : ""}
                    </td>
                    <td className="border border-slate-200 p-2">{slot.teacherName}</td>
                    <td className="border border-slate-200 p-2">
                      {slot.roomNumber || "Home Room"}
                    </td>
                  </tr>
                ))}
                {sectionSlots.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-4 text-center text-slate-500">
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
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-6">
          <h2 className="text-lg font-bold text-emerald-900">
            Timetable published for {publishedSummary.sectionsCount} sections, effective from{" "}
            {publishedSummary.effectiveFrom}
          </h2>
          <p className="mt-1 text-sm text-emerald-800">
            All active section schedules have been atomically updated and Teachers can now view their updated weekly schedule.
          </p>
          <div className="mt-4 flex gap-3">
            <Link
              href="/academics"
              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              View School Timetables
            </Link>
            <button
              type="button"
              onClick={() => setStep(1)}
              className="rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-medium text-emerald-800"
            >
              Start Another Run
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
