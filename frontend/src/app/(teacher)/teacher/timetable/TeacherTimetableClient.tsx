"use client";

import React, { useState } from "react";

interface TeacherPeriodItem {
  id: string;
  dayOfWeek: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  sectionName: string;
  subjectName: string;
  subjectCode: string;
  roomNumber: string | null;
}

interface SubstitutionItem {
  id: string;
  date: string;
  timetablePeriodId: string;
  originalTeacherId: string;
  substituteTeacherId: string | null;
  reason: string | null;
  status: string;
}

const WEEKDAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
] as const;

export default function TeacherTimetableClient({
  targetDate,
  periods,
  substitutions,
  currentUserId,
}: {
  targetDate: string;
  periods: TeacherPeriodItem[];
  substitutions: SubstitutionItem[];
  currentUserId: string;
}) {
  const [selectedDay, setSelectedDay] = useState<string>("MONDAY");

  const dayPeriods = periods.filter((p) => p.dayOfWeek === selectedDay);
  const proxyCovers = substitutions.filter(
    (s) => s.substituteTeacherId === currentUserId,
  );

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4">
      <div>
        <h1 className="text-xl font-bold text-slate-900">My Timetable</h1>
        <p className="text-xs text-slate-600">
          Weekly recurring schedule with live substitution updates for {targetDate}.
        </p>
      </div>

      {proxyCovers.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <h2 className="text-sm font-semibold text-amber-900">
            Substitution Duties Today ({proxyCovers.length})
          </h2>
          <ul className="mt-1 space-y-1 text-xs text-amber-800">
            {proxyCovers.map((sub) => (
              <li key={sub.id}>
                Proxy period ({sub.status}){sub.reason ? ` — ${sub.reason}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {WEEKDAYS.map((day) => (
          <button
            key={day}
            type="button"
            onClick={() => setSelectedDay(day)}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              selectedDay === day
                ? "bg-blue-700 text-white"
                : "border border-slate-200 bg-white text-slate-700"
            }`}
          >
            {day.slice(0, 3)}
          </button>
        ))}
      </div>

      <div className="space-y-2.5">
        {dayPeriods.map((p) => (
          <div
            key={p.id}
            className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3.5"
          >
            <div>
              <p className="text-sm font-semibold text-slate-900">
                P{p.periodNumber} • {p.subjectName} ({p.subjectCode})
              </p>
              <p className="text-xs text-slate-600">
                {p.sectionName} {p.roomNumber ? `• Room ${p.roomNumber}` : ""}
              </p>
            </div>
            <span className="text-xs font-medium text-slate-500">
              {p.startTime}–{p.endTime}
            </span>
          </div>
        ))}
        {dayPeriods.length === 0 && (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
            No scheduled periods on {selectedDay}.
          </div>
        )}
      </div>
    </div>
  );
}
