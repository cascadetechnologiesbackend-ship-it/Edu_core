"use client";

import { toast } from "sonner";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  Clock,
  Plus,
  Edit2,
  Trash2,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Layers,
  AlertCircle,
  RotateCcw,
  Copy,
  Sparkles,
  Sun,
  CalendarDays,
  ChevronDown,
  AlertTriangle,
} from "lucide-react";
import {
  getBellScheduleWithMeta,
  saveBellScheduleCascadeAction,
  retimeInstructionalPeriodsAction,
  deleteBellSchedulePeriod,
  applyBellScheduleToWingAction,
  resetBellScheduleToDefaultAction,
  cloneWeekdayToSaturdayAction,
  type BellMutationResult,
} from "../../actions/timetable.actions";
import { AppModal } from "@/components/ui/AppModal";
import {
  formatTime12h,
  computeBellCascadeSlots,
  computeRetimeSlots,
  computeRetimeByPeriodType,
  type BellPeriodType,
  type BellScheduleProfile,
} from "@/lib/academicsClientHelpers";

type BellPeriod = {
  id: string;
  classId?: string | null;
  dayPattern?: "WEEKDAY" | "SATURDAY";
  periodNumber: number;
  name: string;
  startTime: string;
  endTime: string;
  periodType: BellPeriodType;
  isActive: boolean;
};

type ClassItem = {
  id: string;
  gradeLevel: string;
  displayName: string;
  sortOrder: number;
};

type WingKey = "NURSERY_UKG" | "CLASS_1_5" | "CLASS_6_8" | "CLASS_9_10" | "CLASS_11_12";

const WING_META: Record<WingKey, { label: string; shortLabel: string }> = {
  NURSERY_UKG: { label: "Pre-Primary Wing (Nursery – UKG)", shortLabel: "Pre-Primary" },
  CLASS_1_5: { label: "Primary Wing (Classes 1 – 5)", shortLabel: "Primary Wing" },
  CLASS_6_8: { label: "Middle Wing (Classes 6 – 8)", shortLabel: "Middle Wing" },
  CLASS_9_10: { label: "Secondary Wing (Classes 9 – 10)", shortLabel: "Secondary Wing" },
  CLASS_11_12: { label: "Senior Secondary (Classes 11 – 12)", shortLabel: "Senior Secondary" },
};

function getWingForClass(gradeLevel: string): WingKey {
  if (gradeLevel === "NURSERY" || gradeLevel === "LKG" || gradeLevel === "UKG") {
    return "NURSERY_UKG";
  }
  const m = gradeLevel.match(/^CLASS_(\d+)$/);
  const n = m ? Number(m[1]) : 1;
  if (n <= 5) return "CLASS_1_5";
  if (n <= 8) return "CLASS_6_8";
  if (n <= 10) return "CLASS_9_10";
  return "CLASS_11_12";
}

function toMinutes(hhmm: string): number {
  const [h = 0, m = 0] = String(hhmm).slice(0, 5).split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function addMinutes(hhmm: string, mins: number): string {
  const total = toMinutes(hhmm) + mins;
  const clamped = Math.max(0, Math.min(23 * 60 + 59, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const DEFAULT_PERIOD_META = {
  label: "Regular Class",
  badge:
    "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20",
  bar: "bg-blue-500/80 dark:bg-blue-500/70",
};

const PERIOD_TYPE_LABELS: Record<
  BellPeriodType,
  { label: string; badge: string; bar: string }
> = {
  REGULAR: DEFAULT_PERIOD_META,
  ASSEMBLY: {
    label: "Morning Assembly",
    badge:
      "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20",
    bar: "bg-amber-500/80 dark:bg-amber-500/70",
  },
  BREAK: {
    label: "Short Break",
    badge: "bg-muted text-muted-foreground border-border/60",
    bar: "bg-slate-400/70 dark:bg-slate-500/70",
  },
  LUNCH: {
    label: "Lunch Break",
    badge:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20",
    bar: "bg-emerald-500/80 dark:bg-emerald-500/70",
  },
  LAB: {
    label: "Practical Lab",
    badge:
      "bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/20",
    bar: "bg-purple-500/80 dark:bg-purple-500/70",
  },
  PT: {
    label: "Physical Training",
    badge:
      "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/20",
    bar: "bg-orange-500/80 dark:bg-orange-500/70",
  },
  LIBRARY: {
    label: "Library Period",
    badge:
      "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/20",
    bar: "bg-indigo-500/80 dark:bg-indigo-500/70",
  },
  FREE: {
    label: "Free / Study Period",
    badge: "bg-muted/60 text-muted-foreground border-border/40",
    bar: "bg-muted-foreground/40",
  },
  ZERO_PERIOD: {
    label: "Zero Period / Homeroom",
    badge: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/20",
    bar: "bg-cyan-500/80 dark:bg-cyan-500/70",
  },
  SNACK_BREAK: {
    label: "Afternoon Snack Break",
    badge: "bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/20",
    bar: "bg-teal-500/75 dark:bg-teal-500/65",
  },
  REMEDIAL: {
    label: "Remedial / Coaching",
    badge: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20",
    bar: "bg-rose-500/80 dark:bg-rose-500/70",
  },
  PREP: {
    label: "Supervised Study Prep",
    badge: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/20",
    bar: "bg-violet-500/80 dark:bg-violet-500/70",
  },
  ACTIVITY: {
    label: "Clubs / SUPW / CAS",
    badge: "bg-pink-500/10 text-pink-700 dark:text-pink-300 border-pink-500/20",
    bar: "bg-pink-500/80 dark:bg-pink-500/70",
  },
  EVENING_GAMES: {
    label: "Evening Games / Sports",
    badge: "bg-lime-500/10 text-lime-700 dark:text-lime-300 border-lime-500/20",
    bar: "bg-lime-600/80 dark:bg-lime-500/70",
  },
};

export default function BellScheduleClient({
  initialPeriods,
  initialSource,
  initialClassId,
  initialDayPattern,
  classes,
  schoolBoard,
  isAdmin,
  embedded = false,
  readOnly = false,
}: {
  initialPeriods: BellPeriod[];
  initialSource: "CLASS_CUSTOM" | "SCHOOL_DEFAULT";
  initialClassId: string | null;
  initialDayPattern: "WEEKDAY" | "SATURDAY";
  classes: ClassItem[];
  schoolBoard: string;
  isAdmin: boolean;
  embedded?: boolean;
  readOnly?: boolean;
}) {
  const effectiveIsAdmin = isAdmin && !readOnly;
  const [selectedClassId, setSelectedClassId] = useState<string | null>(initialClassId);
  const [dayPattern, setDayPattern] = useState<"WEEKDAY" | "SATURDAY">(initialDayPattern);
  const [scheduleProfile, setScheduleProfile] = useState<BellScheduleProfile>("STANDARD_DAY");
  const [periods, setPeriods] = useState<BellPeriod[]>(initialPeriods);
  const [source, setSource] = useState<"CLASS_CUSTOM" | "SCHOOL_DEFAULT">(initialSource);
  const [isPending, startTransition] = useTransition();

  const [showModal, setShowModal] = useState(false);
  const [editingPeriod, setEditingPeriod] = useState<BellPeriod | null>(null);
  const [autoShiftSubsequent, setAutoShiftSubsequent] = useState(true);
  const [editDurationScope, setEditDurationScope] = useState<"SINGLE" | "CLASS_TYPE" | "WING_TYPE">("SINGLE");
  const [retimeOpen, setRetimeOpen] = useState(false);
  const [retimePeriodType, setRetimePeriodType] = useState<BellPeriodType | "ALL_INSTRUCTIONAL">("REGULAR");
  const [retimeMinutes, setRetimeMinutes] = useState<number>(60);
  const [retimeApplyToWing, setRetimeApplyToWing] = useState(false);
  const [conflictBanner, setConflictBanner] = useState<{
    message: string;
    conflicts: NonNullable<BellMutationResult["conflicts"]>;
    retryAction: () => void;
  } | null>(null);
  const [formData, setFormData] = useState({
    periodNumber: 1,
    name: "Period 1",
    startTime: "08:00",
    endTime: "08:40",
    periodType: "REGULAR" as BellPeriodType,
  });

  const sortedPeriods = useMemo(
    () => [...periods].sort((a, b) => a.periodNumber - b.periodNumber),
    [periods],
  );

  const selectedClass = useMemo(
    () => classes.find((c) => c.id === selectedClassId) ?? null,
    [classes, selectedClassId],
  );

  const wingGroupedClasses = useMemo(() => {
    const groups: Record<WingKey, ClassItem[]> = {
      NURSERY_UKG: [],
      CLASS_1_5: [],
      CLASS_6_8: [],
      CLASS_9_10: [],
      CLASS_11_12: [],
    };
    for (const c of classes) {
      groups[getWingForClass(c.gradeLevel)].push(c);
    }
    return groups;
  }, [classes]);

  const currentWingKey = selectedClass ? getWingForClass(selectedClass.gradeLevel) : null;
  const siblingWingClasses = useMemo(() => {
    if (!currentWingKey || !selectedClassId) return [];
    return wingGroupedClasses[currentWingKey].filter((c) => c.id !== selectedClassId);
  }, [currentWingKey, selectedClassId, wingGroupedClasses]);

  const timelineStats = useMemo(() => {
    if (sortedPeriods.length === 0) {
      return {
        firstBell: "—",
        dispersal: "—",
        instructionalMins: 0,
        instructionalCount: 0,
        totalMins: 1,
      };
    }
    const firstBell = formatTime12h(sortedPeriods[0]!.startTime);
    const dispersal = formatTime12h(sortedPeriods[sortedPeriods.length - 1]!.endTime);
    let instructionalMins = 0;
    let instructionalCount = 0;
    let totalMins = 0;
    for (const p of sortedPeriods) {
      const dur = Math.max(5, toMinutes(p.endTime) - toMinutes(p.startTime));
      totalMins += dur;
      if (
        p.periodType !== "BREAK" &&
        p.periodType !== "LUNCH" &&
        p.periodType !== "ASSEMBLY" &&
        p.periodType !== "SNACK_BREAK"
      ) {
        instructionalMins += dur;
        instructionalCount += 1;
      }
    }
    return {
      firstBell,
      dispersal,
      instructionalMins,
      instructionalCount,
      totalMins: Math.max(1, totalMins),
    };
  }, [sortedPeriods]);

  const cascadePreview = useMemo(() => {
    return computeBellCascadeSlots({
      periods: sortedPeriods,
      editingId: editingPeriod?.id ?? null,
      updated: {
        periodNumber: formData.periodNumber,
        name: formData.name,
        startTime: formData.startTime,
        endTime: formData.endTime,
        periodType: formData.periodType,
      },
      autoShiftSubsequent: Boolean(editingPeriod) && autoShiftSubsequent,
    });
  }, [sortedPeriods, editingPeriod, formData, autoShiftSubsequent]);

  const editedDurationMins = toMinutes(formData.endTime) - toMinutes(formData.startTime);

  const modalTypeRetimePreview = useMemo(
    () =>
      computeRetimeByPeriodType(
        sortedPeriods,
        formData.periodType,
        editedDurationMins,
      ),
    [sortedPeriods, formData.periodType, editedDurationMins],
  );

  const inlineValidationError =
    editingPeriod && editDurationScope !== "SINGLE"
      ? modalTypeRetimePreview.ok
        ? null
        : modalTypeRetimePreview.error
      : cascadePreview.ok
        ? null
        : cascadePreview.error;

  const retimePreview = useMemo(
    () => computeRetimeByPeriodType(sortedPeriods, retimePeriodType, retimeMinutes),
    [sortedPeriods, retimePeriodType, retimeMinutes],
  );

  const hasSubsequentPeriods = useMemo(() => {
    if (!editingPeriod) return false;
    return sortedPeriods.some((p) => p.periodNumber > editingPeriod.periodNumber);
  }, [editingPeriod, sortedPeriods]);

  const reloadSchedule = async (
    nextClassId: string | null,
    nextDayPattern: "WEEKDAY" | "SATURDAY",
  ) => {
    const res = await getBellScheduleWithMeta({
      classId: nextClassId,
      dayPattern: nextDayPattern,
    });
    setPeriods(res.periods as BellPeriod[]);
    setSource(res.source);
  };

  const handleScopeChange = (nextClassId: string | null, nextPattern: "WEEKDAY" | "SATURDAY") => {
    setSelectedClassId(nextClassId);
    setDayPattern(nextPattern);
    startTransition(async () => {
      try {
        await reloadSchedule(nextClassId, nextPattern);
      } catch (err: any) {
        toast.error(err?.message || "Failed to load bell schedule");
      }
    });
  };

  const handleOpenAdd = () => {
    setEditingPeriod(null);
    setAutoShiftSubsequent(false);
    setEditDurationScope("SINGLE");
    const maxNum =
      sortedPeriods.length > 0
        ? Math.max(...sortedPeriods.map((p) => p.periodNumber))
        : 0;
    const nextNum = maxNum + 1;
    const lastEnd =
      sortedPeriods.length > 0
        ? sortedPeriods[sortedPeriods.length - 1]!.endTime.slice(0, 5)
        : "08:00";
    setFormData({
      periodNumber: nextNum,
      name: `Period ${nextNum}`,
      startTime: lastEnd,
      endTime: addMinutes(lastEnd, 40),
      periodType: "REGULAR",
    });
    setShowModal(true);
  };

  const handleOpenEdit = (p: BellPeriod) => {
    setEditingPeriod(p);
    setAutoShiftSubsequent(true);
    setEditDurationScope("SINGLE");
    setFormData({
      periodNumber: p.periodNumber,
      name: p.name,
      startTime: p.startTime.slice(0, 5),
      endTime: p.endTime.slice(0, 5),
      periodType: p.periodType,
    });
    setShowModal(true);
  };

  const handleMutationOutcome = async (
    res: BellMutationResult,
    successText: string,
    retryForce: () => void,
    targetPattern: "WEEKDAY" | "SATURDAY" = dayPattern,
  ) => {
    if (!res.success) {
      if (res.errorType === "TIMETABLE_CONFLICT" && res.conflicts) {
        setConflictBanner({
          message: res.error || "Cross-class timetable conflict detected.",
          conflicts: res.conflicts,
          retryAction: retryForce,
        });
        toast.error(res.error || "Cross-class timetable conflict detected.");
        return false;
      }
      toast.error(res.error || res.message || "Failed to update bell schedule");
      return false;
    }
    setConflictBanner(null);
    await reloadSchedule(selectedClassId, targetPattern);
    const syncNote =
      res.syncedTimetableCount && res.syncedTimetableCount > 0
        ? ` Synced ${res.syncedTimetableCount} scheduled timetable slot(s).`
        : "";
    toast.success(`${successText}${syncNote}`);
    return true;
  };

  const submitSavePeriod = (forceSync = false) => {
    startTransition(async () => {
      try {
        if (editingPeriod && editDurationScope !== "SINGLE") {
          const wingIds =
            editDurationScope === "WING_TYPE" && selectedClassId
              ? [selectedClassId, ...siblingWingClasses.map((c) => c.id)]
              : undefined;
          const res = await retimeInstructionalPeriodsAction({
            classId: selectedClassId,
            targetClassIds: wingIds,
            dayPattern,
            periodType: formData.periodType,
            targetMinutes: editedDurationMins,
            forceSync,
          });
          const typeLabel = PERIOD_TYPE_LABELS[formData.periodType]?.label || formData.periodType;
          const scopeText =
            editDurationScope === "WING_TYPE" && currentWingKey
              ? `across ${WING_META[currentWingKey].shortLabel}`
              : selectedClass
                ? `for ${selectedClass.displayName}`
                : "for School-Wide Default";
          const ok = await handleMutationOutcome(
            res,
            `Updated all ${typeLabel} periods to ${editedDurationMins}m ${scopeText}.`,
            () => submitSavePeriod(true),
          );
          if (ok) setShowModal(false);
          return;
        }

        const res = await saveBellScheduleCascadeAction({
          ...(editingPeriod ? { id: editingPeriod.id } : {}),
          classId: selectedClassId,
          dayPattern,
          periodNumber: formData.periodNumber,
          name: formData.name,
          startTime: formData.startTime,
          endTime: formData.endTime,
          periodType: formData.periodType,
          autoShiftSubsequent: Boolean(editingPeriod) && autoShiftSubsequent,
          forceSync,
        });
        const ok = await handleMutationOutcome(
          res,
          editingPeriod ? "Bell period updated." : "Bell period added.",
          () => submitSavePeriod(true),
        );
        if (ok) setShowModal(false);
      } catch (err: any) {
        toast.error(err?.message || "Failed to save period");
      }
    });
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (inlineValidationError) {
      toast.error(inlineValidationError);
      return;
    }
    submitSavePeriod(false);
  };

  const handleApplyRetime = (forceSync = false) => {
    if (!retimePreview.ok) {
      toast.error(retimePreview.error);
      return;
    }
    startTransition(async () => {
      try {
        const wingIds =
          retimeApplyToWing && selectedClassId && siblingWingClasses.length > 0
            ? [selectedClassId, ...siblingWingClasses.map((c) => c.id)]
            : undefined;
        const res = await retimeInstructionalPeriodsAction({
          classId: selectedClassId,
          targetClassIds: wingIds,
          dayPattern,
          periodType: retimePeriodType,
          targetMinutes: retimeMinutes,
          forceSync,
        });
        const ok = await handleMutationOutcome(
          res,
          `Updated ${retimePreview.updatedCount} period(s) to ${retimeMinutes}m${
            wingIds && currentWingKey ? ` across ${WING_META[currentWingKey].shortLabel}` : ""
          }.`,
          () => handleApplyRetime(true),
        );
        if (ok) setRetimeOpen(false);
      } catch (err: any) {
        toast.error(err?.message || "Failed to re-time periods");
      }
    });
  };

  const handleDelete = (id: string) => {
    if (!confirm("Deactivate this period from the bell schedule?")) return;
    startTransition(async () => {
      try {
        await deleteBellSchedulePeriod(id);
        await reloadSchedule(selectedClassId, dayPattern);
        toast.success("Period removed.");
      } catch (err: any) {
        toast.error(err?.message || "Failed to delete period");
      }
    });
  };

  const handleApplyToWing = (forceSync = false) => {
    if (!selectedClassId || !currentWingKey || siblingWingClasses.length === 0) return;
    const targetIds = siblingWingClasses.map((c) => c.id);
    startTransition(async () => {
      try {
        const res = await applyBellScheduleToWingAction(selectedClassId, targetIds, dayPattern, forceSync);
        await handleMutationOutcome(
          res,
          `Applied ${selectedClass?.displayName} ${dayPattern.toLowerCase()} schedule to ${targetIds.length} sibling class(es) in ${WING_META[currentWingKey].shortLabel}.`,
          () => handleApplyToWing(true),
        );
      } catch (err: any) {
        toast.error(err?.message || "Failed to apply schedule to wing");
      }
    });
  };

  const PROFILE_LABELS: Record<BellScheduleProfile, string> = {
    STANDARD_DAY: "Standard Day",
    EXTENDED_DAY: "Extended Day (to 6 PM)",
    MORNING_SHIFT: "Morning Shift (7 AM–1 PM)",
    AFTERNOON_SHIFT: "Afternoon Shift (12:30–6 PM)",
  };

  const handleResetToDefault = (forceSync = false) => {
    const scopeLabel = selectedClass ? selectedClass.displayName : "School-Wide Fallback";
    if (
      !forceSync &&
      !confirm(
        `Load ${schoolBoard} ${PROFILE_LABELS[scheduleProfile]} defaults for ${scopeLabel} (${dayPattern === "SATURDAY" ? "Saturday Half-Day" : "Weekday"})?`,
      )
    ) {
      return;
    }
    startTransition(async () => {
      try {
        const res = await resetBellScheduleToDefaultAction(
          selectedClassId,
          dayPattern,
          scheduleProfile,
          forceSync,
        );
        await handleMutationOutcome(
          res,
          `Loaded ${schoolBoard} ${PROFILE_LABELS[scheduleProfile]} bell schedule.`,
          () => handleResetToDefault(true),
        );
      } catch (err: any) {
        toast.error(err?.message || "Failed to reset bell schedule");
      }
    });
  };

  const handleCloneWeekdayToSaturday = (forceSync = false) => {
    startTransition(async () => {
      try {
        const res = await cloneWeekdayToSaturdayAction(selectedClassId, forceSync);
        await handleMutationOutcome(
          res,
          "Created Saturday Half-Day schedule from Weekday periods.",
          () => handleCloneWeekdayToSaturday(true),
          "SATURDAY",
        );
      } catch (err: any) {
        toast.error(err?.message || "Failed to create Saturday half-day schedule");
      }
    });
  };

  return (
    <div className="space-y-5">
      {/* ─── Breadcrumb & Top Bar ─────────────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          {!embedded && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <Link
              href="/academics"
              className="hover:text-primary transition flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Academics Hub
            </Link>
            <span>/</span>
            <span>Setup</span>
            <span>/</span>
            <span className="text-foreground font-medium">Bell Schedule Studio</span>
          </div>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            {!embedded && (
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                Bell Schedule Studio
              </h1>
            )}
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-muted text-muted-foreground border border-border/60">
              {schoolBoard}
            </span>
            {selectedClassId && (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                  source === "CLASS_CUSTOM"
                    ? "bg-primary/10 text-primary border-primary/25"
                    : "bg-muted/70 text-muted-foreground border-border/60"
                }`}
              >
                <Layers className="w-3 h-3" />
                {source === "CLASS_CUSTOM"
                  ? `Custom for ${selectedClass?.displayName || "Class"}`
                  : "Inherited from School-Wide Default"}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Configure class-wise weekday and Saturday half-day bell timings. Clash detection automatically uses exact time-interval overlaps.
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            {dayPattern === "SATURDAY" && (
              <button
                type="button"
                onClick={() => handleCloneWeekdayToSaturday(false)}
                disabled={isPending}
                className="px-3 py-2 rounded-xl text-xs font-semibold border border-border/60 bg-card hover:bg-muted/50 text-foreground transition flex items-center gap-1.5 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                Auto-Create Half-Day
              </button>
            )}
            {selectedClassId && siblingWingClasses.length > 0 && (
              <button
                type="button"
                onClick={() => handleApplyToWing(false)}
                disabled={isPending || sortedPeriods.length === 0}
                className="px-3 py-2 rounded-xl text-xs font-semibold border border-border/60 bg-card hover:bg-muted/50 text-foreground transition flex items-center gap-1.5 disabled:opacity-50"
              >
                <Copy className="w-3.5 h-3.5 text-primary" />
                Apply to Wing ({siblingWingClasses.length})
              </button>
            )}
            <select
              aria-label="Schedule Profile"
              value={scheduleProfile}
              onChange={(e) => setScheduleProfile(e.target.value as BellScheduleProfile)}
              disabled={isPending}
              className="px-2.5 py-2 rounded-xl text-xs font-semibold border border-border/60 bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="STANDARD_DAY">Standard Day</option>
              <option value="EXTENDED_DAY">Extended Day (to 6 PM)</option>
              <option value="MORNING_SHIFT">Morning Shift (7 AM–1 PM)</option>
              <option value="AFTERNOON_SHIFT">Afternoon Shift (12:30–6 PM)</option>
            </select>
            <button
              type="button"
              onClick={() => handleResetToDefault(false)}
              disabled={isPending}
              className="px-3 py-2 rounded-xl text-xs font-semibold border border-border/60 bg-card hover:bg-muted/50 text-muted-foreground hover:text-foreground transition flex items-center gap-1.5 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Apply Preset
            </button>
            <button
              type="button"
              onClick={handleOpenAdd}
              disabled={isPending}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-primary hover:bg-primary/95 text-primary-foreground transition shadow-xs flex items-center gap-1.5 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" /> Add Period
            </button>
          </div>
        )}
      </div>

      {/* ─── Scope Controls: Wing-Grouped Class Selector + Day Pattern ────── */}
      <div className="bg-card border border-border/50 rounded-2xl p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
          <label
            htmlFor="bell-class-selector"
            className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground whitespace-nowrap"
          >
            Schedule Scope
          </label>
          <select
            id="bell-class-selector"
            value={selectedClassId ?? "__SCHOOL_WIDE__"}
            onChange={(e) => {
              const val = e.target.value === "__SCHOOL_WIDE__" ? null : e.target.value;
              handleScopeChange(val, dayPattern);
            }}
            disabled={isPending}
            className="w-full sm:max-w-xs rounded-xl border border-border/60 bg-background px-3 py-2 text-xs font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            <option value="__SCHOOL_WIDE__">School-Wide Fallback (All Classes)</option>
            {(Object.keys(WING_META) as WingKey[]).map((wing) => {
              const list = wingGroupedClasses[wing];
              if (!list || list.length === 0) return null;
              return (
                <optgroup key={wing} label={WING_META[wing].label}>
                  {list.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.displayName}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </div>

        {/* Apple HIG Segmented Control for Weekday / Saturday */}
        <div className="inline-flex p-1 rounded-xl bg-muted/70 border border-border/50 self-start md:self-auto">
          <button
            type="button"
            onClick={() => handleScopeChange(selectedClassId, "WEEKDAY")}
            disabled={isPending}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${
              dayPattern === "WEEKDAY"
                ? "bg-card text-foreground shadow-xs border border-border/40"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            Weekdays (Mon–Fri)
          </button>
          <button
            type="button"
            onClick={() => handleScopeChange(selectedClassId, "SATURDAY")}
            disabled={isPending}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${
              dayPattern === "SATURDAY"
                ? "bg-card text-foreground shadow-xs border border-border/40"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Sun className="w-3.5 h-3.5 text-amber-500" />
            Saturday Half-Day
          </button>
        </div>
      </div>

      {/* ─── Proportional Day Timeline Strip ──────────────────────────────── */}
      <div className="bg-card border border-border/50 rounded-2xl p-4 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-4">
            <div>
              <span className="text-[11px] text-muted-foreground block">First Bell</span>
              <span className="font-mono font-bold text-foreground">
                {timelineStats.firstBell}
              </span>
            </div>
            <div className="h-6 w-px bg-border/60" />
            <div>
              <span className="text-[11px] text-muted-foreground block">Instructional</span>
              <span className="font-semibold text-foreground">
                {timelineStats.instructionalCount} periods ·{" "}
                {Math.floor(timelineStats.instructionalMins / 60)}h{" "}
                {timelineStats.instructionalMins % 60}m
              </span>
            </div>
            <div className="h-6 w-px bg-border/60" />
            <div>
              <span className="text-[11px] text-muted-foreground block">Dispersal</span>
              <span className="font-mono font-bold text-foreground">
                {timelineStats.dispersal}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isAdmin && sortedPeriods.length > 0 && (
              <button
                type="button"
                onClick={() => setRetimeOpen((prev) => !prev)}
                disabled={isPending}
                className="px-3 py-1.5 rounded-xl text-[11px] font-semibold border border-border/60 bg-background hover:bg-muted/60 text-foreground transition inline-flex items-center gap-1"
              >
                <Clock className="w-3 h-3 text-primary" />
                Period Length
                <ChevronDown className="w-3 h-3 text-muted-foreground" />
              </button>
            )}
            {isPending && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" /> Syncing…
              </span>
            )}
          </div>
        </div>

        {retimeOpen && isAdmin && sortedPeriods.length > 0 && (
          <div className="rounded-xl border border-border/60 bg-muted/30 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-foreground">
                Batch Update Period Duration by Period Type
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="Target Period Type"
                  value={retimePeriodType}
                  onChange={(e) => setRetimePeriodType(e.target.value as any)}
                  className="rounded-lg border border-border/60 bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground"
                >
                  <option value="REGULAR">Regular Class</option>
                  <option value="LAB">Practical Lab</option>
                  <option value="PT">Physical Training</option>
                  <option value="LIBRARY">Library Period</option>
                  <option value="REMEDIAL">Remedial / Coaching</option>
                  <option value="PREP">Supervised Study Prep</option>
                  <option value="ACTIVITY">Clubs / SUPW / CAS</option>
                  <option value="BREAK">Short Break</option>
                  <option value="LUNCH">Lunch Break</option>
                  <option value="ALL_INSTRUCTIONAL">All Teaching Periods</option>
                </select>
                {[35, 40, 45, 50, 60].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setRetimeMinutes(mins)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                      retimeMinutes === mins
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-card text-foreground border-border/60 hover:bg-muted"
                    }`}
                  >
                    {mins === 60 ? "60m (1h)" : `${mins}m`}
                  </button>
                ))}
                <input
                  type="number"
                  min={5}
                  max={180}
                  value={retimeMinutes}
                  onChange={(e) => setRetimeMinutes(parseInt(e.target.value, 10) || 40)}
                  className="w-16 rounded-lg border border-border/60 bg-card px-2 py-1 text-[11px] font-mono text-foreground"
                />
                <span className="text-[11px] text-muted-foreground">min</span>
              </div>
              {selectedClassId && currentWingKey && siblingWingClasses.length > 0 && (
                <label className="flex items-center gap-2 text-[11px] font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={retimeApplyToWing}
                    onChange={(e) => setRetimeApplyToWing(e.target.checked)}
                    className="rounded border-border text-primary focus:ring-primary"
                  />
                  <span>
                    Apply to entire <strong>{WING_META[currentWingKey].shortLabel}</strong> ({siblingWingClasses.length + 1} classes)
                  </span>
                </label>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {retimePreview.ok ? (
                <span className="text-[11px] font-medium text-muted-foreground">
                  {retimePreview.updatedCount} matching period(s) → {retimeMinutes}m · Dispersal:{" "}
                  <strong className="text-foreground font-mono">
                    {formatTime12h(retimePreview.newDispersal)}
                  </strong>
                </span>
              ) : (
                <span className="text-[11px] font-medium text-destructive">
                  {retimePreview.error}
                </span>
              )}
              <button
                type="button"
                disabled={isPending || !retimePreview.ok || (retimePreview.ok && retimePreview.updatedCount === 0)}
                onClick={() => handleApplyRetime(false)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-primary text-primary-foreground disabled:opacity-50"
              >
                Apply
              </button>
            </div>
          </div>
        )}

        {sortedPeriods.length > 0 ? (
          <div className="flex w-full h-7 rounded-xl overflow-hidden bg-muted/40 border border-border/40 gap-px p-0.5">
            {sortedPeriods.map((p) => {
              const dur = Math.max(5, toMinutes(p.endTime) - toMinutes(p.startTime));
              const pct = (dur / timelineStats.totalMins) * 100;
              const meta = PERIOD_TYPE_LABELS[p.periodType] ?? DEFAULT_PERIOD_META;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => isAdmin && handleOpenEdit(p)}
                  title={`${p.name} · ${formatTime12h(p.startTime)}–${formatTime12h(p.endTime)} (${dur}m)`}
                  style={{ width: `${pct}%` }}
                  className={`${meta.bar} h-full rounded-lg text-[10px] font-bold text-white flex items-center justify-center truncate px-1 transition hover:opacity-90`}
                >
                  {pct >= 6 ? p.name.replace("Period ", "P") : ""}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="h-7 rounded-xl bg-muted/40 border border-dashed border-border/60 flex items-center justify-center text-[11px] text-muted-foreground">
            No periods configured for this scope.
          </div>
        )}
      </div>

      {/* ─── Cross-Class Conflict Error Boundary Banner ───────────────────── */}
      {conflictBanner && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-2"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Cross-Class Timetable Conflict</p>
                <p className="text-[11px] opacity-90">{conflictBanner.message}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={conflictBanner.retryAction}
                disabled={isPending}
                className="px-3 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-bold hover:bg-amber-700 disabled:opacity-50"
              >
                Force Save & Sync Anyway
              </button>
              <button
                type="button"
                onClick={() => setConflictBanner(null)}
                className="text-[11px] font-semibold hover:underline"
              >
                Dismiss
              </button>
            </div>
          </div>
          {conflictBanner.conflicts.length > 0 && (
            <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
              {conflictBanner.conflicts.slice(0, 5).map((c, idx) => (
                <li key={`${c.dayOfWeek}-${c.periodNumber}-${idx}`}>
                  <strong>
                    {c.dayOfWeek} P{c.periodNumber}
                  </strong>{" "}
                  ({c.conflictType}): {c.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* ─── Periods Table Card ───────────────────────────────────────────── */}
      <div className="bg-card border border-border/50 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/40 text-[11px] uppercase tracking-wider font-bold text-muted-foreground border-b border-border/50">
              <tr>
                <th className="py-3 px-4 w-16">#</th>
                <th className="py-3 px-4">Period Name</th>
                <th className="py-3 px-4">Time Slot</th>
                <th className="py-3 px-4">Duration</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Status</th>
                {isAdmin && <th className="py-3 px-4 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {sortedPeriods.map((p) => {
                const typeMeta = PERIOD_TYPE_LABELS[p.periodType] ?? DEFAULT_PERIOD_META;
                const dur = Math.max(0, toMinutes(p.endTime) - toMinutes(p.startTime));
                return (
                  <tr
                    key={p.id}
                    className="hover:bg-muted/30 transition"
                  >
                    <td className="py-3 px-4 font-bold text-foreground">
                      {p.periodNumber}
                    </td>
                    <td className="py-3 px-4 font-semibold text-foreground">
                      {p.name}
                    </td>
                    <td className="py-3 px-4 font-mono text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-muted-foreground/70" />
                        {formatTime12h(p.startTime)} – {formatTime12h(p.endTime)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-muted-foreground font-medium">
                      {dur} min
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${typeMeta.badge}`}
                      >
                        {typeMeta.label}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-3 h-3" /> Active
                      </span>
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(p)}
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition"
                            aria-label={`Edit ${p.name}`}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(p.id)}
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition"
                            aria-label={`Delete ${p.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {sortedPeriods.length === 0 && (
          <div className="py-12 px-4 text-center text-muted-foreground text-xs space-y-3">
            <Clock className="w-8 h-8 text-muted-foreground/40 mx-auto" />
            <p>
              No periods configured for{" "}
              <span className="font-semibold text-foreground">
                {selectedClass ? selectedClass.displayName : "School-Wide Fallback"}
              </span>{" "}
              ({dayPattern === "SATURDAY" ? "Saturday Half-Day" : "Weekdays"}).
            </p>
            {isAdmin && (
              <div className="flex items-center justify-center gap-2">
                {dayPattern === "SATURDAY" && (
                  <button
                    type="button"
                    onClick={() => handleCloneWeekdayToSaturday(false)}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-border/60 bg-background hover:bg-muted text-foreground transition"
                  >
                    Auto-Create Half-Day from Weekdays
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleResetToDefault(false)}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-primary text-primary-foreground transition"
                >
                  Load {schoolBoard} Defaults
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ─── Smart Period Form Modal ──────────────────────────────────────── */}
      <AppModal
        open={showModal}
        onClose={() => setShowModal(false)}
        title={editingPeriod ? "Edit Bell Period" : "Add Bell Period"}
        size="sm"
        footer={
          <div className="flex justify-end gap-2 w-full">
            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="px-3.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted/60 rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-tour-id="cta-save-bell-schedule"
              form="bell-period-form"
              disabled={isPending || Boolean(inlineValidationError)}
              className="px-4 py-1.5 rounded-xl text-xs font-bold bg-primary text-primary-foreground disabled:opacity-50 flex items-center gap-1.5"
            >
              {isPending && <Loader2 className="w-3 h-3 animate-spin" />}
              Save Period
            </button>
          </div>
        }
      >
        <form
          id="bell-period-form"
          onSubmit={handleSave}
          className="space-y-4"
        >
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-1">
              <label className="block text-[11px] font-semibold text-muted-foreground uppercase mb-1">
                Period #
              </label>
              <input
                type="number"
                required
                min={1}
                value={formData.periodNumber}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    periodNumber: parseInt(e.target.value, 10) || 1,
                  })
                }
                className="w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-xs focus:ring-2 focus:ring-primary/30 font-bold text-foreground"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[11px] font-semibold text-muted-foreground uppercase mb-1">
                Name
              </label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) =>
                  setFormData({ ...formData, name: e.target.value })
                }
                placeholder="Period 1, Assembly, Lunch"
                className="w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-xs focus:ring-2 focus:ring-primary/30 text-foreground"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-muted-foreground uppercase mb-1">
                Start Time
              </label>
              <input
                type="time"
                required
                value={formData.startTime}
                onChange={(e) =>
                  setFormData({ ...formData, startTime: e.target.value })
                }
                className="w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-xs focus:ring-2 focus:ring-primary/30 font-mono text-foreground"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-muted-foreground uppercase mb-1">
                End Time
              </label>
              <input
                type="time"
                required
                value={formData.endTime}
                onChange={(e) =>
                  setFormData({ ...formData, endTime: e.target.value })
                }
                className="w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-xs focus:ring-2 focus:ring-primary/30 font-mono text-foreground"
              />
            </div>
          </div>

          {/* Quick Duration Chips */}
          <div>
            <span className="block text-[11px] font-semibold text-muted-foreground uppercase mb-1.5">
              Quick Duration
            </span>
            <div className="flex flex-wrap gap-1.5">
              {[15, 30, 40, 45, 60].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() =>
                    setFormData((prev) => ({
                      ...prev,
                      endTime: addMinutes(prev.startTime, mins),
                    }))
                  }
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-border/60 bg-muted/40 hover:bg-muted text-foreground transition"
                >
                  {mins}m
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-muted-foreground uppercase mb-1">
              Period Type
            </label>
            <select
              value={formData.periodType}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  periodType: e.target.value as BellPeriodType,
                })
              }
              className="w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-xs focus:ring-2 focus:ring-primary/30 text-foreground"
            >
              <option value="REGULAR">Regular Class</option>
              <option value="ZERO_PERIOD">Zero Period / Homeroom</option>
              <option value="ASSEMBLY">Morning Assembly</option>
              <option value="BREAK">Short Break</option>
              <option value="LUNCH">Lunch Break</option>
              <option value="SNACK_BREAK">Afternoon Snack Break</option>
              <option value="LAB">Practical Lab</option>
              <option value="PT">Physical Training</option>
              <option value="LIBRARY">Library Period</option>
              <option value="REMEDIAL">Remedial / Coaching</option>
              <option value="PREP">Supervised Study Prep</option>
              <option value="ACTIVITY">Clubs / SUPW / CAS</option>
              <option value="EVENING_GAMES">Evening Games / Sports</option>
              <option value="FREE">Free / Rest Period</option>
            </select>
          </div>

          {editingPeriod && editedDurationMins > 0 && (
            <div className="rounded-xl border border-border/60 bg-muted/30 p-3 space-y-2">
              <div className="text-[11px] font-semibold text-muted-foreground uppercase">
                Apply Duration ({editedDurationMins}m) Scope
              </div>
              <div className="space-y-1.5 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="editDurationScope"
                    checked={editDurationScope === "SINGLE"}
                    onChange={() => setEditDurationScope("SINGLE")}
                    className="text-primary focus:ring-primary"
                  />
                  <span>This period only</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="editDurationScope"
                    checked={editDurationScope === "CLASS_TYPE"}
                    onChange={() => setEditDurationScope("CLASS_TYPE")}
                    className="text-primary focus:ring-primary"
                  />
                  <span>
                    All <strong>{PERIOD_TYPE_LABELS[formData.periodType]?.label || formData.periodType}</strong> periods in{" "}
                    {selectedClass ? selectedClass.displayName : "School-Wide Default"}
                  </span>
                </label>
                {selectedClassId && currentWingKey && siblingWingClasses.length > 0 && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="editDurationScope"
                      checked={editDurationScope === "WING_TYPE"}
                      onChange={() => setEditDurationScope("WING_TYPE")}
                      className="text-primary focus:ring-primary"
                    />
                    <span>
                      All <strong>{PERIOD_TYPE_LABELS[formData.periodType]?.label || formData.periodType}</strong> periods across{" "}
                      <strong>{WING_META[currentWingKey].shortLabel}</strong> ({siblingWingClasses.length + 1} classes)
                    </span>
                  </label>
                )}
              </div>

              {editDurationScope === "SINGLE" && hasSubsequentPeriods && (
                <div className="pt-1.5 border-t border-border/40 space-y-1">
                  <label className="flex items-center gap-2 text-xs font-semibold text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoShiftSubsequent}
                      onChange={(e) => setAutoShiftSubsequent(e.target.checked)}
                      className="rounded border-border text-primary focus:ring-primary"
                    />
                    <span>Auto-shift subsequent periods</span>
                  </label>
                  {autoShiftSubsequent && cascadePreview.ok && cascadePreview.shiftedCount > 0 && (
                    <p className="text-[11px] text-muted-foreground pl-6">
                      {cascadePreview.shiftedCount} period(s) shift{" "}
                      <strong className="text-foreground">
                        {cascadePreview.deltaMinutes > 0
                          ? `+${cascadePreview.deltaMinutes}`
                          : cascadePreview.deltaMinutes}
                        m
                      </strong>{" "}
                      · New Dispersal:{" "}
                      <strong className="text-foreground font-mono">
                        {formatTime12h(cascadePreview.newDispersal)}
                      </strong>
                    </p>
                  )}
                </div>
              )}

              {editDurationScope !== "SINGLE" && modalTypeRetimePreview.ok && (
                <p className="text-[11px] text-muted-foreground pt-1 border-t border-border/40">
                  {modalTypeRetimePreview.updatedCount} matching period(s) → {editedDurationMins}m · New Dispersal:{" "}
                  <strong className="text-foreground font-mono">
                    {formatTime12h(modalTypeRetimePreview.newDispersal)}
                  </strong>
                </p>
              )}
            </div>
          )}

          {inlineValidationError && (
            <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] font-medium text-destructive">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{inlineValidationError}</span>
            </div>
          )}
        </form>
      </AppModal>
    </div>
  );
}
