"use client";

import React, { useMemo, useState } from "react";
import {
  useOnboarding,
  CLASS_GROUP_INFO,
  MatrixSubjectItem,
} from "../onboardContext";
import {
  ALL_CLASS_GROUPS,
  ClassGroup,
  previewBoardTermPlan,
} from "@/lib/examBoardBlueprints";
import {
  LANGUAGE_OPTIONS,
  PUC_STREAM_PRESETS,
  STATE_CURRICULUM_PRESETS,
  TIMETABLE_PERIOD_DEFAULTS,
} from "@/lib/curriculumPresets";
import {
  BookOpen,
  Award,
  Calendar,
  CheckCircle2,
  Sparkles,
  Plus,
  X,
  HelpCircle,
  Clock,
  Languages,
  Layers,
} from "lucide-react";
import { InfoFlashCard } from "@/components/onboarding/InfoFlashCard";

export function Step4ReviewDrawer() {
  const {
    board,
    stateCode,
    startDate,
    endDate,
    classesList,
    subjectMatrix,
    toggleMatrixCell,
    addCustomSubject,
    languageSlots,
    updateLanguageSlot,
    selectedStreams,
    toggleStream,
    activeClassGroups,
  } = useOnboarding();

  const activeStatePack =
    board === "STATE_BOARD"
      ? STATE_CURRICULUM_PRESETS[stateCode] || STATE_CURRICULUM_PRESETS.KA
      : null;

  const [addingWing, setAddingWing] = useState<ClassGroup | null>(null);
  const [customSubjectName, setCustomSubjectName] = useState("");
  const [customSubjectCode, setCustomSubjectCode] = useState("");
  const [customSubjectType, setCustomSubjectType] =
    useState<MatrixSubjectItem["subjectType"]>("THEORY");

  // Format dates for display
  const formatDateSnippet = (isoStr: string) => {
    try {
      const d = new Date(isoStr);
      return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(d);
    } catch {
      return "";
    }
  };

  // Compute Term Plan Preview using pure helper
  const termPlanItems = useMemo(() => {
    const formattedClasses = classesList.map((c, idx) => ({
      id: `cls-${idx}`,
      displayName: c.displayName,
      gradeLevel: c.gradeLevel,
    }));
    return previewBoardTermPlan(board, startDate, endDate, formattedClasses);
  }, [board, startDate, endDate, classesList]);

  const handleAddCustomForWing = (e: React.FormEvent, grp: ClassGroup) => {
    e.preventDefault();
    if (!customSubjectName.trim()) return;
    addCustomSubject(
      customSubjectName.trim(),
      customSubjectCode.trim(),
      customSubjectType,
      [grp],
    );
    setCustomSubjectName("");
    setCustomSubjectCode("");
    setCustomSubjectType("THEORY");
    setAddingWing(null);
  };

  return (
    <div className="space-y-6">
      <div>
        <span className="text-xs font-bold uppercase tracking-wider text-semantic-interactive">
          Step 4: Blueprint Review Drawer
        </span>
        <h2 className="text-2xl font-black text-foreground mt-1">
          Curriculum & Examination Blueprint Review
        </h2>
        <p className="text-xs text-muted-foreground mt-1 max-w-3xl leading-relaxed">
          Pre-seeded according to the official {board} academic blueprint. Each chip indicates that the subject
          is offered for that academic wing. Tap any chip to toggle. Zero clicks needed if defaults match your school.
        </p>
      </div>

      <InfoFlashCard
        cardId="onboard-step4-curriculum"
        title="How Subjects, Regional Languages & PUC Streams Work"
        what="Every language slot (L1/L2/L3) and stream subject is provisioned as a real core subject object used across timetables, homework, attendance, and exams."
        why="Deduplicates shared subjects automatically (e.g., Physics across PCMB & PCMC) so teachers and marksheets stay clean."
        tip="You can toggle any subject chip off/on now or refine mappings later in Academics → Subject Matrix."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left / Main Column: Languages, PUC Streams & Wing-Wise Matrix (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          {activeStatePack && (
            <div className="rounded-2xl border border-semantic-interactive/30 bg-semantic-interactive/5 p-3.5 text-[11px] text-foreground flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong className="font-bold">{activeStatePack.name}</strong> ·{" "}
                <span className="text-muted-foreground">{activeStatePack.boardLabel}</span>
              </div>
              <span className="text-muted-foreground">{activeStatePack.examNote}</span>
            </div>
          )}

          {/* Editable Language Slots (Canonical Subject Rows) */}
          {(board === "STATE_BOARD" || board === "CBSE" || board === "ICSE") && (
            <div className="rounded-2xl border border-border/40 p-4 bg-card shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-foreground font-bold text-xs uppercase tracking-wider">
                  <Languages className="w-3.5 h-3.5 text-semantic-interactive" />
                  <span>Language Policy (L1 / L2 / L3)</span>
                </div>
                <span className="text-[10px] text-muted-foreground">
                  Stored as canonical subjects • Auto-swaps duplicates
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {(
                  [
                    { key: "L1" as const, label: "First Language (L1)" },
                    { key: "L2" as const, label: "Second Language (L2)" },
                    { key: "L3" as const, label: "Third Language (L3)" },
                  ] as const
                ).map((slot) => (
                  <div key={slot.key}>
                    <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
                      {slot.label}
                    </label>
                    <select
                      value={languageSlots[slot.key]}
                      onChange={(e) => updateLanguageSlot(slot.key, e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-xl bg-muted/40 border border-border/40 text-foreground focus:outline-none focus:ring-1 focus:ring-semantic-interactive min-h-[38px]"
                    >
                      {LANGUAGE_OPTIONS.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.name} ({lang.nativeLabel})
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Toggleable Class 11–12 / PUC Stream Presets */}
          {activeClassGroups.includes("CLASS_11_12") &&
            (board === "STATE_BOARD" || board === "CBSE" || board === "ICSE") && (
              <div className="rounded-2xl border border-border/40 p-4 bg-card shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-foreground font-bold text-xs uppercase tracking-wider">
                    <Layers className="w-3.5 h-3.5 text-semantic-interactive" />
                    <span>Class 11–12 / PUC Streams</span>
                  </div>
                  <span className="text-[10px] text-muted-foreground">
                    {selectedStreams.length} active • Shared subjects auto-deduped
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {PUC_STREAM_PRESETS.map((st) => {
                    const active = selectedStreams.includes(st.key);
                    return (
                      <button
                        key={st.key}
                        type="button"
                        onClick={() => toggleStream(st.key)}
                        title={st.description}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
                          active
                            ? "bg-semantic-interactive text-white border-semantic-interactive shadow-xs"
                            : "bg-muted/40 border-border/40 text-muted-foreground hover:text-foreground hover:border-border"
                        }`}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

          <div className="flex items-center justify-between pb-2 border-b border-border/40">
            <div className="flex items-center gap-2 text-foreground font-bold text-xs uppercase tracking-wider">
              <BookOpen className="w-3.5 h-3.5 text-semantic-interactive" />
              <span>Wing-Wise Subject Curriculum</span>
            </div>
            <span className="text-[11px] text-muted-foreground">
              {subjectMatrix.length} subjects in catalog
            </span>
          </div>

          <div className="space-y-3.5">
            {ALL_CLASS_GROUPS.map((grp) => {
              if (!activeClassGroups.includes(grp)) return null;
              const info = CLASS_GROUP_INFO[grp];
              const wingSubjects = subjectMatrix.filter((sub) =>
                sub.applicableGroups.includes(grp),
              );

              // Count offered subjects for this wing
              const offeredCount = wingSubjects.filter(
                (sub) => Boolean(sub.isOfferedByGroup[grp]),
              ).length;

              return (
                <div
                  key={grp}
                  className="rounded-2xl border border-border/40 p-4 bg-card shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-foreground">
                        {info.label}
                      </span>
                      <span className="text-[11px] text-muted-foreground font-medium">
                        ({info.gradeRange})
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted/50 text-muted-foreground border border-border/40">
                        <Clock className="w-3 h-3" />
                        {TIMETABLE_PERIOD_DEFAULTS[grp]} periods/wk
                      </span>
                      <span className="font-bold text-muted-foreground">
                        {offeredCount} offered
                      </span>
                    </div>
                  </div>

                  {/* Subject Chips Grid strictly scoped to this academic wing */}
                  <div className="flex flex-wrap gap-2">
                    {wingSubjects.map((sub) => {
                      const isOffered = Boolean(sub.isOfferedByGroup[grp]);
                      return (
                        <button
                          key={sub.code}
                          type="button"
                          onClick={() => toggleMatrixCell(sub.code, grp)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 select-none ${
                            isOffered
                              ? "bg-semantic-interactive text-white shadow-xs"
                              : "bg-muted/40 border border-border/40 text-muted-foreground hover:text-foreground hover:border-border"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isOffered ? "bg-white" : "bg-muted-foreground"
                            }`}
                          />
                          <span>{sub.name}</span>
                          <span className="font-mono text-[10px] opacity-75">
                            [{sub.code}]
                          </span>
                        </button>
                      );
                    })}

                    {/* Per-wing inline + Add button */}
                    <button
                      type="button"
                      onClick={() => {
                        if (addingWing === grp) {
                          setAddingWing(null);
                        } else {
                          setAddingWing(grp);
                          setCustomSubjectName("");
                          setCustomSubjectCode("");
                          setCustomSubjectType("THEORY");
                        }
                      }}
                      aria-label={`Add custom subject to ${info.label}`}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1 border border-dashed border-semantic-interactive/50 text-semantic-interactive hover:bg-semantic-interactive/10"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Subject</span>
                    </button>
                  </div>

                  {/* Inline Add Custom Subject Form scoped strictly to THIS wing */}
                  {addingWing === grp && (
                    <form
                      onSubmit={(e) => handleAddCustomForWing(e, grp)}
                      className="mt-3 pt-3 border-t border-border/40 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={customSubjectName}
                        onChange={(e) => setCustomSubjectName(e.target.value)}
                        placeholder={`Subject name for ${info.label} (e.g. French)`}
                        className="sm:col-span-5 px-3 py-2 text-xs rounded-xl bg-muted/40 border border-border/50 text-foreground placeholder-muted-foreground focus:outline-none focus:ring-1 focus:ring-semantic-interactive min-h-[36px]"
                      />
                      <input
                        type="text"
                        value={customSubjectCode}
                        onChange={(e) => setCustomSubjectCode(e.target.value.toUpperCase())}
                        placeholder="Code (e.g. FRN)"
                        className="sm:col-span-2 px-3 py-2 text-xs font-mono rounded-xl bg-muted/40 border border-border/50 text-foreground placeholder-muted-foreground focus:outline-none focus:ring-1 focus:ring-semantic-interactive min-h-[36px]"
                      />
                      <select
                        value={customSubjectType}
                        onChange={(e) =>
                          setCustomSubjectType(e.target.value as MatrixSubjectItem["subjectType"])
                        }
                        className="sm:col-span-2 px-2.5 py-2 text-xs rounded-xl bg-muted/40 border border-border/50 text-foreground focus:outline-none focus:ring-1 focus:ring-semantic-interactive min-h-[36px]"
                      >
                        <option value="THEORY">Theory</option>
                        <option value="PRACTICAL">Practical</option>
                        <option value="LANGUAGE">Language</option>
                        <option value="CO_CURRICULAR">Co-Curricular</option>
                      </select>
                      <div className="sm:col-span-3 flex items-center gap-1.5">
                        <button
                          type="submit"
                          disabled={!customSubjectName.trim()}
                          className="flex-1 px-3 py-2 rounded-xl bg-semantic-interactive hover:bg-semantic-interactive/90 disabled:opacity-40 text-white text-xs font-bold inline-flex items-center justify-center gap-1 min-h-[36px]"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setAddingWing(null)}
                          aria-label="Cancel adding subject"
                          className="p-2 rounded-xl border border-border/50 bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground min-h-[36px]"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Column: Derived Exam Blueprint Summary (5 cols) */}
        <div className="lg:col-span-5 bg-card border border-border/40 rounded-2xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between pb-2 border-b border-border/40">
            <div className="flex items-center gap-2 text-foreground font-bold text-xs uppercase tracking-wider">
              <Award className="w-3.5 h-3.5 text-semantic-interactive" />
              <span>Derived Exam Blueprint</span>
            </div>
            <span className="text-[11px] font-bold text-semantic-interactive px-2 py-0.5 rounded-full bg-semantic-interactive/10 border border-semantic-interactive/20">
              {board} Plan
            </span>
          </div>

          <p className="text-xs text-muted-foreground leading-relaxed">
            Automatic statutory evaluation terms and assessment windows computed for session{" "}
            <strong className="text-foreground">{startDate.slice(0, 4)} – {endDate.slice(0, 4)}</strong>.
          </p>

          <div className="space-y-3">
            {termPlanItems.map((term, idx) => (
              <div
                key={term.examTypeCode + idx}
                className="p-3.5 rounded-xl bg-muted/20 border border-border/30 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="font-extrabold text-xs text-foreground">
                    {term.name}
                  </h4>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-semantic-interactive/10 text-semantic-interactive border border-semantic-interactive/20 font-semibold">
                    {term.examTypeCode}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <Calendar className="w-3 h-3 text-muted-foreground" />
                  <span>
                    Est. Window: {formatDateSnippet(term.startDate)} – {formatDateSnippet(term.endDate)}
                  </span>
                </div>

                <div className="text-[11px] text-muted-foreground">
                  Applicable Classes:{" "}
                  <strong className="text-foreground">
                    {term.scopedClassNames.join(", ") || `${term.scopedClassCount} classes`}
                  </strong>
                </div>

                {term.components.length > 0 && (
                  <div className="pt-2 border-t border-border/30 flex flex-wrap gap-1.5">
                    {term.components.map((c) => (
                      <span
                        key={c.name}
                        className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-muted/40 border border-border/40 text-muted-foreground"
                      >
                        {c.name} ({c.weightPercent}%)
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-border/40 flex items-center gap-2 text-[11px] text-muted-foreground">
            <CheckCircle2 className="w-3.5 h-3.5 text-semantic-money-in shrink-0" />
            <span>
              All exam types, grading scales, and report card templates will be seeded automatically.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
