"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";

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
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/academics/timetable/generator"
            className="text-sm font-medium text-blue-700 hover:underline"
          >
            &larr; Back to Generator
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            Compare Current vs. Draft Timetable (v{timetableVersion})
          </h1>
          <p className="text-xs text-slate-500">Run ID: {runId}</p>
        </div>

        <select
          value={sectionId}
          onChange={(e) => setSectionId(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
        >
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-3 text-base font-semibold text-slate-900">
            Current Published Timetable ({currentForSection.length} slots)
          </h2>
          <div className="space-y-2 text-xs">
            {currentForSection.map((s, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 p-2"
              >
                <span className="font-semibold">
                  {s.dayOfWeek} P{s.periodNumber}
                </span>
                <span>{s.subjectName}</span>
                <span className="text-slate-500">{s.teacherName}</span>
              </div>
            ))}
            {currentForSection.length === 0 && (
              <p className="text-slate-500">No active timetable periods published yet.</p>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-blue-200 bg-blue-50/30 p-4">
          <h2 className="mb-3 text-base font-semibold text-blue-900">
            Generated Draft ({draftForSection.length} slots)
          </h2>
          <div className="space-y-2 text-xs">
            {draftForSection.map((s, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between rounded-lg border border-blue-100 bg-white p-2"
              >
                <span className="font-semibold">
                  {s.dayOfWeek} P{s.periodNumber}
                </span>
                <span>{s.subjectName}</span>
                <span className="text-slate-500">{s.teacherName}</span>
              </div>
            ))}
            {draftForSection.length === 0 && (
              <p className="text-slate-500">No draft slots for this section.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
