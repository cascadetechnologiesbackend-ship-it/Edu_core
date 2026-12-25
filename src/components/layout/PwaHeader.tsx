"use client";

import { useAuthSession } from "@/components/providers/AuthSessionProvider";
import Link from "next/link";
import { secureSignOut } from "@/lib/authClient";
import { getRoleProfileHref } from "@schoolmitra/validators";
import { LogOut, Sun, Moon, Sparkles, Search, User } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { SetupGuideTrigger } from "@/components/onboarding/SetupGuideTrigger";
import { BackButton } from "@/components/layout/BackButton";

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
    const sessionContext = useAuthSession();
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
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    if (menuOpen) document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [menuOpen]);

  const profileHref = getRoleProfileHref(role);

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
      <header className="glass-nav sticky top-0 z-30 border-b px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2 transition-colors pt-safe">
        <div className="flex items-center gap-2 min-w-0">
          <BackButton role={role} variant="header" />
          {/* Brand & Role Identification */}
          <Link
            data-tour-id="cta-pwa-home"
            href={
              role === "PARENT"
                ? "/parent/dashboard"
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
                <span className="text-sm font-bold tracking-tight text-foreground truncate">
                  {roleLabel}
                </span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[9px] font-semibold uppercase tracking-wider ${accentStyles.pwa}`}
                >
                  PWA
                </span>
              </div>
              <div className="text-[11px] text-muted-foreground truncate flex items-center gap-1.5 mt-0.5">
                <span className="font-medium text-foreground/80 capitalize">{userName}</span>
                <span className="text-muted-foreground/60">•</span>
                <span className="truncate">{schoolName}</span>
                {schoolName?.includes("DEMO") && (
                  <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0">
                    [DEMO]
                  </span>
                )}
              </div>
            </div>
          </Link>
        </div>

      {/* Header Actions (Guide, Search, Theme, Avatar Popover) */}
      <div className="flex items-center gap-1.5 shrink-0">
        <SetupGuideTrigger role={role} compact />

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="w-9 h-9 flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted/60 active:scale-95 transition"
          title="Command Search (⌘K)"
          aria-label="Command Search"
        >
          <Search className="w-4 h-4" />
        </button>

        {mounted && (
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="w-9 h-9 flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted/60 active:scale-95 transition"
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
        )}

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            data-tour-id="cta-pwa-avatar"
            onClick={() => setMenuOpen((v) => !v)}
            className="w-9 h-9 rounded-full bg-primary/15 border border-border/60 flex items-center justify-center text-xs font-bold text-primary hover:opacity-90 active:scale-95 transition overflow-hidden"
            aria-label="Account menu"
            aria-expanded={menuOpen}
          >
            {session?.user?.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={session.user.image} alt="" className="w-full h-full object-cover" />
            ) : (
              userName.charAt(0).toUpperCase()
            )}
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-52 bg-card/95 backdrop-blur-xl border border-border/60 rounded-2xl shadow-lg p-1.5 z-50">
              <div className="px-3 py-2 border-b border-border/40 mb-1">
                <p className="text-xs font-semibold text-foreground truncate">{userName}</p>
                <p className="text-[10px] text-muted-foreground uppercase tracking-wider">
                  {role.replace(/_/g, " ")}
                </p>
              </div>
              <Link
                href={profileHref as any}
                prefetch={false}
                onClick={() => setMenuOpen(false)}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-xl text-foreground hover:bg-muted/70 transition"
              >
                <User className="w-3.5 h-3.5 text-[#007AFF]" />
                My Profile
              </Link>
              <button
                type="button"
                onClick={() => {
                  setTheme(theme === "dark" ? "light" : "dark");
                  setMenuOpen(false);
                }}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-xl text-foreground hover:bg-muted/70 transition text-left"
              >
                <span className="flex items-center gap-2">
                  {mounted && theme === "dark" ? (
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <Moon className="w-3.5 h-3.5 text-muted-foreground" />
                  )}
                  Appearance
                </span>
                <span className="text-[10px] text-muted-foreground">
                  {mounted && theme === "dark" ? "Dark" : "Light"}
                </span>
              </button>
              <hr className="border-border/40 my-1" />
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  if (typeof window === "undefined" || window.confirm("Sign out of your account?")) {
                    secureSignOut({ callbackUrl: "/login" });
                  }
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-xl text-rose-500 hover:bg-rose-500/10 transition text-left"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          )}
        </div>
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
