import type { Metadata } from "next";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { ForgotPasswordClient } from "./ForgotPasswordClient";

export const metadata: Metadata = {
  title: "Reset Password",
  description: "Reset your SchoolMitra ERP password using mobile OTP verification",
};

export default function ForgotPasswordPage() {
  return (
    <div className="relative min-h-screen w-full bg-slate-950 text-slate-100 flex flex-col justify-center items-center p-4 sm:p-6 overflow-x-hidden selection:bg-blue-600/30 selection:text-blue-200">
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0" aria-hidden="true">
        <div className="absolute -top-[20%] -left-[10%] w-[60vw] h-[60vw] max-w-[800px] max-h-[800px] rounded-full bg-gradient-to-br from-blue-700/15 via-indigo-600/10 to-transparent blur-[120px]" />
        <div className="absolute -bottom-[20%] -right-[10%] w-[55vw] h-[55vw] max-w-[700px] max-h-[700px] rounded-full bg-gradient-to-tl from-amber-600/10 via-blue-600/5 to-transparent blur-[140px]" />
      </div>

      <div className="relative z-10 w-full max-w-[440px] rounded-3xl bg-slate-900/60 backdrop-blur-2xl border border-white/[0.12] shadow-level-3 p-7 sm:p-9">
        <div className="flex flex-col items-center text-center mb-7">
          <Link
            href="/"
            aria-label="Back to SchoolMitra Home"
            className="w-12 h-12 rounded-2xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center mb-4 text-blue-400 shadow-sm hover:opacity-90 transition-opacity"
          >
            <KeyRound className="w-6 h-6" />
          </Link>
          <h1 className="text-2xl sm:text-[26px] font-semibold tracking-tight text-white">
            Reset Password
          </h1>
          <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
            Verify your registered mobile number with a 6-digit SMS code.
          </p>
        </div>

        <ForgotPasswordClient />
      </div>
    </div>
  );
}
