/**
 * Canonical School Department & Role Presets + Role-Specific PWA Install URLs
 *
 * Shared single source of truth consumed by both `@schoolmitra/backend` and
 * `@schoolmitra/frontend` so Phase 3 multi-repo separation stays clean.
 *
 * Key Security Invariants:
 * 1. `HR_DEPARTMENT_PRESETS` NEVER includes privileged governance roles
 *    (`SUPER_ADMIN`, `SCHOOL_ADMIN`, `PRINCIPAL`). Those are appointed strictly
 *    through Stewardship Studio under `ROLE_ASSIGNMENT_AUTHORITY`.
 * 2. Non-login support roles (Security Guard, Caretaker, Bus Attendant, Clerk,
 *    Receptionist, Lab Assistant) map to `"STAFF"` so credential generation and
 *    SMS/WhatsApp dispatch are skipped unless login access is explicitly enabled.
 */

export interface DepartmentDesignationPreset {
  name: string;
  isTeaching: boolean;
  mappedRole:
    | "TEACHER"
    | "EXAM_COORDINATOR"
    | "ACCOUNTANT"
    | "LIBRARIAN"
    | "TRANSPORT_MANAGER"
    | "DRIVER"
    | "STAFF";
}

export interface DepartmentPackPreset {
  key: string;
  name: string;
  description: string;
  track: "TEACHING" | "NON_TEACHING";
  accentColor: string;
  designations: DepartmentDesignationPreset[];
}

export const NON_LOGIN_ROLE = "STAFF" as const;

export const HR_DEPARTMENT_PRESETS: DepartmentPackPreset[] = [
  {
    key: "ACADEMICS",
    name: "Academics",
    description: "Classroom teachers, HODs, and examination coordinators",
    track: "TEACHING",
    accentColor: "#007AFF",
    designations: [
      { name: "Teacher", isTeaching: true, mappedRole: "TEACHER" },
      { name: "Class Teacher", isTeaching: true, mappedRole: "TEACHER" },
      { name: "Head of Department (HOD)", isTeaching: true, mappedRole: "TEACHER" },
      { name: "Exam Coordinator", isTeaching: true, mappedRole: "EXAM_COORDINATOR" },
    ],
  },
  {
    key: "ACCOUNTS",
    name: "Accounts & Finance",
    description: "Fee collection, payroll records, and Tally-grade accounting",
    track: "NON_TEACHING",
    accentColor: "#34C759",
    designations: [
      { name: "Accountant", isTeaching: false, mappedRole: "ACCOUNTANT" },
      { name: "Accounts Clerk", isTeaching: false, mappedRole: "STAFF" },
    ],
  },
  {
    key: "TRANSPORT",
    name: "Transport & Fleet",
    description: "School bus routes, drivers, and transport attendants",
    track: "NON_TEACHING",
    accentColor: "#FF9500",
    designations: [
      { name: "Transport Manager", isTeaching: false, mappedRole: "TRANSPORT_MANAGER" },
      { name: "Bus Driver", isTeaching: false, mappedRole: "DRIVER" },
      { name: "Bus Attendant", isTeaching: false, mappedRole: "STAFF" },
    ],
  },
  {
    key: "LIBRARY_LABS",
    name: "Library & Labs",
    description: "Library catalog operations and science/computer lab support",
    track: "NON_TEACHING",
    accentColor: "#5856D6",
    designations: [
      { name: "Librarian", isTeaching: false, mappedRole: "LIBRARIAN" },
      { name: "Lab Assistant", isTeaching: false, mappedRole: "STAFF" },
    ],
  },
  {
    key: "ADMIN_OFFICE",
    name: "Administration & Office",
    description: "Front-desk reception and office clerical operations",
    track: "NON_TEACHING",
    accentColor: "#5AC8FA",
    designations: [
      { name: "Receptionist", isTeaching: false, mappedRole: "STAFF" },
      { name: "Office Clerk", isTeaching: false, mappedRole: "STAFF" },
    ],
  },
  {
    key: "SUPPORT_CARE",
    name: "Support & Campus Care",
    description: "Campus security, housekeeping, and facilities care",
    track: "NON_TEACHING",
    accentColor: "#8E8E93",
    designations: [
      { name: "Security Guard", isTeaching: false, mappedRole: "STAFF" },
      { name: "Caretaker / Housekeeping", isTeaching: false, mappedRole: "STAFF" },
    ],
  },
];

export const HR_DEPARTMENT_PRESET_MAP: Record<string, DepartmentPackPreset> =
  Object.fromEntries(HR_DEPARTMENT_PRESETS.map((p) => [p.key, p]));

/**
 * Returns whether the given mapped role gets an authenticated app login +
 * automatic SMS/WhatsApp onboarding credentials dispatch.
 */
export function isLoginEnabledStaffRole(role: string | null | undefined): boolean {
  if (!role) return false;
  const upper = role.trim().toUpperCase();
  if (upper === NON_LOGIN_ROLE || upper === "NON_LOGIN") return false;
  return true;
}

const ROLE_PWA_DASHBOARD_PATHS: Record<string, string> = {
  PRINCIPAL: "/principal/dashboard",
  HR_MANAGER: "/hr/dashboard",
  TEACHER: "/teacher/dashboard",
  ACCOUNTANT: "/accountant/dashboard",
  LIBRARIAN: "/librarian/dashboard",
  TRANSPORT_MANAGER: "/transport/dashboard",
  DRIVER: "/driver/dashboard",
  SCHOOL_ADMIN: "/dashboard",
  EXAM_COORDINATOR: "/dashboard",
  SUPER_ADMIN: "/dashboard",
  PARENT: "/parent/dashboard",
  STUDENT: "/student/dashboard",
};

/**
 * Canonical role-specific PWA install URL builder used across SMS, WhatsApp,
 * Stewardship Studio, and HR onboarding confirmation cards.
 */
export function getRolePwaInstallUrl(role: string, baseUrl: string): string {
  const cleanBase = (baseUrl || "http://localhost:3002").replace(/\/+$/, "");
  const path = ROLE_PWA_DASHBOARD_PATHS[role.toUpperCase()] || "/dashboard";
  return `${cleanBase}${path}?install=1`;
}

/**
 * Friendly role app title shown in the Role PWA install sheet.
 */
export function getRolePwaAppTitle(role: string): string {
  switch (role.toUpperCase()) {
    case "PRINCIPAL":
      return "SchoolMitra Principal App";
    case "HR_MANAGER":
      return "SchoolMitra HR App";
    case "TEACHER":
      return "SchoolMitra Teacher App";
    case "ACCOUNTANT":
      return "SchoolMitra Accounts App";
    case "LIBRARIAN":
      return "SchoolMitra Library App";
    case "TRANSPORT_MANAGER":
      return "SchoolMitra Transport App";
    case "DRIVER":
      return "SchoolMitra Driver App";
    case "EXAM_COORDINATOR":
      return "SchoolMitra Exams App";
    case "PARENT":
      return "SchoolMitra Parent App";
    case "STUDENT":
      return "SchoolMitra Student App";
    default:
      return "SchoolMitra Admin App";
  }
}
