import { ROLE_CONFIGS, type UserRole } from "@schoolmitra/validators/roleConfig";
import { canRoleAccessRoute } from "@schoolmitra/validators/routeAccess";

export interface RolePrefetchManifest {
  /** Top 3–4 highest-frequency landing transitions warmed post-LCP under healthy network/CPU */
  priorityRoutes: string[];
  /** Secondary modules prefetched only on high-tier devices/4g+idle or user hover/touch intent */
  secondaryRoutes: string[];
}

const ROLE_PREFETCH_MANIFESTS: Partial<Record<UserRole, RolePrefetchManifest>> = {
  SUPER_ADMIN: {
    priorityRoutes: ["/super-admin/dashboard", "/super-admin/schools", "/super-admin/audit"],
    secondaryRoutes: ["/super-admin/announcements", "/super-admin/templates", "/super-admin/dpdp"],
  },
  SCHOOL_ADMIN: {
    priorityRoutes: ["/dashboard", "/students", "/school/collect-fees", "/attendance"],
    secondaryRoutes: [
      "/school/fees-dashboard",
      "/school/due-fees",
      "/exams/dashboard",
      "/academics",
      "/admissions",
      "/hr",
    ],
  },
  PRINCIPAL: {
    priorityRoutes: ["/principal/dashboard", "/principal/exam-approvals", "/students", "/attendance"],
    secondaryRoutes: ["/exams/dashboard", "/academics", "/school/fees-dashboard"],
  },
  ACCOUNTANT: {
    priorityRoutes: ["/school/fees-dashboard", "/school/collect-fees", "/school/due-fees", "/accountant/vouchers"],
    secondaryRoutes: ["/school/transactions", "/accountant/day-book", "/accountant/reports", "/school/refunds"],
  },
  HR_MANAGER: {
    priorityRoutes: ["/hr", "/hr/payroll", "/attendance"],
    secondaryRoutes: ["/profile"],
  },
  TEACHER: {
    priorityRoutes: ["/teacher/dashboard", "/teacher/classes", "/teacher/attendance", "/teacher/grading"],
    secondaryRoutes: ["/teacher/homework", "/teacher/timetable", "/teacher/messages", "/teacher/syllabus"],
  },
  PARENT: {
    priorityRoutes: ["/parent/dashboard", "/parent/fees", "/parent/messages"],
    secondaryRoutes: ["/parent/bus", "/parent/documents", "/parent/more"],
  },
  STUDENT: {
    priorityRoutes: ["/student/dashboard", "/student/homework", "/student/timetable", "/student/marks"],
    secondaryRoutes: ["/student/attendance", "/student/syllabus", "/student/notices", "/student/fees"],
  },
  LIBRARIAN: {
    priorityRoutes: ["/library", "/librarian/dashboard"],
    secondaryRoutes: ["/profile"],
  },
  TRANSPORT_MANAGER: {
    priorityRoutes: ["/transport", "/transport/dashboard"],
    secondaryRoutes: ["/profile"],
  },
  DRIVER: {
    priorityRoutes: ["/driver/dashboard", "/driver/profile"],
    secondaryRoutes: [],
  },
};

export function getAuthorizedPrefetchRoutesForRole(
  role: UserRole | string | null | undefined,
  currentPathname?: string | null,
  includeSecondary = false
): string[] {
  if (!role || !(role in ROLE_CONFIGS)) return [];
  const typedRole = role as UserRole;
  const manifest = ROLE_PREFETCH_MANIFESTS[typedRole];
  const fallbackNav = ROLE_CONFIGS[typedRole]?.navItems?.map((i) => i.href) ?? [];
  const candidates = manifest
    ? includeSecondary
      ? [...manifest.priorityRoutes, ...manifest.secondaryRoutes]
      : manifest.priorityRoutes
    : fallbackNav.slice(0, 4);

  const normalizedCurrent = currentPathname?.split("?")[0]?.split("#")[0];
  const deduped = new Set<string>();
  for (const rawHref of candidates) {
    const clean = rawHref.split("?")[0]?.split("#")[0] || rawHref;
    if (!clean || clean === normalizedCurrent) continue;
    // Strict authorization guard: never enqueue any route that the user's role cannot open
    if (!canRoleAccessRoute(typedRole, clean)) continue;
    deduped.add(clean);
  }
  return Array.from(deduped);
}
