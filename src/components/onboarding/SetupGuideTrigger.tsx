"use client";

import React, { useState } from "react";
import { HelpCircle } from "lucide-react";
import { GuidedTour, type TourStep } from "./GuidedTour";
import { getGuideForRole } from "./guideCatalog";

export interface SetupGuideTriggerProps {
  /** Role key to look up default guide steps from `guideCatalog`. */
  role?: string | null | undefined;
  /** Optional explicit tourId override. */
  tourId?: string;
  /** Optional explicit steps override. */
  steps?: TourStep[];
  /** Optional label text (defaults to "Guide"). */
  label?: string;
  /** Automatically open once on first visit (default: false — opt-in on daily dashboards). */
  autoOpenFirstVisit?: boolean;
  /** Compact icon-only style on mobile viewports. */
  compact?: boolean;
  className?: string;
}

export function SetupGuideTrigger({
  role,
  tourId,
  steps,
  label = "Guide",
  autoOpenFirstVisit = false,
  compact = false,
  className = "",
}: SetupGuideTriggerProps) {
  const [replayOpen, setReplayOpen] = useState(false);

  const resolved =
    steps && tourId
      ? { tourId, steps }
      : getGuideForRole(role);

  return (
    <>
      <button
        type="button"
        onClick={() => setReplayOpen(true)}
        aria-label={`Open ${label}`}
        title="Open interactive setup guide"
        className={`inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card/80 hover:bg-muted text-muted-foreground hover:text-foreground text-[11px] font-semibold px-2.5 py-1.5 transition-colors min-h-[32px] shrink-0 ${className}`}
      >
        <HelpCircle className="w-3.5 h-3.5 text-semantic-interactive shrink-0" />
        <span className={compact ? "hidden sm:inline" : ""}>{label}</span>
      </button>

      <GuidedTour
        tourId={resolved.tourId}
        steps={resolved.steps}
        isOpen={replayOpen || autoOpenFirstVisit}
        forceOpen={replayOpen}
        onComplete={() => setReplayOpen(false)}
        onDismiss={() => setReplayOpen(false)}
      />
    </>
  );
}
