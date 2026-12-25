"use client";

import React, { useState, useEffect, useRef, Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SidebarIcon } from "./SidebarIcon";
import {
  GraduationCap,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  LogOut,
  User,
  AlertOctagon,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuthSession } from "@/components/providers/AuthSessionProvider";
import { secureSignOut } from "@/lib/authClient";
import { getRoleProfileHref } from "@schoolmitra/validators";
import { getRoleConfig, type UserRole, type NavItem } from "../../lib/roleConfig";
import {
  modulePrepCoordinator,
  createIntentPrefetchHandlers,
} from "@/lib/modulePrepEngine";

// Static import avoids Next.js LoadableComponent webpack chunk hydration crashes on route transitions

export interface SidebarCurrentUser {
  id?: string;
  name?: string | null;
  email?: string | null;
  role?: string | null;
  image?: string | null;
}

interface SidebarProps {
  schoolName?: string | undefined;
  userRole?: string | undefined;
  currentUser?: SidebarCurrentUser | null | undefined;
  mobileOpen?: boolean | undefined;
  onCloseMobile?: (() => void) | undefined;
}

export function Sidebar({
  schoolName = "SchoolMitra ERP",
  userRole,
  currentUser,
  mobileOpen = false,
  onCloseMobile,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [currentSearch, setCurrentSearch] = useState("");
  const pathname = usePathname();
  const router = useRouter();

  // Auto-close mobile drawer when navigating between pages
  useEffect(() => {
    onCloseMobile?.();
  }, [pathname]);

  const handlePointerEnter = (href: string) => {
    createIntentPrefetchHandlers(href, router, role).onPointerEnter();
  };

  const handlePointerLeave = () => {
    // Cleanup handled by createIntentPrefetchHandlers / coordinator debounce
  };

  // Load persisted collapse state
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("edu.sidebar.collapsed");
        if (saved !== null) {
          setCollapsed(saved === "true");
        }
      } catch {}
    }
  }, []);

  const handleToggleCollapse = () => {
    const next = !collapsed;
    setCollapsed(next);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("edu.sidebar.collapsed", String(next));
      } catch {}
    }
  };

  let sessionRole: string | undefined = currentUser?.role || undefined;
  let sessionUser: any = currentUser || null;
  let isSessionLoading = false;

  // React cache() and server-side currentUser resolution bypass client fetch waterfall
  const sessionContext = useAuthSession();
  if (!currentUser) {
    sessionRole = sessionContext?.data?.user?.role;
    sessionUser = sessionContext?.data?.user || null;
    isSessionLoading = sessionContext?.status === "loading";
  }

  // FAIL-CLOSED: Determine role strictly without falling back to a privileged role (GT-01)
  const role = (userRole as UserRole) || (sessionRole as UserRole) || undefined;
  const activeSchoolId = (sessionContext?.data?.user as any)?.schoolId as string | undefined;

  useEffect(() => {
    if (!role) return;
    return modulePrepCoordinator.schedulePostLcpRoleWarmup(role, activeSchoolId, pathname, router);
  }, [role, activeSchoolId, pathname, router]);

  // Compute profile destination per role
  const profileHref = getRoleProfileHref(role);

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);

  // Global keyboard shortcut: Cmd/Ctrl + , to open profile
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        router.push(profileHref as any);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [router, profileHref]);

  // Click outside to close account menu
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    if (accountMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [accountMenuOpen]);


  // 1. Loading State: Render a skeleton shell while role is resolving (GT-01)
  if (!role && isSessionLoading) {
    return (
      <aside
        className={cn(
          "flex flex-col h-full bg-[#F2F2F7]/95 dark:bg-[#161616]/95 supports-[backdrop-filter]:bg-[var(--glass-bg)] backdrop-blur-xl border-r border-[var(--glass-border)] text-foreground transition-all duration-300",
          "fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] md:static md:z-auto md:translate-x-0",
          mobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full md:translate-x-0",
          collapsed ? "md:w-16" : "md:w-64"
        )}
        aria-label="Navigation loading"
      >
        <div className="flex items-center h-14 px-4 border-b border-border/40 animate-pulse">
          <div className="w-8 h-8 bg-muted rounded-xl shrink-0" />
          <div className={cn("ml-3 h-4 w-28 bg-muted rounded", collapsed && "md:hidden")} />
        </div>
        <div className="flex-1 p-3 space-y-4 animate-pulse">
          <div className="h-3 w-16 bg-muted rounded" />
          <div className="space-y-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-8 bg-muted rounded-xl" />
            ))}
          </div>
        </div>
      </aside>
    );
  }

  // 2. Unresolved Session: Render fail-closed error with relogin affordance (GT-01)
  if (!role) {
    return (
      <aside
        className={cn(
          "flex flex-col h-full bg-[#F2F2F7]/95 dark:bg-[#161616]/95 supports-[backdrop-filter]:bg-[var(--glass-bg)] backdrop-blur-xl border-r border-[var(--glass-border)] text-foreground transition-all duration-300",
          "fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] md:static md:z-auto md:translate-x-0",
          mobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full md:translate-x-0",
          collapsed ? "md:w-16" : "md:w-64"
        )}
        aria-label="Authentication required"
      >
        <div className="flex items-center h-14 px-4 border-b border-border/40">
          <div className="w-8 h-8 bg-semantic-money-owed/20 text-semantic-money-owed rounded-xl flex items-center justify-center shrink-0">
            <AlertOctagon className="w-5 h-5" />
          </div>
          <div className={cn("ml-3 min-w-0", collapsed && "md:hidden")}>
            <p className="text-xs font-bold text-semantic-money-owed truncate">Session Error</p>
            <p className="text-[10px] text-muted-foreground">Role unverified</p>
          </div>
        </div>
        <div className="p-4 space-y-3 text-center">
          <p className={cn("text-xs text-muted-foreground", collapsed && "md:hidden")}>
            Your security role could not be resolved. Please re-authenticate.
          </p>
          <button
            onClick={() => secureSignOut({ callbackUrl: "/login" })}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-xl bg-semantic-money-owed hover:bg-semantic-money-owed/90 text-white transition shadow-sm"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className={cn(collapsed && "md:hidden")}>Relogin</span>
          </button>
        </div>
      </aside>
    );
  }

  // 3. Render purely from ROLE_CONFIGS[role].navItems (GT-04)
  const roleConfig = getRoleConfig(role);
  const navItems = roleConfig.navItems || [];

  // Group items by item.group (preserving sequence)
  const groupOrder: string[] = [];
  const groupsRecord: Record<string, NavItem[]> = {};

  navItems.forEach((item) => {
    const groupName = item.group || "OVERVIEW";
    if (!groupsRecord[groupName]) {
      groupsRecord[groupName] = [];
      groupOrder.push(groupName);
    }
    groupsRecord[groupName].push(item);
  });

  return (
    <>
      {/* Mobile Drawer Backdrop Overlay */}
      <div
        className={cn(
          "fixed inset-0 z-40 bg-black/60 backdrop-blur-xs transition-opacity duration-300 md:hidden",
          mobileOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        )}
        onClick={onCloseMobile}
        aria-hidden="true"
      />

      <aside
        className={cn(
          "flex flex-col h-full md:shrink-0 bg-[#F2F2F7]/95 dark:bg-[#161616]/95 supports-[backdrop-filter]:bg-[var(--glass-bg)] backdrop-blur-xl border-r border-[var(--glass-border)] text-foreground transition-all duration-300 print:hidden",
          "fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] md:static md:z-auto md:translate-x-0",
          mobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full md:translate-x-0",
          collapsed ? "md:w-16" : "md:w-64"
        )}
        aria-label="Main navigation"
      >
        {/* Workspace Identity (Spec 4.1.0) */}
        <div className="flex items-center justify-between h-14 px-4 border-b border-border/40 flex-shrink-0">
          <Link
            href={(roleConfig.defaultDashboard || "/dashboard") as any}
            className="flex items-center gap-2.5 min-w-0 hover:opacity-90 transition-opacity"
          >
            <div className="flex-shrink-0 w-8 h-8 bg-semantic-interactive rounded-xl flex items-center justify-center text-white shadow-level-1">
              <GraduationCap className="w-4 h-4 text-white" />
            </div>
            <div className={cn("min-w-0", collapsed && "md:hidden")}>
              <div className="flex items-center gap-1.5 min-w-0">
                <p className="text-foreground font-semibold text-sm truncate leading-tight tracking-tight">
                  {schoolName}
                </p>
                {schoolName?.includes("DEMO") && (
                  <span className="inline-block px-1.5 py-0.2 rounded text-[9px] font-extrabold uppercase tracking-wider bg-semantic-attention/15 text-semantic-attention border border-semantic-attention/30 shrink-0">
                    [DEMO]
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="inline-block px-1.5 py-0.2 rounded text-[10px] font-bold uppercase tracking-wider bg-muted/60 text-muted-foreground border border-border/40">
                  {roleConfig.displayName}
                </span>
              </div>
            </div>
          </Link>

          {/* Mobile Drawer Close Button (UX-R21: 44px tap target) */}
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="md:hidden flex items-center justify-center w-11 h-11 -mr-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted/60 active:scale-95 transition-all"
              aria-label="Close navigation"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Grouped Nav Items */}
        <Suspense fallback={null}>
          <SidebarSearchSync onChange={setCurrentSearch} />
        </Suspense>
        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-5" role="navigation">
          {groupOrder.map((groupName, groupIdx) => {
            const items = groupsRecord[groupName] || [];
            const normalizedGroup = groupName.trim().toLowerCase();
            const groupDotClass = normalizedGroup.includes("core")
              ? "bg-blue-500"
              : normalizedGroup.includes("academic")
                ? "bg-indigo-500"
                : normalizedGroup.includes("finance") || normalizedGroup.includes("account")
                  ? "bg-emerald-500"
                  : normalizedGroup.includes("admin") || normalizedGroup.includes("hr")
                    ? "bg-amber-500"
                    : normalizedGroup.includes("insight") || normalizedGroup.includes("compliance")
                      ? "bg-violet-500"
                      : "bg-sky-500";

            return (
              <div
                key={groupName}
                className={cn(
                  "space-y-1.5",
                  groupIdx > 0 && "pt-3 border-t border-border/35",
                )}
              >
                <div
                  className={cn(
                    "flex items-center gap-2 px-2.5 py-1 rounded-lg bg-foreground/[0.04] dark:bg-white/[0.04] border border-border/30 mx-0.5 mb-1.5",
                    collapsed && "md:hidden",
                  )}
                >
                  <span
                    className={cn(
                      "w-1.5 h-1.5 rounded-full shrink-0",
                      groupDotClass,
                    )}
                    aria-hidden="true"
                  />
                  <p className="text-[10.5px] font-bold text-foreground/80 dark:text-foreground/85 uppercase tracking-[0.08em] leading-none">
                    {groupName}
                  </p>
                </div>
                <ul className="space-y-0.5" role="list">
                  {items.map((item) => {
                    const [itemPath = "", itemQuery = ""] = item.href.split("?");
                    const isActive = itemQuery
                      ? pathname === itemPath && currentSearch === `?${itemQuery}`
                      : pathname === itemPath &&
                        (!currentSearch ||
                          !items.some(
                            (other) =>
                              other.href !== item.href &&
                              other.href.startsWith(`${itemPath}?`) &&
                              currentSearch === `?${other.href.split("?")[1] || ""}`,
                          )) ||
                        (!itemQuery &&
                          itemPath !== "/dashboard" &&
                          itemPath !== "/school/fees-dashboard" &&
                          pathname.startsWith(`${itemPath}/`));
                    const isPending = pendingHref === item.href;

                    const navTourId =
                      itemPath === "/dashboard" || itemPath === "/admin/day-one"
                        ? "nav-dashboard"
                        : itemPath === "/timetables"
                          ? "nav-timetables"
                        : itemPath === "/settings/roles"
                          ? "nav-settings-roles"
                          : itemPath === "/hr"
                            ? "nav-hr"
                            : itemPath.startsWith("/academics")
                              ? "nav-academics"
                              : itemPath === "/attendance"
                                ? "nav-attendance"
                                : itemPath === "/school/fee-structures"
                                  ? "nav-fee-matrix"
                                  : itemPath === "/school/collect-fees"
                                    ? "nav-fee-collection"
                                    : itemPath.startsWith("/accountant")
                                      ? "nav-accounts"
                                      : itemPath.startsWith("/exams")
                                        ? "nav-exams"
                                        : itemPath.startsWith("/library")
                                          ? "nav-library"
                                          : itemPath.startsWith("/transport")
                                            ? "nav-transport"
                                            : undefined;

                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href as any}
                          data-tour-id={navTourId}
                          prefetch={false}
                          onClick={() => {
                            setPendingHref(item.href);
                            onCloseMobile?.();
                          }}
                          onPointerEnter={() => handlePointerEnter(item.href)}
                          onPointerLeave={handlePointerLeave}
                          onFocus={() => handlePointerEnter(item.href)}
                          onBlur={handlePointerLeave}
                          className={cn(
                            "transition-all relative flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium min-h-[38px] sm:min-h-[40px]",
                            isActive
                              ? "bg-semantic-interactive/12 text-semantic-interactive font-semibold border border-semantic-interactive/20 shadow-xs"
                              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                            isPending && "opacity-80 animate-pulse bg-semantic-interactive/10",
                            collapsed ? "md:justify-center md:px-2" : ""
                          )}
                          aria-current={isActive ? "page" : undefined}
                          title={collapsed ? item.label : undefined}
                        >
                          <SidebarIcon
                            name={item.icon}
                            className={cn(
                              "w-4 h-4 flex-shrink-0 transition-transform",
                              isActive ? "text-semantic-interactive" : "text-muted-foreground",
                              isPending && "scale-110 text-semantic-interactive"
                            )}
                            aria-hidden="true"
                          />
                          <span className={cn("truncate flex-1", collapsed && "md:hidden")}>
                            {item.label}
                          </span>
                          {item.kbdHint && (
                            <kbd className={cn("hidden group-hover:inline-block px-1 py-0.5 text-[9px] font-mono text-sidebar-text/60 bg-white/5 rounded border border-white/10", collapsed && "md:hidden")}>
                              C
                            </kbd>
                          )}
                          {isPending && (
                            <span className={cn("ml-auto w-1.5 h-1.5 rounded-full bg-blue-400 animate-ping", collapsed && "md:hidden")} />
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>

        {/* Fixed 64px Account Section (Spec 5.0.0 Phase 3) */}
        {(() => {
          const userName = sessionUser?.name || "User";
          const userInitials =
            userName
              .split(" ")
              .map((s: string) => s.charAt(0))
              .slice(0, 2)
              .join("")
              .toUpperCase() || "U";
          const avatarColors = [
            "bg-indigo-600",
            "bg-violet-600",
            "bg-emerald-600",
            "bg-blue-600",
            "bg-rose-600",
            "bg-amber-600",
            "bg-teal-600",
          ];
          const charSum = userName
            .split("")
            .reduce((acc: number, c: string) => acc + c.charCodeAt(0), 0);
          const avatarBg = avatarColors[charSum % avatarColors.length];

          return (
            <div
              ref={accountRef}
              className="relative flex-shrink-0 h-16 border-t border-white/10 px-2 flex items-center"
            >
              <button
                type="button"
                onClick={() => setAccountMenuOpen(!accountMenuOpen)}
                className={cn(
                  "w-full flex items-center gap-2.5 p-1.5 rounded-xl hover:bg-white/5 transition text-left focus:outline-none focus:ring-1 focus:ring-indigo-500/50",
                  collapsed ? "md:justify-center" : ""
                )}
                aria-expanded={accountMenuOpen}
                aria-haspopup="true"
                title={collapsed ? `${userName} (${roleConfig.displayName})` : undefined}
              >
                {/* Avatar with Online Status */}
                <div className="relative flex-shrink-0">
                  {sessionUser?.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={sessionUser.image}
                      alt={userName}
                      className="w-8 h-8 rounded-lg object-cover border border-white/20"
                    />
                  ) : (
                    <div
                      className={cn(
                        "w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold text-white shadow-sm border border-white/20",
                        avatarBg
                      )}
                    >
                      {userInitials}
                    </div>
                  )}
                  <span
                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-semantic-money-in border-2 border-background"
                    title="Online"
                  />
                </div>

                {/* User Name & Role Chip */}
                <div className={cn("min-w-0 flex-1", collapsed && "md:hidden")}>
                  <p className="text-foreground font-medium text-xs truncate leading-tight">
                    {userName}
                  </p>
                  <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                    {roleConfig.displayName}
                  </p>
                </div>

                <div className={cn("text-muted-foreground flex-shrink-0", collapsed && "md:hidden")}>
                  {accountMenuOpen ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5" />
                  )}
                </div>
              </button>

              {/* Quick-Action Popover */}
              {accountMenuOpen && (
                <div
                  className={cn(
                    "absolute bottom-full mb-2 z-50 rounded-2xl bg-card border border-border/40 shadow-level-3 p-2 w-56 text-xs divide-y divide-border/30 animate-fade-scale-in text-card-foreground",
                    collapsed ? "left-2 md:left-14" : "left-2"
                  )}
                  role="menu"
                >
                  <div className="px-3 py-2">
                    <p className="font-semibold text-foreground truncate">{userName}</p>
                    <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                      {sessionUser?.email || ""}
                    </p>
                  </div>

                  <div className="py-1 space-y-0.5">
                    <Link
                      href={profileHref as any}
                      prefetch={false}
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onCloseMobile?.();
                      }}
                      className="flex items-center justify-between px-3 py-2 rounded-xl text-foreground hover:bg-muted/60 transition font-medium"
                      role="menuitem"
                    >
                      <span className="flex items-center gap-2">
                        <User className="w-3.5 h-3.5 text-semantic-interactive" /> My Profile
                      </span>
                      <kbd className="px-1 py-0.5 text-[9px] font-mono text-muted-foreground bg-muted/60 rounded border border-border/40">
                        ⌘,
                      </kbd>
                    </Link>
                  </div>

                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => secureSignOut({ callbackUrl: "/login" })}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-semantic-money-owed hover:bg-semantic-money-owed/10 transition font-medium text-left"
                      role="menuitem"
                    >
                      <LogOut className="w-3.5 h-3.5" /> Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Collapse Toggle - Desktop Only */}
        <div className="hidden md:block flex-shrink-0 p-2 border-t border-border/40">
          <button
            onClick={handleToggleCollapse}
            className="flex items-center gap-2 w-full justify-center px-3 py-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted/60 text-sm font-medium transition-all"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            ) : (
              <>
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                <span className="text-xs">Collapse</span>
              </>
            )}
          </button>
        </div>
      </aside>
    </>
  );
}

function SidebarSearchSync({ onChange }: { onChange: (search: string) => void }) {
  const searchParams = useSearchParams();
  const qs = searchParams?.toString() ? `?${searchParams.toString()}` : "";
  useEffect(() => {
    onChange(qs);
  }, [qs, onChange]);
  return null;
}
