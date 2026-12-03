"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";

interface AppleDobPickerProps {
  value: string; // YYYY-MM-DD
  onChange: (value: string) => void;
  minYear?: number;
  maxYear?: number;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

export function AppleDobPicker({
  value,
  onChange,
  minYear = 1995,
  maxYear = new Date().getFullYear(),
}: AppleDobPickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(() => {
    if (!value) return null;
    const [y, m, d] = value.split("-").map(Number);
    if (!y || !m || !d) return null;
    return { year: y, month: m - 1, day: d };
  }, [value]);

  const [viewYear, setViewYear] = useState<number>(parsed?.year ?? maxYear - 5);
  const [viewMonth, setViewMonth] = useState<number>(parsed?.month ?? 0);

  useEffect(() => {
    if (parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
    }
  }, [parsed]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const years = useMemo(() => {
    const arr: number[] = [];
    for (let y = maxYear; y >= minYear; y--) arr.push(y);
    return arr;
  }, [minYear, maxYear]);

  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ day: number | null }> = [];
    for (let i = 0; i < firstDayOfMonth; i++) cells.push({ day: null });
    for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d });
    return cells;
  }, [viewYear, viewMonth]);

  const selectDay = (day: number) => {
    const m = String(viewMonth + 1).padStart(2, "0");
    const d = String(day).padStart(2, "0");
    onChange(`${viewYear}-${m}-${d}`);
    setOpen(false);
  };

  const formattedDisplay = parsed
    ? `${String(parsed.day).padStart(2, "0")} ${MONTHS[parsed.month]?.slice(0, 3)} ${parsed.year}`
    : "Select Date of Birth";

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm transition-all duration-150 border min-h-[44px] cursor-pointer ${
          open
            ? "border-[#007AFF] ring-2 ring-[#007AFF]/25 bg-card"
            : "border-border/50 bg-card/60 hover:bg-card/90 hover:border-border"
        }`}
      >
        <span className={parsed ? "text-foreground font-medium font-mono" : "text-muted-foreground"}>
          {formattedDisplay}
        </span>
        <Calendar className="w-4 h-4 text-muted-foreground shrink-0" />
      </button>

      {open && (
        <div className="absolute z-50 mt-2 w-80 rounded-2xl border border-border/60 bg-popover/95 backdrop-blur-xl shadow-2xl p-4 animate-in fade-in zoom-in-95 duration-150">
          {/* Header: Month & Year Quick-Jump */}
          <div className="flex items-center justify-between gap-2 mb-3">
            <button
              type="button"
              onClick={() => {
                if (viewMonth === 0) {
                  setViewMonth(11);
                  setViewYear((y) => Math.max(minYear, y - 1));
                } else {
                  setViewMonth((m) => m - 1);
                }
              }}
              className="p-1.5 rounded-lg hover:bg-muted/70 text-muted-foreground hover:text-foreground transition cursor-pointer"
              aria-label="Previous month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5">
              <select
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className="bg-muted/60 hover:bg-muted text-foreground text-xs font-semibold rounded-lg px-2 py-1 border border-border/40 focus:outline-none cursor-pointer"
              >
                {MONTHS.map((m, idx) => (
                  <option key={m} value={idx}>
                    {m.slice(0, 3)}
                  </option>
                ))}
              </select>
              <select
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="bg-muted/60 hover:bg-muted text-foreground text-xs font-semibold rounded-lg px-2 py-1 border border-border/40 focus:outline-none cursor-pointer font-mono"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                if (viewMonth === 11) {
                  setViewMonth(0);
                  setViewYear((y) => Math.min(maxYear, y + 1));
                } else {
                  setViewMonth((m) => m + 1);
                }
              }}
              className="p-1.5 rounded-lg hover:bg-muted/70 text-muted-foreground hover:text-foreground transition cursor-pointer"
              aria-label="Next month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-1 mb-1.5">
            {WEEKDAYS.map((w) => (
              <div key={w} className="text-[11px] font-semibold text-muted-foreground text-center py-1">
                {w}
              </div>
            ))}
          </div>

          {/* Day Grid */}
          <div className="grid grid-cols-7 gap-1">
            {calendarDays.map((cell, idx) => {
              if (!cell.day) return <div key={`empty-${idx}`} />;
              const isSelected =
                parsed?.year === viewYear &&
                parsed?.month === viewMonth &&
                parsed?.day === cell.day;
              return (
                <button
                  key={cell.day}
                  type="button"
                  onClick={() => selectDay(cell.day!)}
                  className={`h-8 w-full rounded-lg text-xs font-medium transition cursor-pointer ${
                    isSelected
                      ? "bg-[#007AFF] text-white font-semibold shadow-sm"
                      : "text-foreground hover:bg-muted/80"
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-border/40">
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className="text-xs font-medium text-muted-foreground hover:text-foreground transition cursor-pointer"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setViewYear(now.getFullYear());
                setViewMonth(now.getMonth());
              }}
              className="text-xs font-semibold text-[#007AFF] hover:underline transition cursor-pointer"
            >
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
