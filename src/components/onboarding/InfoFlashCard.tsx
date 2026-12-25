"use client";

import React, { useEffect, useState } from "react";
import { ArrowRight, Info, Lightbulb, X } from "lucide-react";
import { triggerCtaSpotlight } from "./EssentialSetupDock";

export interface InfoFlashCardProps {
  /** Unique ID used for persistent dismissal in localStorage (`flash_dismissed_${cardId}`). */
  cardId: string;
  title: string;
  what: string;
  why?: string;
  tip?: string;
  tone?: "blue" | "amber" | "emerald";
  dismissible?: boolean;
  className?: string;
  /** Optional `data-tour-id` anchor so spotlight tours can point directly at this callout. */
  tourId?: string;
  /** Optional target button `data-tour-id` for a "Show me where to click" shortcut. */
  spotTargetId?: string;
  spotLabel?: string;
}

function readDismissed(cardId: string): boolean {
  try {
    return window.localStorage.getItem(`flash_dismissed_${cardId}`) === "true";
  } catch {
    return false;
  }
}

function writeDismissed(cardId: string, value: boolean): void {
  try {
    if (value) {
      window.localStorage.setItem(`flash_dismissed_${cardId}`, "true");
    } else {
      window.localStorage.removeItem(`flash_dismissed_${cardId}`);
    }
  } catch {
    // Storage unavailable (private mode / restricted context) — fail silently.
  }
}

const TONE_STYLES: Record<
  NonNullable<InfoFlashCardProps["tone"]>,
  { wrapper: string; iconWrap: string; icon: string; badge: string }
> = {
  blue: {
    wrapper: "border-semantic-interactive/30 bg-semantic-interactive/[0.06] dark:bg-semantic-interactive/[0.09]",
    iconWrap: "bg-semantic-interactive/15 text-semantic-interactive border-semantic-interactive/25",
    icon: "text-semantic-interactive",
    badge: "text-semantic-interactive",
  },
  amber: {
    wrapper: "border-amber-500/30 bg-amber-500/[0.06] dark:bg-amber-500/[0.09]",
    iconWrap: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/25",
    icon: "text-amber-600 dark:text-amber-400",
    badge: "text-amber-700 dark:text-amber-300",
  },
  emerald: {
    wrapper: "border-emerald-500/30 bg-emerald-500/[0.06] dark:bg-emerald-500/[0.09]",
    iconWrap: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/25",
    icon: "text-emerald-600 dark:text-emerald-400",
    badge: "text-emerald-700 dark:text-emerald-300",
  },
};

export function InfoFlashCard({
  cardId,
  title,
  what,
  why,
  tip,
  tone = "blue",
  dismissible = true,
  className = "",
  tourId,
  spotTargetId,
  spotLabel = "Show me where to click",
}: InfoFlashCardProps) {
  // Start visible on SSR to avoid layout shift, then hydrate persisted state cleanly.
  const [mounted, setMounted] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (dismissible && readDismissed(cardId)) {
      setDismissed(true);
    }
  }, [cardId, dismissible]);

  if (mounted && dismissed) return null;

  const styles = TONE_STYLES[tone];

  const handleDismiss = () => {
    writeDismissed(cardId, true);
    setDismissed(true);
  };

  return (
    <div
      data-tour-id={tourId}
      role="note"
      aria-label={title}
      className={`rounded-2xl border p-4 sm:p-4.5 transition-colors ${styles.wrapper} ${className}`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${styles.iconWrap}`}
        >
          <Info className={`w-4 h-4 ${styles.icon}`} />
        </div>

        <div className="flex-1 min-w-0 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <h4 className="text-xs sm:text-sm font-semibold text-foreground leading-snug">
              {title}
            </h4>
            {dismissible && (
              <button
                type="button"
                onClick={handleDismiss}
                aria-label={`Dismiss ${title}`}
                className="p-1 -m-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <p className="text-xs text-foreground/90 leading-relaxed">{what}</p>

          {why && (
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              <span className={`font-semibold uppercase tracking-wide mr-1 ${styles.badge}`}>
                Why it matters:
              </span>
              {why}
            </p>
          )}

          {tip && (
            <div className="flex items-start gap-1.5 pt-1 text-[11px] text-muted-foreground">
              <Lightbulb className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${styles.icon}`} />
              <span>{tip}</span>
            </div>
          )}

          {spotTargetId && (
            <button
              type="button"
              onClick={() =>
                triggerCtaSpotlight(spotTargetId, undefined, title, what, why)
              }
              className={`mt-1 inline-flex items-center gap-1 text-[11px] font-semibold hover:underline ${styles.badge}`}
            >
              <span>{spotLabel}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
