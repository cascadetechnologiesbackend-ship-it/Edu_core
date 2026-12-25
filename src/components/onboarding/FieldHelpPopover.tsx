"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { HelpCircle, Lightbulb, X } from "lucide-react";

export interface FieldHelpPopoverProps {
  title: string;
  what: string;
  why?: string;
  tip?: string;
  /** Accessible label for the ? trigger button. */
  ariaLabel?: string;
  /** Preferred horizontal alignment of the popover relative to the ? button. */
  align?: "left" | "right";
  className?: string;
}

export function FieldHelpPopover({
  title,
  what,
  why,
  tip,
  ariaLabel,
  align = "left",
  className = "",
}: FieldHelpPopoverProps) {
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  const rootRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <span ref={rootRef} className={`relative inline-flex items-center align-middle ${className}`}>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label={ariaLabel || `Help: ${title}`}
        className="inline-flex items-center justify-center w-5 h-5 rounded-full text-muted-foreground hover:text-semantic-interactive hover:bg-semantic-interactive/10 focus:outline-none focus:ring-2 focus:ring-semantic-interactive/40 transition-colors"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={title}
          onClick={(e) => e.stopPropagation()}
          className={`absolute top-full mt-2 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-border/60 bg-card text-foreground shadow-xl p-3.5 space-y-2 animate-in fade-in zoom-in-95 duration-150 ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-foreground leading-snug">{title}</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close help"
              className="p-0.5 -m-0.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="text-[11px] text-foreground/90 leading-relaxed">{what}</p>

          {why && (
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              <span className="font-semibold text-semantic-interactive mr-1">Why:</span>
              {why}
            </p>
          )}

          {tip && (
            <div className="flex items-start gap-1.5 pt-1 border-t border-border/40 text-[11px] text-muted-foreground">
              <Lightbulb className="w-3 h-3 text-amber-500 shrink-0 mt-0.5" />
              <span>{tip}</span>
            </div>
          )}
        </div>
      )}
    </span>
  );
}
