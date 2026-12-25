"use client";

import React from "react";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSmartBack } from "@/hooks/useSmartBack";

export interface BackButtonProps {
  role?: string | null | undefined;
  variant?: "header" | "modal" | undefined;
  label?: string | undefined;
  onClick?: (() => void) | undefined;
  className?: string | undefined;
}

export function BackButton({
  role,
  variant = "header",
  label = "Back",
  onClick,
  className,
}: BackButtonProps) {
  const { isRootDashboard, goBack } = useSmartBack({ role });

  // Hide on role's root home dashboard unless caller explicitly supplies onClick
  if (variant === "header" && isRootDashboard && !onClick) {
    return null;
  }

  const handleClick = onClick ?? goBack;

  if (variant === "modal") {
    return (
      <button
        type="button"
        onClick={handleClick}
        aria-label={label || "Go back"}
        className={cn(
          "inline-flex items-center gap-0.5 shrink-0 h-9 px-2 -ml-1 rounded-xl text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 active:scale-95 transition focus:outline-none focus:ring-2 focus:ring-blue-500/20",
          className,
        )}
      >
        <ChevronLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">{label}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="Go back"
      title="Go back"
      className={cn(
        "inline-flex items-center justify-center gap-1 shrink-0 min-h-[36px] min-w-[36px] px-2 sm:px-2.5 rounded-xl border border-border/50 bg-muted/35 hover:bg-muted/70 text-xs font-medium text-foreground/85 hover:text-foreground active:scale-95 transition focus:outline-none focus:ring-2 focus:ring-blue-500/25 print:hidden",
        className,
      )}
    >
      <ChevronLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
