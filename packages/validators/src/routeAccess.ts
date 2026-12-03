/**
 * Single Source of Truth for Role Route Access Matrix
 * Derived directly from ROLE_CONFIGS in ./roleConfig.ts so navigation items
 * and route-guard access rules never drift apart.
 */

import { ROLE_CONFIGS, type UserRole } from "./roleConfig";

function normalizeRoutePrefix(href: string): string {
  const [base] = href.split("?");
  return base || "/";
}

/**
 * Additional non-sidebar routes permitted per role beyond their ROLE_CONFIGS navItems.
 */
const ROLE_EXTRA_ROUTES: Record<UserRole, readonly string[]> = {
  ACCOUNTANT: [
    "/profile",
    "/accountant/dashboard",
    "/accountant/vouchers",
    "/accountant/day-book",
    "/accountant/ledgers",
    "/accountant/sub-ledgers",
    "/accountant/bank-reconciliation",
    "/accountant/reports",
    "/accountant/audit",
    "/accountant/vendors",
    "/accountant/cost-centres",
    "/accountant/budgets",
    "/accountant/cheques",
    "/accountant/petty-cash",
    "/school/accounting",
    "/school/rooms",
    "/school/accounts/incomes",
    "/school/accounts/expenses",
    "/school/accounts/income-heads",
    "/school/accounts/expense-heads",
    "/school/accounts/bank-accounts",
    "/school/accounts/journal-vouchers",
    "/school/fee-challans",
    "/school/generate-due-slip",
    "/school/due-slip-history",
    "/school/online-payments",
    "/school/fees-late-policy",
    "/school/installment-plans",
    "/school/concession-approvals",
    "/school/defaulter-list",
    "/fees/collect",
    "/fees/reports",
    "/fees/queries",
    "/exams/admit-cards",
  ],
  PRINCIPAL: [
    "/profile",
    "/admin/day-one",
    "/settings/school-setup",
    "/settings/board-profile",
    "/settings/board-switch",
    "/settings/report-cards",
    "/settings/data-export",
    "/accountant/vouchers/approvals",
    "/accountant/year-end-closing",
    "/principal/rollover-approvals",
    "/accountant/day-book",
    "/accountant/ledgers",
    "/accountant/sub-ledgers",
    "/accountant/reports",
    "/accountant/audit",
    "/school/accounting/dashboard",
    "/school/accounting/day-book",
    "/school/accounting/ledgers",
    "/school/accounting/sub-ledgers",
    "/school/accounting/reports",
    "/school/accounting/vouchers/approvals",
    "/school/accounting/year-end-closing",
    "/school/accounting/audit",
    "/school/accounting/budgets",
    "/school/collect-fees",
    "/fees/collect",
    "/fees/reports",
    "/fees/queries",
    "/school/fees-dashboard",
    "/school/fees-late-policy",
    "/school/installment-plans",
    "/school/concession-approvals",
    "/school/defaulter-list",
    "/students",
    "/academics",
    "/exams",
  ],
  EXAM_COORDINATOR: [
    "/profile",
    "/exams",
    "/school/rooms",
  ],
  HR_MANAGER: [
    "/profile",
    "/hr/payroll",
    "/hr-manager",
    "/school/rooms",
  ],
  LIBRARIAN: [
    "/profile",
    "/librarian",
    "/school/rooms",
  ],
  TRANSPORT_MANAGER: [
    "/profile",
    "/transport-manager",
    "/school/rooms",
  ],
  TEACHER: [
    "/profile",
    "/teacher",
    "/teacher/attendance",
    "/teacher/exam-seating",
    "/teacher/payroll",
    "/academics",
    "/attendance",
  ],
  SCHOOL_ADMIN: [
    "/profile",
    "/admin/day-one",
    "/accountant",
    "/school/accounting",
    "/fees/collect",
    "/school/due-fees",
    "/school/transactions",
    "/school/fees-discount",
    "/school/refunds",
    "/school/accounting/reports",
    "/school/accounts",
    "/school/fee-challans",
    "/school/fee-groups",
    "/school/fee-types",
    "/school/generate-due-slip",
    "/school/due-slip-history",
    "/school/fees-carry-forward",
    "/school/import-center",
    "/school/fee-audit",
    "/school/online-payments",
    "/school/assign-fees",
    "/school/fees-late-policy",
    "/school/installment-plans",
    "/school/concession-approvals",
    "/school/defaulter-list",
    "/communication",
    "/inventory",
    "/hostel",
    "/settings/school-setup",
    "/settings/board-profile",
    "/settings/board-switch",
    "/settings/report-cards",
    "/settings/data-export",
    "/settings/roles",
    "/analytics",
  ],
  SUPER_ADMIN: [
    "/profile",
    "/super-admin",
    "/dashboard",
    "/admin/day-one",
    "/admissions",
    "/students",
    "/academics",
    "/exams",
    "/attendance",
    "/school",
    "/hr",
    "/library",
    "/transport",
    "/communication",
    "/inventory",
    "/hostel",
    "/settings",
    "/settings/school-setup",
    "/settings/board-profile",
    "/settings/board-switch",
    "/settings/report-cards",
    "/settings/data-export",
    "/settings/roles",
    "/analytics",
  ],
  PARENT: [
    "/profile",
    "/portal",
    "/parent",
    "/student/homework",
    "/student/timetable",
    "/student/marks",
    "/student/syllabus",
    "/student/notices",
  ],
  STUDENT: ["/profile", "/portal", "/student", "/parent/dashboard"],
  DRIVER: ["/profile", "/driver"],
};

function buildRoleAccessMatrix(): Record<UserRole, readonly string[]> {
  const matrix = {} as Record<UserRole, readonly string[]>;
  for (const roleKey of Object.keys(ROLE_CONFIGS) as UserRole[]) {
    const navRoutes = ROLE_CONFIGS[roleKey].navItems.map((item) =>
      normalizeRoutePrefix(item.href),
    );
    const extraRoutes = ROLE_EXTRA_ROUTES[roleKey] || [];
    matrix[roleKey] = Array.from(new Set([...extraRoutes, ...navRoutes]));
  }
  return matrix;
}

export const ROLE_MODULE_ACCESS_MATRIX: Record<UserRole, readonly string[]> =
  buildRoleAccessMatrix();

/** Full student profile (/students/[id]) allowed roles */
export const FULL_STUDENT_PROFILE_ALLOWED_ROLES: readonly UserRole[] = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "TEACHER",
];

/**
 * Inverted mapping from route prefix to allowed UserRoles.
 */
export const ADMIN_ROUTE_ROLES: Record<string, readonly UserRole[]> = Object.entries(
  ROLE_MODULE_ACCESS_MATRIX,
).reduce(
  (acc, [role, routes]) => {
    for (const r of routes) {
      if (!acc[r]) acc[r] = [];
      if (!acc[r]!.includes(role as UserRole)) {
        acc[r]!.push(role as UserRole);
      }
    }
    return acc;
  },
  {} as Record<string, UserRole[]>,
);

/**
 * Checks whether a given role is allowed to access the specified pathname.
 * Semantics: Fail-closed (GT-03). Unlisted routes or undefined roles => DENY.
 */
export function canRoleAccessRoute(
  role: string | undefined | null,
  pathname: string,
  basePathOverride?: string,
): boolean {
  if (!role) return false;

  const runtimeEnv = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  const basePath =
    basePathOverride ?? runtimeEnv?.NEXT_PUBLIC_BASE_PATH ?? "";
  const cleanPath =
    basePath && pathname.startsWith(basePath)
      ? pathname.slice(basePath.length) || "/"
      : pathname;

  // SUPER_ADMIN has platform-wide access
  if (role === "SUPER_ADMIN") return true;

  const validRole = role as UserRole;
  // Deny-before-allow: ACCOUNTANT is strictly blocked from approvals and FY closing
  if (
    validRole === "ACCOUNTANT" &&
    (cleanPath.includes("/vouchers/approvals") ||
      cleanPath.includes("/year-end-closing"))
  ) {
    return false;
  }
  // Deny-before-allow: TEACHER is blocked from admin curriculum/stream governance routes
  if (
    validRole === "TEACHER" &&
    (cleanPath.startsWith("/academics/curriculum") ||
      cleanPath.startsWith("/academics/streams") ||
      cleanPath.startsWith("/academics/rollover"))
  ) {
    return false;
  }
  // Deny-before-allow: SCHOOL_ADMIN cannot directly approve/commit/rollback year transitions or exam schedules
  if (
    validRole === "SCHOOL_ADMIN" &&
    (cleanPath.startsWith("/principal/rollover-approvals") ||
      cleanPath.startsWith("/principal/exam-approvals"))
  ) {
    return false;
  }

  const allowedPrefixes = ROLE_MODULE_ACCESS_MATRIX[validRole];
  if (!allowedPrefixes || allowedPrefixes.length === 0) return false;

  // Special check: Student full profile (/students/[id])
  if (cleanPath.startsWith("/students/")) {
    return FULL_STUDENT_PROFILE_ALLOWED_ROLES.includes(validRole);
  }

  // Exact or prefix matching
  return allowedPrefixes.some((prefix) => {
    if (cleanPath === prefix) return true;
    if (cleanPath.startsWith(prefix + "/") || cleanPath.startsWith(prefix + "?")) {
      return true;
    }
    return false;
  });
}
