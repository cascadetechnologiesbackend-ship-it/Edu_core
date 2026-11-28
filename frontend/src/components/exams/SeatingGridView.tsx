"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Printer,
  FileSpreadsheet,
  ShieldAlert,
  Eye,
  EyeOff,
  Users,
  Accessibility,
  CheckCircle2,
  Clock,
} from "lucide-react";
import type { SeatingGridResult } from "@/lib/examSeatingEngine";

function sanitizeCsvCell(val: string | number | null | undefined): string {
  const s = val == null ? "" : String(val);
  const neutralized = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export interface SeatingGridViewProps {
  grid: SeatingGridResult;
  basePathForModeSwitch?: string | undefined;
  backHref?: string | undefined;
  backLabel?: string | undefined;
  highlightUserId?: string | undefined;
  allowNoticeBoardToggle?: boolean | undefined;
}

export function SeatingGridView({
  grid,
  basePathForModeSwitch,
  backHref,
  backLabel = "Back",
  highlightUserId,
  allowNoticeBoardToggle = true,
}: SeatingGridViewProps) {
  const router = useRouter();
  const isNoticeBoard = grid.mode === "NOTICE_BOARD";

  const handleModeSwitch = (targetMode: "INVIGILATOR" | "NOTICE_BOARD") => {
    if (!basePathForModeSwitch) return;
    router.push(`${basePathForModeSwitch}?mode=${targetMode}`);
  };

  const handleExportCsv = () => {
    const headers = isNoticeBoard
      ? [
          "Room Code",
          "Room Name",
          "Seat No.",
          "Hall Ticket No.",
          "Roll No.",
          "Admission No.",
          "Student Name",
          "Section",
        ]
      : [
          "Room Code",
          "Room Name",
          "Seat No.",
          "Hall Ticket No.",
          "Roll No.",
          "Admission No.",
          "Student Name",
          "Section",
          "Ground Floor Required",
          "Compensatory Mins",
          "Operational Note",
        ];

    const lines = [headers.map(sanitizeCsvCell).join(",")];
    for (const room of grid.rooms) {
      for (const seat of room.seats) {
        const baseCells = [
          room.roomCode,
          room.roomName,
          seat.seatNumber,
          seat.hallTicketNumber,
          seat.rollNumber || "",
          seat.admissionNumber,
          seat.studentName,
          seat.sectionName || "",
        ];
        if (!isNoticeBoard) {
          baseCells.push(
            seat.requiresGroundFloor ? "YES" : "NO",
            String(seat.compensatoryMinutes || 0),
            seat.cwsnAccommodationNote || "",
          );
        }
        lines.push(baseCells.map(sanitizeCsvCell).join(","));
      }
    }

    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Seating_${grid.examName.replace(/[^a-zA-Z0-9_-]/g, "_")}_${grid.mode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="print:hidden flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-card border border-gray-200 dark:border-border/40 rounded-2xl p-5">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            {backHref ? (
              <Link
                href={backHref}
                prefetch={false}
                className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                &larr; {backLabel}
              </Link>
            ) : null}
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                grid.status === "PUBLISHED"
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                  : grid.status === "DRAFT"
                    ? "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                    : "bg-gray-100 text-gray-700"
              }`}
            >
              {grid.status === "PUBLISHED" ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <Clock className="w-3 h-3" />
              )}
              {grid.status} (v{grid.version})
            </span>
          </div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white mt-1">
            {isNoticeBoard
              ? "Notice-board seating display"
              : "Invigilator room seating plan"}
          </h1>
          <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">
            {grid.examName} &bull; {grid.subjectName} ({grid.className}) &bull;{" "}
            {grid.examDate} at {grid.startTime} ({grid.durationMinutes} mins)
          </p>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          {allowNoticeBoardToggle && basePathForModeSwitch ? (
            <div className="inline-flex rounded-xl border border-gray-200 dark:border-border/40 p-1 bg-gray-50 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => handleModeSwitch("INVIGILATOR")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  !isNoticeBoard
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-800"
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                Invigilator Copy
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch("NOTICE_BOARD")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  isNoticeBoard
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-800"
                }`}
              >
                <EyeOff className="w-3.5 h-3.5" />
                Notice-Board Copy
              </button>
            </div>
          ) : null}

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-300 dark:border-border/40 text-xs font-semibold text-gray-800 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-slate-800"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Sheets
          </button>
        </div>
      </div>

      {isNoticeBoard ? (
        <div className="print:hidden rounded-xl border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-800/50 px-4 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <EyeOff className="w-4 h-4 shrink-0" />
          Notice-Board Copy active: all CWSN accommodation flags, compensatory time indicators, and support notes are hidden for student privacy.
        </div>
      ) : (
        <div className="print:hidden rounded-xl border border-sky-200 bg-sky-50 dark:bg-sky-950/30 dark:border-sky-800/50 px-4 py-2.5 text-xs text-sky-900 dark:text-sky-200 flex items-center gap-2">
          <Accessibility className="w-4 h-4 shrink-0" />
          Invigilator Copy active: operational ground-floor desks, scribe authorizations, and compensatory time allowances are visible for room supervision.
        </div>
      )}

      {grid.rooms.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-300 dark:border-border/40 p-10 text-center text-sm text-gray-500">
          No seating allocations found for this examination paper yet.
        </div>
      ) : (
        <div className="space-y-8">
          {grid.rooms.map((room) => {
            const isAssignedToViewer =
              highlightUserId &&
              room.invigilators.some((inv) => inv.userId === highlightUserId);

            return (
              <section
                key={room.allocationId}
                className={`bg-white dark:bg-card border rounded-2xl p-5 space-y-4 print:break-after-page print:border-gray-300 ${
                  isAssignedToViewer
                    ? "border-emerald-500 ring-2 ring-emerald-500/20"
                    : "border-gray-200 dark:border-border/40"
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 dark:border-border/40 pb-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-base font-bold text-gray-900 dark:text-white">
                        Room {room.roomCode} &mdash; {room.roomName}
                      </h2>
                      {room.building ? (
                        <span className="text-xs text-gray-500">
                          ({room.building}
                          {room.floor != null ? `, Floor ${room.floor}` : ""})
                        </span>
                      ) : null}
                      {room.isWheelchairAccessible ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300 text-[11px] font-semibold">
                          <Accessibility className="w-3 h-3" />
                          Accessible
                        </span>
                      ) : null}
                      {isAssignedToViewer ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[11px] font-bold">
                          Your Duty Room
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {grid.examName} &bull; {grid.subjectName} &bull;{" "}
                      {grid.examDate} ({grid.startTime}) &bull;{" "}
                      {room.seatsAllocated}/{room.capacity} seats filled
                    </p>
                  </div>

                  {!isNoticeBoard && room.invigilators.length > 0 ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Users className="w-3.5 h-3.5 text-gray-400" />
                      {room.invigilators.map((inv) => (
                        <span
                          key={`${inv.userId}-${inv.role}`}
                          className="px-2 py-0.5 rounded-lg bg-gray-100 dark:bg-slate-800 text-[11px] font-medium text-gray-700 dark:text-gray-300"
                        >
                          {inv.name} ({inv.role})
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5">
                  {room.seats.map((seat) => {
                    const showOperationalCwsn =
                      !isNoticeBoard &&
                      (seat.requiresGroundFloor ||
                        seat.compensatoryMinutes > 0 ||
                        Boolean(seat.cwsnAccommodationNote));

                    return (
                      <div
                        key={seat.id}
                        className={`rounded-xl border p-2.5 text-xs space-y-1 ${
                          showOperationalCwsn
                            ? "border-sky-300 bg-sky-50/70 dark:border-sky-800 dark:bg-sky-950/30"
                            : "border-gray-200 dark:border-border/40 bg-gray-50/50 dark:bg-slate-900/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                            {seat.seatNumber}
                          </span>
                          <span className="font-mono text-[10px] text-gray-500">
                            Roll {seat.rollNumber || "—"}
                          </span>
                        </div>
                        <div className="font-semibold text-gray-900 dark:text-white truncate">
                          {seat.studentName}
                        </div>
                        <div className="text-[10px] text-gray-500 font-mono truncate">
                          {seat.hallTicketNumber}
                        </div>
                        <div className="text-[10px] text-gray-500 flex items-center justify-between">
                          <span>Adm: {seat.admissionNumber}</span>
                          {seat.sectionName ? (
                            <span>Sec {seat.sectionName}</span>
                          ) : null}
                        </div>

                        {showOperationalCwsn ? (
                          <div className="pt-1 mt-1 border-t border-sky-200 dark:border-sky-800 text-[10px] text-sky-900 dark:text-sky-200 font-medium flex items-start gap-1">
                            <ShieldAlert className="w-3 h-3 shrink-0 mt-0.5 text-sky-600" />
                            <span>
                              {seat.cwsnAccommodationNote ||
                                [
                                  seat.requiresGroundFloor
                                    ? "Ground-floor desk"
                                    : null,
                                  seat.compensatoryMinutes > 0
                                    ? `+${seat.compensatoryMinutes}m`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                            </span>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
