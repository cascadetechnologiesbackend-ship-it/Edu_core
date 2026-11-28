"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Accessibility,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Grid3x3,
  Layers,
  RefreshCw,
  Send,
  Users,
} from "lucide-react";
import {
  allocateSeatingAction,
  publishSeatingAction,
} from "@/app/(admin)/exams/actions/seatingActions";
import type { SeatingProposalResult } from "@/lib/examSeatingEngine";
import type { ExamInvigilatorRole } from "@schoolmitra/database";

export interface SeatingPlannerScheduleItem {
  id: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  subjectName: string;
  classId: string;
  className: string;
  currentStatus: "NONE" | "DRAFT" | "PUBLISHED";
  currentVersion: number;
  allocatedSeatsCount: number;
  allocatedRoomsCount: number;
  cwsnAccommodatedCount: number;
}

export interface InvigilatorOption {
  userId: string;
  label: string;
}

export function SeatingPlannerClient({
  examId,
  examName,
  schedules,
  selectedScheduleId,
  initialProposal,
  invigilatorOptions,
}: {
  examId: string;
  examName: string;
  schedules: SeatingPlannerScheduleItem[];
  selectedScheduleId: string | null;
  initialProposal: SeatingProposalResult | null;
  invigilatorOptions: InvigilatorOption[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<{
    message: string;
    published: boolean;
  } | null>(null);
  const [confirmRegenerateOpen, setConfirmRegenerateOpen] = useState(false);

  const activeSchedule = schedules.find((s) => s.id === selectedScheduleId) ?? null;

  const [selectedRooms, setSelectedRooms] = useState<
    Record<
      string,
      {
        selected: boolean;
        capacityOverride: string;
        invigilatorId: string;
        invigilatorRole: ExamInvigilatorRole;
      }
    >
  >(() => {
    const map: Record<
      string,
      {
        selected: boolean;
        capacityOverride: string;
        invigilatorId: string;
        invigilatorRole: ExamInvigilatorRole;
      }
    > = {};
    for (const r of initialProposal?.proposedRooms ?? []) {
      map[r.roomId] = {
        selected: r.recommended && !r.hasConflict,
        capacityOverride: "",
        invigilatorId: "",
        invigilatorRole: "ASSISTANT",
      };
    }
    return map;
  });

  const [interleaveSections, setInterleaveSections] = useState(true);
  const [cwsnGroundFloorFirst, setCwsnGroundFloorFirst] = useState(true);
  const [separateRoomForScribe, setSeparateRoomForScribe] = useState(false);
  const [excludeHeldStudents, setExcludeHeldStudents] = useState(false);
  const [colsPerRow, setColsPerRow] = useState(5);

  const selectedRoomList = (initialProposal?.proposedRooms ?? []).filter(
    (r) => selectedRooms[r.roomId]?.selected,
  );
  const selectedTotalCapacity = selectedRoomList.reduce((sum, r) => {
    const rawOverride = selectedRooms[r.roomId]?.capacityOverride.trim();
    const overrideNum = rawOverride ? parseInt(rawOverride, 10) : NaN;
    return sum + (Number.isFinite(overrideNum) && overrideNum > 0 ? overrideNum : r.capacity);
  }, 0);
  const selectedAccessibleCapacity = selectedRoomList
    .filter((r) => r.isAccessible)
    .reduce((sum, r) => {
      const rawOverride = selectedRooms[r.roomId]?.capacityOverride.trim();
      const overrideNum = rawOverride ? parseInt(rawOverride, 10) : NaN;
      return (
        sum +
        (Number.isFinite(overrideNum) && overrideNum > 0 ? overrideNum : r.capacity)
      );
    }, 0);

  const handleScheduleSelect = (scheduleId: string) => {
    router.push(`/exams/${examId}/seating?scheduleId=${scheduleId}`);
  };

  const buildPayload = () => {
    return selectedRoomList.map((r) => {
      const cfg = selectedRooms[r.roomId]!;
      const rawCap = parseInt(cfg.capacityOverride.trim(), 10);
      return {
        roomId: r.roomId,
        capacityOverride:
          Number.isFinite(rawCap) && rawCap > 0 ? rawCap : null,
        invigilators: cfg.invigilatorId
          ? [{ userId: cfg.invigilatorId, role: cfg.invigilatorRole }]
          : [],
      };
    });
  };

  const runAllocate = (confirmRegenerate: boolean) => {
    if (!selectedScheduleId) return;
    setErrorBanner(null);
    setSuccessBanner(null);

    if (selectedRoomList.length === 0) {
      setErrorBanner("Select at least one conflict-free exam room.");
      return;
    }
    if (
      initialProposal &&
      cwsnGroundFloorFirst &&
      initialProposal.cwsnCount > selectedAccessibleCapacity
    ) {
      setErrorBanner(
        `INSUFFICIENT_ACCESSIBLE_CAPACITY: Need ${initialProposal.cwsnCount} ground-floor / accessible seats for CWSN candidates, but selected rooms only provide ${selectedAccessibleCapacity}.`,
      );
      return;
    }
    if (
      initialProposal &&
      initialProposal.totalActiveStudents > selectedTotalCapacity &&
      !excludeHeldStudents
    ) {
      setErrorBanner(
        `ROOM_CAPACITY_EXCEEDED: ${initialProposal.totalActiveStudents} students exceed selected room capacity (${selectedTotalCapacity}).`,
      );
      return;
    }

    startTransition(async () => {
      const res = await allocateSeatingAction({
        examId,
        scheduleId: selectedScheduleId,
        roomAssignments: buildPayload(),
        strategy: {
          interleaveSections,
          cwsnGroundFloorFirst,
          separateRoomForScribe,
          colsPerRow,
        },
        excludeHeldStudents,
        confirmRegenerate,
      });

      if (!res.success) {
        setErrorBanner(res.message);
        return;
      }

      setConfirmRegenerateOpen(false);
      setSuccessBanner({
        published: false,
        message: `Draft v${res.data.version} created: ${res.data.seatsAllocated} students across ${res.data.roomsCount} rooms (${res.data.cwsnAccommodated} CWSN ground-floor accommodated).`,
      });
      router.refresh();
    });
  };

  const runPublish = () => {
    if (!selectedScheduleId) return;
    setErrorBanner(null);
    setSuccessBanner(null);

    startTransition(async () => {
      const res = await publishSeatingAction({
        examId,
        scheduleId: selectedScheduleId,
      });
      if (!res.success) {
        setErrorBanner(res.message);
        return;
      }
      setSuccessBanner({
        published: true,
        message: `Seating published: ${res.data.totalSeats} students across ${res.data.roomsCount} rooms (v${res.data.version}).`,
      });
      router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <Link
            href="/exams/schedule"
            prefetch={false}
            className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            &larr; Back to Exam Schedule
          </Link>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mt-1">
            Allocate exam rooms and seats
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {examName} &bull; Assign ground-floor wheelchair-accessible seats,
            invigilators, and publish printable room grids.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {selectedScheduleId ? (
            <Link
              href={`/exams/${examId}/seating/grid/${selectedScheduleId}`}
              prefetch={false}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-300 dark:border-border/40 text-xs font-semibold text-gray-800 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-slate-800"
            >
              <Grid3x3 className="w-4 h-4" />
              View Printable Grid
            </Link>
          ) : null}
          <Link
            href={`/exams/admit-cards?examId=${examId}`}
            prefetch={false}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gray-900 dark:bg-slate-800 text-white text-xs font-semibold hover:opacity-90"
          >
            Admit Cards &amp; Gates
          </Link>
        </div>
      </div>

      {errorBanner ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorBanner}</span>
        </div>
      ) : null}

      {successBanner ? (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-800 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successBanner.message}</span>
          </div>
          {selectedScheduleId ? (
            <div className="flex items-center gap-2">
              <Link
                href={`/exams/${examId}/seating/grid/${selectedScheduleId}`}
                prefetch={false}
                className="underline font-bold"
              >
                Open Printable Grid
              </Link>
              <Link
                href={`/exams/${examId}/seating/grid/${selectedScheduleId}?mode=NOTICE_BOARD`}
                prefetch={false}
                className="underline font-bold"
              >
                Notice-Board Copy
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left rail: Scheduled papers */}
        <aside className="lg:col-span-4 space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-gray-500">
            Scheduled Papers ({schedules.length})
          </h2>
          {schedules.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-gray-300 dark:border-border/40 p-6 text-xs text-gray-500">
              No exam papers have been scheduled yet. Schedule dates first.
            </div>
          ) : (
            <div className="space-y-2">
              {schedules.map((s) => {
                const active = s.id === selectedScheduleId;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleScheduleSelect(s.id)}
                    className={`w-full text-left rounded-2xl border p-3.5 transition space-y-1.5 ${
                      active
                        ? "border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/30 ring-1 ring-indigo-500/30"
                        : "border-gray-200 dark:border-border/40 bg-white dark:bg-card hover:border-gray-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-gray-900 dark:text-white">
                        {s.subjectName}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          s.currentStatus === "PUBLISHED"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : s.currentStatus === "DRAFT"
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                              : "bg-gray-100 text-gray-600 dark:bg-slate-800 dark:text-gray-300"
                        }`}
                      >
                        {s.currentStatus === "NONE"
                          ? "UNALLOCATED"
                          : `${s.currentStatus} v${s.currentVersion}`}
                      </span>
                    </div>
                    <div className="text-[11px] text-gray-600 dark:text-gray-400">
                      {s.className} &bull; {s.examDate} &bull; {s.startTime} (
                      {s.durationMinutes}m)
                    </div>
                    {s.allocatedSeatsCount > 0 ? (
                      <div className="text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                        {s.allocatedSeatsCount} seats in {s.allocatedRoomsCount}{" "}
                        rooms ({s.cwsnAccommodatedCount} CWSN)
                      </div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {/* Right workspace */}
        <div className="lg:col-span-8 space-y-5">
          {!initialProposal || !activeSchedule ? (
            <div className="rounded-2xl border border-dashed border-gray-300 dark:border-border/40 p-10 text-center text-sm text-gray-500">
              Select a scheduled examination paper on the left to allocate rooms and seats.
            </div>
          ) : (
            <>
              {/* Live Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-2xl border border-gray-200 dark:border-border/40 bg-white dark:bg-card p-3.5">
                  <div className="text-[11px] text-gray-500">
                    Active Candidates
                  </div>
                  <div className="text-lg font-bold text-gray-900 dark:text-white mt-0.5">
                    {initialProposal.totalActiveStudents}
                  </div>
                  <div className="text-[10px] text-gray-500">
                    {initialProposal.heldStudentsCount} active holds
                  </div>
                </div>
                <div className="rounded-2xl border border-gray-200 dark:border-border/40 bg-white dark:bg-card p-3.5">
                  <div className="text-[11px] text-gray-500 flex items-center gap-1">
                    <Accessibility className="w-3.5 h-3.5 text-sky-600" />
                    CWSN Ground-Floor
                  </div>
                  <div className="text-lg font-bold text-sky-700 dark:text-sky-300 mt-0.5">
                    {initialProposal.cwsnCount}
                  </div>
                  <div className="text-[10px] text-gray-500">
                    {initialProposal.scribeCount} requiring scribe
                  </div>
                </div>
                <div className="rounded-2xl border border-gray-200 dark:border-border/40 bg-white dark:bg-card p-3.5">
                  <div className="text-[11px] text-gray-500">
                    Selected Accessible
                  </div>
                  <div
                    className={`text-lg font-bold mt-0.5 ${
                      selectedAccessibleCapacity >= initialProposal.cwsnCount
                        ? "text-emerald-700 dark:text-emerald-300"
                        : "text-rose-600"
                    }`}
                  >
                    {selectedAccessibleCapacity} seats
                  </div>
                </div>
                <div className="rounded-2xl border border-gray-200 dark:border-border/40 bg-white dark:bg-card p-3.5">
                  <div className="text-[11px] text-gray-500">
                    Selected Total Cap
                  </div>
                  <div
                    className={`text-lg font-bold mt-0.5 ${
                      selectedTotalCapacity >= initialProposal.totalActiveStudents
                        ? "text-emerald-700 dark:text-emerald-300"
                        : "text-rose-600"
                    }`}
                  >
                    {selectedTotalCapacity} seats
                  </div>
                </div>
              </div>

              {/* Strategy Controls */}
              <div className="rounded-2xl border border-gray-200 dark:border-border/40 bg-white dark:bg-card p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-gray-800 dark:text-gray-200">
                  <Layers className="w-4 h-4 text-indigo-600" />
                  Seating Strategy Controls
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={interleaveSections}
                      onChange={(e) => setInterleaveSections(e.target.checked)}
                    />
                    <span>Interleave sections round-robin</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cwsnGroundFloorFirst}
                      onChange={(e) => setCwsnGroundFloorFirst(e.target.checked)}
                    />
                    <span>CWSN ground-floor priority</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={separateRoomForScribe}
                      onChange={(e) => setSeparateRoomForScribe(e.target.checked)}
                    />
                    <span>Separate room for scribes</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={excludeHeldStudents}
                      onChange={(e) => setExcludeHeldStudents(e.target.checked)}
                    />
                    <span>Exclude held students</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <span>Seats / row:</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={colsPerRow}
                      onChange={(e) =>
                        setColsPerRow(Math.max(1, parseInt(e.target.value, 10) || 5))
                      }
                      className="w-16 px-2 py-1 rounded-lg border border-gray-300 dark:border-border/40 bg-transparent text-xs"
                    />
                  </label>
                </div>
              </div>

              {/* Room Selection List */}
              <div className="rounded-2xl border border-gray-200 dark:border-border/40 bg-white dark:bg-card p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-bold text-gray-800 dark:text-gray-200">
                    <Building2 className="w-4 h-4 text-indigo-600" />
                    Available Exam Rooms ({initialProposal.proposedRooms.length})
                  </div>
                  <span className="text-[11px] text-gray-500">
                    Wheelchair/ground-floor rooms listed first
                  </span>
                </div>

                <div className="space-y-2">
                  {initialProposal.proposedRooms.map((r) => {
                    const cfg = selectedRooms[r.roomId] ?? {
                      selected: false,
                      capacityOverride: "",
                      invigilatorId: "",
                      invigilatorRole: "ASSISTANT" as ExamInvigilatorRole,
                    };
                    return (
                      <div
                        key={r.roomId}
                        className={`rounded-xl border p-3 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                          r.hasConflict
                            ? "border-rose-200 bg-rose-50/40 dark:border-rose-900/50 dark:bg-rose-950/20 opacity-80"
                            : cfg.selected
                              ? "border-indigo-400 bg-indigo-50/40 dark:bg-indigo-950/20"
                              : "border-gray-200 dark:border-border/40"
                        }`}
                      >
                        <label className="flex items-start gap-2.5 cursor-pointer flex-1">
                          <input
                            type="checkbox"
                            disabled={r.hasConflict}
                            checked={cfg.selected}
                            onChange={(e) =>
                              setSelectedRooms((prev) => ({
                                ...prev,
                                [r.roomId]: {
                                  ...cfg,
                                  selected: e.target.checked,
                                },
                              }))
                            }
                            className="mt-1"
                          />
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-bold text-gray-900 dark:text-white">
                                {r.code} &mdash; {r.name}
                              </span>
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-gray-300 font-semibold">
                                Cap {r.capacity}
                              </span>
                              {r.isAccessible ? (
                                <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 font-semibold">
                                  <Accessibility className="w-3 h-3" />
                                  {r.floor === 0 ? "Ground Floor" : "Wheelchair"}
                                </span>
                              ) : null}
                            </div>
                            {r.hasConflict ? (
                              <div className="text-[11px] text-rose-700 dark:text-rose-300 font-medium">
                                Conflict: {r.conflictReasons.join("; ")}
                              </div>
                            ) : (
                              <div className="text-[11px] text-gray-500">
                                {r.building || "Campus"}{" "}
                                {r.floor != null ? `• Floor ${r.floor}` : ""}
                              </div>
                            )}
                          </div>
                        </label>

                        {cfg.selected ? (
                          <div className="flex items-center gap-2 flex-wrap">
                            <input
                              type="number"
                              min={1}
                              max={500}
                              placeholder={`Override (${r.capacity})`}
                              value={cfg.capacityOverride}
                              onChange={(e) =>
                                setSelectedRooms((prev) => ({
                                  ...prev,
                                  [r.roomId]: {
                                    ...cfg,
                                    capacityOverride: e.target.value,
                                  },
                                }))
                              }
                              className="w-28 px-2 py-1 rounded-lg border border-gray-300 dark:border-border/40 text-xs bg-white dark:bg-slate-900"
                            />
                            <div className="flex items-center gap-1">
                              <Users className="w-3.5 h-3.5 text-gray-400" />
                              <select
                                value={cfg.invigilatorId}
                                onChange={(e) =>
                                  setSelectedRooms((prev) => ({
                                    ...prev,
                                    [r.roomId]: {
                                      ...cfg,
                                      invigilatorId: e.target.value,
                                    },
                                  }))
                                }
                                className="px-2 py-1 rounded-lg border border-gray-300 dark:border-border/40 text-xs bg-white dark:bg-slate-900"
                              >
                                <option value="">Assign Invigilator...</option>
                                {invigilatorOptions.map((inv) => (
                                  <option key={inv.userId} value={inv.userId}>
                                    {inv.label}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={cfg.invigilatorRole}
                                onChange={(e) =>
                                  setSelectedRooms((prev) => ({
                                    ...prev,
                                    [r.roomId]: {
                                      ...cfg,
                                      invigilatorRole: e.target
                                        .value as ExamInvigilatorRole,
                                    },
                                  }))
                                }
                                className="px-2 py-1 rounded-lg border border-gray-300 dark:border-border/40 text-xs bg-white dark:bg-slate-900"
                              >
                                <option value="CHIEF">CHIEF</option>
                                <option value="ASSISTANT">ASSISTANT</option>
                                <option value="SCRIBE_SUPERVISOR">
                                  SCRIBE_SUPERVISOR
                                </option>
                              </select>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Actions Bar */}
              <div className="flex items-center justify-end gap-3">
                {activeSchedule.currentStatus === "PUBLISHED" ? (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => setConfirmRegenerateOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-amber-500 text-amber-700 dark:text-amber-300 text-xs font-bold hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Regenerate New Version
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => runAllocate(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-50"
                  >
                    <Layers className="w-4 h-4" />
                    {activeSchedule.currentStatus === "DRAFT"
                      ? "Re-allocate Draft"
                      : "Allocate Draft Seats"}
                  </button>
                )}

                {activeSchedule.currentStatus === "DRAFT" ? (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={runPublish}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                    Publish Seating Plan
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Confirm Regenerate Published Seating Modal */}
      {confirmRegenerateOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-card rounded-2xl border border-gray-200 dark:border-border/40 max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-gray-900 dark:text-white">
              Regenerate Published Seating Plan?
            </h3>
            <p className="text-xs text-gray-600 dark:text-gray-300">
              Version v{activeSchedule?.currentVersion} is currently PUBLISHED.
              Generating a new version will keep previous records immutable for
              audit history and publish/replace active seats only after you
              re-publish the new draft.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRegenerateOpen(false)}
                className="px-3.5 py-2 rounded-xl border border-gray-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={() => runAllocate(true)}
                className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
              >
                Create Version v{(activeSchedule?.currentVersion ?? 1) + 1} Draft
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
