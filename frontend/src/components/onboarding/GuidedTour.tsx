"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  SpotlightTourOverlay,
  type SpotlightCardStep,
} from "./SpotlightTourOverlay";

export interface TourStep extends SpotlightCardStep {
  /** Legacy compatibility field retained for existing callers. */
  position?: "top" | "bottom" | "left" | "right" | "center";
}

export interface GuidedTourProps {
  tourId: string;
  steps: TourStep[];
  isOpen: boolean;
  /** When true, ignores prior completion/dismissal so users can replay via `? Guide`. */
  forceOpen?: boolean;
  onComplete?: () => void;
  onDismiss?: () => void;
}

const RESUME_KEY = "schoolmitra_tour_resume";

function readTourStatus(tourId: string): string | null {
  try {
    return window.localStorage.getItem(`tour_completed_${tourId}`);
  } catch {
    return null;
  }
}

function writeTourStatus(tourId: string, status: "true" | "dismissed"): void {
  try {
    window.localStorage.setItem(`tour_completed_${tourId}`, status);
  } catch {
    // Ignore storage errors in private/restricted browsers.
  }
}

function saveResumeState(tourId: string, stepIndex: number, pendingTargetId?: string): void {
  try {
    window.sessionStorage.setItem(
      RESUME_KEY,
      JSON.stringify({ tourId, stepIndex, pendingTargetId }),
    );
  } catch {
    // Ignore storage errors.
  }
}

function consumeResumeState(tourId: string): { stepIndex: number } | null {
  try {
    const raw = window.sessionStorage.getItem(RESUME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { tourId?: string; stepIndex?: number };
    if (parsed?.tourId === tourId && typeof parsed.stepIndex === "number") {
      window.sessionStorage.removeItem(RESUME_KEY);
      return { stepIndex: Math.max(0, parsed.stepIndex) };
    }
    return null;
  } catch {
    return null;
  }
}

function clearResumeState(): void {
  try {
    window.sessionStorage.removeItem(RESUME_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export const GuidedTour: React.FC<GuidedTourProps> = ({
  tourId,
  steps,
  isOpen,
  forceOpen = false,
  onComplete,
  onDismiss,
}) => {
  const router = useRouter();
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [active, setActive] = useState(false);

  useEffect(() => {
    const resume = consumeResumeState(tourId);
    if (resume) {
      setCurrentStepIndex(Math.min(resume.stepIndex, Math.max(0, steps.length - 1)));
      setActive(true);
      return;
    }

    if (forceOpen && isOpen) {
      setCurrentStepIndex(0);
      setActive(true);
      return;
    }

    if (!isOpen) {
      setActive(false);
      return;
    }

    const status = readTourStatus(tourId);
    if (status === "true" || status === "dismissed") {
      setActive(false);
    } else {
      setActive(true);
    }
  }, [tourId, isOpen, forceOpen, steps.length]);

  const handleNext = useCallback(() => {
    if (currentStepIndex < steps.length - 1) {
      setCurrentStepIndex((prev) => prev + 1);
    } else {
      writeTourStatus(tourId, "true");
      clearResumeState();
      setActive(false);
      onComplete?.();
    }
  }, [currentStepIndex, steps.length, tourId, onComplete]);

  const handlePrev = useCallback(() => {
    if (currentStepIndex > 0) {
      setCurrentStepIndex((prev) => prev - 1);
    }
  }, [currentStepIndex]);

  const handleDismiss = useCallback(() => {
    writeTourStatus(tourId, "dismissed");
    clearResumeState();
    setActive(false);
    onDismiss?.();
  }, [tourId, onDismiss]);

  const handleActionNavigate = useCallback(
    (href: string, targetId?: string) => {
      saveResumeState(tourId, currentStepIndex, targetId);
      setActive(false);
      router.push(href);
    },
    [tourId, currentStepIndex, router],
  );

  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleDismiss();
      if (e.key === "ArrowRight") handleNext();
      if (e.key === "ArrowLeft") handlePrev();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, handleDismiss, handleNext, handlePrev]);

  if (!active || steps.length === 0) return null;

  const currentStep = steps[currentStepIndex];
  if (!currentStep) return null;

  const normalizedPlacement =
    currentStep.placement ??
    (currentStep.position && currentStep.position !== "center"
      ? currentStep.position
      : "auto");

  return (
    <SpotlightTourOverlay
      step={{ ...currentStep, placement: normalizedPlacement }}
      stepIndex={currentStepIndex}
      totalSteps={steps.length}
      isLastStep={currentStepIndex === steps.length - 1}
      onNext={handleNext}
      onPrev={handlePrev}
      onDismiss={handleDismiss}
      onActionNavigate={handleActionNavigate}
    />
  );
};
