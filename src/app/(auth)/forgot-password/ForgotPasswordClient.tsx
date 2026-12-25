"use client";

import { useState } from "react";
import Link from "next/link";
import { Phone, Lock, CheckCircle2, ArrowLeft, Loader2 } from "lucide-react";

interface MatchedAccount {
  accountId: string;
  schoolName: string;
  role: string;
  maskedEmail: string;
}

const API_BASE = process.env.NEXT_PUBLIC_BASE_PATH || "";

export function ForgotPasswordClient() {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [mobile, setMobile] = useState("");
  const [otp, setOtp] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [accounts, setAccounts] = useState<MatchedAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/forgot-password/request-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mobile }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Please enter a valid 10-digit mobile number.");
        return;
      }
      setInfoMessage(data.message);
      setStep(2);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/forgot-password/verify-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mobile, otp }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Invalid or expired verification code.");
        return;
      }
      setResetToken(data.resetToken);
      setAccounts(data.accounts || []);
      setSelectedAccountId(data.accounts?.[0]?.accountId || "");
      setStep(3);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/forgot-password/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resetToken,
          accountId: selectedAccountId,
          newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Could not reset password.");
        return;
      }
      setStep(4);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
        >
          {error}
        </div>
      )}

      {infoMessage && step === 2 && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-3.5 py-2.5 text-xs text-blue-200">
          {infoMessage}
        </div>
      )}

      {step === 1 && (
        <form onSubmit={handleRequestOtp} className="space-y-5">
          <div className="space-y-1.5">
            <label
              htmlFor="mobile"
              className="block text-xs font-medium uppercase tracking-wider text-slate-300"
            >
              Registered Mobile Number
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="mobile"
                type="tel"
                inputMode="numeric"
                required
                autoFocus
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="9876543210"
                className="w-full h-12 pl-10 pr-4 bg-white/[0.04] border border-white/10 focus:border-blue-500/70 rounded-xl text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-4 focus:ring-blue-500/15"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full h-12 rounded-xl font-semibold text-[15px] text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Send Verification Code</span>
          </button>
        </form>
      )}

      {step === 2 && (
        <form onSubmit={handleVerifyOtp} className="space-y-5">
          <div className="space-y-1.5">
            <label
              htmlFor="otp"
              className="block text-xs font-medium uppercase tracking-wider text-slate-300"
            >
              6-Digit Verification Code
            </label>
            <input
              id="otp"
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              autoFocus
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
              placeholder="••••••"
              className="w-full h-12 px-4 text-center font-mono text-lg tracking-widest bg-white/[0.04] border border-white/10 focus:border-blue-500/70 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:ring-4 focus:ring-blue-500/15"
            />
          </div>
          <button
            type="submit"
            disabled={loading || otp.length !== 6}
            className="w-full h-12 rounded-xl font-semibold text-[15px] text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Verify Code</span>
          </button>
        </form>
      )}

      {step === 3 && (
        <form onSubmit={handleResetPassword} className="space-y-4">
          {accounts.length > 1 && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium uppercase tracking-wider text-slate-300">
                Select Account
              </label>
              <div className="space-y-2">
                {accounts.map((acc) => (
                  <label
                    key={acc.accountId}
                    className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer text-xs ${
                      selectedAccountId === acc.accountId
                        ? "border-blue-500 bg-blue-500/10 text-white"
                        : "border-white/10 bg-white/[0.03] text-slate-300"
                    }`}
                  >
                    <input
                      type="radio"
                      name="account"
                      checked={selectedAccountId === acc.accountId}
                      onChange={() => setSelectedAccountId(acc.accountId)}
                    />
                    <span>
                      <strong>{acc.schoolName}</strong> · {acc.role} · {acc.maskedEmail}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="newPassword"
              className="block text-xs font-medium uppercase tracking-wider text-slate-300"
            >
              New Strong Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="newPassword"
                type="password"
                required
                minLength={10}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="10+ chars, upper, lower, number, symbol"
                className="w-full h-12 pl-10 pr-4 bg-white/[0.04] border border-white/10 focus:border-blue-500/70 rounded-xl text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-4 focus:ring-blue-500/15"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="confirmPassword"
              className="block text-xs font-medium uppercase tracking-wider text-slate-300"
            >
              Confirm New Password
            </label>
            <input
              id="confirmPassword"
              type="password"
              required
              minLength={10}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your new password"
              className="w-full h-12 px-4 bg-white/[0.04] border border-white/10 focus:border-blue-500/70 rounded-xl text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-4 focus:ring-blue-500/15"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full h-12 rounded-xl font-semibold text-[15px] text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Reset Password</span>
          </button>
        </form>
      )}

      {step === 4 && (
        <div className="text-center space-y-4 py-2">
          <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
          <div className="space-y-1">
            <p className="text-base font-semibold text-white">Password Updated</p>
            <p className="text-xs text-slate-400">
              All previous sessions have been signed out for your security.
            </p>
          </div>
          <Link
            href="/login"
            className="w-full h-12 rounded-xl font-semibold text-[15px] text-white bg-blue-600 hover:bg-blue-500 flex items-center justify-center"
          >
            Sign In
          </Link>
        </div>
      )}

      {step !== 4 && (
        <div className="pt-4 border-t border-white/10 text-center">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 font-medium"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </Link>
        </div>
      )}
    </div>
  );
}
