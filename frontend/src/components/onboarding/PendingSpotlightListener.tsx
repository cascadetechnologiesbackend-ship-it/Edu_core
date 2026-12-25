"use client";

import React, { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  SpotlightTourOverlay,
  type SpotlightCardStep,
} from "./SpotlightTourOverlay";
import {
  SETUP_PENDING_STORAGE_KEY,
  SETUP_SPOTLIGHT_EVENT,
} from "./EssentialSetupDock";

interface PendingSpotlightState {
  pendingTargetId: string;
  pendingRoute?: string;
  title?: string;
  what?: string;
  why?: string;
  createdAt: number;
}

const MAX_STALE_MS = 30_000;

function clearPendingSpotlight(): void {
  try {
    window.sessionStorage.removeItem(SETUP_PENDING_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function readPendingSpotlight(): PendingSpotlightState | null {
  try {
    const raw = window.sessionStorage.getItem(SETUP_PENDING_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingSpotlightState;
    if (!parsed?.pendingTargetId || !parsed?.createdAt) {
      clearPendingSpotlight();
      return null;
    }
    if (Date.now() - parsed.createdAt > MAX_STALE_MS) {
      clearPendingSpotlight();
      return null;
    }
    return parsed;
  } catch {
    clearPendingSpotlight();
    return null;
  }
}

/**
 * Listens for cross-route spotlight triggers dispatched by `EssentialSetupDock`
 * or `InfoFlashCard`, snapping cleanly onto `[data-tour-id="..."]` and purging
 * stale `sessionStorage` state aggressively so zombie spotlights never occur.
 */
export function PendingSpotlightListener() {
  const pathname = usePathname();
  const [activeStep, setActiveStep] = useState<SpotlightCardStep | null>(null);

  const dismiss = useCallback(() => {
    clearPendingSpotlight();
    setActiveStep(null);
  }, []);

  const pauseForForm = useCallback(() => {
    clearPendingSpotlight();
    setActiveStep(null);
    window.dispatchEvent(
      new CustomEvent("schoolmitra:spotlight-paused", {
        detail: { message: "Fill & save — setup progress updates automatically." },
      }),
    );
  }, []);

  // On route change, check pending spotlight or purge if user navigated away.
  useEffect(() => {
    const pending = readPendingSpotlight();
    if (!pending) {
      setActiveStep(null);
      return;
    }
    const pendingPath = pending.pendingRoute?.split("?")[0];
    if (pendingPath && pendingPath !== pathname) {
      // User moved to a different route — clear zombie spotlight immediately.
      clearPendingSpotlight();
      setActiveStep(null);
      return;
    }
    setActiveStep({
      id: `pending-${pending.pendingTargetId}`,
      targetId: pending.pendingTargetId,
      title: pending.title || "Next Setup Action",
      description: pending.what || "Click the highlighted button to continue setup.",
      ...(pending.what ? { what: pending.what } : {}),
      ...(pending.why ? { why: pending.why } : {}),
      placement: "auto",
    });
    // Consume once handed off to active overlay
    clearPendingSpotlight();
  }, [pathname]);

  // Immediate same-route spotlight trigger
  useEffect(() => {
    const onTrigger = (e: Event) => {
      const detail = (e as CustomEvent<{
        targetId?: string;
        route?: string;
        title?: string;
        what?: string;
        why?: string;
      }>).detail;
      if (!detail?.targetId) return;

      const targetPath = detail.route?.split("?")[0];
      if (targetPath && targetPath !== pathname) {
        // Navigation is in flight — let the pathname effect pick it up cleanly.
        return;
      }

      clearPendingSpotlight();
      setActiveStep({
        id: `live-${detail.targetId}`,
        targetId: detail.targetId,
        title: detail.title || "Here's Where to Click",
        description: detail.what || "Click the highlighted button to proceed.",
        ...(detail.what ? { what: detail.what } : {}),
        ...(detail.why ? { why: detail.why } : {}),
        placement: "auto",
      });
    };

    window.addEventListener(SETUP_SPOTLIGHT_EVENT, onTrigger);
    return () => window.removeEventListener(SETUP_SPOTLIGHT_EVENT, onTrigger);
  }, [pathname]);

  // Auto-pause overlay when user clicks the highlighted CTA so modals aren't blocked.
  useEffect(() => {
    if (!activeStep?.targetId) return;

    const handleDocClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el) return;
      const match = el.closest(`[data-tour-id="${activeStep.targetId}"]`);
      if (match) {
        // Allow click through, then collapse into compact dock hint immediately.
        window.setTimeout(pauseForForm, 0);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };

    document.addEventListener("click", handleDocClick, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("click", handleDocClick, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeStep?.targetId, dismiss, pauseForForm]);

  if (!activeStep) return null;

  return (
    <SpotlightTourOverlay
      step={activeStep}
      stepIndex={0}
      totalSteps={1}
      isLastStep
      onNext={dismiss}
      onPrev={dismiss}
      onDismiss={dismiss}
    />
  );
}
