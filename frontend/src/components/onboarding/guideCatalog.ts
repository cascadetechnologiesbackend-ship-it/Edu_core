import type { TourStep } from "./GuidedTour";

export type GuideRoleKey =
  | "SCHOOL_ADMIN"
  | "PRINCIPAL"
  | "HR_MANAGER"
  | "ACCOUNTANT"
  | "EXAM_COORDINATOR"
  | "LIBRARIAN"
  | "TRANSPORT_MANAGER"
  | "TEACHER"
  | "DRIVER"
  | "PARENT"
  | "STUDENT"
  | "SUPER_ADMIN";

export interface SchoolSetupMilestone {
  id: string;
  order: number;
  title: string;
  ownerRole: string;
  what: string;
  why: string;
  unlocksNext: string;
  href: string;
  ctaLabel: string;
  targetId: string;
}

/**
 * Canonical 7-Milestone School Go-Live Setup Chain shown on `/admin/day-one`.
 * Computed purely from existing tenant readiness data (zero schema migrations).
 */
export const SCHOOL_GO_LIVE_MILESTONES: SchoolSetupMilestone[] = [
  {
    id: "school-identity",
    order: 1,
    title: "School Identity, Wings & Attendance Mode",
    ownerRole: "SCHOOL_ADMIN",
    what: "Confirm board, 11-digit UDISE+ code, active academic session, classes, and Once Daily vs. Every Period attendance mode per wing.",
    why: "Drives curriculum presets, statutory UDISE+ exports, and whether teachers see a daily register or period picker.",
    unlocksNext: "Live School Tenant",
    href: "/attendance",
    ctaLabel: "Review Modes & Geofence",
    targetId: "cta-wing-attendance-mode",
  },
  {
    id: "appoint-leadership",
    order: 2,
    title: "Appoint Core Leadership (Principal & HR)",
    ownerRole: "SCHOOL_ADMIN",
    what: "Appoint your Principal and HR Manager inside Role & Access Management so daily approvals and staff hiring delegate cleanly.",
    why: "Automatically sends onboarding credentials and their direct role PWA install link via SMS/WhatsApp.",
    unlocksNext: "Staff & Academic Governance",
    href: "/settings/roles",
    ctaLabel: "Appoint Leadership",
    targetId: "cta-appoint-steward",
  },
  {
    id: "bell-schedule-geofence",
    order: 3,
    title: "Configure Bell Schedule & Staff Geofence",
    ownerRole: "SCHOOL_ADMIN / PRINCIPAL",
    what: "Set daily period timings in Academics and pin your campus GPS coordinates + radius in Attendance.",
    why: "Required before Every Period attendance can open and before staff can clock in via geofenced PWA punch.",
    unlocksNext: "Timetable & Staff Punch-In",
    href: "/attendance",
    ctaLabel: "Configure Geofence",
    targetId: "cta-save-geofence",
  },
  {
    id: "departments-and-staff",
    order: 4,
    title: "Load Department Packs & Add Core Staff",
    ownerRole: "HR_MANAGER",
    what: "Use one-click Department Packs inside HR, then onboard Teachers, Accountant, Librarian, Transport Manager, and Drivers.",
    why: "Every login-enabled staff member receives isolated RBAC permissions and their mobile-ready role dashboard.",
    unlocksNext: "Teaching & Operations Team",
    href: "/hr",
    ctaLabel: "Open HR & Staff",
    targetId: "cta-quick-add-packs",
  },
  {
    id: "assign-teachers",
    order: 5,
    title: "Assign Class & Subject Teachers",
    ownerRole: "PRINCIPAL / HR_MANAGER",
    what: "Assign one Primary Class Teacher per section and map Subject Teachers in Academics & Classes.",
    why: "Unlocks attendance registers, homework publishing, marks entry, and parent diary visibility for each teacher.",
    unlocksNext: "Classroom Readiness",
    href: "/academics/classes",
    ctaLabel: "Assign Teachers",
    targetId: "cta-assign-class-teacher",
  },
  {
    id: "fee-matrix",
    order: 6,
    title: "Set Fee Pricing Matrix & Heads",
    ownerRole: "ACCOUNTANT / SCHOOL_ADMIN",
    what: "Confirm Tuition, Transport, Exam, and refundable Caution Deposit amounts per class group.",
    why: "Guarantees accurate Tally-grade accrual accounting (DR Receivable / CR Revenue) from the very first invoice.",
    unlocksNext: "Invoice & Receipt Counter",
    href: "/school/fee-structures",
    ctaLabel: "Open Fee Matrix",
    targetId: "cta-save-pricing-matrix",
  },
  {
    id: "admit-students-parents",
    order: 7,
    title: "Admit First Student, Parent & Start PEN/APAAR",
    ownerRole: "SCHOOL_ADMIN",
    what: "Enroll a student with guardian mobile number so the linked Parent PWA and Student ID/PEN tracking activate.",
    why: "Parents can complete digital Annexure-1 APAAR consent in under 1 minute from their phone.",
    unlocksNext: "Day One Live School",
    href: "/admissions/new",
    ctaLabel: "Start Admission",
    targetId: "cta-start-admission",
  },
];

export const ONBOARDING_WIZARD_TOUR: TourStep[] = [
  {
    id: "onboard-board",
    targetId: "cta-onboard-board",
    title: "Start with Your Board",
    description: "Select CBSE, ICSE, State Board, IGCSE, or IB.",
    what: "Your board sets default classes, assessment structure, and grading scale.",
    why: "If you pick State Board, you can immediately load regional L1/L2/L3 language packs.",
    tip: "Everything remains editable later in School Settings.",
    placement: "bottom",
  },
  {
    id: "onboard-continue",
    targetId: "cta-onboard-continue",
    title: "Move Step by Step",
    description: "Use Continue after filling each step.",
    what: "Your progress stays in the wizard across all 7 steps before creating the live school tenant.",
    why: "Step 3 configures your Wing Attendance Mode (Once Daily vs. Every Period) and Step 7 gives a full review.",
    unlocksNext: "Live Day One Cockpit",
    placement: "top",
  },
];

export const DAY_ONE_TOUR: TourStep[] = [
  {
    id: "day-one-progress",
    targetId: "cta-day-one-progress",
    title: "Your Live Readiness Score",
    description: "Every check reflects real PostgreSQL records.",
    what: "Tracks the 8 foundational checks required before teachers mark Day One attendance.",
    why: "No fake checkboxes — once your team adds data, each row turns green automatically.",
    placement: "bottom",
  },
  {
    id: "day-one-milestones",
    targetId: "cta-day-one-milestones",
    title: "Follow the 7-Step School Setup Chain",
    description: "Start with Leadership, then HR, Teachers, Fees, and Students.",
    what: "Appoint Principal and HR first so your staff and classroom assignments flow in the right order.",
    why: "Prevents dead ends like missing teachers during attendance or missing bell schedules.",
    unlocksNext: "Full Live School Operations",
    placement: "top",
  },
  {
    id: "day-one-roles",
    targetId: "nav-settings-roles",
    title: "Role & Access Management",
    description: "Create or appoint Principal, HR Manager, and key stewards.",
    what: "Opens the Role & Access studio to delegate permissions safely with SMS/WhatsApp credential links.",
    actionHref: "/settings/roles",
    actionLabel: "Open Role & Access",
    placement: "right",
  },
];

export const ROLE_GUIDES: Record<GuideRoleKey, TourStep[]> = {
  SCHOOL_ADMIN: [
    {
      id: "admin-day-one",
      targetId: "nav-dashboard",
      title: "Command Center",
      description: "Your daily operational cockpit across admissions, fees, and readiness.",
      what: "Shows live attendance, fee collection summaries, and setup status in one view.",
      why: "Keeps every high-priority school job one click away.",
      placement: "right",
    },
    {
      id: "admin-roles",
      targetId: "nav-settings-roles",
      title: "Appoint Leadership First",
      description: "Delegate Principal and HR Manager responsibilities.",
      what: "Assign core stewards with RBAC boundaries and auto-sent PWA install links.",
      actionHref: "/settings/roles",
      actionLabel: "Go to Role & Access",
      placement: "right",
    },
    {
      id: "admin-hr",
      targetId: "nav-hr",
      title: "HR & Staff Management",
      description: "Load department packs and onboard teaching & non-teaching staff.",
      what: "Manages staff profiles, login access, leaves, and payroll readiness.",
      actionHref: "/hr",
      actionLabel: "Open HR",
      placement: "right",
    },
    {
      id: "admin-academics",
      targetId: "nav-academics",
      title: "Academics & Classes",
      description: "Assign class teachers, subject teachers, and bell schedules.",
      what: "Links classes, sections, subjects, and rooms to your faculty.",
      actionHref: "/academics/classes",
      actionLabel: "Open Classes",
      placement: "right",
    },
    {
      id: "admin-timetables",
      targetId: "nav-timetables",
      title: "Timetables Command Center",
      description: "Configure Bell Schedules, Class Grids, Auto-Generator, Substitutions & Clash Checks.",
      what: "All timetable operations live in one single 5-tab workspace synced to Teacher & Student PWAs.",
      actionHref: "/timetables",
      actionLabel: "Open Timetables",
      placement: "right",
    },
    {
      id: "admin-attendance",
      targetId: "nav-attendance",
      title: "Attendance Modes & Geofence",
      description: "Tune Once Daily vs. Every Period and campus GPS radius.",
      what: "Controls student attendance capture modes and reviews outside-geofence staff punches.",
      actionHref: "/attendance",
      actionLabel: "Open Attendance",
      placement: "right",
    },
  ],
  PRINCIPAL: [
    {
      id: "principal-academics",
      targetId: "nav-academics",
      title: "Review Class & Teacher Allocations",
      description: "Ensure every section has a Primary Class Teacher and mapped subjects.",
      what: "Monitor class readiness, syllabus progress, and substitutions.",
      actionHref: "/academics/classes",
      actionLabel: "Open Classes",
      placement: "right",
    },
    {
      id: "principal-timetables",
      targetId: "nav-timetables",
      title: "Timetables & Clash Review",
      description: "Review weekly class schedules, bell timings, substitutions, and room/teacher clashes.",
      what: "Publish updates live to teachers and students with zero double-bookings.",
      actionHref: "/timetables",
      actionLabel: "Open Timetables",
      placement: "right",
    },
    {
      id: "principal-attendance",
      targetId: "nav-attendance",
      title: "Daily Attendance & Punch Overrides",
      description: "Oversee student attendance completion and approve geofence overrides.",
      what: "Spot missing registers early and review staff clock-in exceptions.",
      actionHref: "/attendance",
      actionLabel: "Open Attendance",
      placement: "right",
    },
    {
      id: "principal-approvals",
      targetId: "nav-exams",
      title: "Exams & Result Approvals",
      description: "Lock marks and publish report cards once teachers finish entry.",
      what: "Ensures quality control before results go live to parents and students.",
      placement: "right",
    },
  ],
  HR_MANAGER: [
    {
      id: "hr-staff",
      targetId: "nav-hr",
      title: "Load Department Packs & Hire Staff",
      description: "Set up departments in one click and onboard teaching & support staff.",
      what: "Creates employee records, assigns roles, and sends PWA login credentials.",
      actionHref: "/hr",
      actionLabel: "Open HR Workspace",
      placement: "right",
    },
    {
      id: "hr-allocation",
      targetId: "nav-academics",
      title: "Assign Class & Subject Teachers",
      description: "Place teachers into sections and subjects right after onboarding.",
      what: "Enforces one primary class teacher per section with safe transfer confirmations.",
      actionHref: "/academics/classes",
      actionLabel: "Open Class Hub",
      placement: "right",
    },
    {
      id: "hr-attendance",
      targetId: "nav-attendance",
      title: "Staff Attendance & Geofence Review",
      description: "Review daily punch-ins and outside-geofence override requests.",
      what: "Keeps payroll attendance clean and auditable.",
      actionHref: "/attendance",
      actionLabel: "Review Punches",
      placement: "right",
    },
  ],
  ACCOUNTANT: [
    {
      id: "acc-matrix",
      targetId: "nav-fee-matrix",
      title: "Verify Fee Pricing Matrix",
      description: "Check tuition, transport, and caution deposit heads per class.",
      what: "Caution deposits post to liabilities; tuition posts to revenue accurately.",
      actionHref: "/school/fee-structures",
      actionLabel: "Open Fee Matrix",
      placement: "right",
    },
    {
      id: "acc-collect",
      targetId: "nav-fee-collection",
      title: "Collect Fees & Split Tenders",
      description: "Issue tamper-proof receipts for cash, UPI, bank, or cheque payments.",
      what: "Updates Trial Balance, Cash Book, and Student Receivable in real time.",
      actionHref: "/school/collect-fees",
      actionLabel: "Collect Fees",
      placement: "right",
    },
    {
      id: "acc-accounts",
      targetId: "nav-accounts",
      title: "Trial Balance & Financial Reports",
      description: "Inspect double-entry vouchers, BRS, and Balance Sheet anytime.",
      what: "Audit-ready reports stay balanced to the paisa.",
      placement: "right",
    },
  ],
  EXAM_COORDINATOR: [
    {
      id: "exam-setup",
      targetId: "nav-exams",
      title: "Schedule Exams & Blueprints",
      description: "Create assessments, weightages, and seating plans.",
      what: "Drives teacher marks entry sheets and student admit cards.",
      placement: "right",
    },
    {
      id: "exam-classes",
      targetId: "nav-academics",
      title: "Verify Subject Mappings",
      description: "Confirm every class has the right subjects and assigned faculty.",
      what: "Prevents missing columns on marksheets and report cards.",
      placement: "right",
    },
  ],
  LIBRARIAN: [
    {
      id: "lib-catalog",
      targetId: "nav-library",
      title: "Library Catalog & Issue Desk",
      description: "Add books, manage member cards, issue/return copies, and settle fines.",
      what: "Row-level locking prevents double-issuing the last available copy.",
      placement: "right",
    },
  ],
  TRANSPORT_MANAGER: [
    {
      id: "trans-ops",
      targetId: "nav-transport",
      title: "Fleet, Routes & Bus Passes",
      description: "Configure vehicles, route stops, driver assignments, and student passes.",
      what: "Feeds live route manifests directly to the Driver PWA.",
      placement: "right",
    },
  ],
  TEACHER: [
    {
      id: "teacher-today",
      targetId: "cta-pwa-home",
      title: "Your Daily Teaching Hub",
      description: "See only what matters today: classes, attendance, and pending tasks.",
      what: "Complete daily attendance in under 4 minutes per section.",
      why: "Supports both Once Daily registers and Every Period capture automatically.",
      placement: "bottom",
    },
    {
      id: "teacher-profile",
      targetId: "cta-pwa-avatar",
      title: "Clock In & Manage Profile",
      description: "Tap your avatar to punch in via campus geofence or update your documents.",
      what: "Access My Profile, Appearance (Light/Dark), and Sign Out in one tap.",
      placement: "bottom",
    },
  ],
  DRIVER: [
    {
      id: "driver-route",
      targetId: "cta-pwa-home",
      title: "Active Route & Boarding",
      description: "Start your trip and mark pickup/drop status at each stop.",
      what: "Keeps transport coordinators and parents informed in real time.",
      placement: "bottom",
    },
    {
      id: "driver-profile",
      targetId: "cta-pwa-avatar",
      title: "Licence & Punch-In",
      description: "Tap your avatar to punch in and keep driving licence & medical docs current.",
      what: "Quick access to your Driver profile and theme settings.",
      placement: "bottom",
    },
  ],
  PARENT: [
    {
      id: "parent-home",
      targetId: "cta-pwa-home",
      title: "Your Child's Daily Feed",
      description: "Only actionable updates appear here: attendance alerts, homework, fees, and APAAR consent.",
      what: "Grant or decline digital Annexure-1 APAAR consent in under 1 minute.",
      why: "Zero clutter — calm days stay quiet and reassuring.",
      placement: "bottom",
    },
    {
      id: "parent-profile",
      targetId: "cta-pwa-avatar",
      title: "Account & Settings",
      description: "Tap your avatar to view your profile, switch Light/Dark mode, or sign out.",
      what: "Keep your mobile number updated for OTP verification and school alerts.",
      placement: "bottom",
    },
  ],
  STUDENT: [
    {
      id: "student-home",
      targetId: "cta-pwa-home",
      title: "Your Today Strip",
      description: "Check today's classes, homework due dates, marks, and attendance.",
      what: "Calm, distraction-free view of everything due today.",
      placement: "bottom",
    },
    {
      id: "student-profile",
      targetId: "cta-pwa-avatar",
      title: "Profile & Theme",
      description: "Tap your avatar to view your student profile or switch Light/Dark mode.",
      what: "Quick access to settings without leaving your homework.",
      placement: "bottom",
    },
  ],
  SUPER_ADMIN: [
    {
      id: "sa-tenants",
      targetId: "cta-platform-header",
      title: "Platform Governance Console",
      description: "Manage school tenants, billing plans, security logs, and platform health.",
      what: "Every tenant stays isolated by PostgreSQL RLS with zero cross-school bleed.",
      placement: "bottom",
    },
  ],
};

export function getGuideForRole(role?: string | null): { tourId: string; steps: TourStep[] } {
  const normalized = (role || "SCHOOL_ADMIN").toUpperCase() as GuideRoleKey;
  const steps = ROLE_GUIDES[normalized] ?? ROLE_GUIDES.SCHOOL_ADMIN;
  return {
    tourId: `role-guide-${normalized.toLowerCase()}`,
    steps,
  };
}
