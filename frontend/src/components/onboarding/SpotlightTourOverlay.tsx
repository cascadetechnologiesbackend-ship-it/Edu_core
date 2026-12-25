"use client";

import React, { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, ChevronLeft, ChevronRight, Lightbulb, Sparkles, X } from "lucide-react";

export interface SpotlightCardStep {
  id: string;
  title: string;
  description: string;
  /** Semantic DOM anchor matching `[data-tour-id="..."]`. */
  targetId?: string;
  /** Optional raw CSS selector fallback (legacy `TourStep.targetSelector`). */
  targetSelector?: string;
  what?: string;
  why?: string;
  tip?: string;
  unlocksNext?: string;
  actionHref?: string;
  actionLabel?: string;
  placement?: "top" | "bottom" | "left" | "right" | "auto";
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface SpotlightTourOverlayProps {
  step: SpotlightCardStep;
  stepIndex: number;
  totalSteps: number;
  isLastStep: boolean;
  onNext: () => void;
  onPrev: () => void;
  onDismiss: () => void;
  onActionNavigate?: (href: string, targetId?: string) => void;
}

const SPOTLIGHT_PADDING = 8;
const CARD_WIDTH = 340;
const CARD_GAP = 14;
const VIEWPORT_MARGIN = 12;

function findTargetElement(step: SpotlightCardStep): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const selector = step.targetId
    ? `[data-tour-id="${step.targetId}"]`
    : step.targetSelector;
  if (!selector) return null;

  try {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    return el;
  } catch {
    return null;
  }
}

export function SpotlightTourOverlay({
  step,
  stepIndex,
  totalSteps,
  isLastStep,
  onNext,
  onPrev,
  onDismiss,
  onActionNavigate,
}: SpotlightTourOverlayProps) {
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Track viewport size for responsive bottom-docked fallback on narrow screens.
  useEffect(() => {
    const updateMobile = () => setIsMobile(window.innerWidth < 640);
    updateMobile();
    window.addEventListener("resize", updateMobile);
    return () => window.removeEventListener("resize", updateMobile);
  }, []);

  // Locate, scroll into view, and continuously track the anchored DOM element.
  useLayoutEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    let stopTimer: number | null = null;
    let activeEl: HTMLElement | null = null;

    const measure = () => {
      if (cancelled) return;
      const el = findTargetElement(step);
      if (!el) {
        setTargetRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      setTargetRect({
        top: Math.max(0, r.top - SPOTLIGHT_PADDING),
        left: Math.max(0, r.left - SPOTLIGHT_PADDING),
        width: r.width + SPOTLIGHT_PADDING * 2,
        height: r.height + SPOTLIGHT_PADDING * 2,
      });
    };

    const attach = (el: HTMLElement) => {
      activeEl = el;
      try {
        el.scrollIntoView({ behavior: "instant" as ScrollBehavior, block: "nearest", inline: "nearest" });
      } catch {
        // Ignore browsers without ScrollIntoViewOptions.
      }
      measure();
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(() => measure());
      }
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(measure);
        resizeObserver.observe(el);
      }
    };

    const initialEl = findTargetElement(step);
    if (initialEl) {
      attach(initialEl);
    } else if (step.targetId || step.targetSelector) {
      setTargetRect(null);
      // Observe DOM mutations for up to 1500ms while route transitions hydrate.
      if (typeof MutationObserver !== "undefined") {
        mutationObserver = new MutationObserver(() => {
          const found = findTargetElement(step);
          if (found) {
            mutationObserver?.disconnect();
            mutationObserver = null;
            if (stopTimer) {
              window.clearTimeout(stopTimer);
              stopTimer = null;
            }
            attach(found);
          }
        });
        mutationObserver.observe(document.body, { childList: true, subtree: true });
        stopTimer = window.setTimeout(() => {
          mutationObserver?.disconnect();
          mutationObserver = null;
        }, 2000);
      }
    } else {
      setTargetRect(null);
    }

    const handleScrollOrResize = () => {
      if (activeEl || findTargetElement(step)) {
        measure();
      }
    };

    window.addEventListener("scroll", handleScrollOrResize, { capture: true, passive: true });
    window.addEventListener("resize", handleScrollOrResize);
    // Re-measure shortly after layout/scroll settles.
    const settleTimer = window.setTimeout(measure, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(settleTimer);
      if (stopTimer) window.clearTimeout(stopTimer);
      window.removeEventListener("scroll", handleScrollOrResize, { capture: true } as EventListenerOptions);
      window.removeEventListener("resize", handleScrollOrResize);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [step]);

  // Compute safe popover position when a visible target exists on desktop.
  const useAnchoredDesktopCard = Boolean(targetRect && !isMobile);

  const cardStyle: React.CSSProperties = (() => {
    if (!useAnchoredDesktopCard || !targetRect) return {};

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const estHeight = 290;

    const spaceBelow = vh - (targetRect.top + targetRect.height);
    const spaceAbove = targetRect.top;
    const spaceRight = vw - (targetRect.left + targetRect.width);

    const preferred = step.placement && step.placement !== "auto" ? step.placement : null;

    let top = targetRect.top + targetRect.height + CARD_GAP;
    let left = targetRect.left;

    if (preferred === "right" && spaceRight >= CARD_WIDTH + CARD_GAP + VIEWPORT_MARGIN) {
      top = Math.min(Math.max(VIEWPORT_MARGIN, targetRect.top), vh - estHeight - VIEWPORT_MARGIN);
      left = targetRect.left + targetRect.width + CARD_GAP;
    } else if (preferred === "left" && targetRect.left >= CARD_WIDTH + CARD_GAP + VIEWPORT_MARGIN) {
      top = Math.min(Math.max(VIEWPORT_MARGIN, targetRect.top), vh - estHeight - VIEWPORT_MARGIN);
      left = targetRect.left - CARD_WIDTH - CARD_GAP;
    } else if (
      preferred === "top" ||
      (!preferred && spaceBelow < estHeight + CARD_GAP && spaceAbove > spaceBelow)
    ) {
      top = Math.max(VIEWPORT_MARGIN, targetRect.top - estHeight - CARD_GAP);
      left = Math.min(Math.max(VIEWPORT_MARGIN, targetRect.left), vw - CARD_WIDTH - VIEWPORT_MARGIN);
    } else {
      top = Math.min(
        targetRect.top + targetRect.height + CARD_GAP,
        vh - estHeight - VIEWPORT_MARGIN,
      );
      left = Math.min(Math.max(VIEWPORT_MARGIN, targetRect.left), vw - CARD_WIDTH - VIEWPORT_MARGIN);
    }

    return {
      position: "fixed",
      top,
      left,
      width: CARD_WIDTH,
      maxWidth: `calc(100vw - ${VIEWPORT_MARGIN * 2}px)`,
    };
  })();

  const cardBody = (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={step.title}
      className="rounded-2xl border border-semantic-interactive/35 bg-card text-foreground shadow-2xl p-4 sm:p-5 space-y-3.5 animate-in fade-in zoom-in-95 duration-200 pointer-events-auto"
    >
      {/* Top row */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-xl bg-semantic-interactive/12 text-semantic-interactive border border-semantic-interactive/25 flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-semantic-interactive">
            Guide • Step {stepIndex + 1} of {totalSteps}
          </span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close setup guide"
          className="p-1 -m-1 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Main Content */}
      <div className="space-y-2">
        <h3 className="text-sm sm:text-base font-bold text-foreground leading-snug">
          {step.title}
        </h3>
        <p className="text-xs text-foreground/90 leading-relaxed">
          {step.what || step.description}
        </p>

        {step.why && (
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            <span className="font-semibold text-semantic-interactive mr-1">Why it matters:</span>
            {step.why}
          </p>
        )}

        {step.tip && (
          <div className="flex items-start gap-1.5 rounded-xl bg-muted/50 border border-border/40 px-2.5 py-2 text-[11px] text-muted-foreground">
            <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
            <span>{step.tip}</span>
          </div>
        )}

        {step.unlocksNext && (
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
            <ArrowRight className="w-3 h-3 shrink-0" />
            <span>Unlocks: {step.unlocksNext}</span>
          </div>
        )}
      </div>

      {/* Optional CTA jump button */}
      {step.actionHref && onActionNavigate && (
        <button
          type="button"
          onClick={() => onActionNavigate(step.actionHref!, step.targetId)}
          className="w-full py-2 px-3 rounded-xl bg-semantic-interactive/10 hover:bg-semantic-interactive/20 border border-semantic-interactive/30 text-semantic-interactive text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
        >
          <span>{step.actionLabel || "Open screen"}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Navigation Footer */}
      <div className="flex items-center justify-between pt-3 border-t border-border/50">
        <div className="flex items-center gap-1.5">
          {Array.from({ length: totalSteps }).map((_, idx) => (
            <span
              key={idx}
              className={`h-1.5 rounded-full transition-all duration-300 ${
                idx === stepIndex
                  ? "w-5 bg-semantic-interactive"
                  : idx < stepIndex
                  ? "w-1.5 bg-semantic-interactive/45"
                  : "w-1.5 bg-muted-foreground/25"
              }`}
            />
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {stepIndex > 0 && (
            <button
              type="button"
              onClick={onPrev}
              className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-border/50 bg-muted/50 hover:bg-muted text-foreground inline-flex items-center gap-1 transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
          )}
          <button
            type="button"
            onClick={onNext}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-semantic-interactive hover:bg-semantic-interactive/90 text-white inline-flex items-center gap-1 shadow-xs transition-colors"
          >
            <span>{isLastStep ? "Got it" : "Next"}</span>
            {isLastStep ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );

  if (!mounted || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div className="fixed inset-0 z-[90] pointer-events-none">
      {/* Backdrop: cutout highlight when anchored, soft dim otherwise */}
      {targetRect ? (
        <>
          {/* Click-outside scrim ring with pointer-events enabled ONLY outside cutout */}
          <div
            className="fixed inset-0 bg-transparent pointer-events-auto"
            onClick={onDismiss}
          />
          <div
            aria-hidden="true"
            className="fixed rounded-2xl ring-2 ring-semantic-interactive shadow-[0_0_0_9999px_rgba(0,0,0,0.52)] pointer-events-none transition-all duration-150"
            style={{
              top: targetRect.top,
              left: targetRect.left,
              width: targetRect.width,
              height: targetRect.height,
            }}
          />
        </>
      ) : (
        <div
          className="fixed inset-0 bg-black/45 backdrop-blur-[2px] pointer-events-auto"
          onClick={onDismiss}
        />
      )}

      {/* Anchored Desktop Card vs Mobile/Fallback Bottom-Docked Sheet */}
      {useAnchoredDesktopCard ? (
        <div style={cardStyle} className="z-[95]">
          {cardBody}
        </div>
      ) : (
        <div className="fixed inset-x-0 bottom-0 sm:inset-0 z-[95] flex items-end sm:items-center justify-center p-3 sm:p-4 pointer-events-none">
          <div className="w-full max-w-md pointer-events-auto">{cardBody}</div>
        </div>
      )}
    </div>,
    document.body,
  );
}
