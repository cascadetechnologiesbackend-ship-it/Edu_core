"use client";

import React, { useMemo, useState } from "react";
import { Check, Eye, EyeOff, X } from "lucide-react";
import {
  evaluatePasswordStrength,
  PASSWORD_MIN_LENGTH,
} from "@schoolmitra/validators/passwordPolicy";

interface PasswordStrengthInputProps {
  id?: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  confirmValue?: string;
  onConfirmChange?: (value: string) => void;
  confirmLabel?: string;
  confirmPlaceholder?: string;
  required?: boolean;
  autoComplete?: string;
}

const SCORE_COLORS = [
  "bg-muted",
  "bg-rose-500",
  "bg-amber-500",
  "bg-blue-500",
  "bg-emerald-500",
];

const SCORE_TEXT_COLORS = [
  "text-muted-foreground",
  "text-rose-500",
  "text-amber-500",
  "text-blue-500",
  "text-emerald-500",
];

export function PasswordStrengthInput({
  id = "password",
  label = "Password *",
  value,
  onChange,
  placeholder = "Min 10 chars, A-Z, a-z, 0-9, !@#$",
  confirmValue,
  onConfirmChange,
  confirmLabel = "Confirm Password *",
  confirmPlaceholder = "Re-enter password",
  required = true,
  autoComplete = "new-password",
}: PasswordStrengthInputProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const strength = useMemo(() => evaluatePasswordStrength(value), [value]);
  const showChecklist = value.length > 0;
  const hasConfirm = onConfirmChange !== undefined && confirmValue !== undefined;
  const mismatch = hasConfirm && confirmValue.length > 0 && confirmValue !== value;
  const matched = hasConfirm && confirmValue.length > 0 && confirmValue === value;

  const requirements = [
    { key: "minLength", label: `${PASSWORD_MIN_LENGTH}+ chars`, met: strength.checks.minLength },
    { key: "uppercase", label: "Uppercase (A-Z)", met: strength.checks.uppercase },
    { key: "lowercase", label: "Lowercase (a-z)", met: strength.checks.lowercase },
    { key: "digit", label: "Number (0-9)", met: strength.checks.digit },
    { key: "special", label: "Symbol (!@#$)", met: strength.checks.special },
  ];

  return (
    <div className="space-y-3">
      <div className={hasConfirm ? "grid grid-cols-1 sm:grid-cols-2 gap-4" : ""}>
        <div>
          <label
            htmlFor={id}
            className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1"
          >
            {label}
          </label>
          <div className="relative">
            <input
              id={id}
              type={showPassword ? "text" : "password"}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={placeholder}
              required={required}
              autoComplete={autoComplete}
              className="w-full px-3.5 py-2.5 pr-10 text-xs rounded-xl bg-muted/40 hover:bg-muted/60 border border-border/40 focus:border-semantic-interactive text-foreground placeholder-muted-foreground focus:outline-none focus:ring-2 focus:ring-semantic-interactive/20 transition-all min-h-[38px] sm:min-h-[44px]"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-muted-foreground hover:text-foreground transition"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {hasConfirm && (
          <div>
            <label
              htmlFor={`${id}-confirm`}
              className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1"
            >
              {confirmLabel}
            </label>
            <div className="relative">
              <input
                id={`${id}-confirm`}
                type={showConfirm ? "text" : "password"}
                value={confirmValue}
                onChange={(e) => onConfirmChange(e.target.value)}
                placeholder={confirmPlaceholder}
                required={required}
                autoComplete="new-password"
                className={`w-full px-3.5 py-2.5 pr-10 text-xs rounded-xl bg-muted/40 hover:bg-muted/60 border text-foreground placeholder-muted-foreground focus:outline-none focus:ring-2 transition-all min-h-[38px] sm:min-h-[44px] ${
                  mismatch
                    ? "border-rose-500/70 focus:border-rose-500 focus:ring-rose-500/20"
                    : matched
                      ? "border-emerald-500/70 focus:border-emerald-500 focus:ring-emerald-500/20"
                      : "border-border/40 focus:border-semantic-interactive focus:ring-semantic-interactive/20"
                }`}
              />
              <button
                type="button"
                onClick={() => setShowConfirm((prev) => !prev)}
                aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-muted-foreground hover:text-foreground transition"
              >
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {mismatch && (
              <p className="text-[11px] text-rose-500 mt-1">Passwords do not match.</p>
            )}
            {matched && (
              <p className="text-[11px] text-emerald-500 mt-1">Passwords match.</p>
            )}
          </div>
        )}
      </div>

      {/* Strength meter & checklist */}
      {showChecklist && (
        <div className="rounded-xl bg-muted/30 border border-border/40 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex gap-1.5 flex-1">
              {[1, 2, 3, 4].map((seg) => (
                <div
                  key={seg}
                  className={`h-1.5 flex-1 rounded-full transition-colors ${
                    strength.score >= seg
                      ? SCORE_COLORS[strength.score]
                      : "bg-border/50"
                  }`}
                />
              ))}
            </div>
            <span
              className={`text-[11px] font-semibold shrink-0 ${SCORE_TEXT_COLORS[strength.score]}`}
            >
              {strength.label}
            </span>
          </div>

          <div className="flex flex-wrap gap-x-3 gap-y-1.5">
            {requirements.map((req) => (
              <span
                key={req.key}
                className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                  req.met
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-muted-foreground"
                }`}
              >
                {req.met ? (
                  <Check className="w-3 h-3 shrink-0" />
                ) : (
                  <X className="w-3 h-3 shrink-0 opacity-60" />
                )}
                {req.label}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
