/**
 * Role-Based Access Control (RBAC) & Navigation Configuration
 * Defines dashboard landing paths and menu navigation structures for all 10 ERP roles.
 */

export type UserRole =
  | "SUPER_ADMIN"
  | "SCHOOL_ADMIN"
  | "PRINCIPAL"
  | "EXAM_COORDINATOR"
  | "HR_MANAGER"
  | "TEACHER"
  | "ACCOUNTANT"
  | "LIBRARIAN"
  | "TRANSPORT_MANAGER"
  | "PARENT"
  | "STUDENT"
  | "DRIVER";

export interface NavItem {
  label: string;
  href: string;
  icon: string;
  group?: string;
  tier?: string;
  access?: "read-only" | "full";
  kbdHint?: boolean;
  badge?: string;
}

export interface RoleConfig {
  role: UserRole;
  displayName: string;
  defaultDashboard: string;
  navItems: NavItem[];
}

export const ROLE_CONFIGS: Record<UserRole, RoleConfig> = {
  SUPER_ADMIN: {
    role: "SUPER_ADMIN",
    displayName: "Super Admin",
    defaultDashboard: "/super-admin/dashboard",
    navItems: [
      { label: "Command Center", href: "/super-admin/dashboard", icon: "LayoutDashboard", group: "PLATFORM" },
      { label: "School Tenants", href: "/super-admin/schools", icon: "Building2", group: "PLATFORM" },
      { label: "Digital Twins & Blueprints", href: "/super-admin/templates", icon: "Layers", group: "PLATFORM" },
      { label: "Broadcast Center", href: "/super-admin/announcements", icon: "Bell", group: "PLATFORM" },
      { label: "Platform Audit Log", href: "/super-admin/audit", icon: "History", group: "PLATFORM" },
      { label: "DPDP Privacy Vault", href: "/super-admin/dpdp", icon: "ShieldCheck", group: "PLATFORM" },
    ],
  },
  SCHOOL_ADMIN: {
    role: "SCHOOL_ADMIN",
    displayName: "School Administrator",
    defaultDashboard: "/dashboard",
    navItems: [
      { label: "Command Center", href: "/dashboard", icon: "LayoutDashboard", group: "Core" },
      { label: "Admissions & Intake", href: "/admissions", icon: "UserPlus", group: "Core" },
      { label: "Student Information", href: "/students", icon: "Users", group: "Core" },
      { label: "ID & Roll Issuance", href: "/students/id-issuance", icon: "UserCheck", group: "Core" },
      { label: "Academics & Classes", href: "/academics", icon: "GraduationCap", group: "Academic" },
      { label: "Timetables", href: "/timetables", icon: "Clock", group: "Academic" },
      { label: "Exams & Evaluation", href: "/exams", icon: "Award", group: "Academic" },
      { label: "Attendance Control", href: "/attendance", icon: "CalendarCheck", group: "Academic" },
      { label: "Finance Hub", href: "/school/fees-dashboard", icon: "TrendingUp", group: "Finance & Accounts" },
      { label: "Fee Collection", href: "/school/collect-fees", icon: "CreditCard", group: "Finance & Accounts" },
      { label: "Fee Matrix", href: "/school/fee-structures", icon: "Receipt", group: "Finance & Accounts" },
      { label: "Accounts Hub", href: "/school/accounting/dashboard", icon: "Building2", group: "Finance & Accounts" },
      { label: "HR & Staff Management", href: "/hr", icon: "UserCheck", group: "Administration" },
      { label: "School Rooms", href: "/school/rooms", icon: "Building2", group: "Administration" },
      { label: "Transport Operations", href: "/transport", icon: "Bus", group: "Administration" },
      { label: "Library Catalog", href: "/library", icon: "BookOpen", group: "Administration" },
      { label: "DPDP Compliance", href: "/dpdp", icon: "ShieldCheck", group: "Insights" },
      { label: "Role & Access", href: "/settings/roles", icon: "ShieldCheck", group: "Insights" },
      { label: "School Settings", href: "/settings", icon: "Settings", group: "Insights" },
    ],
  },
  PRINCIPAL: {
    role: "PRINCIPAL",
    displayName: "Principal",
    defaultDashboard: "/principal/dashboard",
    navItems: [
      { label: "Academic Oversight", href: "/principal/dashboard", icon: "LayoutDashboard", group: "OVERSIGHT" },
      { label: "Class & Subject Hub", href: "/academics", icon: "GraduationCap", group: "ACADEMICS" },
      { label: "Timetables", href: "/timetables", icon: "Clock", group: "ACADEMICS" },
      { label: "Attendance Insights", href: "/attendance", icon: "CalendarCheck", group: "ACADEMICS" },
      { label: "Exam Approvals", href: "/principal/exam-approvals", icon: "Award", group: "ACADEMICS" },
      { label: "Admissions Review", href: "/admissions", icon: "UserPlus", group: "ADMINISTRATION" },
      { label: "ID & Roll Approvals", href: "/principal/id-issuance", icon: "UserCheck", group: "ADMINISTRATION" },
      { label: "School Rooms", href: "/school/rooms", icon: "Building2", group: "ADMINISTRATION" },
      { label: "Teacher Evaluations", href: "/hr", icon: "UserCheck", group: "ADMINISTRATION" },
      { label: "Dues & Reports", href: "/school/due-fees", icon: "FileText", group: "FINANCE OVERSIGHT", access: "read-only" },
      { label: "Concession Summary", href: "/school/accounting/reports/concessions", icon: "BarChart3", group: "FINANCE OVERSIGHT", access: "read-only" },
    ],
  },
  HR_MANAGER: {
    role: "HR_MANAGER",
    displayName: "HR & Payroll Manager",
    defaultDashboard: "/hr/dashboard",
    navItems: [
      { label: "HR Dashboard", href: "/hr/dashboard", icon: "LayoutDashboard", group: "HR & PAYROLL" },
      { label: "Staff Directory", href: "/hr", icon: "Users", group: "HR & PAYROLL" },
      { label: "Leave Approvals", href: "/hr?tab=leaves", icon: "CalendarOff", group: "HR & PAYROLL" },
      { label: "Payroll & ECR Export", href: "/hr?tab=payroll", icon: "Banknote", group: "HR & PAYROLL" },
      { label: "Staff Attendance", href: "/attendance?tab=staff", icon: "Clock", group: "HR & PAYROLL" },
      { label: "Timetables", href: "/timetables", icon: "Clock", group: "ACADEMICS", access: "read-only" },
      { label: "DPDP Staff Records", href: "/dpdp", icon: "ShieldCheck", group: "COMPLIANCE" },
    ],
  },
  TEACHER: {
    role: "TEACHER",
    displayName: "Educator / Teacher",
    defaultDashboard: "/teacher/dashboard",
    navItems: [
      { label: "Today", href: "/teacher/dashboard", icon: "LayoutDashboard", group: "WORKSPACE" },
      { label: "Classes", href: "/teacher/classes", icon: "BookOpen", group: "WORKSPACE" },
      { label: "Work", href: "/teacher/work", icon: "Briefcase", group: "WORKSPACE" },
      { label: "Gradebook", href: "/teacher/grading", icon: "FileSpreadsheet", group: "WORKSPACE" },
      { label: "More", href: "/teacher/more", icon: "MoreHorizontal", group: "WORKSPACE" },
    ],
  },
  ACCOUNTANT: {
    role: "ACCOUNTANT",
    displayName: "Accountant",
    defaultDashboard: "/school/fees-dashboard",
    navItems: [
      { label: "Finance Hub", href: "/school/fees-dashboard", icon: "LayoutDashboard", group: "OVERVIEW", tier: "hub" },
      { label: "Collect Fee", href: "/school/collect-fees", icon: "IndianRupee", group: "OPERATIONS", tier: "tier1_daily", kbdHint: true },
      { label: "Dues Work List", href: "/school/due-fees", icon: "AlertCircle", group: "OPERATIONS", tier: "tier1_daily" },
      { label: "Day Book", href: "/school/transactions", icon: "BookOpen", group: "OPERATIONS", tier: "tier1_daily" },
      { label: "Accounts Hub", href: "/school/accounting/dashboard", icon: "Landmark", group: "ACCOUNTS", tier: "tier2_weekly" },
      { label: "Concession Summary", href: "/school/accounting/reports/concessions", icon: "Percent", group: "ACCOUNTS", tier: "tier2_weekly", access: "read-only" },
      { label: "BRS Reconcile", href: "/school/accounts/bank-reconciliation", icon: "ArrowLeftRight", group: "ACCOUNTS", tier: "tier2_weekly" },
      { label: "Discounts & Concessions", href: "/school/fees-discount", icon: "BadgePercent", group: "LEDGER WORK", tier: "tier2_weekly" },
      { label: "Refunds", href: "/school/refunds", icon: "Undo2", group: "LEDGER WORK", tier: "tier2_weekly" },
      { label: "Pricing Matrix", href: "/school/fee-structures", icon: "Grid3x3", group: "LEDGER WORK", tier: "tier3_termly" },
    ],
  },
  LIBRARIAN: {
    role: "LIBRARIAN",
    displayName: "Librarian",
    defaultDashboard: "/librarian/dashboard",
    navItems: [
      { label: "Library Dashboard", href: "/librarian/dashboard", icon: "LayoutDashboard", group: "LIBRARY" },
      { label: "Book Catalog", href: "/library", icon: "BookOpen", group: "LIBRARY" },
      { label: "Issue & Return Log", href: "/library?tab=issues", icon: "ArrowLeftRight", group: "LIBRARY" },
      { label: "Overdue Fines", href: "/library?tab=fines", icon: "AlertCircle", group: "LIBRARY" },
    ],
  },
  EXAM_COORDINATOR: {
    role: "EXAM_COORDINATOR",
    displayName: "Exam Coordinator",
    defaultDashboard: "/exams/dashboard",
    navItems: [
      { label: "Exam Dashboard", href: "/exams/dashboard", icon: "Award", group: "EXAMINATIONS" },
      { label: "Exam Schedule", href: "/exams/schedule", icon: "CalendarCheck", group: "EXAMINATIONS" },
      { label: "Admit Cards", href: "/exams/admit-cards", icon: "FileText", group: "EXAMINATIONS" },
      { label: "Rooms Master", href: "/school/rooms", icon: "Building2", group: "ACADEMICS", access: "read-only" },
      { label: "Timetables", href: "/timetables", icon: "Clock", group: "ACADEMICS", access: "read-only" },
    ],
  },

  TRANSPORT_MANAGER: {
    role: "TRANSPORT_MANAGER",
    displayName: "Transport Operations",
    defaultDashboard: "/transport/dashboard",
    navItems: [
      { label: "Transport Dashboard", href: "/transport/dashboard", icon: "LayoutDashboard", group: "TRANSPORT" },
      { label: "Bus Routes & Stops", href: "/transport", icon: "Bus", group: "TRANSPORT" },
      { label: "Student Allocations", href: "/transport?tab=allocations", icon: "Users", group: "TRANSPORT" },
    ],
  },
  PARENT: {
    role: "PARENT",
    displayName: "Parent / Guardian",
    defaultDashboard: "/parent/dashboard",
    navItems: [
      { label: "Overview", href: "/parent/dashboard", icon: "LayoutDashboard" },
      { label: "Attendance", href: "/parent/attendance", icon: "CalendarCheck" },
      { label: "Homework", href: "/student/homework", icon: "BookOpen" },
      { label: "Timetable", href: "/student/timetable", icon: "Calendar" },
      { label: "Marks & Results", href: "/student/marks", icon: "Award" },
      { label: "Syllabus", href: "/student/syllabus", icon: "BookMarked" },
      { label: "Notices", href: "/student/notices", icon: "Bell" },
      { label: "Fee Portal", href: "/parent/fees", icon: "Receipt" },
      { label: "Bus Tracker", href: "/parent/bus", icon: "Bus" },
      { label: "Documents", href: "/parent/documents", icon: "FileText" },
    ],
  },
  STUDENT: {
    role: "STUDENT",
    displayName: "Student",
    defaultDashboard: "/student/dashboard",
    navItems: [
      { label: "Student Hub", href: "/student/dashboard", icon: "LayoutDashboard" },
      { label: "Homework", href: "/student/homework", icon: "BookOpen" },
      { label: "Timetable", href: "/student/timetable", icon: "Calendar" },
      { label: "Marks & Results", href: "/student/marks", icon: "Award" },
      { label: "Syllabus", href: "/student/syllabus", icon: "FileText" },
    ],
  },
  DRIVER: {
    role: "DRIVER",
    displayName: "Bus Driver",
    defaultDashboard: "/driver/dashboard",
    navItems: [
      { label: "My Route & Trip", href: "/driver/dashboard", icon: "Map" },
      { label: "GPS Broadcast", href: "/driver/dashboard?tab=gps", icon: "Navigation" },
      { label: "Profile & Settings", href: "/driver/profile", icon: "User" },
    ],
  },
};

/**
 * Helper to get role configuration by role string.
 */
export function getRoleConfig(role?: string): RoleConfig {
  const normalizedRole = (role?.toUpperCase() as UserRole) || "SCHOOL_ADMIN";
  return ROLE_CONFIGS[normalizedRole] || ROLE_CONFIGS.SCHOOL_ADMIN;
}

export interface PermissionMatrixRow {
  module: string;
  action: string;
  description: string;
  allowedRoles: UserRole[];
}

export const BASELINE_PERMISSION_MATRIX: PermissionMatrixRow[] = [
  {
    module: "Finance & Fee Collection",
    action: "View Finance Hub & Dashboards",
    description: "Access fee summary KPIs, collection graphs, and overdue lists",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT", "PRINCIPAL"],
  },
  {
    module: "Finance & Fee Collection",
    action: "Collect Fees & Generate Receipts",
    description: "Counter collection, payment mode recording, fee challan settlements",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"],
  },
  {
    module: "Finance & Fee Collection",
    action: "Fee Structure & Setup Configuration",
    description: "Define fee heads, groups, class assignments, and annual carry-forward",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN"],
  },
  {
    module: "Finance & Fee Collection",
    action: "Operational Fee & Voucher Desk",
    description: "Record income/expense vouchers (pending approval), challans, due slips, and gateway reconciliation",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"],
  },
  {
    module: "Examinations & Clearance",
    action: "Exam Admit Card Fee Clearance",
    description: "Verify student fee clearance holds for exam admit cards",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "ACCOUNTANT"],
  },
  {
    module: "Finance & Accounts",
    action: "Transaction Cancellation & Split Reversal",
    description: "Cancel settled receipts and issue mirror ledger split reversals",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN"],
  },
  {
    module: "Accounting & Vouchers",
    action: "Journal Voucher (JV) & Contra Create",
    description: "Post manual double-entry adjustments and cash-bank contra entries",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN"],
  },
  {
    module: "Accounting & Banking",
    action: "Bank Reconciliation (BRS) Adjusting JV",
    description: "Import bank statements, match transactions, and post adjusting JVs",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN"],
  },
  {
    module: "Financial Reporting",
    action: "Statements View (Trial Balance, P&L, BS)",
    description: "View financial reports with discrepancy indicators",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"],
  },
  {
    module: "Financial Reporting",
    action: "Statements Export (XLSX)",
    description: "Download verified trial balances and financial statements",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN"],
  },
  {
    module: "Financial Reporting",
    action: "Concession & Waiver Summary Report",
    description: "View revenue foregone grouped by Policy x Term x Class",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT", "PRINCIPAL"],
  },
  {
    module: "Finance Governance",
    action: "Academic Year Fiscal Lock / Unlock",
    description: "Enforce ledger immutability and lock backdated fiscal periods",
    allowedRoles: ["SUPER_ADMIN"],
  },
  {
    module: "HR & Staff Management",
    action: "Staff Onboarding & Directory",
    description: "Onboard teaching & non-teaching staff with authoritative roles",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN", "HR_MANAGER", "PRINCIPAL"],
  },
  {
    module: "RBAC & Security",
    action: "Assign / Remove User Roles & Access Toggle",
    description: "Manage user account status, credentials reset, and role memberships",
    allowedRoles: ["SUPER_ADMIN", "SCHOOL_ADMIN"],
  },
  {
    module: "RBAC & Security",
    action: "System Role Definition CRUD",
    description: "Define custom role permissions and platform-level schemas",
    allowedRoles: ["SUPER_ADMIN"],
  },
];

/**
 * Delegated Authority & Privilege Ceiling Matrix (Separation of Duties)
 * Controls which roles a given actor role is permitted to appoint, onboard, or revoke.
 */
export const ROLE_ASSIGNMENT_AUTHORITY: Record<UserRole, readonly UserRole[]> = {
  SUPER_ADMIN: [
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "HR_MANAGER",
    "EXAM_COORDINATOR",
    "ACCOUNTANT",
    "TEACHER",
    "LIBRARIAN",
    "TRANSPORT_MANAGER",
    "DRIVER",
    "PARENT",
    "STUDENT",
  ],
  SCHOOL_ADMIN: [
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "HR_MANAGER",
    "EXAM_COORDINATOR",
    "ACCOUNTANT",
    "TEACHER",
    "LIBRARIAN",
    "TRANSPORT_MANAGER",
    "DRIVER",
    "PARENT",
    "STUDENT",
  ],
  HR_MANAGER: [
    "TEACHER",
    "ACCOUNTANT",
    "LIBRARIAN",
    "TRANSPORT_MANAGER",
    "EXAM_COORDINATOR",
    "DRIVER",
  ],
  PRINCIPAL: [],
  EXAM_COORDINATOR: [],
  TEACHER: [],
  ACCOUNTANT: [],
  LIBRARIAN: [],
  TRANSPORT_MANAGER: [],
  PARENT: [],
  STUDENT: [],
  DRIVER: [],
};

export interface StewardArchetypeMeta {
  role: "PRINCIPAL" | "HR_MANAGER";
  title: string;
  subtitle: string;
  landingPath: string;
  navCount: number;
  accentHex: string;
  gains: string[];
  boundaries: string[];
}

export const STEWARD_ARCHETYPES: Record<"PRINCIPAL" | "HR_MANAGER", StewardArchetypeMeta> = {
  PRINCIPAL: {
    role: "PRINCIPAL",
    title: "Principal",
    subtitle: "Academic & Campus Steward — single active seat with succession handover",
    landingPath: "/principal/dashboard",
    navCount: 10,
    accentHex: "#5856D6",
    gains: [
      "Approve Exam Schedules & Result Publication",
      "Authorize Academic Year Rollovers & ID/Roll Batches",
      "Approve Payroll Lock (Maker-Checker over HR)",
      "Read-Only Financial Oversight (Dues, Concessions, P&L)",
    ],
    boundaries: [
      "Cannot collect fees, cancel receipts, or post JVs",
      "Cannot export XLSX ledger statements",
      "Cannot alter RBAC roles or appoint School Admins",
    ],
  },
  HR_MANAGER: {
    role: "HR_MANAGER",
    title: "HR & Payroll Manager",
    subtitle: "People & Compliance Steward — staff lifecycle, leaves & payroll maker",
    landingPath: "/hr/dashboard",
    navCount: 6,
    accentHex: "#B45309",
    gains: [
      "Onboard & Manage Teaching & Operational Staff",
      "Approve Staff Leaves & Track Staff Attendance",
      "Prepare Monthly Payroll Runs & Statutory ECR Exports",
      "Audit-Logged Access to Staff DPDP Records",
    ],
    boundaries: [
      "Cannot onboard, promote, or deactivate Principal or School Admin",
      "Cannot lock/approve payroll runs (requires Principal/Admin sign-off)",
      "Cannot access student fee ledgers, gradebooks, or RBAC settings",
    ],
  },
};
