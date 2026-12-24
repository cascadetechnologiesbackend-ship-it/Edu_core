"use client";

import React, { useMemo } from "react";
import { useOnboarding, CLASS_GROUP_INFO } from "../onboardContext";
import { ALL_CLASS_GROUPS, mapGradeLevelToClassGroup, previewBoardTermPlan } from "@/lib/examBoardBlueprints";
import { LANGUAGE_BY_CODE, STATE_CURRICULUM_PRESETS, TIMETABLE_PERIOD_DEFAULTS } from "@/lib/curriculumPresets";
import {
  Building2,
  Layers,
  BookOpen,
  DollarSign,
  ShieldCheck,
  Sparkles,
  RefreshCw,
  Pencil,
  GraduationCap,
} from "lucide-react";

function EditJumpButton({ step, onJump }: { step: number; onJump: (s: number) => void }) {
  return (
    <button
      type="button"
      onClick={() => onJump(step)}
      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-semantic-interactive hover:bg-semantic-interactive/10 border border-semantic-interactive/20 transition"
    >
      <Pencil className="w-3 h-3" />
      Edit
    </button>
  );
}

export function Step7Review({ onProvision }: { onProvision: () => void }) {
  const {
    setActiveStep,
    board,
    stateCode,
    schoolName,
    udiseCode,
    email,
    phone,
    principalName,
    address,
    city,
    state,
    pincode,
    academicSession,
    startDate,
    endDate,
    classesList,
    subjectMatrix,
    languageSlots,
    selectedStreams,
    activeClassGroups,
    gradingScale,
    feeHeadsList,
    adminName,
    adminEmail,
    loading,
  } = useOnboarding();

  const statePack =
    board === "STATE_BOARD"
      ? STATE_CURRICULUM_PRESETS[stateCode] || STATE_CURRICULUM_PRESETS.KA
      : null;

  const totalSections = classesList.reduce((acc, c) => acc + c.sections.length, 0);

  const termPlanItems = useMemo(() => {
    const formattedClasses = classesList.map((c, idx) => ({
      id: `cls-${idx}`,
      displayName: c.displayName,
      gradeLevel: c.gradeLevel,
    }));
    return previewBoardTermPlan(board, startDate, endDate, formattedClasses);
  }, [board, startDate, endDate, classesList]);

  const langLabel = (code: string) => LANGUAGE_BY_CODE[code]?.name || code;

  return (
    <div className="space-y-6">
      <div>
        <span className="text-xs font-semibold uppercase tracking-wider text-semantic-interactive">
          Step 7: Final Review & Provisioning
        </span>
        <h2 className="text-2xl font-bold tracking-tight text-foreground mt-1">
          Full Section-Wise Review Before Launch
        </h2>
        <p className="text-xs text-muted-foreground mt-1 max-w-2xl leading-relaxed">
          Verify every configuration section below. Use any Edit button to jump back directly without losing progress.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Section 1: Board & State Curriculum */}
        <div className="p-5 rounded-2xl bg-card border border-border/40 space-y-3 shadow-xs">
          <div className="flex items-center justify-between border-b border-border/30 pb-2">
            <div className="flex items-center gap-2 text-foreground font-semibold text-xs uppercase tracking-wider">
              <GraduationCap className="w-3.5 h-3.5 text-semantic-interactive" />
              <span>1. Board & Curriculum Pack</span>
            </div>
            <EditJumpButton step={1} onJump={setActiveStep} />
          </div>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Educational Board:</span>
              <span className="font-semibold text-semantic-interactive">{board}</span>
            </div>
            {statePack && (
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">State Pack:</span>
                <span className="font-semibold text-foreground">
                  {statePack.name} ({statePack.code})
                </span>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Grading Scale:</span>
              <span className="font-mono text-foreground">{gradingScale.replace(/_/g, " ")}</span>
            </div>
          </div>
        </div>

        {/* Section 2: School Profile & Academic Session */}
        <div className="p-5 rounded-2xl bg-card border border-border/40 space-y-3 shadow-xs">
          <div className="flex items-center justify-between border-b border-border/30 pb-2">
            <div className="flex items-center gap-2 text-foreground font-semibold text-xs uppercase tracking-wider">
              <Building2 className="w-3.5 h-3.5 text-semantic-interactive" />
              <span>2. School Profile & Session</span>
            </div>
            <EditJumpButton step={2} onJump={setActiveStep} />
          </div>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">School Name:</span>
              <span className="font-semibold text-foreground text-right">{schoolName || "—"}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">UDISE / Slug:</span>
              <span className="font-mono text-foreground">{udiseCode || "—"}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Session Window:</span>
              <span className="text-foreground">
                {academicSession} ({startDate} → {endDate})
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Contact:</span>
              <span className="text-foreground text-right">{email}{phone ? ` · ${phone}` : ""}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Location:</span>
              <span className="text-foreground text-right">
                {[address, city, state, pincode].filter(Boolean).join(", ") || "—"}
              </span>
            </div>
            {principalName && (
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Principal:</span>
                <span className="text-foreground">{principalName}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Section 3: Wing-Wise Classes & Sections */}
      <div className="p-5 rounded-2xl bg-card border border-border/40 space-y-3 shadow-xs">
        <div className="flex items-center justify-between border-b border-border/30 pb-2">
          <div className="flex items-center gap-2 text-foreground font-semibold text-xs uppercase tracking-wider">
            <Layers className="w-3.5 h-3.5 text-semantic-interactive" />
            <span>3. Classes & Sections ({classesList.length} classes · {totalSections} sections)</span>
          </div>
          <EditJumpButton step={3} onJump={setActiveStep} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {ALL_CLASS_GROUPS.map((grp) => {
            if (!activeClassGroups.includes(grp)) return null;
            const grpClasses = classesList.filter(
              (c) => mapGradeLevelToClassGroup(c.gradeLevel || c.displayName) === grp,
            );
            return (
              <div key={grp} className="rounded-xl bg-muted/25 border border-border/30 p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-foreground">
                    {CLASS_GROUP_INFO[grp].label}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {TIMETABLE_PERIOD_DEFAULTS[grp]} pds/wk
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {grpClasses.map((c) => (
                    <span
                      key={c.displayName}
                      className="text-[10px] px-2 py-0.5 rounded bg-card border border-border/40 text-foreground"
                    >
                      {c.displayName} ({c.sections.join(",")})
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Section 4: Subjects, Languages, Streams & Exam Plan */}
      <div className="p-5 rounded-2xl bg-card border border-border/40 space-y-3 shadow-xs">
        <div className="flex items-center justify-between border-b border-border/30 pb-2">
          <div className="flex items-center gap-2 text-foreground font-semibold text-xs uppercase tracking-wider">
            <BookOpen className="w-3.5 h-3.5 text-semantic-interactive" />
            <span>4. Wing-Wise Subjects, Languages & Exam Plan</span>
          </div>
          <EditJumpButton step={4} onJump={setActiveStep} />
        </div>
        <div className="flex flex-wrap gap-2 text-[11px]">
          <span className="px-2.5 py-1 rounded-full bg-muted/50 border border-border/40">
            L1: <strong>{langLabel(languageSlots.L1)}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-full bg-muted/50 border border-border/40">
            L2: <strong>{langLabel(languageSlots.L2)}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-full bg-muted/50 border border-border/40">
            L3: <strong>{langLabel(languageSlots.L3)}</strong>
          </span>
          {activeClassGroups.includes("CLASS_11_12") && (
            <span className="px-2.5 py-1 rounded-full bg-semantic-interactive/10 text-semantic-interactive border border-semantic-interactive/20">
              Streams: <strong>{selectedStreams.join(", ") || "None"}</strong>
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          {ALL_CLASS_GROUPS.map((grp) => {
            if (!activeClassGroups.includes(grp)) return null;
            const offered = subjectMatrix.filter((m) => Boolean(m.isOfferedByGroup[grp]));
            return (
              <div key={grp} className="rounded-xl bg-muted/20 border border-border/30 p-3 space-y-1.5">
                <div className="text-[11px] font-bold text-foreground">
                  {CLASS_GROUP_INFO[grp].label} ({offered.length} subjects)
                </div>
                <div className="flex flex-wrap gap-1">
                  {offered.map((s) => (
                    <span
                      key={s.code}
                      className="text-[10px] px-2 py-0.5 rounded bg-card border border-border/40 text-muted-foreground"
                    >
                      {s.name}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {termPlanItems.length > 0 && (
          <div className="pt-2 border-t border-border/30 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-muted-foreground">Auto-seeded Exam Terms:</span>
            {termPlanItems.map((t) => (
              <span
                key={t.examTypeCode + t.name}
                className="px-2 py-0.5 rounded-full bg-semantic-interactive/10 text-semantic-interactive border border-semantic-interactive/20 font-medium"
              >
                {t.name}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Section 5: Fee Heads */}
        <div className="p-5 rounded-2xl bg-card border border-border/40 space-y-3 shadow-xs">
          <div className="flex items-center justify-between border-b border-border/30 pb-2">
            <div className="flex items-center gap-2 text-foreground font-semibold text-xs uppercase tracking-wider">
              <DollarSign className="w-3.5 h-3.5 text-semantic-interactive" />
              <span>5. Fee Heads ({feeHeadsList.length})</span>
            </div>
            <EditJumpButton step={5} onJump={setActiveStep} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {feeHeadsList.map((fh) => (
              <span
                key={fh.code + fh.name}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-muted/30 border border-border/40 text-foreground"
              >
                {fh.name}{" "}
                <span className="text-[10px] font-mono text-muted-foreground">[{fh.code}]</span>
              </span>
            ))}
          </div>
        </div>

        {/* Section 6: Master Administrator */}
        <div className="p-5 rounded-2xl bg-card border border-border/40 space-y-3 shadow-xs">
          <div className="flex items-center justify-between border-b border-border/30 pb-2">
            <div className="flex items-center gap-2 text-foreground font-semibold text-xs uppercase tracking-wider">
              <ShieldCheck className="w-3.5 h-3.5 text-semantic-money-in" />
              <span>6. Master Administrator</span>
            </div>
            <EditJumpButton step={6} onJump={setActiveStep} />
          </div>
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Admin Name:</span>
              <span className="font-semibold text-foreground">{adminName || "—"}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Login Email:</span>
              <span className="font-semibold text-semantic-money-in">{adminEmail || "—"}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Role:</span>
              <span className="font-mono text-foreground">SCHOOL_ADMIN</span>
            </div>
          </div>
        </div>
      </div>

      {/* Provision CTA */}
      <div className="bg-card border border-border/40 rounded-2xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-semantic-money-in/12 text-semantic-money-in flex items-center justify-center border border-semantic-money-in/20 shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h4 className="font-semibold text-foreground text-xs">
              Ready for Zero-Click Deployment
            </h4>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Atomic transaction will initialize board profile, academic session, wing-wise classes, subjects, exam terms, and admin credentials.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onProvision}
          disabled={loading}
          className="px-6 py-3 rounded-xl bg-semantic-interactive hover:bg-semantic-interactive/90 text-white font-semibold text-xs shadow-sm transition-all flex items-center gap-2 disabled:opacity-50 shrink-0 active:scale-[0.98]"
        >
          {loading ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Provisioning School...</span>
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              <span>Launch School Tenant</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
