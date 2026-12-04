"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { getSubjectColorToken } from "@/components/academics/QuickTimetable";

interface CompareSlot {
  sectionId: string;
  dayOfWeek: string;
  periodNumber: number;
  subjectName: string;
  teacherName: string;
  roomNumber: string | null;
}

export default function CompareTimetableClient({
  runId,
  timetableVersion,
  sections,
  currentSlots,
  draftSlots,
}: {
  runId: string;
  timetableVersion: number;
  sections: Array<{ id: string; label: string }>;
  currentSlots: CompareSlot[];
  draftSlots: CompareSlot[];
}) {
  const [sectionId, setSectionId] = useState(sections[0]?.id || "");

  const currentForSection = useMemo(
    () => currentSlots.filter((s) => s.sectionId === sectionId),
    [currentSlots, sectionId],
  );
  const draftForSection = useMemo(
    () => draftSlots.filter((s) => s.sectionId === sectionId),
    [draftSlots, sectionId],
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/academics/timetable/generator"
            className="text-sm font-medium text-primary dark:text-[#0A84FF] hover:underline"
          >
            &larr; Back to Generator
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground">
            Compare Current vs. Draft Timetable (v{timetableVersion})
          </h1>
          <p className="text-xs text-muted-foreground font-mono mt-0.5">Run ID: {runId}</p>
        </div>

        <select
          value={sectionId}
          onChange={(e) => setSectionId(e.target.value)}
          className="rounded-xl border border-border bg-card text-foreground px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
          <h2 className="mb-3 text-base font-semibold text-foreground">
            Current Published Timetable ({currentForSection.length} slots)
          </h2>
          <div className="space-y-2 text-xs">
            {currentForSection.map((s, idx) => {
              const palette = getSubjectColorToken(s.subjectName);
              return (
                <div
                  key={idx}
                  className={`relative overflow-hidden flex items-center justify-between gap-2 rounded-xl border pl-3.5 pr-3 py-2.5 ${palette.card}`}
                >
                  <span aria-hidden="true" className={`absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full ${palette.accent}`} />
                  <span className="font-semibold font-mono tabular-nums text-foreground">
                    {s.dayOfWeek.slice(0, 3)} P{s.periodNumber}
                  </span>
                  <span className={`font-semibold truncate ${palette.title}`}>{s.subjectName}</span>
                  <span className="text-muted-foreground truncate">{s.teacherName}</span>
                </div>
              );
            })}
            {currentForSection.length === 0 && (
              <p className="text-muted-foreground py-4 text-center">No active timetable periods published yet.</p>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-primary/30 dark:border-[#0A84FF]/35 bg-primary/[0.03] dark:bg-[#0A84FF]/[0.05] p-4 shadow-xs">
          <h2 className="mb-3 text-base font-semibold text-primary dark:text-[#0A84FF]">
            Generated Draft ({draftForSection.length} slots)
          </h2>
          <div className="space-y-2 text-xs">
            {draftForSection.map((s, idx) => {
              const palette = getSubjectColorToken(s.subjectName);
              return (
                <div
                  key={idx}
                  className={`relative overflow-hidden flex items-center justify-between gap-2 rounded-xl border pl-3.5 pr-3 py-2.5 ${palette.card}`}
                >
                  <span aria-hidden="true" className={`absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full ${palette.accent}`} />
                  <span className="font-semibold font-mono tabular-nums text-foreground">
                    {s.dayOfWeek.slice(0, 3)} P{s.periodNumber}
                  </span>
                  <span className={`font-semibold truncate ${palette.title}`}>{s.subjectName}</span>
                  <span className="text-muted-foreground truncate">{s.teacherName}</span>
                </div>
              );
            })}
            {draftForSection.length === 0 && (
              <p className="text-muted-foreground py-4 text-center">No draft slots for this section.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
