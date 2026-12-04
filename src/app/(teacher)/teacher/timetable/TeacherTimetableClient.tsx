"use client";

import React, { useState } from "react";
import { getSubjectColorToken } from "@/components/academics/QuickTimetable";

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
  const subPeriodIds = new Set(proxyCovers.map((s) => s.timetablePeriodId));

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 text-foreground">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">My Timetable</h1>
        <p className="text-xs text-muted-foreground mt-0.5">
          Weekly recurring schedule with live substitution updates for {targetDate}.
        </p>
      </div>

      {proxyCovers.length > 0 && (
        <div className="rounded-2xl border border-[#FF9500]/35 dark:border-[#FF9F0A]/40 bg-[#FF9500]/10 dark:bg-[#FF9F0A]/15 p-4">
          <h2 className="text-sm font-semibold text-[#9E4400] dark:text-[#FFB340]">
            Substitution Duties Today ({proxyCovers.length})
          </h2>
          <ul className="mt-1 space-y-1 text-xs text-[#9E4400]/90 dark:text-[#FFB340]/90">
            {proxyCovers.map((sub) => (
              <li key={sub.id}>
                Proxy period ({sub.status}){sub.reason ? ` — ${sub.reason}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex gap-1.5 overflow-x-auto bg-muted/80 dark:bg-card-elevated p-1 rounded-2xl border border-border/30">
        {WEEKDAYS.map((day) => (
          <button
            key={day}
            type="button"
            onClick={() => setSelectedDay(day)}
            className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold transition min-h-[36px] ${
              selectedDay === day
                ? "bg-card-elevated dark:bg-[#3A3A3C] text-primary dark:text-[#0A84FF] shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {day.slice(0, 3)}
          </button>
        ))}
      </div>

      <div className="space-y-2.5">
        {dayPeriods.map((p) => {
          const palette = getSubjectColorToken(p.subjectCode || p.subjectName);
          const isSub = subPeriodIds.has(p.id);
          return (
            <div
              key={p.id}
              className={`relative overflow-hidden flex items-center justify-between gap-3 rounded-2xl border pl-4 pr-4 py-3.5 transition ${palette.card} ${
                isSub ? "ring-1 ring-[#FF9500]/60 dark:ring-[#FF9F0A]/60" : ""
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full ${palette.accent}`}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className={`text-sm font-semibold ${palette.title}`}>
                    P{p.periodNumber} · {p.subjectName} ({p.subjectCode})
                  </p>
                  {isSub && (
                    <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-md bg-[#FF9500]/15 text-[#9E4400] dark:bg-[#FF9F0A]/20 dark:text-[#FFB340]">
                      SUB
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {p.sectionName} {p.roomNumber ? `· Room ${p.roomNumber}` : ""}
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums font-medium text-muted-foreground shrink-0">
                {p.startTime}–{p.endTime}
              </span>
            </div>
          );
        })}
        {dayPeriods.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border/60 bg-card/50 p-6 text-center text-sm text-muted-foreground">
            No scheduled periods on {selectedDay}.
          </div>
        )}
      </div>
    </div>
  );
}
