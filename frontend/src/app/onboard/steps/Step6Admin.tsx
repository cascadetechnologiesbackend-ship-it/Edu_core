"use client";

import React from "react";
import { useOnboarding } from "../onboardContext";
import { ShieldCheck, RefreshCw } from "lucide-react";
import { PasswordStrengthInput } from "@/components/auth/PasswordStrengthInput";
import { FieldHelpPopover } from "@/components/onboarding/FieldHelpPopover";

export function Step6Admin() {
  const {
    adminName,
    setAdminName,
    adminEmail,
    setAdminEmail,
    adminPassword,
    setAdminPassword,
    confirmPassword,
    setConfirmPassword,
    captchaAnswer,
    setCaptchaAnswer,
    captchaNum1,
    captchaNum2,
    refreshCaptcha,
  } = useOnboarding();

  return (
    <div className="space-y-6">
      <div>
        <span className="text-xs font-semibold uppercase tracking-wider text-semantic-interactive">
          Step 6: Security & Administration
        </span>
        <h2 className="text-2xl font-bold tracking-tight text-foreground mt-1">
          Administrator Account Credentials
        </h2>
        <p className="text-xs text-muted-foreground mt-1 max-w-2xl leading-relaxed">
          The Master Administrator account will hold highest authorization privileges (SUPER_ADMIN / SCHOOL_ADMIN),
          with tenant isolation key ownership.
        </p>
      </div>

      <div className="bg-card border border-border/40 rounded-2xl p-6 space-y-5 max-w-2xl shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
              Administrator Full Name *
            </label>
            <input
              type="text"
              value={adminName}
              onChange={(e) => setAdminName(e.target.value)}
              placeholder="e.g. Ramesh Chandra"
              className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-muted/40 hover:bg-muted/60 border border-border/40 focus:border-semantic-interactive text-foreground placeholder-muted-foreground focus:outline-none focus:ring-2 focus:ring-semantic-interactive/20 transition-all min-h-[38px] sm:min-h-[44px]"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
              Admin Login Email *
            </label>
            <input
              type="email"
              value={adminEmail}
              onChange={(e) => setAdminEmail(e.target.value)}
              placeholder="admin@school.edu.in"
              className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-muted/40 hover:bg-muted/60 border border-border/40 focus:border-semantic-interactive text-foreground placeholder-muted-foreground focus:outline-none focus:ring-2 focus:ring-semantic-interactive/20 transition-all min-h-[38px] sm:min-h-[44px]"
            />
          </div>

          <div className="sm:col-span-2">
            <PasswordStrengthInput
              id="onboard-admin-password"
              label="Master Password *"
              value={adminPassword}
              onChange={setAdminPassword}
              confirmValue={confirmPassword}
              onConfirmChange={setConfirmPassword}
              confirmLabel="Confirm Password *"
            />
          </div>
        </div>

        {/* Security Captcha Challenge */}
        <div className="pt-4 border-t border-border/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <ShieldCheck className="w-4 h-4 text-semantic-money-in" />
            <span className="text-xs text-foreground/80 font-medium inline-flex items-center gap-1.5">
              <span>Security verification: What is {captchaNum1} + {captchaNum2}? *</span>
              <FieldHelpPopover
                title="Human Verification Check"
                what="A quick randomized math check to block automated school creation bots."
                tip="Tap New to generate a different question."
              />
            </span>
            <button
              type="button"
              onClick={refreshCaptcha}
              title="Generate a new verification question"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold text-muted-foreground hover:text-foreground bg-muted/40 hover:bg-muted/70 border border-border/40 transition"
            >
              <RefreshCw className="w-3 h-3" />
              New
            </button>
          </div>
          <input
            type="number"
            value={captchaAnswer}
            onChange={(e) => setCaptchaAnswer(e.target.value)}
            placeholder="Answer"
            className="w-24 px-3 py-2 text-xs text-center font-mono rounded-xl bg-muted/40 border border-border/40 focus:border-semantic-interactive text-foreground focus:outline-none focus:ring-2 focus:ring-semantic-interactive/20 transition-all min-h-[38px] sm:min-h-[44px]"
          />
        </div>
      </div>
    </div>
  );
}
