"use client";

import React from "react";
import { useOnboarding, BOARD_DISPLAY_DATA, BoardType } from "../onboardContext";
import { STATE_PACK_LIST } from "@/lib/curriculumPresets";
import { GraduationCap, Award, BookOpen, Globe2, Compass, CheckCircle2, MapPin } from "lucide-react";
import { FieldHelpPopover } from "@/components/onboarding/FieldHelpPopover";

const BOARD_ICONS: Record<BoardType, React.ReactNode> = {
  CBSE: <GraduationCap className="w-6 h-6 text-semantic-interactive" />,
  ICSE: <Award className="w-6 h-6 text-purple-400" />,
  STATE_BOARD: <BookOpen className="w-6 h-6 text-semantic-attention" />,
  IGCSE: <Globe2 className="w-6 h-6 text-semantic-money-in" />,
  IB: <Compass className="w-6 h-6 text-cyan-400" />,
};

export function Step1Board() {
  const { board, handleBoardSelect, stateCode, handleStateCodeSelect } = useOnboarding();
  const boards: BoardType[] = ["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"];

  return (
    <div className="space-y-6">
      <div>
        <span className="text-xs font-semibold uppercase tracking-wider text-semantic-interactive">
          Step 1: Board-First Provisioning
        </span>
        <h2 className="text-2xl font-bold tracking-tight text-foreground mt-1 flex items-center gap-2">
          <span>Select Your Educational Board</span>
          <FieldHelpPopover
            title="Educational Board"
            what="Determines your default classes, subject matrix, exam blueprints, and grading scale."
            why="Pre-fills Steps 3 and 4 automatically so setup takes minutes instead of hours."
            tip="You can customize classes, languages, and subjects on the next screens or anytime later in Settings."
          />
        </h2>
        <p className="text-xs text-muted-foreground mt-1 max-w-2xl leading-relaxed">
          The selected board establishes the canonical class hierarchy, statutory subject curriculum,
          assessment schedules, and grading rules. Everything downstream is automatically pre-configured.
        </p>
      </div>

      <div data-tour-id="cta-onboard-board" className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
        {boards.map((b) => {
          const isSelected = board === b;
          const info = BOARD_DISPLAY_DATA[b];

          return (
            <div
              key={b}
              onClick={() => handleBoardSelect(b)}
              className={`relative p-5 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between text-left group min-h-[160px] active:scale-[0.99] ${
                isSelected
                  ? "bg-card border-semantic-interactive ring-2 ring-semantic-interactive/30 shadow-xs"
                  : "bg-card/50 border-border/40 hover:border-semantic-interactive/40 hover:bg-card/90 shadow-xs"
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="p-2.5 rounded-xl bg-muted border border-border/40 group-hover:scale-105 transition-transform">
                    {BOARD_ICONS[b]}
                  </div>
                  {isSelected && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-semantic-interactive/12 text-semantic-interactive border border-semantic-interactive/25">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Selected
                    </span>
                  )}
                </div>

                <h3 className="font-bold text-foreground text-base leading-snug">
                  {info.name}
                </h3>
                <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
                  {info.subtitle}
                </p>
              </div>

              <div className="mt-4 pt-3.5 border-t border-border/30 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="text-muted-foreground">
                  Assessment:{" "}
                  <strong className="text-foreground">{info.examSystem}</strong>
                </div>
                <span className="px-2 py-0.5 rounded bg-muted font-mono text-muted-foreground border border-border/40">
                  {info.defaultGrading.replace(/_/g, " ")}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* State Curriculum Pack Picker (shown immediately when STATE_BOARD is selected) */}
      {board === "STATE_BOARD" && (
        <div className="p-5 rounded-2xl bg-card border border-semantic-interactive/30 space-y-4 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-semantic-interactive" />
              <h3 className="text-sm font-bold text-foreground">
                Select State Curriculum Pack
              </h3>
            </div>
            <span className="text-[11px] text-muted-foreground">
              Cascades to session calendar, regional languages (L1/L2/L3), and wing subjects
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {STATE_PACK_LIST.map((pack) => {
              const active = stateCode === pack.code;
              return (
                <button
                  key={pack.code}
                  type="button"
                  onClick={() => handleStateCodeSelect(pack.code)}
                  className={`p-3.5 rounded-xl border text-left transition-all ${
                    active
                      ? "bg-semantic-interactive/10 border-semantic-interactive ring-1 ring-semantic-interactive/40"
                      : "bg-muted/30 border-border/40 hover:border-semantic-interactive/40 hover:bg-muted/60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-xs text-foreground">
                      {pack.name}
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border/40">
                      {pack.code}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1 leading-snug">
                    {pack.boardLabel}
                  </p>
                  <div className="mt-2 pt-2 border-t border-border/30 flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>
                      Session:{" "}
                      <strong className="text-foreground">
                        {pack.defaultSessionKey === "JUN_MAY" ? "Jun–May" : "Apr–Mar"}
                      </strong>
                    </span>
                    <span>
                      L1: <strong className="text-foreground">{pack.defaultLanguageSlots.L1}</strong>
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
