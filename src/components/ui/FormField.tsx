"use client";

import React, { useState } from "react";
import { Sparkles, Pencil, Lock, RotateCcw } from "lucide-react";

export interface FormFieldProps {
  id: string;
  label: string;
  required?: boolean;
  helperText?: string;
  error?: string;
  className?: string;
  children: React.ReactNode;
}

export function FormField({
  id,
  label,
  required = false,
  helperText,
  error,
  className = "",
  children,
}: FormFieldProps) {
  const errorId = `${id}-error`;
  const helperId = `${id}-helper`;

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex items-center justify-between">
        <label
          htmlFor={id}
          className="block text-sm font-medium text-foreground tracking-tight"
        >
          {label}
          {required && (
            <span className="text-destructive ml-1" aria-hidden="true">
              *
            </span>
          )}
        </label>
        {required && <span className="sr-only">(required)</span>}
      </div>

      <div className="relative">{children}</div>

      {error ? (
        <p
          id={errorId}
          className="text-xs font-medium text-destructive mt-1 flex items-center gap-1"
          role="alert"
        >
          <span>{error}</span>
        </p>
      ) : helperText ? (
        <p id={helperId} className="text-xs text-muted-foreground mt-1">
          {helperText}
        </p>
      ) : null}
    </div>
  );
}

export interface EmployeeCodeFieldProps {
  id?: string;
  label?: string;
  value: string;
  onChange: (next: string) => void;
  previewCode?: string;
  allowManualOverride?: boolean;
  loadingPreview?: boolean;
  helperText?: string;
  className?: string;
}

/**
 * Apple HIG progressive-disclosure Employee Code field.
 * Defaults to atomic auto-generation (empty value submitted to server) with a live preview chip,
 * and allows 1-tap "Customize" override when permitted by school policy.
 */
export function EmployeeCodeField({
  id = "employee-code-field",
  label = "Employee Code",
  value,
  onChange,
  previewCode = "STF-2026-0001",
  allowManualOverride = true,
  loadingPreview = false,
  helperText,
  className = "",
}: EmployeeCodeFieldProps) {
  const [isCustomizing, setIsCustomizing] = useState(Boolean(value && value.trim()));
  const showCustomInput = allowManualOverride && (isCustomizing || Boolean(value && value.trim()));

  const handleResetToAuto = () => {
    setIsCustomizing(false);
    onChange("");
  };

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex items-center justify-between">
        <label
          htmlFor={id}
          className="block text-sm font-medium text-foreground tracking-tight"
        >
          {label}
        </label>
        {showCustomInput ? (
          <button
            type="button"
            onClick={handleResetToAuto}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
          >
            <RotateCcw className="w-3 h-3" />
            Use Auto
          </button>
        ) : allowManualOverride ? (
          <button
            type="button"
            onClick={() => setIsCustomizing(true)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <Pencil className="w-3 h-3" />
            Customize
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Lock className="w-3 h-3" />
            Auto-managed
          </span>
        )}
      </div>

      {showCustomInput ? (
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          placeholder={previewCode}
          maxLength={32}
          className="w-full px-3 py-2 text-sm font-mono uppercase tracking-wide rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
        />
      ) : (
        <div
          id={id}
          className="flex items-center justify-between px-3 py-2 rounded-lg border border-border/70 bg-muted/40 dark:bg-white/[0.04]"
        >
          <span className="font-mono text-sm font-semibold tabular-nums tracking-wide text-foreground">
            {loadingPreview ? "Generating preview..." : previewCode}
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            <Sparkles className="w-3 h-3" />
            Auto
          </span>
        </div>
      )}

      {helperText && (
        <p className="text-xs text-muted-foreground mt-1">{helperText}</p>
      )}
    </div>
  );
}
