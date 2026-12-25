"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

const TRAIL_STORAGE_KEY = "schoolmitra_nav_trail_v1";
const MAX_TRAIL_LENGTH = 30;

const EXCLUDED_TRAIL_PREFIXES = [
  "/login",
  "/forgot-password",
  "/force-password-change",
  "/auth/",
  "/onboard",
];

// Role-aware root home routes where ‹ Back must stay hidden to avoid bouncing to /login
export const ROLE_ROOT_ROUTES: Record<string, readonly string[]> = {
  SCHOOL_ADMIN: ["/dashboard"],
  PRINCIPAL: ["/principal/dashboard", "/dashboard"],
  ACCOUNTANT: [
    "/school/fees-dashboard",
    "/accountant/dashboard",
    "/school/accounting/dashboard",
  ],
  HR_MANAGER: ["/hr"],
  LIBRARIAN: ["/librarian/dashboard", "/library"],
  TRANSPORT_MANAGER: ["/transport/dashboard", "/transport"],
  EXAM_COORDINATOR: ["/exams"],
  TEACHER: ["/teacher/dashboard"],
  PARENT: ["/parent/dashboard", "/portal"],
  STUDENT: ["/student/dashboard"],
  DRIVER: ["/driver/dashboard"],
  SUPER_ADMIN: ["/super-admin/dashboard"],
};

export const ROLE_DEFAULT_HOME: Record<string, string> = {
  SCHOOL_ADMIN: "/dashboard",
  PRINCIPAL: "/principal/dashboard",
  ACCOUNTANT: "/school/fees-dashboard",
  HR_MANAGER: "/hr",
  LIBRARIAN: "/librarian/dashboard",
  TRANSPORT_MANAGER: "/transport/dashboard",
  EXAM_COORDINATOR: "/exams",
  TEACHER: "/teacher/dashboard",
  PARENT: "/parent/dashboard",
  STUDENT: "/student/dashboard",
  DRIVER: "/driver/dashboard",
  SUPER_ADMIN: "/super-admin/dashboard",
};

function normalizePath(p?: string | null): string {
  if (!p) return "/";
  const clean = p.split("?")[0]!.split("#")[0]!.replace(/\/+$/, "");
  return clean || "/";
}

export function isExcludedFromBackTrail(pathname?: string | null): boolean {
  const norm = normalizePath(pathname);
  return EXCLUDED_TRAIL_PREFIXES.some(
    (prefix) => norm === prefix || norm.startsWith(prefix),
  );
}

export function isRoleRootDashboard(
  pathname?: string | null,
  role?: string | null,
): boolean {
  const norm = normalizePath(pathname);
  const roleKey = (role || "").toUpperCase();
  const roots = ROLE_ROOT_ROUTES[roleKey];
  if (roots) {
    return roots.includes(norm);
  }
  return norm === "/dashboard" || norm === "/";
}

/**
 * Pure deterministic parent fallback resolver scoped to pathname + role.
 * Never returns /login or another role's dashboard.
 */
export function resolveParentFallbackHref(
  pathname?: string | null,
  role?: string | null,
): string {
  const norm = normalizePath(pathname);
  const roleKey = (role || "").toUpperCase();
  const home = ROLE_DEFAULT_HOME[roleKey] || "/dashboard";

  // Academics deep routes
  const classSubjectMatch = norm.match(/^\/academics\/classes\/([^/]+)\/subjects\/[^/]+$/);
  if (classSubjectMatch) return `/academics/classes/${classSubjectMatch[1]}`;
  if (/^\/academics\/classes\/[^/]+$/.test(norm)) return "/academics";
  if (norm.startsWith("/academics/")) return "/academics";

  // Students deep routes
  const studentSubMatch = norm.match(/^\/students\/([^/]+)\/(exit|fees|class-history)$/);
  if (studentSubMatch) return `/students/${studentSubMatch[1]}`;
  if (/^\/students\/[^/]+$/.test(norm)) return "/students";

  // Admissions deep routes
  const admissionSubMatch = norm.match(/^\/admissions\/([^/]+)\/(verification|tc-verification)$/);
  if (admissionSubMatch) return `/admissions/${admissionSubMatch[1]}`;
  if (/^\/admissions\/[^/]+$/.test(norm)) return "/admissions";

  // HR deep routes
  if (norm.startsWith("/hr/")) return "/hr";

  // Exams deep routes
  if (norm.startsWith("/exams/")) return "/exams";

  // School / Finance deep routes
  if (norm.startsWith("/school/")) return roleKey === "ACCOUNTANT" ? "/school/fees-dashboard" : home;
  if (norm.startsWith("/accountant/")) return "/school/fees-dashboard";

  // Role PWA deep routes
  if (norm.startsWith("/teacher/")) return "/teacher/dashboard";
  if (norm.startsWith("/parent/")) return "/parent/dashboard";
  if (norm.startsWith("/student/")) return "/student/dashboard";
  if (norm.startsWith("/driver/")) return "/driver/dashboard";
  if (norm.startsWith("/librarian/")) return "/librarian/dashboard";
  if (norm.startsWith("/transport-manager/")) return "/transport/dashboard";
  if (norm.startsWith("/super-admin/")) return "/super-admin/dashboard";
  if (norm.startsWith("/principal/")) return "/principal/dashboard";

  return home;
}

function readTrail(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(TRAIL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

function writeTrail(trail: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      TRAIL_STORAGE_KEY,
      JSON.stringify(trail.slice(-MAX_TRAIL_LENGTH)),
    );
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

export function popBackTargetFromTrail(
  trail: string[],
  currentPathname: string,
  fallbackHref: string,
): { target: string; nextTrail: string[] } {
  const normCurrent = normalizePath(currentPathname);
  const nextTrail = [...trail];

  // Remove trailing occurrences of current pathname
  while (nextTrail.length > 0 && normalizePath(nextTrail[nextTrail.length - 1]) === normCurrent) {
    nextTrail.pop();
  }

  // Pop until we find a valid non-excluded in-app route
  while (nextTrail.length > 0) {
    const candidate = nextTrail.pop()!;
    if (!isExcludedFromBackTrail(candidate) && normalizePath(candidate) !== normCurrent) {
      return { target: candidate, nextTrail };
    }
  }

  return { target: fallbackHref, nextTrail: [] };
}

export function useSmartBack(options?: { role?: string | null | undefined }) {
  const pathname = usePathname();
  const router = useRouter();
  const role = options?.role ?? undefined;
  const poppingRef = useRef(false);

  // Pure SSR/CSR-identical values (zero sessionStorage reads during render!)
  const isRootDashboard = isRoleRootDashboard(pathname, role);
  const fallbackHref = resolveParentFallbackHref(pathname, role);

  // Track in-app navigation trail strictly inside useEffect
  useEffect(() => {
    if (!pathname || isExcludedFromBackTrail(pathname)) return;
    if (poppingRef.current) {
      poppingRef.current = false;
      return;
    }
    const norm = normalizePath(pathname);
    const trail = readTrail();
    if (trail[trail.length - 1] !== norm) {
      trail.push(norm);
      writeTrail(trail);
    }
  }, [pathname]);

  const goBack = useCallback(() => {
    const trail = readTrail();
    const { target, nextTrail } = popBackTargetFromTrail(
      trail,
      pathname || "/",
      fallbackHref,
    );
    poppingRef.current = true;
    writeTrail(nextTrail);
    router.push(target as any);
  }, [pathname, fallbackHref, router]);

  return {
    isRootDashboard,
    fallbackHref,
    goBack,
  };
}
