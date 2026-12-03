"use client";

import { useSession } from "next-auth/react";
import Link from "next/link";
import { secureSignOut } from "@/lib/authClient";
import { LogOut, Sun, Moon, Sparkles, Search } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";

const ExamCommandSearch = dynamic(
  () => import("@/components/exams/ExamCommandSearch").then((m) => m.ExamCommandSearch),
  { ssr: false }
);
const RoleCommandPalette = dynamic(
  () => import("@/components/ui/RoleCommandPalette").then((m) => m.RoleCommandPalette),
  { ssr: false }
);

interface PwaHeaderProps {
  role: "TEACHER" | "PARENT" | "DRIVER" | "STUDENT";
  roleLabel: string;
  accentColor?: "emerald" | "indigo" | "amber";
  schoolName?: string;
  icon?: React.ReactNode;
  userSession?: any;
}

export default function PwaHeader({
  role,
  roleLabel,
  accentColor = "emerald",
  schoolName = "SchoolMitra ERP",
  icon,
  userSession,
}: PwaHeaderProps) {
  let sessionData = userSession;
  try {
    const sessionContext = useSession();
    sessionData = sessionContext?.data || userSession;
  } catch (err) {
    // Graceful fallback if SessionProvider is missing or unmounted
    sessionData = userSession || null;
  }
  const session = sessionData;
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [examCmdOpen, setExamCmdOpen] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const accentStyles = {
    emerald: {
      badge: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
      pwa: "bg-emerald-500/20 text-emerald-300",
      iconBg: "bg-emerald-500/20 text-emerald-400 border-emerald-500/30",
    },
    indigo: {
      badge: "bg-indigo-500/15 text-indigo-400 border-indigo-500/30",
      pwa: "bg-indigo-500/20 text-indigo-300",
      iconBg: "bg-indigo-500/20 text-indigo-400 border-indigo-500/30",
    },
    amber: {
      badge: "bg-amber-500/15 text-amber-400 border-amber-500/30",
      pwa: "bg-amber-500/20 text-amber-300",
      iconBg: "bg-amber-500/20 text-amber-400 border-amber-500/30",
    },
  }[accentColor];

  const userName = session?.user?.name || session?.user?.email?.split("@")[0] || "User";

  return (
    <>
      {schoolName?.includes("DEMO") && (
        <div className="bg-amber-500/10 border-b border-amber-500/20 px-3 py-1.5 text-xs text-amber-200 flex items-center justify-between font-medium shrink-0">
          <span className="flex items-center gap-1.5 text-[11px]">
            <span className="bg-amber-500 text-black font-extrabold px-1.5 py-0.5 rounded text-[9px] tracking-wide">
              [DEMO DATA]
            </span>
            <span className="truncate">This school tenant is running on synthetic demonstration data.</span>
          </span>
          <span className="text-[9px] text-amber-300/70 font-mono shrink-0 ml-2">DPA-DEMO</span>
        </div>
      )}
      <header className="header-fabric sticky top-0 z-30 bg-slate-900/85 dark:bg-slate-950/85 backdrop-blur-xl border-b border-white/10 px-4 py-2.5 flex items-center justify-between transition-colors">
        {/* Brand & Role Identification */}
        <Link
          href={
            role === "PARENT"
              ? "/portal"
              : role === "STUDENT"
                ? "/student/dashboard"
                : role === "DRIVER"
                  ? "/driver/dashboard"
                  : "/teacher/dashboard"
          }
          className="flex items-center gap-2.5 min-w-0 hover:opacity-90 transition-opacity"
        >
          <div
            className={`w-9 h-9 rounded-xl border flex items-center justify-center font-bold shrink-0 shadow-sm ${accentStyles.iconBg}`}
          >
            {icon || <Sparkles className="w-4 h-4" />}
          </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-sm font-bold tracking-tight text-white truncate">
              {roleLabel}
            </span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[9px] font-semibold uppercase tracking-wider ${accentStyles.pwa}`}
            >
              PWA
            </span>
          </div>
          <div className="text-[11px] text-slate-400 truncate flex items-center gap-1.5 mt-0.5">
            <span className="font-medium text-slate-300 capitalize">{userName}</span>
            <span className="text-slate-500">•</span>
            <span className="truncate">{schoolName}</span>
            {schoolName?.includes("DEMO") && (
              <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0">
                [DEMO]
              </span>
            )}
          </div>
        </div>
      </Link>

      {/* Header Actions (Theme Toggle, Logout) */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10 active:scale-95 transition"
          title="Command Search (⌘K)"
          aria-label="Command Search"
        >
          <Search className="w-4 h-4" />
        </button>

        {mounted && (
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10 active:scale-95 transition"
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
        )}

        <button
          type="button"
          onClick={() => secureSignOut({ callbackUrl: "/login" })}
          className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 active:scale-95 transition"
          title="Sign Out"
          aria-label="Sign Out"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>

      {/* Role-Scoped Omnibox Palette (Phase E6) */}
      <RoleCommandPalette
        open={searchOpen}
        onOpenChange={setSearchOpen}
        role={role}
      />
    </header>
    </>
  );
}
