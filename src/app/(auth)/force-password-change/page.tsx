"use client";

import { useEffect, useState } from "react";
import { getClientSession, signInWithCredentials } from "@/lib/authClient";
import { authApi } from "@/lib/apiClient";
import {
  KeyRound,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Copy,
  Check,
  ArrowRight,
} from "lucide-react";
import { forceChangePassword } from "@/app/actions/changePassword";

function resolveSafeDestination(nextParam: string | null, fallback: string): string {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const candidate =
    nextParam &&
    nextParam.startsWith("/") &&
    !nextParam.startsWith("//") &&
    !nextParam.includes("/login") &&
    !nextParam.includes("/force-password-change")
      ? nextParam
      : fallback;
  return basePath && !candidate.startsWith(basePath) ? `${basePath}${candidate}` : candidate;
}

export default function ForcePasswordChangePage() {
  const [step, setStep] = useState<1 | 2>(1);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusLabel, setStatusLabel] = useState("Updating Password...");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Step 2: Optional/Guided TOTP Authenticator Setup for Leadership Roles
  const [totpSetup, setTotpSetup] = useState<{ secret: string; qrCodeDataUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [targetRedirect, setTargetRedirect] = useState("/dashboard");
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    getClientSession()
      .then((s) => {
        if (!s?.user?.id) {
          setSessionExpired(true);
        }
      })
      .catch(() => {});
  }, []);

  const hasMinLength = newPassword.length >= 10;
  const hasUpperCase = /[A-Z]/.test(newPassword);
  const hasLowerCase = /[a-z]/.test(newPassword);
  const hasNumber = /[0-9]/.test(newPassword);
  const hasSpecial = /[^A-Za-z0-9]/.test(newPassword);
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;
  const showMismatch = confirmPassword.length > 0 && !passwordsMatch;

  const isValid =
    hasMinLength &&
    hasUpperCase &&
    hasLowerCase &&
    hasNumber &&
    hasSpecial &&
    passwordsMatch;

  const passedCount = [
    hasMinLength,
    hasUpperCase,
    hasLowerCase,
    hasNumber,
    hasSpecial,
  ].filter(Boolean).length;
  const strengthScore =
    newPassword.length === 0
      ? 0
      : passedCount <= 2
        ? 1
        : passedCount === 3
          ? 2
          : passedCount === 4
            ? 3
            : 4;

  const strengthMeta =
    strengthScore <= 1
      ? { label: "Weak", color: "bg-rose-500", text: "text-rose-500 dark:text-rose-400" }
      : strengthScore === 2
        ? { label: "Fair", color: "bg-amber-500", text: "text-amber-600 dark:text-amber-400" }
        : strengthScore === 3
          ? { label: "Good", color: "bg-[#007AFF] dark:bg-[#0A84FF]", text: "text-[#007AFF] dark:text-[#64B5FF]" }
          : { label: "Strong", color: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400" };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isValid || loading) return;

    setLoading(true);
    setStatusLabel("Updating Password...");
    setError(null);

    try {
      const res = await forceChangePassword(newPassword, confirmPassword);
      if (!res.success) {
        if (String(res.message || "").toUpperCase().includes("UNAUTHORIZED")) {
          setSessionExpired(true);
          setError("Your session expired (your password may already have been updated). Please sign in again with your password.");
        } else {
          setError(res.message || "Failed to update password.");
        }
        setLoading(false);
        return;
      }

      setSuccess(res.message || "Password updated successfully!");
      setStatusLabel("Signing you in...");

      // Re-mint a fresh Fastify JWT + refresh cookie with the incremented sessionVersion
      // so middleware permits immediate navigation to /teacher or role workspace.
      if (res.email) {
        await signInWithCredentials({
          email: res.email,
          password: newPassword,
        }).catch(() => null);
      }

      const urlParams =
        typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
      const nextParam = urlParams?.get("next") ?? null;
      const targetDest = resolveSafeDestination(nextParam, res.redirectUrl || "/dashboard");
      setTargetRedirect(targetDest);

      if (res.requiresTotpPrompt) {
        const setupRes = await authApi.totpSetup();
        if (setupRes.ok && setupRes.data?.secret && setupRes.data?.qrCodeDataUrl) {
          setTotpSetup({
            secret: setupRes.data.secret,
            qrCodeDataUrl: setupRes.data.qrCodeDataUrl,
          });
          setStep(2);
          setLoading(false);
          return;
        }
      }

      setStatusLabel("Redirecting...");
      setTimeout(() => {
        window.location.replace(targetDest);
      }, 450);
    } catch (err: any) {
      setError(err?.message || "An error occurred. Please try again.");
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-screen bg-background text-foreground flex items-center justify-center p-4 selection:bg-[#007AFF]/20">
      {/* ── Ambient Apple-Grade Backdrop ── */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0" aria-hidden="true">
        <div className="absolute -top-[20%] -left-[10%] w-[60vw] h-[60vw] max-w-[780px] max-h-[780px] rounded-full bg-gradient-to-br from-[#007AFF]/12 via-indigo-500/8 to-transparent blur-[120px] dark:from-[#0A84FF]/16 dark:via-indigo-500/10" />
        <div className="absolute -bottom-[20%] -right-[10%] w-[55vw] h-[55vw] max-w-[680px] max-h-[680px] rounded-full bg-gradient-to-tl from-emerald-500/8 via-[#007AFF]/6 to-transparent blur-[130px] dark:from-emerald-500/10 dark:via-[#0A84FF]/8" />
      </div>

      <div className="relative z-10 w-full max-w-[440px] bg-card/90 dark:bg-[#1C1C1E]/85 border border-border/60 rounded-3xl shadow-2xl backdrop-blur-2xl p-6 sm:p-8">
        {/* ── Header ── */}
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-12 h-12 rounded-2xl bg-[#007AFF]/10 dark:bg-[#0A84FF]/15 border border-[#007AFF]/20 dark:border-[#0A84FF]/30 flex items-center justify-center mb-4 text-[#007AFF] dark:text-[#0A84FF] shadow-xs">
            {step === 1 ? <KeyRound className="w-6 h-6" /> : <ShieldCheck className="w-6 h-6" />}
          </div>
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#007AFF] dark:text-[#64B5FF] mb-1">
            {step === 1 ? "Account Security" : "Step 2 of 2 · 2FA Setup"}
          </span>
          <h1 className="text-2xl font-semibold text-foreground tracking-tight">
            {step === 1 ? "Set Your Password" : "Protect Leadership Seat"}
          </h1>
          <p className="text-sm text-muted-foreground mt-1.5 leading-relaxed max-w-sm">
            {step === 1
              ? "For your account's safety, choose a personal password before entering your workspace."
              : "Scan the QR code in Apple Passwords, Google Authenticator, or 1Password to enable 2-factor sign-in."}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 p-3.5 bg-rose-500/10 border border-rose-500/25 rounded-2xl flex flex-col gap-2 text-rose-600 dark:text-rose-300 text-xs font-medium"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            {sessionExpired && (
              <a
                href="/login"
                className="self-start ml-7 inline-flex items-center gap-1 font-semibold text-[#007AFF] dark:text-[#64B5FF] hover:underline"
              >
                Go to Sign In <ArrowRight className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        )}

        {sessionExpired && !error && (
          <div
            role="status"
            className="mb-5 p-3.5 bg-amber-500/10 border border-amber-500/25 rounded-2xl flex flex-col gap-2 text-amber-700 dark:text-amber-300 text-xs font-medium"
          >
            <span>Your session has expired or your password was already updated.</span>
            <a
              href="/login"
              className="self-start inline-flex items-center gap-1 font-semibold text-[#007AFF] dark:text-[#64B5FF] hover:underline"
            >
              Sign in with your new password <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {success && (
          <div
            role="status"
            className="mb-5 p-3.5 bg-emerald-500/10 border border-emerald-500/25 rounded-2xl flex items-start gap-3 text-emerald-700 dark:text-emerald-300 text-xs font-medium"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{success}</span>
          </div>
        )}

        {step === 1 ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* New Password */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="new-password"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  New Password
                </label>
                {newPassword.length > 0 && (
                  <span className={`text-[11px] font-semibold ${strengthMeta.text}`}>
                    {strengthMeta.label}
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  id="new-password"
                  type={showNew ? "text" : "password"}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter at least 8 characters"
                  required
                  className="w-full h-11 px-3.5 pr-11 bg-background/80 dark:bg-black/30 border border-border/70 rounded-xl text-foreground placeholder:text-muted-foreground/60 text-sm focus:outline-none focus:ring-2 focus:ring-[#007AFF]/35 dark:focus:ring-[#0A84FF]/40 focus:border-[#007AFF] dark:focus:border-[#0A84FF] transition"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((v) => !v)}
                  aria-label={showNew ? "Hide new password" : "Show new password"}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/50 transition"
                >
                  {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* 4-Segment Strength Bar */}
              <div className="grid grid-cols-4 gap-1.5 mt-2" aria-hidden="true">
                {[1, 2, 3, 4].map((seg) => (
                  <div
                    key={seg}
                    className={`h-1 rounded-full transition-all duration-300 ${
                      strengthScore >= seg ? strengthMeta.color : "bg-muted"
                    }`}
                  />
                ))}
              </div>
            </div>

            {/* Confirm Password */}
            <div>
              <label
                htmlFor="confirm-password"
                className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5"
              >
                Confirm Password
              </label>
              <div className="relative">
                <input
                  id="confirm-password"
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  required
                  className={`w-full h-11 px-3.5 pr-11 bg-background/80 dark:bg-black/30 border rounded-xl text-foreground placeholder:text-muted-foreground/60 text-sm focus:outline-none focus:ring-2 transition ${
                    showMismatch
                      ? "border-rose-500/60 focus:ring-rose-500/30"
                      : "border-border/70 focus:ring-[#007AFF]/35 dark:focus:ring-[#0A84FF]/40 focus:border-[#007AFF] dark:focus:border-[#0A84FF]"
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((v) => !v)}
                  aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/50 transition"
                >
                  {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {showMismatch && (
                <p className="text-[11px] text-rose-500 dark:text-rose-400 mt-1.5 font-medium">
                  Passwords do not match yet.
                </p>
              )}
            </div>

            {/* Apple-Grade Compact Requirement Checklist */}
            <div className="p-3.5 bg-muted/40 dark:bg-white/[0.03] rounded-2xl border border-border/50 grid grid-cols-2 gap-2 text-xs">
              {[
                { met: hasMinLength, label: "10+ characters" },
                { met: hasUpperCase, label: "Uppercase (A–Z)" },
                { met: hasLowerCase, label: "Lowercase (a–z)" },
                { met: hasNumber, label: "Number (0–9)" },
                { met: hasSpecial, label: "Symbol (!@#$)" },
                { met: passwordsMatch, label: "Passwords match" },
              ].map((item) => (
                <div
                  key={item.label}
                  className={`flex items-center gap-2 transition-colors ${
                    item.met ? "text-emerald-600 dark:text-emerald-400 font-medium" : "text-muted-foreground"
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 transition-all ${
                      item.met
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : "bg-muted text-muted-foreground/40"
                    }`}
                  >
                    <Check className="w-2.5 h-2.5" />
                  </span>
                  <span className="truncate">{item.label}</span>
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={!isValid || loading}
              className="w-full h-12 rounded-xl bg-[#007AFF] hover:bg-[#0071E3] dark:bg-[#0A84FF] dark:hover:bg-[#2E96FF] active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed font-semibold text-white text-[15px] transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{statusLabel}</span>
                </>
              ) : (
                <>
                  <span>Save Password & Continue</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            {totpSetup && (
              <div className="flex flex-col items-center gap-3 p-4 rounded-2xl bg-muted/40 dark:bg-white/[0.04] border border-border/50">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={totpSetup.qrCodeDataUrl}
                  alt="Authenticator QR Code"
                  className="w-40 h-40 rounded-xl bg-white p-2 shadow-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(totpSetup.secret);
                    setCopiedSecret(true);
                  }}
                  className="text-xs font-mono text-[#007AFF] dark:text-[#64B5FF] hover:underline inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedSecret ? "Setup Key Copied" : `Copy Setup Key: ${totpSetup.secret}`}
                </button>
              </div>
            )}

            <div>
              <label
                htmlFor="totp-code"
                className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5"
              >
                6-Digit Authenticator Code
              </label>
              <input
                id="totp-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
                placeholder="000000"
                className="w-full h-12 px-4 bg-background/80 dark:bg-black/30 border border-border/70 rounded-xl text-foreground text-center font-mono tracking-[0.4em] text-lg focus:outline-none focus:ring-2 focus:ring-[#007AFF]/35 dark:focus:ring-[#0A84FF]/40"
              />
            </div>

            <button
              type="button"
              disabled={loading || totpCode.length !== 6}
              onClick={async () => {
                setLoading(true);
                setError(null);
                const r = await authApi.totpVerify(totpCode);
                if (!r.ok || !r.data?.success) {
                  setError(r.data?.error || "Invalid 6-digit verification code. Please try again.");
                  setLoading(false);
                } else {
                  setSuccess("Authenticator 2FA enabled! Redirecting...");
                  setTimeout(() => {
                    window.location.replace(targetRedirect);
                  }, 500);
                }
              }}
              className="w-full h-12 rounded-xl bg-[#007AFF] hover:bg-[#0071E3] dark:bg-[#0A84FF] dark:hover:bg-[#2E96FF] disabled:opacity-45 font-semibold text-white text-sm transition cursor-pointer"
            >
              {loading ? "Verifying..." : "Enable 2FA & Enter Workspace"}
            </button>

            <button
              type="button"
              onClick={() => {
                window.location.replace(targetRedirect);
              }}
              className="w-full py-2 text-xs text-muted-foreground hover:text-foreground transition cursor-pointer"
            >
              Skip 2FA for now →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
