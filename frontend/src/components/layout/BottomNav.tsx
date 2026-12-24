"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useEffect } from "react";
import { useAuthSession } from "@/components/providers/AuthSessionProvider";
import {
  modulePrepCoordinator,
  createIntentPrefetchHandlers,
} from "@/lib/modulePrepEngine";
import {
  LayoutDashboard,
  CalendarCheck,
  FileSpreadsheet,
  BookOpen,
  MapPin,
  Navigation,
  User,
  Receipt,
  Award,
  Bus,
  Calendar,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Briefcase,
  LucideIcon,
} from "lucide-react";

interface NavItem {
  label: string;
  href: string;
  icon: string;
  badge?: string;
}

const ICON_MAP: Record<string, LucideIcon> = {
  LayoutDashboard,
  CalendarCheck,
  FileSpreadsheet,
  BookOpen,
  Map: MapPin,
  MapPin,
  Navigation,
  User,
  Receipt,
  Award,
  Bus,
  Calendar,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Briefcase,
};

export default function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isLowTier, setIsLowTier] = useState(false);

  let sessionRole: string | undefined;
  let sessionSchoolId: string | undefined;
  try {
    const sc = useAuthSession();
    sessionRole = (sc?.data?.user as any)?.role;
    sessionSchoolId = (sc?.data?.user as any)?.schoolId;
  } catch {
    sessionRole = undefined;
  }

  useEffect(() => {
    if (!sessionRole) return;
    return modulePrepCoordinator.schedulePostLcpRoleWarmup(sessionRole, sessionSchoolId, pathname, router);
  }, [sessionRole, sessionSchoolId, pathname, router]);

  useEffect(() => {
    // Detect low-tier device to disable expensive backdrop-filter during scrolling (Spec 2.3 item 6)
    if (typeof navigator !== "undefined") {
      const lowCores = navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4;
      const lowMem = (navigator as any).deviceMemory && (navigator as any).deviceMemory <= 4;
      if (lowCores || lowMem) {
        setIsLowTier(true);
      }
    }
  }, []);

  // Combine pathname and searchParams for matching
  const currentTab = searchParams.get("tab");
  const currentStudentId = searchParams.get("studentId");
  const fullCurrentPath = currentTab ? `${pathname}?tab=${currentTab}` : pathname;

  return (
    <nav
      aria-label="Bottom Navigation"
      className={`fixed bottom-2 left-3 right-3 z-40 rounded-2xl pb-safe ${
        isLowTier
          ? "bg-background/95 dark:bg-card/95 border border-border shadow-level-3"
          : "glass-dock"
      }`}
    >
      <div className="max-w-3xl mx-auto grid grid-flow-col auto-cols-fr items-center h-14 px-2">
        {items.map((item) => {
          const Icon = ICON_MAP[item.icon] || LayoutDashboard;
          const isActive =
            item.href === fullCurrentPath ||
            (!item.href.includes("?") && pathname === item.href && !currentTab);

          let resolvedHref = item.href;
          if (currentStudentId && (resolvedHref.startsWith("/parent/dashboard") || resolvedHref.startsWith("/student/"))) {
            const sep = resolvedHref.includes("?") ? "&" : "?";
            resolvedHref = `${resolvedHref}${sep}studentId=${currentStudentId}`;
          }

          const intentHandlers = createIntentPrefetchHandlers(resolvedHref, router, sessionRole);

          return (
            <Link
              key={item.href}
              href={resolvedHref as any}
              prefetch={false}
              onPointerEnter={intentHandlers.onPointerEnter}
              onPointerLeave={intentHandlers.onPointerLeave}
              onFocus={intentHandlers.onFocus}
              onBlur={intentHandlers.onBlur}
              onTouchStart={intentHandlers.onTouchStart}
              className={`app-press flex flex-col items-center justify-center py-1 px-1 rounded-xl relative min-h-[44px] select-none ${
                isActive
                  ? "text-semantic-interactive font-semibold"
                  : "text-muted-foreground hover:text-foreground font-medium"
              }`}
            >
              {isActive && (
                <span className="absolute top-0 w-6 h-1 bg-semantic-interactive rounded-full animate-tab-pill" />
              )}
              <Icon className="w-5 h-5 mb-0.5" />
              <span className="text-[10px] tracking-tight truncate max-w-[64px]">{item.label}</span>
              {item.badge && (
                <span className="absolute top-1 right-3 w-1.5 h-1.5 bg-rose-500 rounded-full" />
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
