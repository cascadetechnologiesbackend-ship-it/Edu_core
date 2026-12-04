"use client";

import { useState, useTransition, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Copy,
  Trash2,
  Clock,
  Sparkles,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  ChevronDown,
  ChevronUp,
  Check,
  Loader2,
  Plus,
  RefreshCw,
  Users,
  Coffee,
  Utensils,
} from "lucide-react";
import { toast } from "sonner";
import { AppModal } from "@/components/ui/AppModal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { NextBestAction } from "@/components/ui/NextBestAction";
import { formatTime12h } from "@/lib/examBoardBlueprints";
import {
  saveTimetablePeriod,
  deleteTimetablePeriod,
  copyMondayToAllDays,
  copyTimetableToSection,
  clearSectionTimetable,
  generateSectionTimetablePreview,
  commitSectionTimetable,
  type TimetableBatchConflict,
} from "@/app/(admin)/academics/actions/timetable.actions";
import {
  groupTeachersForSelect,
  type SelectableTeacher,
  type ScheduleSlot,
  type WorkloadFitResult,
  type TimetableClash,
} from "@/lib/timetableEngine";

export const DAYS_OF_WEEK = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
] as const;

export type DayOfWeek = (typeof DAYS_OF_WEEK)[number];

export const SUBJECT_COLOR_PALETTE = [
  {
    key: "blue",
    card: "bg-[#007AFF]/[0.08] border-[#007AFF]/25 hover:border-[#007AFF]/50 dark:bg-[#0A84FF]/[0.14] dark:border-[#0A84FF]/30 dark:hover:border-[#0A84FF]/60",
    accent: "bg-[#007AFF] dark:bg-[#0A84FF]",
    title: "text-[#0056B3] dark:text-[#64B5FF]",
    badge: "bg-[#007AFF]/12 text-[#0056B3] dark:bg-[#0A84FF]/20 dark:text-[#64B5FF]",
  },
  {
    key: "indigo",
    card: "bg-[#5856D6]/[0.08] border-[#5856D6]/25 hover:border-[#5856D6]/50 dark:bg-[#5E5CE6]/[0.15] dark:border-[#5E5CE6]/30 dark:hover:border-[#5E5CE6]/60",
    accent: "bg-[#5856D6] dark:bg-[#5E5CE6]",
    title: "text-[#3634A3] dark:text-[#A5A3FF]",
    badge: "bg-[#5856D6]/12 text-[#3634A3] dark:bg-[#5E5CE6]/20 dark:text-[#A5A3FF]",
  },
  {
    key: "teal",
    card: "bg-[#00A3C4]/[0.08] border-[#00A3C4]/25 hover:border-[#00A3C4]/50 dark:bg-[#5AC8FA]/[0.14] dark:border-[#5AC8FA]/30 dark:hover:border-[#5AC8FA]/60",
    accent: "bg-[#00A3C4] dark:bg-[#5AC8FA]",
    title: "text-[#006B80] dark:text-[#70D7FF]",
    badge: "bg-[#00A3C4]/12 text-[#006B80] dark:bg-[#5AC8FA]/20 dark:text-[#70D7FF]",
  },
  {
    key: "emerald",
    card: "bg-[#248A3D]/[0.08] border-[#248A3D]/25 hover:border-[#248A3D]/50 dark:bg-[#30D158]/[0.14] dark:border-[#30D158]/30 dark:hover:border-[#30D158]/60",
    accent: "bg-[#34C759] dark:bg-[#30D158]",
    title: "text-[#1B6A2E] dark:text-[#5EE07E]",
    badge: "bg-[#34C759]/15 text-[#1B6A2E] dark:bg-[#30D158]/20 dark:text-[#5EE07E]",
  },
  {
    key: "amber",
    card: "bg-[#B45309]/[0.08] border-[#B45309]/25 hover:border-[#B45309]/50 dark:bg-[#FFD60A]/[0.13] dark:border-[#FFD60A]/30 dark:hover:border-[#FFD60A]/60",
    accent: "bg-[#D97706] dark:bg-[#FFD60A]",
    title: "text-[#785A00] dark:text-[#FFE047]",
    badge: "bg-[#FFCC00]/20 text-[#785A00] dark:bg-[#FFD60A]/20 dark:text-[#FFE047]",
  },
  {
    key: "orange",
    card: "bg-[#FF9500]/[0.09] border-[#FF9500]/25 hover:border-[#FF9500]/50 dark:bg-[#FF9F0A]/[0.14] dark:border-[#FF9F0A]/30 dark:hover:border-[#FF9F0A]/60",
    accent: "bg-[#FF9500] dark:bg-[#FF9F0A]",
    title: "text-[#9E4400] dark:text-[#FFB340]",
    badge: "bg-[#FF9500]/15 text-[#9E4400] dark:bg-[#FF9F0A]/20 dark:text-[#FFB340]",
  },
  {
    key: "purple",
    card: "bg-[#AF52DE]/[0.08] border-[#AF52DE]/25 hover:border-[#AF52DE]/50 dark:bg-[#BF5AF2]/[0.14] dark:border-[#BF5AF2]/30 dark:hover:border-[#BF5AF2]/60",
    accent: "bg-[#AF52DE] dark:bg-[#BF5AF2]",
    title: "text-[#7828A3] dark:text-[#D88BFF]",
    badge: "bg-[#AF52DE]/12 text-[#7828A3] dark:bg-[#BF5AF2]/20 dark:text-[#D88BFF]",
  },
  {
    key: "pink",
    card: "bg-[#FF2D55]/[0.08] border-[#FF2D55]/25 hover:border-[#FF2D55]/50 dark:bg-[#FF375F]/[0.14] dark:border-[#FF375F]/30 dark:hover:border-[#FF375F]/60",
    accent: "bg-[#FF2D55] dark:bg-[#FF375F]",
    title: "text-[#B80D32] dark:text-[#FF708D]",
    badge: "bg-[#FF2D55]/12 text-[#B80D32] dark:bg-[#FF375F]/20 dark:text-[#FF708D]",
  },
  {
    key: "mint",
    card: "bg-[#00875A]/[0.08] border-[#00875A]/25 hover:border-[#00875A]/50 dark:bg-[#63E6BE]/[0.13] dark:border-[#63E6BE]/30 dark:hover:border-[#63E6BE]/60",
    accent: "bg-[#00875A] dark:bg-[#63E6BE]",
    title: "text-[#006644] dark:text-[#7EF0CE]",
    badge: "bg-[#00875A]/12 text-[#006644] dark:bg-[#63E6BE]/20 dark:text-[#7EF0CE]",
  },
  {
    key: "cyan",
    card: "bg-[#32ADE6]/[0.09] border-[#32ADE6]/25 hover:border-[#32ADE6]/50 dark:bg-[#64D2FF]/[0.13] dark:border-[#64D2FF]/30 dark:hover:border-[#64D2FF]/60",
    accent: "bg-[#0071A4] dark:bg-[#64D2FF]",
    title: "text-[#00557D] dark:text-[#8CE0FF]",
    badge: "bg-[#32ADE6]/15 text-[#00557D] dark:bg-[#64D2FF]/20 dark:text-[#8CE0FF]",
  },
] as const;

export function getSubjectColorToken(subjectKey?: string | null) {
  const raw = (subjectKey || "").trim();
  if (!raw) return SUBJECT_COLOR_PALETTE[0];
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return SUBJECT_COLOR_PALETTE[Math.abs(hash) % SUBJECT_COLOR_PALETTE.length]!;
}

export function isNonSchedulablePeriod(periodType?: string | null): boolean {
  const t = (periodType || "").toUpperCase();
  return t === "BREAK" || t === "LUNCH" || t === "ASSEMBLY" || t === "SNACK_BREAK";
}

function getTodayDayOfWeek(): DayOfWeek {
  const map: Record<number, DayOfWeek> = {
    1: "MONDAY",
    2: "TUESDAY",
    3: "WEDNESDAY",
    4: "THURSDAY",
    5: "FRIDAY",
    6: "SATURDAY",
  };
  return map[new Date().getDay()] || "MONDAY";
}

function isCurrentTimeInPeriod(startTime?: string, endTime?: string): boolean {
  if (!startTime || !endTime) return false;
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return hhmm >= startTime.slice(0, 5) && hhmm <= endTime.slice(0, 5);
}

export interface RoomOption {
  id: string;
  code: string;
  name: string;
  roomType: string;
  capacity: number;
  isExamUsable?: boolean | undefined;
}

export interface TimetableRecord {
  id: string;
  sectionId: string;
  dayOfWeek: DayOfWeek;
  periodNumber: number;
  startTime: string;
  endTime: string;
  periodType: string;
  subjectId: string | null;
  teacherId: string | null;
  roomId?: string | null | undefined;
  roomNumber: string | null;
  isManualOverride?: boolean | undefined;
  room?: {
    id: string;
    code: string;
    name?: string | undefined;
  } | null | undefined;
  subject?: {
    id: string;
    name: string;
    code?: string | undefined;
  } | null | undefined;
  teacher?: {
    id: string;
    email: string;
    name?: string | undefined;
  } | null | undefined;
}

export interface QuickTimetableProps {
  classId: string;
  sectionId: string;
  sections: Array<{ id: string; name: string }>;
  classSubjects: Array<{
    id: string;
    subjectId: string;
    assignedTeacherId?: string | null | undefined;
    subject: { id: string; name: string; code?: string | undefined; subjectType?: string | undefined };
    teacher?: { id: string; email: string } | null | undefined;
  }>;
  teachers: SelectableTeacher[];
  rooms?: RoomOption[] | undefined;
  gradeLevel?: string | undefined;
  bellPeriods?: Array<{
    id: string;
    periodNumber: number;
    name: string;
    startTime: string;
    endTime: string;
    periodType?: string | undefined;
  }> | undefined;
  saturdayBellPeriods?: Array<{
    id: string;
    periodNumber: number;
    name: string;
    startTime: string;
    endTime: string;
    periodType?: string | undefined;
  }> | undefined;
  bellScheduleSource?: "CLASS_CUSTOM" | "SCHOOL_DEFAULT" | undefined;
  isFiveDayBoard?: boolean | undefined;
  timetable: TimetableRecord[];
  isAdmin: boolean;
  onSectionChange?: ((newSectionId: string) => void) | undefined;
  onTimetableChanged?: (() => void) | undefined;
}

export function QuickTimetable({
  classId,
  sectionId,
  sections,
  classSubjects,
  teachers,
  rooms = [],
  gradeLevel,
  bellPeriods,
  saturdayBellPeriods,
  bellScheduleSource,
  isFiveDayBoard = false,
  timetable,
  isAdmin,
  onSectionChange,
  onTimetableChanged,
}: QuickTimetableProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Active periods list strictly from bell_schedule (zero hardcoded 08:00-15:00 fallback)
  const effectivePeriods = useMemo(() => {
    if (bellPeriods && bellPeriods.length > 0) {
      return [...bellPeriods].sort((a, b) => a.periodNumber - b.periodNumber);
    }
    return [];
  }, [bellPeriods]);

  const satBellByPeriod = useMemo(() => {
    const map = new Map<number, NonNullable<QuickTimetableProps["saturdayBellPeriods"]>[number]>();
    if (saturdayBellPeriods && saturdayBellPeriods.length > 0) {
      for (const p of saturdayBellPeriods) {
        map.set(p.periodNumber, p);
      }
    }
    return map;
  }, [saturdayBellPeriods]);

  const hasSaturdaySchedule = satBellByPeriod.size > 0;
  const isSaturdayHalfDay =
    hasSaturdaySchedule && satBellByPeriod.size < effectivePeriods.length;

  // Mobile active day tab state (Universal Scroll-and-Click Law: 390px zero overflow)
  const [activeMobileDay, setActiveMobileDay] = useState<DayOfWeek>("MONDAY");

  const mobilePeriods = useMemo(() => {
    if (activeMobileDay === "SATURDAY" && hasSaturdaySchedule) {
      return [...(saturdayBellPeriods || [])].sort(
        (a, b) => a.periodNumber - b.periodNumber,
      );
    }
    return effectivePeriods;
  }, [activeMobileDay, hasSaturdaySchedule, saturdayBellPeriods, effectivePeriods]);

  const staleTimeSlotCount = useMemo(() => {
    const wkMap = new Map(effectivePeriods.map((p) => [p.periodNumber, p]));
    let count = 0;
    for (const t of timetable) {
      if (t.sectionId !== sectionId || !t.startTime || !t.endTime) continue;
      const bell =
        t.dayOfWeek === "SATURDAY" && hasSaturdaySchedule
          ? satBellByPeriod.get(t.periodNumber)
          : wkMap.get(t.periodNumber);
      if (!bell) continue;
      if (
        String(t.startTime).slice(0, 5) !== String(bell.startTime).slice(0, 5) ||
        String(t.endTime).slice(0, 5) !== String(bell.endTime).slice(0, 5)
      ) {
        count += 1;
      }
    }
    return count;
  }, [timetable, sectionId, effectivePeriods, satBellByPeriod, hasSaturdaySchedule]);

  // Target section for "Copy to section" tool
  const otherSections = useMemo(
    () => sections.filter((s) => s.id !== sectionId),
    [sections, sectionId],
  );
  const [targetSectionId, setTargetSectionId] = useState<string>(
    otherSections[0]?.id || "",
  );

  // Modals & confirmation dialog states
  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [deleteSlotConfirmOpen, setDeleteSlotConfirmOpen] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showAllTeacherDepts, setShowAllTeacherDepts] = useState(false);
  const [clashError, setClashError] = useState<string | null>(null);

  // Timetable Generator Preview Modal states (F13)
  const [generateModalOpen, setGenerateModalOpen] = useState(false);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<{
    fits: boolean;
    fitReport: WorkloadFitResult;
    slots: ScheduleSlot[];
    clashes: TimetableClash[];
    needsAssignmentReport: Array<{
      subjectId: string;
      subjectName: string;
      unassignedCount: number;
    }>;
    unassignedPeriodsCount: number;
  } | null>(null);

  // Active slot editing data
  const [activeSlot, setActiveSlot] = useState<{
    day: DayOfWeek;
    periodNumber: number;
    startTime: string;
    endTime: string;
    existingEntry?: TimetableRecord | undefined;
  } | null>(null);

  const [formData, setFormData] = useState({
    subjectId: "",
    teacherId: "",
    roomId: "",
    roomNumber: "",
    periodType: "REGULAR",
  });

  // Post-mutation feedback & atomic batch conflict banner state
  const [lastActionOutcome, setLastActionOutcome] = useState<string | null>(null);
  const [batchConflict, setBatchConflict] = useState<{
    message: string;
    conflicts?: TimetableBatchConflict[] | undefined;
  } | null>(null);

  const currentSection = sections.find((s) => s.id === sectionId);

  // Open slot editor
  const handleOpenSlot = (day: DayOfWeek, period: (typeof effectivePeriods)[0]) => {
    if (!isAdmin) return;
    const existing = timetable.find(
      (t) =>
        t.sectionId === sectionId &&
        t.dayOfWeek === day &&
        t.periodNumber === period.periodNumber,
    );

    setActiveSlot({
      day,
      periodNumber: period.periodNumber,
      startTime: period.startTime,
      endTime: period.endTime,
      existingEntry: existing,
    });

    const matchedRoom =
      rooms.find((r) => r.id === existing?.roomId) ||
      rooms.find(
        (r) =>
          existing?.roomNumber &&
          r.code.toUpperCase() === existing.roomNumber.trim().toUpperCase(),
      );

    setFormData({
      subjectId: existing?.subjectId || "",
      teacherId: existing?.teacherId || "",
      roomId: matchedRoom?.id || existing?.roomId || "",
      roomNumber: matchedRoom?.code || existing?.roomNumber || "",
      periodType: existing?.periodType || period.periodType || "REGULAR",
    });

    setClashError(null);
    setShowAdvanced(false);
    setSlotModalOpen(true);
  };

  // Quick select a subject chip
  const handleSelectSubjectChip = (subjId: string) => {
    if (!subjId) {
      setFormData((prev) => ({
        ...prev,
        subjectId: "",
        teacherId: "",
      }));
      return;
    }

    const cs = classSubjects.find((c) => c.subjectId === subjId);
    setFormData((prev) => ({
      ...prev,
      subjectId: subjId,
      // Auto-suggest assigned teacher for this subject
      teacherId: cs?.assignedTeacherId || prev.teacherId,
    }));
  };

  // Save period (manually edited slots are tagged as isManualOverride: true)
  const handleSavePeriod = () => {
    if (!activeSlot || !sectionId) return;
    setClashError(null);
    setBatchConflict(null);

    startTransition(async () => {
      try {
        const res = await saveTimetablePeriod({
          sectionId,
          dayOfWeek: activeSlot.day,
          periodNumber: activeSlot.periodNumber,
          startTime: activeSlot.startTime,
          endTime: activeSlot.endTime,
          periodType: formData.periodType as any,
          subjectId: formData.subjectId || null,
          teacherId: formData.teacherId || null,
          roomId: formData.roomId || null,
          roomNumber: formData.roomNumber || null,
          isManualOverride: true,
        });

        // Unified conflict surface: map both structured ROOM_CONFLICT returns
        // and thrown teacher/auth conflict errors into setClashError.
        if (res && !res.success) {
          setClashError(res.error || "Scheduling conflict detected.");
          return;
        }

        toast.success(
          `Period ${activeSlot.periodNumber} (${activeSlot.day.slice(0, 3)}) saved`,
        );
        setSlotModalOpen(false);
        setLastActionOutcome(
          `Saved Period ${activeSlot.periodNumber} for ${activeSlot.day.slice(0, 3)}`,
        );

        if (onTimetableChanged) {
          onTimetableChanged();
        } else {
          router.refresh();
        }
      } catch (err: any) {
        setClashError(err?.message || "Conflict saving timetable period.");
      }
    });
  };

  // Remove single period
  const handleDeletePeriod = () => {
    if (!activeSlot?.existingEntry) return;

    startTransition(async () => {
      try {
        await deleteTimetablePeriod(activeSlot.existingEntry!.id);
        toast.success(`Removed Period ${activeSlot.periodNumber}`);
        setDeleteSlotConfirmOpen(false);
        setSlotModalOpen(false);
        setLastActionOutcome(`Cleared Period ${activeSlot.periodNumber}`);

        if (onTimetableChanged) {
          onTimetableChanged();
        } else {
          router.refresh();
        }
      } catch (err: any) {
        toast.error(err?.message || "Failed to remove period");
      }
    });
  };

  // Copy Monday to all days (atomic all-or-nothing)
  const handleCopyMonday = () => {
    if (!sectionId) return;
    setBatchConflict(null);

    startTransition(async () => {
      try {
        const res = await copyMondayToAllDays(sectionId);
        if (!res.success) {
          setBatchConflict({
            message: res.error,
            conflicts: res.conflicts,
          });
          toast.error(res.error);
          return;
        }

        toast.success(
          `Successfully copied Monday schedule to all days (${res.copiedCount} periods updated).`,
        );
        setLastActionOutcome(`Copied Monday schedule across all days`);

        if (onTimetableChanged) {
          onTimetableChanged();
        } else {
          router.refresh();
        }
      } catch (err: any) {
        toast.error(err?.message || "Failed to copy Monday schedule");
      }
    });
  };

  // Copy to another section (atomic all-or-nothing)
  const handleCopySection = () => {
    if (!sectionId || !targetSectionId) return;
    setBatchConflict(null);

    startTransition(async () => {
      try {
        const res = await copyTimetableToSection(sectionId, targetSectionId);
        const targetName =
          sections.find((s) => s.id === targetSectionId)?.name || "target section";

        if (!res.success) {
          setBatchConflict({
            message: res.error,
            conflicts: res.conflicts,
          });
          toast.error(res.error);
          return;
        }

        toast.success(
          `Successfully copied timetable to Section ${targetName} (${res.copiedCount} periods).`,
        );
        setLastActionOutcome(`Copied timetable to Section ${targetName}`);

        if (onTimetableChanged) {
          onTimetableChanged();
        } else {
          router.refresh();
        }
      } catch (err: any) {
        toast.error(err?.message || "Failed to copy timetable to section");
      }
    });
  };

  // Clear full week
  const handleClearWeek = () => {
    if (!sectionId) return;

    startTransition(async () => {
      try {
        await clearSectionTimetable(sectionId);
        toast.success(
          `Weekly timetable for Section ${currentSection?.name || ""} cleared.`,
        );
        setClearConfirmOpen(false);
        setLastActionOutcome(`Cleared timetable for Section ${currentSection?.name || ""}`);

        if (onTimetableChanged) {
          onTimetableChanged();
        } else {
          router.refresh();
        }
      } catch (err: any) {
        toast.error(err?.message || "Failed to clear timetable");
      }
    });
  };

  // Open Timetable Generator Preview Modal (F13)
  const handleOpenGenerateModal = () => {
    if (!sectionId) {
      toast.error("Please select a section first.");
      return;
    }
    setGenerateModalOpen(true);
    setIsPreviewLoading(true);
    setPreviewError(null);
    setPreviewData(null);

    startTransition(async () => {
      try {
        const result = await generateSectionTimetablePreview(sectionId);
        setPreviewData(result);
      } catch (err: any) {
        setPreviewError(err?.message || "Failed to generate timetable preview.");
      } finally {
        setIsPreviewLoading(false);
      }
    });
  };

  // Confirm and Apply Generated Timetable (F13)
  const handleConfirmGenerate = () => {
    if (!sectionId || !previewData?.slots) return;
    setIsCommitting(true);
    setBatchConflict(null);

    startTransition(async () => {
      try {
        const result = await commitSectionTimetable(sectionId, previewData.slots);
        if (result.success) {
          toast.success(
            `Timetable committed! ${result.upsertedCount} periods updated${
              result.deactivatedCount > 0 ? `, ${result.deactivatedCount} deactivated` : ""
            }${
              result.preservedOverridesCount ? `, ${result.preservedOverridesCount} manual overrides preserved` : ""
            }.`,
          );
          setGenerateModalOpen(false);
          setLastActionOutcome(
            `Generated and applied timetable for Section ${currentSection?.name || ""} (${result.upsertedCount} periods)`,
          );
          if (onTimetableChanged) {
            onTimetableChanged();
          } else {
            router.refresh();
          }
        } else {
          const msg = result.error || "Failed to commit generated timetable.";
          setPreviewError(msg);
          setBatchConflict({
            message: msg,
            conflicts: result.conflicts,
          });
          toast.error(msg);
        }
      } catch (err: any) {
        toast.error(err?.message || "Error committing timetable.");
      } finally {
        setIsCommitting(false);
      }
    });
  };

  const selectedClassSubject = classSubjects.find(
    (cs) => cs.subjectId === formData.subjectId,
  );
  const selectedTeacher = teachers.find((t) => t.id === formData.teacherId);

  return (
    <div className="space-y-4">
      {/* ─── TOOLBAR & CONTROLS ───────────────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-card border border-border/50 dark:border-border/60 p-3 rounded-2xl shadow-xs">
        {/* Left: Section switcher */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
            Section
          </span>
          <div className="flex items-center gap-1 bg-muted/80 dark:bg-card-elevated p-1 rounded-xl border border-border/30">
            {sections.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => onSectionChange?.(sec.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition min-h-[36px] ${
                  sectionId === sec.id
                    ? "bg-card-elevated dark:bg-[#3A3A3C] text-primary dark:text-[#0A84FF] shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Section {sec.name}
              </button>
            ))}
          </div>
          {bellScheduleSource && (
            <Link
              href={`/academics/setup/bell-schedule?classId=${classId}`}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition hover:opacity-85 ${
                bellScheduleSource === "CLASS_CUSTOM"
                  ? "bg-primary/10 text-primary border-primary/25"
                  : "bg-muted/70 text-muted-foreground border-border/50"
              }`}
              title="Open Bell Schedule Studio for this class"
            >
              <Clock className="w-3 h-3" />
              {bellScheduleSource === "CLASS_CUSTOM" ? "Custom Bell" : "School Default"}
            </Link>
          )}
        </div>

        {/* Right: Generation, Copy & Clear tools (Admin only) */}
        {isAdmin && (
          <div className="flex items-center gap-2 flex-wrap">
            {/* Tool: Generate Timetable (F13) */}
            <button
              type="button"
              disabled={isPending || isPreviewLoading || effectivePeriods.length === 0}
              onClick={handleOpenGenerateModal}
              title="Generate deterministic timetable with workload & clash check"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-primary dark:bg-[#0A84FF] text-white hover:opacity-95 transition min-h-[38px] shadow-xs disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Generate Timetable</span>
            </button>

            {/* Tool: Copy Monday */}
            <button
              type="button"
              disabled={isPending || effectivePeriods.length === 0}
              onClick={handleCopyMonday}
              title="Copy Monday's periods to Tue-Sat"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-border/60 bg-muted/50 dark:bg-card-elevated hover:bg-muted text-foreground transition min-h-[38px] disabled:opacity-50"
            >
              <Copy className="w-3.5 h-3.5 text-primary dark:text-[#0A84FF]" />
              <span className="hidden sm:inline">Copy Monday to Week</span>
              <span className="sm:hidden">Copy Mon</span>
            </button>

            {/* Tool: Copy to Section */}
            {otherSections.length > 0 && (
              <div className="inline-flex items-center gap-1 bg-muted/50 dark:bg-card-elevated border border-border/60 p-1 rounded-xl">
                <select
                  value={targetSectionId}
                  onChange={(e) => setTargetSectionId(e.target.value)}
                  className="bg-transparent text-xs font-medium text-foreground px-2 py-1 focus:outline-hidden"
                >
                  {otherSections.map((s) => (
                    <option key={s.id} value={s.id} className="bg-card text-foreground">
                      To Sec {s.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={isPending || !targetSectionId}
                  onClick={handleCopySection}
                  className="px-2.5 py-1 text-xs font-semibold bg-primary dark:bg-[#0A84FF] text-white rounded-lg hover:opacity-95 disabled:opacity-50 transition"
                >
                  Copy
                </button>
              </div>
            )}

            {/* Tool: Clear week */}
            <button
              type="button"
              disabled={isPending}
              onClick={() => setClearConfirmOpen(true)}
              title="Clear all periods for this section"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/40 hover:bg-rose-50 dark:hover:bg-rose-950/20 transition min-h-[38px] disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        )}
      </div>

      {/* ─── STALE BELL TIME INDICATOR ────────────────────────────────────── */}
      {staleTimeSlotCount > 0 && isAdmin && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong>{staleTimeSlotCount}</strong> scheduled slot(s) have older bell times. Re-apply in{" "}
              <Link href={`/academics/setup/bell-schedule?classId=${classId}`} className="underline font-semibold">
                Bell Schedule Studio
              </Link>{" "}
              or refresh to sync.
            </span>
          </div>
        </div>
      )}

      {/* ─── BATCH CONFLICT BANNER (All-or-nothing copy/commit guard) ─────── */}
      {batchConflict && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-3.5 text-xs text-rose-700 dark:text-rose-300 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Timetable Conflict / समय-सारणी टकराव</p>
                <p>{batchConflict.message}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setBatchConflict(null)}
              className="text-rose-600 hover:underline font-semibold shrink-0"
            >
              Dismiss
            </button>
          </div>
          {batchConflict.conflicts && batchConflict.conflicts.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 text-[11px]">
              {batchConflict.conflicts.slice(0, 6).map((c, idx) => (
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

      {/* ─── NEXT BEST ACTION FEEDBACK STRIP ──────────────────────────────── */}
      {lastActionOutcome && (
        <NextBestAction
          outcome={lastActionOutcome}
          suggestion={
            otherSections.length > 0
              ? {
                  label: `Copy to Section ${otherSections[0]?.name}`,
                  onClick: () => {
                    if (otherSections[0]?.id) {
                      setTargetSectionId(otherSections[0].id);
                      handleCopySection();
                    }
                  },
                  primary: true,
                }
              : {
                  label: "Open Class Hub Overview",
                  href: `/academics/classes/${classId}?tab=overview`,
                  primary: true,
                }
          }
          alternates={[
            {
              label: "Review Subject Mappings",
              href: "/academics/mapping",
            },
          ]}
        />
      )}

      {/* ─── BELL SCHEDULE EMPTY STATE ────────────────────────────────────── */}
      {effectivePeriods.length === 0 ? (
        <div className="bg-card border border-border/50 dark:border-border/60 rounded-2xl p-8 text-center shadow-xs max-w-lg mx-auto my-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-primary/10 dark:bg-[#0A84FF]/15 text-primary dark:text-[#0A84FF] flex items-center justify-center mb-4">
            <Clock className="w-6 h-6" />
          </div>
          <h3 className="text-base font-semibold text-foreground">
            Configure your Bell Schedule first
          </h3>
          <p className="text-xs text-muted-foreground mt-1.5 max-w-sm mx-auto leading-relaxed">
            Timetable slots are generated from your school&apos;s period timings, breaks, and assembly blocks.
          </p>
          {isAdmin ? (
            <Link
              href="/academics/setup/bell-schedule"
              className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary dark:bg-[#0A84FF] text-white text-xs font-semibold hover:opacity-95 transition min-h-[40px] shadow-xs"
            >
              <Clock className="w-3.5 h-3.5" />
              Configure Bell Schedule
            </Link>
          ) : (
            <p className="mt-4 text-xs font-medium text-muted-foreground">
              Ask your school administrator to set up the Bell Schedule.
            </p>
          )}
        </div>
      ) : (
        <>
          {/* ─── DESKTOP TIMETABLE GRID (md:block >= 768px) ───────────────── */}
          <div className="hidden md:block bg-card border border-border/50 dark:border-border/60 rounded-2xl shadow-xs overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="header-fabric sticky top-0 z-20 bg-card/90 backdrop-blur-md border-b border-border/60 dark:border-border/80 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                  <th className="p-3 w-36 sticky left-0 z-20 bg-card/95 backdrop-blur-md border-r border-border/50 dark:border-border/70 text-foreground/80">
                    Period
                  </th>
                  {DAYS_OF_WEEK.map((d) => {
                    const isToday = d === getTodayDayOfWeek();
                    return (
                      <th
                        key={d}
                        className={`p-3 min-w-[148px] border-r border-border/35 dark:border-border/50 last:border-r-0 ${
                          isToday
                            ? "bg-primary/[0.08] dark:bg-[#0A84FF]/[0.14] text-primary dark:text-[#0A84FF]"
                            : ""
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {d.slice(0, 3)}
                          {d === "SATURDAY" && isFiveDayBoard && (
                            <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground">
                              Off
                            </span>
                          )}
                          {d === "SATURDAY" && !isFiveDayBoard && isSaturdayHalfDay && (
                            <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300">
                              Half-Day
                            </span>
                          )}
                          {isToday && (
                            <span className="w-1.5 h-1.5 rounded-full bg-primary dark:bg-[#0A84FF]" />
                          )}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/35 dark:divide-border/50">
                {effectivePeriods.map((period) => {
                  const nonSched = isNonSchedulablePeriod(period.periodType);
                  const todayDay = getTodayDayOfWeek();
                  const isLiveNow = isCurrentTimeInPeriod(period.startTime, period.endTime);

                  return (
                    <tr
                      key={period.periodNumber}
                      className={nonSched ? "" : "hover:bg-muted/25 dark:hover:bg-white/[0.02]"}
                    >
                      {/* Period timing column (Sticky Left) */}
                      <td
                        className={`px-3.5 py-2.5 sticky left-0 z-10 bg-card/95 backdrop-blur-sm border-r border-border/50 dark:border-border/70 align-top ${
                          isLiveNow
                            ? "border-l-[3px] border-l-primary dark:border-l-[#0A84FF] bg-primary/[0.05] dark:bg-[#0A84FF]/[0.08]"
                            : ""
                        }`}
                      >
                        <div className="text-[13px] font-semibold text-foreground leading-tight">
                          {period.name}
                        </div>
                        <div className="text-[11px] text-muted-foreground font-mono tabular-nums mt-0.5">
                          {formatTime12h(period.startTime)} – {formatTime12h(period.endTime)}
                        </div>
                        {period.periodType && period.periodType !== "REGULAR" && (
                          <span className="inline-block mt-1 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 bg-muted text-muted-foreground rounded-md">
                            {period.periodType}
                          </span>
                        )}
                      </td>

                      {nonSched ? (
                        <>
                          <td
                            colSpan={5}
                            className="bg-muted/50 dark:bg-[#2C2C2E]/60 px-4 py-2.5 text-center border-r border-border/35 dark:border-border/50"
                          >
                            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-card/85 dark:bg-[#1C1C1E]/90 border border-border/40 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                              {period.periodType === "LUNCH" ? (
                                <Utensils className="w-3.5 h-3.5" />
                              ) : period.periodType === "ASSEMBLY" ? (
                                <Users className="w-3.5 h-3.5" />
                              ) : (
                                <Coffee className="w-3.5 h-3.5" />
                              )}
                              {period.name} ({(period.periodType || "BREAK").replace("_", " ")})
                            </span>
                          </td>
                          <td className="bg-muted/35 dark:bg-[#2C2C2E]/40 px-2 py-2.5 text-center">
                            {isFiveDayBoard ? (
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                                Weekend · 5-Day
                              </span>
                            ) : hasSaturdaySchedule && !satBellByPeriod.has(period.periodNumber) ? (
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                                Dispersed · Half-Day
                              </span>
                            ) : (
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                {(satBellByPeriod.get(period.periodNumber)?.name || period.name)}
                              </span>
                            )}
                          </td>
                        </>
                      ) : (
                        DAYS_OF_WEEK.map((day) => {
                          if (day === "SATURDAY" && isFiveDayBoard) {
                            return (
                              <td
                                key={day}
                                className="p-2 border-r border-border/35 dark:border-border/50 last:border-r-0 align-middle bg-muted/20 dark:bg-white/[0.01]"
                              >
                                <div className="min-h-[68px] rounded-xl border border-dashed border-border/40 flex items-center justify-center text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                                  Weekend · 5-Day
                                </div>
                              </td>
                            );
                          }
                          const satBell =
                            day === "SATURDAY" && hasSaturdaySchedule
                              ? satBellByPeriod.get(period.periodNumber)
                              : undefined;
                          const isSaturdayDispersed =
                            day === "SATURDAY" && hasSaturdaySchedule && !satBell;

                          if (isSaturdayDispersed) {
                            return (
                              <td
                                key={day}
                                className="p-2 border-r border-border/35 dark:border-border/50 last:border-r-0 align-middle bg-muted/25 dark:bg-white/[0.015]"
                              >
                                <div className="min-h-[68px] rounded-xl border border-dashed border-border/40 flex items-center justify-center text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                                  Dispersed · Half-Day
                                </div>
                              </td>
                            );
                          }

                          const effectiveSlotPeriod = satBell ?? period;
                          const hasSatTimeDiff =
                            Boolean(satBell) &&
                            (satBell!.startTime.slice(0, 5) !== period.startTime.slice(0, 5) ||
                              satBell!.endTime.slice(0, 5) !== period.endTime.slice(0, 5));

                          const entry = timetable.find(
                            (t) =>
                              t.sectionId === sectionId &&
                              t.dayOfWeek === day &&
                              t.periodNumber === period.periodNumber,
                          );
                          const csMatch = entry?.subjectId
                            ? classSubjects.find((cs) => cs.subjectId === entry.subjectId)
                            : undefined;
                          const subjectType = csMatch?.subject?.subjectType;
                          const palette = getSubjectColorToken(
                            entry?.subjectId || entry?.subject?.code || entry?.subject?.name,
                          );
                          const isCellLive = isLiveNow && day === todayDay;
                          const isUnassigned = Boolean(entry && !entry.teacherId);

                          return (
                            <td
                              key={day}
                              onClick={() => handleOpenSlot(day, effectiveSlotPeriod)}
                              className={`p-2 border-r border-border/35 dark:border-border/50 last:border-r-0 transition align-top ${
                                isAdmin ? "cursor-pointer group" : ""
                              }`}
                            >
                              {hasSatTimeDiff && satBell && (
                                <div className="mb-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[9px] font-mono font-semibold">
                                  SAT {formatTime12h(satBell.startTime)}–{formatTime12h(satBell.endTime)}
                                </div>
                              )}
                              {entry ? (
                                <div
                                  className={`relative overflow-hidden pl-3 pr-2.5 py-2.5 rounded-xl border transition ${palette.card} ${
                                    isCellLive
                                      ? "ring-2 ring-primary/70 dark:ring-[#0A84FF]/80 shadow-sm"
                                      : isUnassigned
                                        ? "ring-1 ring-[#FF3B30]/60 dark:ring-[#FF453A]/60"
                                        : ""
                                  }`}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={`absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full ${palette.accent}`}
                                  />
                                  <div className="flex items-start justify-between gap-1.5">
                                    <span className={`font-semibold text-xs leading-snug block truncate ${palette.title}`}>
                                      {entry.subject?.name || "Free Period"}
                                    </span>
                                    <div className="flex items-center gap-1 shrink-0">
                                      {subjectType && subjectType !== "CORE" && (
                                        <span className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md ${palette.badge}`}>
                                          {subjectType.slice(0, 4)}
                                        </span>
                                      )}
                                      {entry.isManualOverride && (
                                        <span className="text-[9px] font-semibold px-1.5 py-0.5 bg-muted/90 text-muted-foreground rounded-md">
                                          Manual
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="flex items-center justify-between gap-1 mt-1">
                                    <span className="text-[11px] text-muted-foreground block truncate">
                                      {entry.teacher?.name || entry.teacher?.email || "No teacher"}
                                    </span>
                                    {isUnassigned && (
                                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-[#FF3B30]/12 text-[#D70015] dark:bg-[#FF453A]/20 dark:text-[#FF6961] shrink-0">
                                        Unassigned
                                      </span>
                                    )}
                                  </div>
                                  {(entry.room?.code || entry.roomNumber) && (
                                    <span className="text-[10px] text-muted-foreground/90 block font-mono tabular-nums mt-1">
                                      Rm {entry.room?.code || entry.roomNumber}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <div className="min-h-[68px] rounded-xl border border-dashed border-border/60 dark:border-border/70 bg-transparent group-hover:bg-primary/[0.04] dark:group-hover:bg-[#0A84FF]/[0.08] group-hover:border-primary/50 flex items-center justify-center text-[11px] font-medium text-muted-foreground group-hover:text-primary transition-all">
                                  {isAdmin ? (
                                    <span className="inline-flex items-center gap-1 opacity-75 group-hover:opacity-100">
                                      <Plus className="w-3 h-3" />
                                      Assign
                                    </span>
                                  ) : (
                                    "—"
                                  )}
                                </div>
                              )}
                            </td>
                          );
                        })
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* ─── MOBILE REFLOW: DAY TABS & SINGLE-DAY COLUMN (< md / 390px) ───── */}
          <div className="block md:hidden space-y-3">
            <div className="grid grid-cols-6 gap-1 bg-muted/80 dark:bg-card-elevated p-1 rounded-2xl border border-border/30">
              {DAYS_OF_WEEK.map((d) => {
                const isSelected = activeMobileDay === d;
                const isToday = d === getTodayDayOfWeek();
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setActiveMobileDay(d)}
                    className={`py-2 text-xs font-semibold rounded-xl transition min-h-[40px] flex flex-col items-center justify-center gap-0.5 ${
                      isSelected
                        ? "bg-card-elevated dark:bg-[#3A3A3C] text-primary dark:text-[#0A84FF] shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span>{d.slice(0, 3)}</span>
                    {isToday && (
                      <span className="w-1 h-1 rounded-full bg-primary dark:bg-[#0A84FF]" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-foreground uppercase tracking-wide">
                {activeMobileDay} Schedule
              </span>
              <span className="text-[11px] text-muted-foreground font-medium tabular-nums">
                {timetable.filter((t) => t.sectionId === sectionId && t.dayOfWeek === activeMobileDay).length} of {mobilePeriods.filter((p) => !isNonSchedulablePeriod(p.periodType)).length} periods set
              </span>
            </div>

            <div className="space-y-2">
              {mobilePeriods.map((period) => {
                const nonSched = isNonSchedulablePeriod(period.periodType);
                if (nonSched) {
                  return (
                    <div
                      key={period.periodNumber}
                      className="h-10 rounded-xl bg-muted/50 dark:bg-[#2C2C2E]/60 border border-border/40 px-3 flex items-center justify-between text-[11px] font-semibold text-muted-foreground"
                    >
                      <span className="inline-flex items-center gap-1.5 uppercase tracking-wider">
                        {period.periodType === "LUNCH" ? (
                          <Utensils className="w-3.5 h-3.5" />
                        ) : period.periodType === "ASSEMBLY" ? (
                          <Users className="w-3.5 h-3.5" />
                        ) : (
                          <Coffee className="w-3.5 h-3.5" />
                        )}
                        {period.name}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatTime12h(period.startTime)} – {formatTime12h(period.endTime)}
                      </span>
                    </div>
                  );
                }

                const entry = timetable.find(
                  (t) =>
                    t.sectionId === sectionId &&
                    t.dayOfWeek === activeMobileDay &&
                    t.periodNumber === period.periodNumber,
                );
                const palette = getSubjectColorToken(
                  entry?.subjectId || entry?.subject?.code || entry?.subject?.name,
                );

                return (
                  <div
                    key={period.periodNumber}
                    onClick={() => handleOpenSlot(activeMobileDay, period)}
                    className={`relative overflow-hidden pl-3.5 pr-3 py-3 rounded-2xl border transition ${
                      isAdmin ? "cursor-pointer active:scale-[0.99]" : ""
                    } ${
                      entry
                        ? palette.card
                        : "bg-card/40 border-dashed border-border/60"
                    }`}
                  >
                    {entry && (
                      <span
                        aria-hidden="true"
                        className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full ${palette.accent}`}
                      />
                    )}
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-xs text-foreground">
                          {period.name}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                          {formatTime12h(period.startTime)} – {formatTime12h(period.endTime)}
                        </span>
                      </div>
                      {isAdmin && (
                        <span className="text-[11px] font-semibold text-primary dark:text-[#0A84FF]">
                          {entry ? "Edit" : "+ Assign"}
                        </span>
                      )}
                    </div>

                    {entry ? (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <span className={`font-semibold block truncate ${palette.title}`}>
                            {entry.subject?.name || "Free Period"}
                          </span>
                          <span className="text-[11px] text-muted-foreground block truncate">
                            {entry.teacher?.name || entry.teacher?.email || "No teacher assigned"}
                          </span>
                        </div>
                        {(entry.room?.code || entry.roomNumber) && (
                          <span className="text-[10px] font-mono tabular-nums text-muted-foreground bg-muted/60 px-2 py-1 rounded-lg shrink-0">
                            Rm {entry.room?.code || entry.roomNumber}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="text-[11px] text-muted-foreground italic">
                        Unscheduled / Free Period
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* ─── QUICK-FILL SLOT MODAL (AppModal size="sm") ────────────────────── */}
      <AppModal
        open={slotModalOpen}
        onClose={() => setSlotModalOpen(false)}
        size="sm"
        title={
          activeSlot
            ? `Schedule ${activeSlot.day} • Period ${activeSlot.periodNumber}`
            : "Schedule Period"
        }
        footer={
          <div className="flex items-center justify-between w-full">
            <div>
              {activeSlot?.existingEntry && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setDeleteSlotConfirmOpen(true)}
                  className="px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/20 rounded-xl transition min-h-[38px] disabled:opacity-50"
                >
                  Remove Slot
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSlotModalOpen(false)}
                className="px-3.5 py-2 text-xs font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-muted/40 rounded-xl transition min-h-[38px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={handleSavePeriod}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-primary text-white hover:bg-primary/95 disabled:opacity-50 min-h-[38px] shadow-sm flex items-center gap-1.5"
              >
                {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Period</span>
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-4 py-1">
          {/* Timing preview */}
          {activeSlot && (
            <div className="flex items-center gap-2 text-xs text-gray-500 font-mono bg-gray-50 dark:bg-muted/40 p-2.5 rounded-xl border border-gray-100 dark:border-border/40">
              <Clock className="w-3.5 h-3.5 text-gray-400" />
              <span>
                {formatTime12h(activeSlot.startTime)} – {formatTime12h(activeSlot.endTime)}
              </span>
            </div>
          )}

          {/* Conflict Alert Banner */}
          {clashError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2 animate-fade-in"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="flex-1">
                <span className="font-bold block">Scheduling Conflict</span>
                <span>{clashError}</span>
              </div>
            </div>
          )}

          {/* Quick Subject Chips */}
          <div>
            <label className="block text-xs font-bold uppercase text-gray-400 mb-2">
              Select Subject (Quick-Fill)
            </label>
            <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto pr-1">
              {/* Free Period Chip */}
              <button
                type="button"
                onClick={() => handleSelectSubjectChip("")}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1 min-h-[34px] ${
                  formData.subjectId === ""
                    ? "bg-gray-800 text-white dark:bg-muted dark:text-foreground shadow-xs"
                    : "bg-muted/60 text-foreground hover:bg-gray-200 dark:hover:bg-muted/60"
                }`}
              >
                {formData.subjectId === "" && <Check className="w-3 h-3" />}
                <span>None / Free Period</span>
              </button>

              {/* Class Subjects Chips */}
              {classSubjects.map((cs) => {
                const isSelected = formData.subjectId === cs.subjectId;
                return (
                  <button
                    key={cs.subjectId}
                    type="button"
                    onClick={() => handleSelectSubjectChip(cs.subjectId)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1 min-h-[34px] ${
                      isSelected
                        ? "bg-primary text-white shadow-xs"
                        : "border border-gray-200 dark:border-border/40 bg-muted/60 text-foreground hover:border-primary/50"
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                    <span>{cs.subject.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Auto-suggested Teacher Indicator */}
          {formData.subjectId && (
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/40 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>
                <strong>Assigned Teacher:</strong>{" "}
                {selectedClassSubject?.teacher?.email ||
                  selectedTeacher?.email ||
                  "None configured (set in Advanced below)"}
              </span>
            </div>
          )}

          {/* Advanced toggle */}
          <div className="pt-2 border-t border-gray-100 dark:border-border/40">
            <button
              type="button"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="text-xs font-bold text-primary flex items-center gap-1 hover:underline"
            >
              <span>{showAdvanced ? "Hide Advanced Settings" : "Show Advanced Settings (Teacher, Room, Type)"}</span>
              {showAdvanced ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-3 p-3 bg-gray-50/70 dark:bg-muted/30 rounded-xl border border-gray-100 dark:border-border/40 animate-fade-in">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-bold uppercase text-gray-400">
                      Teacher
                    </label>
                    {(() => {
                      const grouped = groupTeachersForSelect({
                        teachers,
                        gradeLevel,
                        subjectName: selectedClassSubject?.subject?.name,
                        showAllDepartments: showAllTeacherDepts,
                        selectedTeacherId: formData.teacherId,
                      });
                      return grouped.hasWingMatches ? (
                        <button
                          type="button"
                          onClick={() => setShowAllTeacherDepts((v) => !v)}
                          className="text-[11px] font-semibold text-primary hover:underline"
                        >
                          {showAllTeacherDepts ? "Wing Only" : "Show All Depts"}
                        </button>
                      ) : null;
                    })()}
                  </div>
                  <select
                    value={formData.teacherId}
                    onChange={(e) =>
                      setFormData({ ...formData, teacherId: e.target.value })
                    }
                    className="w-full rounded-xl border border-gray-300 dark:border-border/40 bg-background text-foreground px-3 py-2 text-xs focus:ring-1 focus:ring-primary min-h-[38px]"
                  >
                    <option value="">No Teacher / Free</option>
                    {groupTeachersForSelect({
                      teachers,
                      gradeLevel,
                      subjectName: selectedClassSubject?.subject?.name,
                      showAllDepartments: showAllTeacherDepts,
                      selectedTeacherId: formData.teacherId,
                    }).groups.map((grp) => (
                      <optgroup key={grp.label} label={grp.label}>
                        {grp.teachers.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.displayName || (t.name ? `${t.name} (${t.email})` : t.email)}
                            {t.designationName ? ` · ${t.designationName}` : ""}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="timetable-slot-room-select"
                    className="block text-[11px] font-bold uppercase text-gray-400 mb-1"
                  >
                    Room / कमरा
                  </label>
                  <select
                    id="timetable-slot-room-select"
                    value={formData.roomId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const matched = rooms.find((r) => r.id === nextId);
                      setFormData({
                        ...formData,
                        roomId: nextId,
                        roomNumber: matched ? matched.code : "",
                      });
                    }}
                    className="w-full rounded-xl border border-gray-300 dark:border-border/40 bg-background text-foreground px-3 py-2 text-xs focus:ring-1 focus:ring-primary min-h-[38px]"
                  >
                    <option value="">Unassigned / आवंटित नहीं</option>
                    {!formData.roomId && formData.roomNumber && (
                      <option value="" disabled>
                        Legacy: {formData.roomNumber}
                      </option>
                    )}
                    {rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} — {r.name} ({r.roomType}, Cap: {r.capacity})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-gray-400 mb-1">
                    Period Type
                  </label>
                  <select
                    value={formData.periodType}
                    onChange={(e) =>
                      setFormData({ ...formData, periodType: e.target.value })
                    }
                    className="w-full rounded-xl border border-gray-300 dark:border-border/40 bg-background text-foreground px-3 py-2 text-xs focus:ring-1 focus:ring-primary min-h-[38px]"
                  >
                    <option value="REGULAR">Regular Class</option>
                    <option value="ZERO_PERIOD">Zero Period / Homeroom</option>
                    <option value="LAB">Laboratory</option>
                    <option value="PT">Physical Training / Sports</option>
                    <option value="LIBRARY">Library</option>
                    <option value="REMEDIAL">Remedial / Coaching</option>
                    <option value="PREP">Supervised Study Prep</option>
                    <option value="ACTIVITY">Clubs / SUPW / CAS</option>
                    <option value="EVENING_GAMES">Evening Games / Sports</option>
                    <option value="ASSEMBLY">Assembly</option>
                    <option value="FREE">Free / Rest Period</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>
      </AppModal>

      {/* ─── TIMETABLE GENERATION PREVIEW MODAL (AppModal size="2xl") ─────── */}
      <AppModal
        open={generateModalOpen}
        onClose={() => setGenerateModalOpen(false)}
        size="2xl"
        title={
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-primary shrink-0" />
            <span>Generate Timetable Preview</span>
          </div>
        }
        description={`Deterministic automated schedule preview for Section ${currentSection?.name || ""}`}
        footer={
          <div className="flex flex-col-reverse sm:flex-row items-center justify-between gap-2.5 w-full">
            <button
              type="button"
              disabled={isCommitting}
              onClick={() => setGenerateModalOpen(false)}
              className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-muted/40 rounded-xl transition min-h-[38px]"
            >
              Cancel
            </button>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
              <button
                type="button"
                disabled={isPreviewLoading || isCommitting}
                onClick={handleOpenGenerateModal}
                title="Re-run preview calculation"
                className="px-3 py-2 text-xs font-bold border border-gray-200 dark:border-border/40 bg-background text-foreground hover:bg-gray-50 dark:hover:bg-muted/60 rounded-xl transition min-h-[38px] flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isPreviewLoading ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>

              <button
                type="button"
                disabled={
                  isPreviewLoading ||
                  isCommitting ||
                  !previewData ||
                  !previewData.fits
                }
                onClick={handleConfirmGenerate}
                className="w-full sm:w-auto px-5 py-2 rounded-xl text-xs font-bold bg-primary text-white hover:bg-primary/95 disabled:opacity-50 min-h-[38px] shadow-sm flex items-center justify-center gap-1.5"
              >
                {isCommitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Persisting Schedule...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Confirm & Apply</span>
                  </>
                )}
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-4 py-1">
          {/* Loading State */}
          {isPreviewLoading && (
            <div className="py-12 flex flex-col items-center justify-center text-center space-y-3">
              <Loader2 className="w-8 h-8 text-primary animate-spin" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-gray-800 dark:text-gray-200">
                  Generating Deterministic Timetable...
                </p>
                <p className="text-xs text-gray-500 max-w-sm">
                  Evaluating weekly workload feasibility, anti-fatigue dispersion, unique teacher allocations, and concurrency clash checks.
                </p>
              </div>
            </div>
          )}

          {/* Error State */}
          {previewError && !isPreviewLoading && (
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-sm block mb-0.5">Generation Failed</span>
                <span>{previewError}</span>
              </div>
            </div>
          )}

          {/* Preview Content */}
          {previewData && !isPreviewLoading && (
            <div className="space-y-4">
              {/* 1. WORKLOAD FIT REPORT */}
              <div className="rounded-2xl border border-gray-200 dark:border-border/40 p-3.5 bg-gray-50/50 dark:bg-muted/20 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500">
                      1. Workload Feasibility Fit
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        previewData.fits
                          ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800"
                          : "bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800"
                      }`}
                    >
                      {previewData.fits ? "Feasible Fit" : "Workload Deficit"}
                    </span>
                  </div>
                </div>

                <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                  {previewData.fitReport.message}
                </p>

                {/* Fit Metrics Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="bg-card p-2.5 rounded-xl border border-gray-200/80 dark:border-border/40">
                    <span className="text-[10px] font-bold uppercase text-gray-400 block">
                      Available Periods
                    </span>
                    <span className="text-base font-extrabold text-gray-900 dark:text-white">
                      {previewData.fitReport.availableWeeklyPeriods}
                    </span>
                    <span className="text-[10px] text-gray-500 block">
                      periods / week
                    </span>
                  </div>

                  <div className="bg-card p-2.5 rounded-xl border border-gray-200/80 dark:border-border/40">
                    <span className="text-[10px] font-bold uppercase text-gray-400 block">
                      Required Periods
                    </span>
                    <span className="text-base font-extrabold text-gray-900 dark:text-white">
                      {previewData.fitReport.totalRequiredPeriods}
                    </span>
                    <span className="text-[10px] text-gray-500 block">
                      from subject quotas
                    </span>
                  </div>

                  <div className="bg-card p-2.5 rounded-xl border border-gray-200/80 dark:border-border/40">
                    <span className="text-[10px] font-bold uppercase text-gray-400 block">
                      {previewData.fitReport.slackOrDeficit >= 0 ? "Slack / Free" : "Deficit"}
                    </span>
                    <span
                      className={`text-base font-extrabold ${
                        previewData.fitReport.slackOrDeficit >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {previewData.fitReport.slackOrDeficit >= 0
                        ? `+${previewData.fitReport.slackOrDeficit}`
                        : previewData.fitReport.slackOrDeficit}
                    </span>
                    <span className="text-[10px] text-gray-500 block">
                      periods
                    </span>
                  </div>
                </div>

                {/* Subject Quota Breakdown Table */}
                {previewData.fitReport.subjectBreakdown.length > 0 && (
                  <div className="bg-card rounded-xl border border-gray-200/80 dark:border-border/40 overflow-hidden">
                    <div className="px-3 py-2 border-b border-gray-100 dark:border-border/40 text-[11px] font-bold text-gray-600 dark:text-gray-300">
                      Subject Quota Breakdown
                    </div>
                    <div className="divide-y divide-gray-100 dark:divide-border/40 max-h-36 overflow-y-auto">
                      {previewData.fitReport.subjectBreakdown.map((sb) => (
                        <div
                          key={sb.subjectId}
                          className="px-3 py-1.5 flex items-center justify-between text-xs"
                        >
                          <span className="font-medium text-gray-800 dark:text-gray-200 truncate pr-2">
                            {sb.subjectName}
                          </span>
                          <div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
                            <span className="text-gray-500">
                              {sb.weeklyPeriods} periods/wk
                            </span>
                            <span className="font-bold text-gray-700 dark:text-gray-300 w-10 text-right">
                              {sb.percentageOfSchedule}%
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 2. CONCURRENCY CLASH REPORT */}
              <div className="rounded-2xl border border-gray-200 dark:border-border/40 p-3.5 bg-gray-50/50 dark:bg-muted/20 space-y-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-gray-500">
                    2. Concurrency Clash Checks
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      previewData.clashes.length === 0
                        ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800"
                        : "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800"
                    }`}
                  >
                    {previewData.clashes.length === 0
                      ? "0 Clashes Detected"
                      : `${previewData.clashes.length} Clash${previewData.clashes.length > 1 ? "es" : ""}`}
                  </span>
                </div>

                {previewData.clashes.length === 0 ? (
                  <div className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/40 text-xs text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      Zero clashes: No teacher double-bookings or room overlaps detected across sections.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {previewData.clashes.map((c, i) => (
                      <div
                        key={i}
                        className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
                      >
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <div className="flex-1">
                          <div className="flex items-center gap-2 font-bold mb-0.5">
                            <span>{c.type}</span>
                            <span className="text-[10px] font-mono font-normal bg-amber-200/60 dark:bg-amber-900/60 px-1.5 py-0.2 rounded">
                              Day {c.dayOfWeek} • Period {c.periodNumber}
                            </span>
                          </div>
                          <span className="text-[11px] leading-relaxed block">
                            {c.message}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 3. TEACHER ALLOCATION & NEEDS-ASSIGNMENT REPORT */}
              <div className="rounded-2xl border border-gray-200 dark:border-border/40 p-3.5 bg-gray-50/50 dark:bg-muted/20 space-y-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-gray-500">
                    3. Teacher Allocations
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      previewData.needsAssignmentReport.length === 0
                        ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800"
                        : "bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800"
                    }`}
                  >
                    {previewData.needsAssignmentReport.length === 0
                      ? "Fully Allocated"
                      : `${previewData.needsAssignmentReport.length} Need Manual Assignment`}
                  </span>
                </div>

                {previewData.needsAssignmentReport.length === 0 ? (
                  <div className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/40 text-xs text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      All scheduled subjects have unique active teacher allocations and were auto-assigned.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs text-gray-600 dark:text-gray-300">
                      Subjects with 0 or multiple active teacher allocations cannot be auto-assigned uniquely. They will be scheduled with the subject assigned, but teachers must be mapped manually:
                    </p>
                    <div className="bg-card rounded-xl border border-gray-200/80 dark:border-border/40 divide-y divide-gray-100 dark:divide-border/40 max-h-36 overflow-y-auto">
                      {previewData.needsAssignmentReport.map((na) => (
                        <div
                          key={na.subjectId}
                          className="p-2.5 flex items-center justify-between text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0 pr-2">
                            <Users className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                            <span className="font-semibold text-gray-800 dark:text-gray-200 truncate">
                              {na.subjectName}
                            </span>
                          </div>
                          <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 shrink-0">
                            {na.unassignedCount} period{na.unassignedCount > 1 ? "s" : ""} unassigned
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 4. SUMMARY OF SLOTS TO BE PERSISTED */}
              <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/80 dark:border-blue-900/40 text-xs text-blue-800 dark:text-blue-300 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>
                    <strong>{previewData.slots.length} periods</strong> ready to apply for Section {currentSection?.name || ""}
                  </span>
                </div>
                {previewData.slots.filter((s) => s.isManualOverride).length > 0 && (
                  <span className="text-[10px] font-bold px-2 py-0.5 bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300 rounded shrink-0">
                    {previewData.slots.filter((s) => s.isManualOverride).length} Overrides Retained
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </AppModal>

      {/* ─── CONFIRM CLEAR TIMETABLE ──────────────────────────────────────── */}
      <ConfirmDialog
        open={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={handleClearWeek}
        title="Clear Weekly Timetable?"
        itemName={`Section ${currentSection?.name || ""}`}
        consequences={[
          "All scheduled periods for this section across all days will be deleted.",
          "Any assigned teachers and rooms for these periods will be unbooked.",
          "You can re-add periods or copy from another section at any time.",
        ]}
        confirmText="Clear Timetable"
        isLoading={isPending}
      />

      {/* ─── CONFIRM DELETE SINGLE SLOT ───────────────────────────────────── */}
      <ConfirmDialog
        open={deleteSlotConfirmOpen}
        onClose={() => setDeleteSlotConfirmOpen(false)}
        onConfirm={handleDeletePeriod}
        title="Remove Timetable Period?"
        itemName={
          activeSlot
            ? `${activeSlot.day} Period ${activeSlot.periodNumber}`
            : "Period"
        }
        consequences={[
          "The assigned subject and teacher will be removed from this slot.",
          "The slot will revert to empty/unscheduled.",
        ]}
        confirmText="Remove Slot"
        isLoading={isPending}
      />
    </div>
  );
}
