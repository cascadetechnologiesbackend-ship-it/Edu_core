"use client";

import { useState } from "react";
import { KeyRound, Eye, EyeOff, Loader2, CheckCircle2, AlertCircle, ShieldCheck, Copy, Check } from "lucide-react";
import { forceChangePassword, initiateMyTotpAction, confirmMyTotpAction } from "@/app/actions/changePassword";

export default function ForcePasswordChangePage() {
  const [step, setStep] = useState<1 | 2>(1);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Step 2: Optional/Guided TOTP Authenticator Setup for Stewards
  const [totpSetup, setTotpSetup] = useState<{ secret: string; qrCodeDataUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [targetRedirect, setTargetRedirect] = useState("/dashboard");

  const hasMinLength = newPassword.length >= 8;
  const hasUpperCase = /[A-Z]/.test(newPassword);
  const hasNumber = /[0-9]/.test(newPassword);
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;

  const isValid = hasMinLength && hasUpperCase && hasNumber && passwordsMatch;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isValid) return;

    setLoading(true);
    setError(null);

    try {
      const res = await forceChangePassword(newPassword, confirmPassword);
      if (!res.success) {
        setError(res.message || "Failed to update password.");
        setLoading(false);
      } else {
        setSuccess(res.message || "Password updated successfully!");
        // Refresh session state so middleware permits dashboard navigation
        const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
        try {
          await fetch(`${basePath}/api/auth/session`);
        } catch {}

        const urlParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
        const nextParam = urlParams?.get("next");
        const destination = nextParam || res.redirectUrl || "/dashboard";
        const targetDest = basePath && !destination.startsWith(basePath) ? `${basePath}${destination}` : destination;
        setTargetRedirect(targetDest);

        if ((res as any).requiresTotpPrompt) {
          const setupRes = await initiateMyTotpAction();
          if (setupRes.success) {
            setTotpSetup({ secret: setupRes.secret, qrCodeDataUrl: setupRes.qrCodeDataUrl });
            setStep(2);
            setLoading(false);
            return;
          }
        }

        setTimeout(() => {
          window.location.href = targetDest;
        }, 800);
      }
    } catch (err: any) {
      setError(err?.message || "An error occurred. Please try again.");
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4 selection:bg-blue-600/30 selection:text-blue-200">
      {/* ── Ambient Background Lighting ── */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0" aria-hidden="true">
        <div className="absolute -top-[20%] -left-[10%] w-[60vw] h-[60vw] max-w-[800px] max-h-[800px] rounded-full bg-gradient-to-br from-blue-700/15 via-indigo-600/10 to-transparent blur-[120px]" />
        <div className="absolute -bottom-[20%] -right-[10%] w-[55vw] h-[55vw] max-w-[700px] max-h-[700px] rounded-full bg-gradient-to-tl from-amber-600/10 via-blue-600/5 to-transparent blur-[140px]" />
        <div className="absolute inset-0 bg-[radial-gradient(rgba(0,122,255,0.75)_0.75px,transparent_0.75px)] [background-size:24px_24px] opacity-[0.06]" />
      </div>

      <div className="relative z-10 w-full max-w-[440px] bg-slate-900/60 border border-white/[0.12] rounded-3xl shadow-level-3 backdrop-blur-2xl p-7 sm:p-9">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-12 h-12 rounded-2xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center mb-4 text-blue-400 shadow-sm">
            {step === 1 ? <KeyRound className="w-6 h-6" /> : <ShieldCheck className="w-6 h-6" />}
          </div>
          <span className="text-[11px] font-mono uppercase tracking-wider text-blue-400 mb-1">
            Step {step} of 2
          </span>
          <h1 className="text-2xl font-semibold text-white tracking-tight">
            {step === 1 ? "Security Setup" : "Protect Leadership Seat"}
          </h1>
          <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
            {step === 1
              ? "Welcome! For security, please set a new personal password before accessing your dashboard."
              : "Scan the QR code in Apple Passwords, Google Authenticator, or 1Password to enable 2-factor sign-in."}
          </p>
        </div>

        {error && (
          <div className="mb-5 p-3.5 bg-rose-500/10 border border-rose-500/30 rounded-xl flex items-start gap-3 text-rose-300 text-sm">
            <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="mb-5 p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl flex items-start gap-3 text-emerald-300 text-sm">
            <CheckCircle2 className="w-5 h-5 flex-shrink-0 mt-0.5" />
            <span>{success}</span>
          </div>
        )}

        {step === 1 ? (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
              New Password
            </label>
            <div className="relative">
              <input
                type={showNew ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Enter at least 8 characters"
                required
                className="w-full px-4 py-2.5 bg-slate-800/80 border border-slate-700 rounded-xl text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 pr-10"
              />
              <button
                type="button"
                onClick={() => setShowNew(!showNew)}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-200"
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
              Confirm Password
            </label>
            <div className="relative">
              <input
                type={showConfirm ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                required
                className="w-full px-4 py-2.5 bg-slate-800/80 border border-slate-700 rounded-xl text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 pr-10"
              />
              <button
                type="button"
                onClick={() => setShowConfirm(!showConfirm)}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-200"
              >
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Validation Checklist */}
          <div className="p-3 bg-slate-800/40 rounded-xl space-y-1.5 text-xs text-slate-400 border border-slate-800">
            <div className={`flex items-center gap-2 ${hasMinLength ? "text-emerald-400" : ""}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${hasMinLength ? "bg-emerald-400" : "bg-slate-600"}`} />
              At least 8 characters
            </div>
            <div className={`flex items-center gap-2 ${hasUpperCase ? "text-emerald-400" : ""}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${hasUpperCase ? "bg-emerald-400" : "bg-slate-600"}`} />
              At least one uppercase letter (A-Z)
            </div>
            <div className={`flex items-center gap-2 ${hasNumber ? "text-emerald-400" : ""}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${hasNumber ? "bg-emerald-400" : "bg-slate-600"}`} />
              At least one number (0-9)
            </div>
            <div className={`flex items-center gap-2 ${passwordsMatch ? "text-emerald-400" : ""}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${passwordsMatch ? "bg-emerald-400" : "bg-slate-600"}`} />
              Passwords match
            </div>
          </div>

          <button
            type="submit"
            disabled={!isValid || loading}
            className="w-full mt-2 h-12 rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed font-semibold text-white text-[15px] transition-all shadow-sm flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Updating Password...
              </>
            ) : (
              "Save New Password & Continue"
            )}
          </button>
        </form>
        ) : (
        <div className="space-y-4">
          {totpSetup && (
            <div className="flex flex-col items-center gap-3 p-4 rounded-2xl bg-slate-800/50 border border-white/10">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={totpSetup.qrCodeDataUrl}
                alt="Authenticator QR Code"
                className="w-40 h-40 rounded-xl bg-white p-2"
              />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(totpSetup.secret);
                  setCopiedSecret(true);
                }}
                className="text-xs font-mono text-blue-400 hover:underline inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSecret ? "Setup Key Copied" : `Copy Setup Key: ${totpSetup.secret}`}
              </button>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
              6-Digit Authenticator Code
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
              placeholder="000000"
              className="w-full px-4 py-2.5 bg-slate-800/80 border border-slate-700 rounded-xl text-white text-center font-mono tracking-[0.4em] text-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <button
            type="button"
            disabled={loading || totpCode.length !== 6}
            onClick={async () => {
              setLoading(true);
              setError(null);
              const r = await confirmMyTotpAction(totpCode);
              if (!r.success) {
                setError(r.message);
                setLoading(false);
              } else {
                setSuccess("Authenticator 2FA enabled! Redirecting...");
                setTimeout(() => {
                  window.location.href = targetRedirect;
                }, 600);
              }
            }}
            className="w-full h-11 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 font-semibold text-white text-sm transition cursor-pointer"
          >
            {loading ? "Verifying..." : "Enable 2FA & Enter Workspace"}
          </button>

          <button
            type="button"
            onClick={() => {
              window.location.href = targetRedirect;
            }}
            className="w-full py-2 text-xs text-slate-400 hover:text-slate-200 transition cursor-pointer"
          >
            Skip 2FA for now →
          </button>
        </div>
        )}
      </div>
    </div>
  );
}
