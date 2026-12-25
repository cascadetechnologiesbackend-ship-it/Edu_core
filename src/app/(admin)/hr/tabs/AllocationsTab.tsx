"use client";

import React, { useState, useMemo, useTransition, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  GraduationCap,
  BookOpen,
  UserCheck,
  AlertTriangle,
  ChevronDown,
  Loader2,
  CheckCircle2,
  Info,
  Pencil,
  ArrowUpRight,
} from "lucide-react";
import { toast } from "sonner";
import { AppModal } from "@/components/ui/AppModal";
import {
  hrAssignClassTeacher,
  hrAssignSubjectTeacher,
  getStaffAllocationOverview,
} from "../actions";
import { getTeachersList } from "@/app/(admin)/academics/actions";

interface AllocationsTabProps {
  teacherAllocSummary: Record<string, { classTeacherOf: string[]; subjectCount: number }>;
  isAuthorizedHR: boolean;
  schoolId: string;
}

type SubTab = "classTeachers" | "subjects";

interface ConflictInfo {
  type: "teacher_already_assigned" | "section_has_teacher";
  message: string;
  existingSectionId?: string;
  existingSectionName?: string;
  existingClassName?: string;
  existingTeacherId?: string;
}

interface PendingAssignment {
  type: "class_teacher";
  sectionId: string;
  sectionName: string;
  className: string;
  teacherId: string | null;
  teacherName: string;
  conflict?: ConflictInfo;
}

export function AllocationsTab({
  teacherAllocSummary,
  isAuthorizedHR,
  schoolId,
}: AllocationsTabProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [subTab, setSubTab] = useState<SubTab>("classTeachers");
  const [triageFilter, setTriageFilter] = useState<"all" | "unassigned" | "assigned">("all");
  const [loadingState, setLoadingState] = useState<"idle" | "loading" | "loaded" | "error">("idle");

  // Allocation data loaded on mount
  const [sections, setSections] = useState<any[]>([]);
  const [classSubjects, setClassSubjects] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [ctaRows, setCtaRows] = useState<any[]>([]);
  const [sstRows, setSstRows] = useState<any[]>([]);

  // Conflict confirmation modal
  const [conflictModal, setConflictModal] = useState<{
    open: boolean;
    conflict: ConflictInfo | null;
    pending: PendingAssignment | null;
  }>({ open: false, conflict: null, pending: null });

  const loadData = useCallback(async () => {
    setLoadingState("loading");
    try {
      const [allocRes, teacherRes] = await Promise.all([
        getStaffAllocationOverview(),
        getTeachersList(),
      ]);
      if (allocRes.success) {
        setSections(allocRes.sectionList || []);
        setSstRows(allocRes.sstRows || []);
        setCtaRows(allocRes.ctaRows || []);
      }
      setTeachers(teacherRes || []);
      setLoadingState("loaded");
    } catch {
      setLoadingState("error");
    }
  }, []);

  // Load on first render
  React.useEffect(() => {
    loadData();
  }, [loadData]);

  // Build section → class teacher map from live CTA rows, falling back to sections.classTeacherId
  const sectionCTMap = useMemo(() => {
    const map: Record<string, string | null> = {};
    for (const sec of sections) {
      if (sec.classTeacherId) {
        map[sec.id] = sec.classTeacherId;
      }
    }
    for (const row of ctaRows) {
      if (row.role === "PRIMARY" || !map[row.sectionId]) {
        map[row.sectionId] = row.teacherId;
      }
    }
    return map;
  }, [sections, ctaRows]);

  // Build classSubject → lead teacher map from SST rows
  const cstLeadMap = useMemo(() => {
    const map: Record<string, string | null> = {};
    for (const row of sstRows) {
      if (row.isPrimary && !map[row.classSubjectId]) {
        map[row.classSubjectId] = row.teacherId;
      }
    }
    return map;
  }, [sstRows]);

  // Derive unique class-subjects from SST rows (or from loaded data)
  const uniqueClassSubjects = useMemo(() => {
    const seen = new Set<string>();
    const result: any[] = [];
    for (const row of sstRows) {
      if (!seen.has(row.classSubjectId)) {
        seen.add(row.classSubjectId);
        result.push(row.classSubject || { id: row.classSubjectId });
      }
    }
    return result;
  }, [sstRows]);

  const teacherMap = useMemo(
    () => Object.fromEntries(teachers.map((t) => [t.id, t])),
    [teachers],
  );

  async function handleAssignClassTeacher(
    sectionId: string,
    sectionName: string,
    className: string,
    teacherId: string | null,
    forceTransfer = false,
  ) {
    if (!isAuthorizedHR) {
      toast.error("You don't have permission to modify allocations.");
      return;
    }
    const teacherName = teacherId ? (teacherMap[teacherId]?.name || teacherId) : "Unassigned";

    const res = await hrAssignClassTeacher({ sectionId, teacherId, forceTransfer });

    if (!res.success && res.conflict) {
      setConflictModal({
        open: true,
        conflict: res.conflict as ConflictInfo,
        pending: { type: "class_teacher", sectionId, sectionName, className, teacherId, teacherName },
      });
      return;
    }

    if (res.success) {
      // V2: Status-truth feedback contract
      toast.success(
        `Class teacher ${teacherName !== "Unassigned" ? `set to ${teacherName}` : "removed"} for ${className} ${sectionName}. Class Hub, Teacher PWA scope, and HR Directory will reflect the change on next load.`,
      );
      startTransition(() => {
        loadData();
        router.refresh();
      });
    } else {
      toast.error((res as any).error || "Failed to assign class teacher.");
    }
  }

  async function handleAssignSubjectTeacher(classSubjectId: string, teacherId: string | null) {
    if (!isAuthorizedHR) {
      toast.error("You don't have permission to modify allocations.");
      return;
    }
    const res = await hrAssignSubjectTeacher({ classSubjectId, teacherId });
    if (res.success) {
      const name = teacherId ? (teacherMap[teacherId]?.name || teacherId) : "Unassigned";
      toast.success(
        `Subject lead set to ${name}. Class Hub, Teacher PWA scope, and HR Directory will reflect the change on next load.`,
      );
      startTransition(() => {
        loadData();
        router.refresh();
      });
    } else {
      toast.error((res as any).error || "Failed to assign subject teacher.");
    }
  }

  const unassignedSectionsCount = useMemo(
    () => sections.filter((s) => !sectionCTMap[s.id]).length,
    [sections, sectionCTMap],
  );
  const filteredSections = useMemo(() => {
    if (triageFilter === "unassigned") return sections.filter((s) => !sectionCTMap[s.id]);
    if (triageFilter === "assigned") return sections.filter((s) => Boolean(sectionCTMap[s.id]));
    return sections;
  }, [sections, sectionCTMap, triageFilter]);

  if (loadingState === "loading" || loadingState === "idle") {
    return (
      <div className="flex items-center justify-center py-24 gap-3 text-muted-foreground">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">Loading allocation data…</span>
      </div>
    );
  }

  if (loadingState === "error") {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-3 text-center">
        <AlertTriangle className="w-8 h-8 text-amber-500" />
        <p className="text-sm text-muted-foreground">Failed to load allocation data.</p>
        <button onClick={loadData} className="text-sm text-[#B45309] dark:text-[#FFD60A] font-semibold underline">Retry</button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Minimalist triage bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-border/60 bg-muted/40 p-1">
          {(
            [
              { id: "all" as const, label: `All (${sections.length})` },
              { id: "unassigned" as const, label: `Unassigned (${unassignedSectionsCount})` },
              { id: "assigned" as const, label: `Assigned (${sections.length - unassignedSectionsCount})` },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setTriageFilter(pill.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                triageFilter === pill.id
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-muted-foreground">
          {unassignedSectionsCount === 0 && sections.length > 0
            ? "All sections assigned"
            : `${unassignedSectionsCount} section(s) need a Class Teacher`}
        </span>
      </div>
      {/* Sub-tab selector */}
      <div className="flex border-b border-border/40 dark:border-border/40 gap-1">
        {(["classTeachers", "subjects"] as SubTab[]).map((t) => (
          <button
            key={t}
            onClick={() => setSubTab(t)}
            className={`flex items-center gap-2 py-2.5 px-4 text-sm font-semibold border-b-2 transition-all ${
              subTab === t
                ? "border-[#B45309] text-[#B45309] dark:text-[#FFD60A] dark:border-[#FFD60A]"
                : "border-transparent text-muted-foreground hover:text-muted-foreground dark:hover:text-muted-foreground"
            }`}
          >
            {t === "classTeachers" ? (
              <><GraduationCap className="w-4 h-4" /> Class Teachers</>
            ) : (
              <><BookOpen className="w-4 h-4" /> Subject Allocations</>
            )}
          </button>
        ))}
      </div>

      {/* ── Class Teachers Sub-tab ──────────────────────────────────────────── */}
      {subTab === "classTeachers" && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground dark:text-muted-foreground">
            Assign homeroom class teachers to sections. One teacher per section per academic year.
          </p>

          {sections.length === 0 ? (
            /* TW-4: S14/S15 diagnostics empty state — never a bare empty control */
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-center rounded-2xl border border-dashed border-border/40 dark:border-border/40">
              <GraduationCap className="w-8 h-8 text-muted-foreground dark:text-muted-foreground" />
              <p className="text-sm text-muted-foreground">No sections configured yet.</p>
              <p className="text-xs text-muted-foreground">Set up classes in Academics before assigning class teachers.</p>
            </div>
          ) : (
            <div className="rounded-2xl border border-border/80 bg-card overflow-x-auto shadow-level-1">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/80 bg-muted/40">
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground">Section</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground">Current Class Teacher</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredSections.map((sec) => {
                    const currentTeacherId = sectionCTMap[sec.id] ?? sec.classTeacherId ?? null;
                    const currentTeacher = currentTeacherId ? teacherMap[currentTeacherId] : null;
                    return (
                      <tr key={sec.id} className="hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-3 font-medium text-foreground">
                          <div className="flex items-center gap-2">
                            <div>
                              <div>{sec.class?.displayName || "—"}</div>
                              <div className="text-xs text-muted-foreground">Section {sec.name}</div>
                            </div>
                            {sec.classId && (
                              <Link
                                href={`/academics/classes/${sec.classId}?tab=sections`}
                                className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#007AFF] dark:text-[#0A84FF] hover:underline ml-1"
                              >
                                Hub <ArrowUpRight className="w-3 h-3" />
                              </Link>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {currentTeacher ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/12 border border-emerald-500/25 text-xs font-medium text-foreground">
                              <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                              <span>{currentTeacher.name}</span>
                              {currentTeacher.employeeCode && (
                                <span className="text-[10px] font-mono text-muted-foreground">
                                  · {currentTeacher.employeeCode}
                                </span>
                              )}
                              {isAuthorizedHR && (
                                <Pencil className="w-3 h-3 text-muted-foreground opacity-60 ml-0.5" />
                              )}
                            </span>
                          ) : currentTeacherId ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/12 border border-emerald-500/25 text-xs font-medium text-foreground">
                              <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                              <span>Assigned Teacher</span>
                              {isAuthorizedHR && (
                                <Pencil className="w-3 h-3 text-muted-foreground opacity-60 ml-0.5" />
                              )}
                            </span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-medium flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5" /> Unassigned
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {isAuthorizedHR ? (
                            <TeacherPicker
                              teachers={teachers}
                              value={currentTeacherId}
                              placeholder={currentTeacher ? "Change teacher…" : "+ Assign Teacher"}
                              disabled={isPending}
                              onChange={(tid) =>
                                handleAssignClassTeacher(
                                  sec.id,
                                  sec.name,
                                  sec.class?.displayName || "",
                                  tid,
                                )
                              }
                            />
                          ) : (
                            <span className="text-xs text-muted-foreground">Read-only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Subject Allocations Sub-tab ─────────────────────────────────────── */}
      {subTab === "subjects" && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground dark:text-muted-foreground">
            Set the lead teacher for each class-subject. Section-level overrides are managed from Class Hub.
          </p>

          {uniqueClassSubjects.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-center rounded-2xl border border-dashed border-border/40 dark:border-border/40">
              <BookOpen className="w-8 h-8 text-muted-foreground dark:text-muted-foreground" />
              <p className="text-sm text-muted-foreground">No subject allocations yet.</p>
              <p className="text-xs text-muted-foreground">Assign subjects to classes in Academics first.</p>
            </div>
          ) : (
            <div className="rounded-2xl border border-border/80 bg-card overflow-x-auto shadow-level-1">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/80 bg-muted/40">
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground">Subject</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground">Current Lead</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {uniqueClassSubjects.map((cs) => {
                    const currentTeacherId = cstLeadMap[cs.id] ?? null;
                    const currentTeacher = currentTeacherId ? teacherMap[currentTeacherId] : null;
                    return (
                      <tr key={cs.id} className="hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-3 font-medium text-foreground">
                          {cs.subject?.name || cs.classSubject?.subject?.name || "Subject"}
                        </td>
                        <td className="px-4 py-3">
                          {currentTeacher ? (
                            <span className="text-foreground">{currentTeacher.name}</span>
                          ) : (
                            <span className="text-muted-foreground italic">Unassigned</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {isAuthorizedHR ? (
                            <TeacherPicker
                              teachers={teachers}
                              value={currentTeacherId}
                              placeholder="Select lead teacher…"
                              disabled={isPending}
                              onChange={(tid) => handleAssignSubjectTeacher(cs.id, tid)}
                            />
                          ) : (
                            <span className="text-xs text-muted-foreground">Read-only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Bidirectional Conflict Confirmation Modal (TW-3) ────────────────── */}
      <AppModal
        open={conflictModal.open}
        onClose={() => setConflictModal({ open: false, conflict: null, pending: null })}
        title="Allocation Conflict"
        size="sm"
      >
        {conflictModal.conflict && conflictModal.pending && (
          <div className="space-y-4">
            <div className="flex gap-3 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <p className="text-sm text-amber-800 dark:text-amber-200">
                {conflictModal.conflict.message}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              Confirming will close the previous assignment and create a new one effective today.
            </p>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setConflictModal({ open: false, conflict: null, pending: null })}
                className="flex-1 px-4 py-2 rounded-xl border border-border/40 dark:border-border/40 text-sm font-semibold text-muted-foreground dark:text-muted-foreground hover:bg-muted/30 dark:hover:bg-muted/60"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  const p = conflictModal.pending!;
                  setConflictModal({ open: false, conflict: null, pending: null });
                  if (p.type === "class_teacher") {
                    await handleAssignClassTeacher(
                      p.sectionId,
                      p.sectionName,
                      p.className,
                      p.teacherId,
                      true, // forceTransfer
                    );
                  }
                }}
                className="flex-1 px-4 py-2 rounded-xl bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 transition-colors"
              >
                Confirm Transfer
              </button>
            </div>
          </div>
        )}
      </AppModal>
    </div>
  );
}

// ── Inline teacher picker — never a bare empty select (TW-4) ─────────────────
function TeacherPicker({
  teachers,
  value,
  placeholder,
  disabled,
  onChange,
}: {
  teachers: any[];
  value: string | null;
  placeholder: string;
  disabled: boolean;
  onChange: (id: string | null) => void;
}) {
  const [localValue, setLocalValue] = useState(value || "");

  React.useEffect(() => {
    setLocalValue(value || "");
  }, [value]);

  if (teachers.length === 0) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
        <Info className="w-3.5 h-3.5" />
        No teaching staff found. Add staff in the Directory first.
      </div>
    );
  }

  return (
    <div className="relative inline-flex items-center">
      <select
        value={localValue}
        disabled={disabled}
        onChange={(e) => {
          setLocalValue(e.target.value);
          onChange(e.target.value || null);
        }}
        className="appearance-none pr-7 pl-3 py-1.5 rounded-lg text-xs border border-border/40 dark:border-border/40 bg-white dark:bg-muted/60 text-muted-foreground dark:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-amber-500 disabled:opacity-50 cursor-pointer"
      >
        <option value="">{placeholder}</option>
        {teachers.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} {t.classificationConflict ? "(⚠ conflict)" : ""}
          </option>
        ))}
      </select>
      <ChevronDown className="w-3 h-3 text-muted-foreground absolute right-2 pointer-events-none" />
    </div>
  );
}
