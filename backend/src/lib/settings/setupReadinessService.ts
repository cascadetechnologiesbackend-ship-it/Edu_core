import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";
import {
  academicYears,
  bankAccounts,
  bellSchedule,
  bookCopies,
  books,
  classes,
  classTeacherAssignments,
  departments,
  designations,
  exams,
  examSchedules,
  feeHeads,
  feeStructures,
  roles,
  routes,
  routeStops,
  schools,
  sections,
  sectionSubjectTeachers,
  staff,
  studentFamilyMembers,
  students,
  timetablePeriods,
  userRoles,
  users,
  vehicles,
} from "@schoolmitra/database/schema";
import { withTenant } from "@schoolmitra/database/tenant";
import { requireAuth } from "../serverAuth";

export type SetupStageKey =
  | "FOUNDATION"
  | "PEOPLE"
  | "ACADEMICS"
  | "FINANCE_STUDENTS"
  | "MODULES";

export type SetupRole =
  | "SCHOOL_ADMIN"
  | "PRINCIPAL"
  | "HR_MANAGER"
  | "ACCOUNTANT"
  | "EXAM_COORDINATOR"
  | "LIBRARIAN"
  | "TRANSPORT_MANAGER"
  | "TEACHER"
  | "DRIVER"
  | "SUPER_ADMIN";

export interface SetupMilestone {
  id: string;
  order: number;
  stage: SetupStageKey;
  required: boolean;
  completed: boolean;
  ownerRoles: SetupRole[];
  title: string;
  what: string;
  why: string;
  unlocksNext: string;
  route: string;
  navTourId: string;
  ctaTourId: string;
  ctaLabel: string;
  count?: number;
}

export interface RoleSetupSummary {
  role: string;
  completedCount: number;
  totalRequiredCount: number;
  percent: number;
  essentialComplete: boolean;
  nextStep: SetupMilestone | null;
}

export interface EssentialSetupReadinessResult {
  schoolId: string;
  firstClassId: string | null;
  schoolEssentialComplete: boolean;
  completedRequiredCount: number;
  totalRequiredCount: number;
  percent: number;
  staffBreakdown: {
    hasTeacher: boolean;
    hasAccountant: boolean;
    hasLibrarian: boolean;
    hasTransportManager: boolean;
    hasDriver: boolean;
    hasExamCoordinator: boolean;
  };
  milestones: SetupMilestone[];
  roleSummary: RoleSetupSummary;
}

interface RawReadinessRow {
  udise_valid: boolean;
  has_academic_year: boolean;
  classes_count: number;
  sections_count: number;
  first_class_id: string | null;
  has_attendance_policy: boolean;
  has_every_period_wing: boolean;
  has_geofence_pref: boolean;
  bell_schedule_count: number;
  leadership_count: number;
  departments_count: number;
  designations_count: number;
  has_teacher: boolean;
  has_accountant: boolean;
  has_librarian: boolean;
  has_transport_manager: boolean;
  has_driver: boolean;
  has_exam_coordinator: boolean;
  class_teacher_assigned_count: number;
  subject_teacher_assigned_count: number;
  timetable_count: number;
  fee_heads_count: number;
  fee_structures_count: number;
  bank_accounts_count: number;
  students_count: number;
  parents_count: number;
  student_ids_started_count: number;
  books_count: number;
  book_copies_count: number;
  vehicles_count: number;
  routes_count: number;
  route_stops_count: number;
  exams_count: number;
}

const ALLOWED_SETUP_ROLES = new Set<string>([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "HR_MANAGER",
  "ACCOUNTANT",
  "EXAM_COORDINATOR",
  "LIBRARIAN",
  "TRANSPORT_MANAGER",
  "TEACHER",
  "DRIVER",
]);

function toBool(v: unknown): boolean {
  return v === true || v === "true" || v === "t" || v === 1;
}

function toNum(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function buildSetupMilestones(
  row: RawReadinessRow,
  actorRole: string,
): {
  milestones: SetupMilestone[];
  roleSummary: RoleSetupSummary;
  schoolEssentialComplete: boolean;
  completedRequiredCount: number;
  totalRequiredCount: number;
  percent: number;
} {
  const firstClassId = row.first_class_id || null;
  const hasEveryPeriodWing = toBool(row.has_every_period_wing);
  const bellScheduleCount = toNum(row.bell_schedule_count);
  const classesCount = toNum(row.classes_count);
  const sectionsCount = toNum(row.sections_count);
  const hasTeacher = toBool(row.has_teacher);
  const hasAccountant = toBool(row.has_accountant);

  const classTeacherHref = firstClassId
    ? `/academics/classes/${firstClassId}?tab=sections`
    : "/academics/classes";
  const subjectTeacherHref = firstClassId
    ? `/academics/classes/${firstClassId}?tab=subjects`
    : "/academics/classes";

  const milestones: SetupMilestone[] = [
    // Stage 1 — Foundation
    {
      id: "school-udise",
      order: 1,
      stage: "FOUNDATION",
      required: true,
      completed: toBool(row.udise_valid),
      ownerRoles: ["SCHOOL_ADMIN", "SUPER_ADMIN"],
      title: "Save 11-Digit UDISE+ Code",
      what: "Enter your school's official 11-digit UDISE+ code inside School Settings.",
      why: "Required for Annexure-1 PDFs, SDMS bulk exports, and statutory Transfer Certificates.",
      unlocksNext: "Statutory Compliance & TC Exports",
      route: "/settings/school-setup",
      navTourId: "nav-dashboard",
      ctaTourId: "cta-save-school-udise",
      ctaLabel: "Save UDISE+ Code",
    },
    {
      id: "academic-structure",
      order: 2,
      stage: "FOUNDATION",
      required: true,
      completed: toBool(row.has_academic_year) && classesCount > 0 && sectionsCount > 0,
      ownerRoles: ["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"],
      title: "Confirm Active Year, Classes & Sections",
      what: "Ensure your active academic year has classes and sections configured.",
      why: "Anchors student enrollments, attendance registers, timetables, and exams.",
      unlocksNext: "Teacher Allocations & Admissions",
      route: "/academics/classes",
      navTourId: "nav-academics",
      ctaTourId: "cta-open-first-class",
      ctaLabel: "Review Classes",
      count: classesCount,
    },
    {
      id: "attendance-mode",
      order: 3,
      stage: "FOUNDATION",
      required: true,
      completed: toBool(row.has_attendance_policy),
      ownerRoles: ["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"],
      title: "Confirm Wing Attendance Mode",
      what: "Save Once Daily or Every Period attendance mode for each academic wing.",
      why: "Controls whether teachers see a daily roll call or period-by-period subject picker.",
      unlocksNext: "Teacher Attendance Screens",
      route: "/attendance?tab=settings",
      navTourId: "nav-attendance",
      ctaTourId: "cta-save-attendance-policy",
      ctaLabel: "Set Attendance Mode",
    },
    {
      id: "bell-schedule",
      order: 4,
      stage: "FOUNDATION",
      // Non-trap: only required when a wing uses EVERY_PERIOD attendance.
      required: hasEveryPeriodWing,
      completed: bellScheduleCount > 0,
      ownerRoles: ["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"],
      title: "Configure Bell Schedule",
      what: "Define daily period timings and breaks for your school day.",
      why: hasEveryPeriodWing
        ? "Required because one or more wings use Every Period attendance."
        : "Optional for Once Daily schools, recommended before building timetables.",
      unlocksNext: "Timetables & Every Period Attendance",
      route: "/academics/setup/bell-schedule",
      navTourId: "nav-academics",
      ctaTourId: "cta-save-bell-schedule",
      ctaLabel: "Save Bell Schedule",
      count: bellScheduleCount,
    },
    {
      id: "staff-geofence",
      order: 5,
      stage: "FOUNDATION",
      // Non-trap: optional once preference is saved (enabled OR intentionally disabled).
      required: false,
      completed: toBool(row.has_geofence_pref),
      ownerRoles: ["SCHOOL_ADMIN", "PRINCIPAL", "HR_MANAGER", "SUPER_ADMIN"],
      title: "Set Staff Geofence Preference",
      what: "Enable campus GPS punch-in with radius, or explicitly keep manual/biometric attendance.",
      why: "Prevents proxy punches on staff PWAs while letting manual schools finish setup cleanly.",
      unlocksNext: "Mobile Staff Punch-In",
      route: "/attendance?tab=settings",
      navTourId: "nav-attendance",
      ctaTourId: "cta-save-geofence",
      ctaLabel: "Configure Geofence",
    },

    // Stage 2 — Core Users & Role Delegation
    {
      id: "leadership-appointed",
      order: 6,
      stage: "PEOPLE",
      required: true,
      completed: toBool(row.leadership_count) || toNum(row.leadership_count) > 0,
      ownerRoles: ["SCHOOL_ADMIN", "SUPER_ADMIN"],
      title: "Appoint Principal or HR Manager",
      what: "Appoint at least one Principal or HR Manager in Role & Access Management.",
      why: "Delegates daily approvals and staff onboarding with auto-sent SMS/WhatsApp login links.",
      unlocksNext: "Maker-Checker Governance",
      route: "/settings/roles",
      navTourId: "nav-settings-roles",
      ctaTourId: "cta-appoint-steward",
      ctaLabel: "Appoint Leadership",
      count: toNum(row.leadership_count),
    },
    {
      id: "departments-seeded",
      order: 7,
      stage: "PEOPLE",
      required: true,
      completed: toNum(row.departments_count) > 0 && toNum(row.designations_count) > 0,
      ownerRoles: ["SCHOOL_ADMIN", "HR_MANAGER", "SUPER_ADMIN"],
      title: "Load HR Department Packs",
      what: "Load standard teaching and support departments & designations in one click.",
      why: "Organizes staff directory, mapped RBAC roles, and payroll cleanly from day one.",
      unlocksNext: "Core Staff Onboarding",
      route: "/hr?tab=structure",
      navTourId: "nav-hr",
      ctaTourId: "cta-quick-add-packs",
      ctaLabel: "Load Department Packs",
      count: toNum(row.departments_count),
    },
    {
      id: "core-staff-added",
      order: 8,
      stage: "PEOPLE",
      required: true,
      completed: hasTeacher && hasAccountant,
      ownerRoles: ["SCHOOL_ADMIN", "HR_MANAGER", "SUPER_ADMIN"],
      title: "Add Core Staff (Teacher & Accountant)",
      what: "Onboard at least one active Teacher and one Accountant inside HR & Staff.",
      why: "Activates classroom rosters, attendance, grading, and fee counter accountability.",
      unlocksNext: "Class Teacher & Fee Operations",
      route: "/hr?tab=directory",
      navTourId: "nav-hr",
      ctaTourId: "cta-onboard-staff",
      ctaLabel: "Onboard Staff",
    },

    // Stage 3 — Academic Operational Wiring
    {
      id: "class-teacher-assigned",
      order: 9,
      stage: "ACADEMICS",
      required: true,
      completed: toNum(row.class_teacher_assigned_count) > 0,
      ownerRoles: ["SCHOOL_ADMIN", "PRINCIPAL", "HR_MANAGER", "SUPER_ADMIN"],
      title: "Assign a Primary Class Teacher",
      what: "Assign a Primary Class Teacher to a section inside Academics Class Hub.",
      why: "Unlocks that teacher's daily attendance register and homeroom student list.",
      unlocksNext: "Daily Section Attendance",
      route: classTeacherHref,
      navTourId: "nav-academics",
      ctaTourId: firstClassId ? "cta-assign-class-teacher" : "cta-open-first-class",
      ctaLabel: firstClassId ? "Assign Class Teacher" : "Open Class Hub",
      count: toNum(row.class_teacher_assigned_count),
    },
    {
      id: "subject-teacher-assigned",
      order: 10,
      stage: "ACADEMICS",
      required: true,
      completed: toNum(row.subject_teacher_assigned_count) > 0,
      ownerRoles: ["SCHOOL_ADMIN", "PRINCIPAL", "HR_MANAGER", "SUPER_ADMIN"],
      title: "Assign a Subject Teacher",
      what: "Map a teacher to a subject inside a class so homework and marks flow correctly.",
      why: "Prevents teachers from seeing empty subject lists on their PWA.",
      unlocksNext: "Homework & Marks Entry",
      route: subjectTeacherHref,
      navTourId: "nav-academics",
      ctaTourId: firstClassId ? "cta-assign-subject-teacher" : "cta-open-first-class",
      ctaLabel: firstClassId ? "Assign Subject Teacher" : "Open Class Hub",
      count: toNum(row.subject_teacher_assigned_count),
    },
    {
      id: "timetable-configured",
      order: 11,
      stage: "ACADEMICS",
      required: hasEveryPeriodWing,
      completed: toNum(row.timetable_count) > 0,
      ownerRoles: ["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"],
      title: "Build First Timetable Slot",
      what: "Schedule at least one class period with a subject and teacher.",
      why: "Populates daily schedules for Teacher and Student PWAs and enables substitutions.",
      unlocksNext: "Live Daily Schedules",
      route: "/academics/timetable/generator",
      navTourId: "nav-academics",
      ctaTourId: "cta-build-timetable",
      ctaLabel: "Build Timetable",
      count: toNum(row.timetable_count),
    },

    // Stage 4 — Finance, Admissions & Student Compliance
    {
      id: "fee-matrix-configured",
      order: 12,
      stage: "FINANCE_STUDENTS",
      required: true,
      completed: toNum(row.fee_heads_count) > 0 && toNum(row.fee_structures_count) > 0,
      ownerRoles: ["SCHOOL_ADMIN", "ACCOUNTANT", "SUPER_ADMIN"],
      title: "Configure Fee Heads & Pricing Matrix",
      what: "Set up at least one fee head and class-level fee structure.",
      why: "Enables accurate accrual invoicing (DR Receivable / CR Revenue) from day one.",
      unlocksNext: "Invoicing & Fee Collection",
      route: "/school/fee-structures",
      navTourId: "nav-fee-matrix",
      ctaTourId: "cta-save-pricing-matrix",
      ctaLabel: "Open Fee Matrix",
      count: toNum(row.fee_structures_count),
    },
    {
      id: "bank-account-configured",
      order: 13,
      stage: "FINANCE_STUDENTS",
      required: true,
      completed: toNum(row.bank_accounts_count) > 0,
      ownerRoles: ["SCHOOL_ADMIN", "ACCOUNTANT", "SUPER_ADMIN"],
      title: "Add School Bank Account",
      what: "Register at least one active school bank account for UPI/bank receipts.",
      why: "Required for Cash/Bank book separation, cheque clearing, and BRS reconciliation.",
      unlocksNext: "Bank Reconciliation & Digital Receipts",
      route: "/accountant/bank-reconciliation",
      navTourId: "nav-accounts",
      ctaTourId: "cta-add-bank-account",
      ctaLabel: "Add Bank Account",
      count: toNum(row.bank_accounts_count),
    },
    {
      id: "first-student-parent",
      order: 14,
      stage: "FINANCE_STUDENTS",
      required: true,
      completed: toNum(row.students_count) > 0 && toNum(row.parents_count) > 0,
      ownerRoles: ["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"],
      title: "Admit First Student & Linked Parent",
      what: "Enroll your first student with guardian mobile number.",
      why: "Activates the Parent PWA, digital APAAR consent, attendance, and fee ledgers.",
      unlocksNext: "Parent PWA & Student Roster",
      route: "/admissions/new",
      navTourId: "nav-dashboard",
      ctaTourId: "cta-submit-admission",
      ctaLabel: "Start Admission",
      count: toNum(row.students_count),
    },
    {
      id: "student-ids-started",
      order: 15,
      stage: "FINANCE_STUDENTS",
      required: true,
      completed: toNum(row.student_ids_started_count) > 0,
      ownerRoles: ["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"],
      title: "Start Student ID / PEN / APAAR Tracking",
      what: "Generate provisional roll numbers or initiate PEN/APAAR tracking for enrolled students.",
      why: "Keeps class registers, admit cards, and UDISE+ SDMS exports aligned.",
      unlocksNext: "Compliance-Ready School Roster",
      route: "/students/id-issuance",
      navTourId: "nav-dashboard",
      ctaTourId: "cta-sync-udise",
      ctaLabel: "Open Student IDs",
      count: toNum(row.student_ids_started_count),
    },

    // Stage 5 — Optional Campus Modules (required only for owning role)
    {
      id: "library-ready",
      order: 16,
      stage: "MODULES",
      required: actorRole === "LIBRARIAN",
      completed: toNum(row.books_count) > 0 && toNum(row.book_copies_count) > 0,
      ownerRoles: ["LIBRARIAN", "SCHOOL_ADMIN", "SUPER_ADMIN"],
      title: "Add First Library Book & Copy",
      what: "Add a catalog book title with at least one barcoded copy.",
      why: "Unlocks book issue/return checkout and automatic fine posting to the Day Book.",
      unlocksNext: "Library Circulation Desk",
      route: "/library",
      navTourId: "nav-library",
      ctaTourId: "cta-add-book",
      ctaLabel: "Add Book",
      count: toNum(row.books_count),
    },
    {
      id: "transport-ready",
      order: 17,
      stage: "MODULES",
      required: actorRole === "TRANSPORT_MANAGER",
      completed:
        toNum(row.vehicles_count) > 0 &&
        toNum(row.routes_count) > 0 &&
        toNum(row.route_stops_count) > 0,
      ownerRoles: ["TRANSPORT_MANAGER", "SCHOOL_ADMIN", "SUPER_ADMIN"],
      title: "Set Up Vehicle, Route & Stops",
      what: "Add a bus/van, route, and at least one pickup stop.",
      why: "Feeds live route manifests directly to the Driver PWA and enables bus passes.",
      unlocksNext: "Driver Trips & Bus Pass Billing",
      route: "/transport",
      navTourId: "nav-transport",
      ctaTourId: "cta-add-vehicle",
      ctaLabel: "Add Vehicle",
      count: toNum(row.vehicles_count),
    },
    {
      id: "exam-ready",
      order: 18,
      stage: "MODULES",
      required: actorRole === "EXAM_COORDINATOR",
      completed: toNum(row.exams_count) > 0,
      ownerRoles: ["EXAM_COORDINATOR", "PRINCIPAL", "SCHOOL_ADMIN", "SUPER_ADMIN"],
      title: "Create First Exam Schedule",
      what: "Define your first term exam or periodic test.",
      why: "Unlocks teacher marks entry, seating allocations, and report card publishing.",
      unlocksNext: "Grading & Report Cards",
      route: "/exams/new",
      navTourId: "nav-exams",
      ctaTourId: "cta-create-exam",
      ctaLabel: "Create Exam",
      count: toNum(row.exams_count),
    },
  ];

  // Overall school essential completeness (Stage 1–4 required milestones only)
  const schoolRequired = milestones.filter((m) => m.stage !== "MODULES" && m.required);
  const completedRequiredCount = schoolRequired.filter((m) => m.completed).length;
  const totalRequiredCount = schoolRequired.length;
  const schoolEssentialComplete =
    totalRequiredCount > 0 && completedRequiredCount === totalRequiredCount;
  const percent =
    totalRequiredCount > 0
      ? Math.round((completedRequiredCount / totalRequiredCount) * 100)
      : 100;

  // Role-specific summary: daily roles (TEACHER, DRIVER) have 0 required setup tasks.
  const roleRequired =
    actorRole === "TEACHER" || actorRole === "DRIVER"
      ? []
      : milestones.filter(
          (m) => m.required && m.ownerRoles.includes(actorRole as SetupRole),
        );

  const roleCompleted = roleRequired.filter((m) => m.completed).length;
  const roleTotal = roleRequired.length;
  const roleNext = roleRequired.find((m) => !m.completed) ?? null;

  return {
    milestones,
    roleSummary: {
      role: actorRole,
      completedCount: roleCompleted,
      totalRequiredCount: roleTotal,
      percent: roleTotal > 0 ? Math.round((roleCompleted / roleTotal) * 100) : 100,
      essentialComplete: roleTotal === 0 || roleCompleted === roleTotal,
      nextStep: roleNext,
    },
    schoolEssentialComplete,
    completedRequiredCount,
    totalRequiredCount,
    percent,
  };
}

export async function getEssentialSetupReadinessForActor(): Promise<EssentialSetupReadinessResult> {
  const actor = await requireAuth();
  if (!actor) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Authentication required." });
  }
  if (!ALLOWED_SETUP_ROLES.has(actor.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Setup readiness is restricted to school staff and administrators.",
    });
  }
  if (!actor.schoolId) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "A school tenant context is required for setup readiness.",
    });
  }

  const schoolId = actor.schoolId;

  const row = await withTenant(schoolId, async (tx) => {
    const result = await tx.execute(sql`
      SELECT
        COALESCE(
          (SELECT (s.udise_code ~ '^\\d{11}$') FROM ${schools} s WHERE s.id = ${schoolId}::uuid LIMIT 1),
          false
        ) AS udise_valid,
        EXISTS (
          SELECT 1 FROM ${academicYears} ay
          WHERE ay.school_id = ${schoolId}::uuid AND ay.is_active = true AND ay.deleted_at IS NULL
        ) AS has_academic_year,
        (
          SELECT COUNT(*)::int FROM ${classes} c
          WHERE c.school_id = ${schoolId}::uuid AND c.is_active = true AND c.deleted_at IS NULL
        ) AS classes_count,
        (
          SELECT COUNT(*)::int FROM ${sections} sec
          WHERE sec.school_id = ${schoolId}::uuid AND sec.is_active = true AND sec.deleted_at IS NULL
        ) AS sections_count,
        (
          SELECT c.id::text FROM ${classes} c
          WHERE c.school_id = ${schoolId}::uuid AND c.is_active = true AND c.deleted_at IS NULL
          ORDER BY c.sort_order ASC NULLS LAST, c.created_at ASC
          LIMIT 1
        ) AS first_class_id,
        COALESCE(
          (SELECT (s.feature_flags ? 'attendancePolicy') FROM ${schools} s WHERE s.id = ${schoolId}::uuid LIMIT 1),
          false
        ) AS has_attendance_policy,
        COALESCE(
          (
            SELECT EXISTS (
              SELECT 1 FROM ${schools} s,
                jsonb_each_text(COALESCE(s.feature_flags->'attendancePolicy'->'byWing', '{}'::jsonb)) AS w(k, v)
              WHERE s.id = ${schoolId}::uuid AND w.v = 'EVERY_PERIOD'
            )
          ),
          false
        ) AS has_every_period_wing,
        COALESCE(
          (SELECT (s.feature_flags ? 'staffGeofence') FROM ${schools} s WHERE s.id = ${schoolId}::uuid LIMIT 1),
          false
        ) AS has_geofence_pref,
        (
          SELECT COUNT(*)::int FROM ${bellSchedule} bs
          WHERE bs.school_id = ${schoolId}::uuid AND bs.is_active = true
        ) AS bell_schedule_count,
        (
          SELECT COUNT(DISTINCT u.id)::int
          FROM ${users} u
          INNER JOIN ${userRoles} ur ON ur.user_id = u.id
          INNER JOIN ${roles} r ON r.id = ur.role_id
          WHERE u.school_id = ${schoolId}::uuid
            AND u.is_active = true
            AND u.deleted_at IS NULL
            AND r.name IN ('PRINCIPAL', 'HR_MANAGER')
        ) AS leadership_count,
        (
          SELECT COUNT(*)::int FROM ${departments} d
          WHERE d.school_id = ${schoolId}::uuid AND d.is_active = true
        ) AS departments_count,
        (
          SELECT COUNT(*)::int FROM ${designations} dg
          WHERE dg.school_id = ${schoolId}::uuid AND dg.is_active = true
        ) AS designations_count,
        EXISTS (
          SELECT 1 FROM ${staff} st
          INNER JOIN ${users} u ON u.id = st.user_id
          INNER JOIN ${userRoles} ur ON ur.user_id = u.id
          INNER JOIN ${roles} r ON r.id = ur.role_id
          WHERE st.school_id = ${schoolId}::uuid AND st.is_active = true AND st.deleted_at IS NULL
            AND u.is_active = true AND u.deleted_at IS NULL AND r.name = 'TEACHER'
        ) AS has_teacher,
        EXISTS (
          SELECT 1 FROM ${staff} st
          INNER JOIN ${users} u ON u.id = st.user_id
          INNER JOIN ${userRoles} ur ON ur.user_id = u.id
          INNER JOIN ${roles} r ON r.id = ur.role_id
          WHERE st.school_id = ${schoolId}::uuid AND st.is_active = true AND st.deleted_at IS NULL
            AND u.is_active = true AND u.deleted_at IS NULL AND r.name = 'ACCOUNTANT'
        ) AS has_accountant,
        EXISTS (
          SELECT 1 FROM ${staff} st
          INNER JOIN ${users} u ON u.id = st.user_id
          INNER JOIN ${userRoles} ur ON ur.user_id = u.id
          INNER JOIN ${roles} r ON r.id = ur.role_id
          WHERE st.school_id = ${schoolId}::uuid AND st.is_active = true AND st.deleted_at IS NULL
            AND u.is_active = true AND u.deleted_at IS NULL AND r.name = 'LIBRARIAN'
        ) AS has_librarian,
        EXISTS (
          SELECT 1 FROM ${staff} st
          INNER JOIN ${users} u ON u.id = st.user_id
          INNER JOIN ${userRoles} ur ON ur.user_id = u.id
          INNER JOIN ${roles} r ON r.id = ur.role_id
          WHERE st.school_id = ${schoolId}::uuid AND st.is_active = true AND st.deleted_at IS NULL
            AND u.is_active = true AND u.deleted_at IS NULL AND r.name = 'TRANSPORT_MANAGER'
        ) AS has_transport_manager,
        EXISTS (
          SELECT 1 FROM ${staff} st
          INNER JOIN ${users} u ON u.id = st.user_id
          INNER JOIN ${userRoles} ur ON ur.user_id = u.id
          INNER JOIN ${roles} r ON r.id = ur.role_id
          WHERE st.school_id = ${schoolId}::uuid AND st.is_active = true AND st.deleted_at IS NULL
            AND u.is_active = true AND u.deleted_at IS NULL AND r.name = 'DRIVER'
        ) AS has_driver,
        EXISTS (
          SELECT 1 FROM ${staff} st
          INNER JOIN ${users} u ON u.id = st.user_id
          INNER JOIN ${userRoles} ur ON ur.user_id = u.id
          INNER JOIN ${roles} r ON r.id = ur.role_id
          WHERE st.school_id = ${schoolId}::uuid AND st.is_active = true AND st.deleted_at IS NULL
            AND u.is_active = true AND u.deleted_at IS NULL AND r.name = 'EXAM_COORDINATOR'
        ) AS has_exam_coordinator,
        (
          (
            SELECT COUNT(*)::int FROM ${sections} sec
            WHERE sec.school_id = ${schoolId}::uuid AND sec.is_active = true AND sec.deleted_at IS NULL
              AND sec.class_teacher_id IS NOT NULL
          ) + (
            SELECT COUNT(*)::int FROM ${classTeacherAssignments} cta
            WHERE cta.school_id = ${schoolId}::uuid AND cta.is_active = true
          )
        ) AS class_teacher_assigned_count,
        (
          SELECT COUNT(*)::int FROM ${sectionSubjectTeachers} sst
          WHERE sst.school_id = ${schoolId}::uuid AND sst.is_active = true
        ) AS subject_teacher_assigned_count,
        (
          SELECT COUNT(*)::int FROM ${timetablePeriods} tp
          WHERE tp.school_id = ${schoolId}::uuid AND tp.is_active = true
        ) AS timetable_count,
        (
          SELECT COUNT(*)::int FROM ${feeHeads} fh
          WHERE fh.school_id = ${schoolId}::uuid AND fh.is_active = true AND fh.deleted_at IS NULL
        ) AS fee_heads_count,
        (
          SELECT COUNT(*)::int FROM ${feeStructures} fs
          WHERE fs.school_id = ${schoolId}::uuid AND fs.is_active = true AND fs.deleted_at IS NULL
        ) AS fee_structures_count,
        (
          SELECT COUNT(*)::int FROM ${bankAccounts} ba
          WHERE ba.school_id = ${schoolId}::uuid AND ba.is_active = true AND ba.deleted_at IS NULL
        ) AS bank_accounts_count,
        (
          SELECT COUNT(*)::int FROM ${students} stu
          WHERE stu.school_id = ${schoolId}::uuid AND stu.is_active = true AND stu.deleted_at IS NULL
        ) AS students_count,
        (
          SELECT COUNT(*)::int FROM ${studentFamilyMembers} sfm
          WHERE sfm.school_id = ${schoolId}::uuid AND sfm.deleted_at IS NULL
        ) AS parents_count,
        (
          SELECT COUNT(*)::int FROM ${students} stu
          WHERE stu.school_id = ${schoolId}::uuid AND stu.is_active = true AND stu.deleted_at IS NULL
            AND (stu.pen_number IS NOT NULL OR stu.apaar_id IS NOT NULL OR stu.roll_number IS NOT NULL)
        ) AS student_ids_started_count,
        (
          SELECT COUNT(*)::int FROM ${books} bk
          WHERE bk.school_id = ${schoolId}::uuid AND bk.is_active = true AND bk.deleted_at IS NULL
        ) AS books_count,
        (
          SELECT COUNT(*)::int FROM ${bookCopies} bc
          WHERE bc.school_id = ${schoolId}::uuid AND bc.deleted_at IS NULL
        ) AS book_copies_count,
        (
          SELECT COUNT(*)::int FROM ${vehicles} v
          WHERE v.school_id = ${schoolId}::uuid AND v.is_active = true AND v.deleted_at IS NULL
        ) AS vehicles_count,
        (
          SELECT COUNT(*)::int FROM ${routes} rt
          WHERE rt.school_id = ${schoolId}::uuid AND rt.is_active = true AND rt.deleted_at IS NULL
        ) AS routes_count,
        (
          SELECT COUNT(*)::int FROM ${routeStops} rs
          WHERE rs.school_id = ${schoolId}::uuid AND rs.is_active = true
        ) AS route_stops_count,
        (
          (
            SELECT COUNT(*)::int FROM ${exams} ex
            WHERE ex.school_id = ${schoolId}::uuid AND ex.deleted_at IS NULL
          ) + (
            SELECT COUNT(*)::int FROM ${examSchedules} es
            WHERE es.school_id = ${schoolId}::uuid AND es.is_active = true
          )
        ) AS exams_count
    `);

    const raw = (result as unknown as { rows?: RawReadinessRow[] }).rows?.[0];
    if (!raw) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to read setup readiness snapshot.",
      });
    }
    return raw;
  });

  const built = buildSetupMilestones(row, actor.role);

  return {
    schoolId,
    firstClassId: row.first_class_id || null,
    staffBreakdown: {
      hasTeacher: toBool(row.has_teacher),
      hasAccountant: toBool(row.has_accountant),
      hasLibrarian: toBool(row.has_librarian),
      hasTransportManager: toBool(row.has_transport_manager),
      hasDriver: toBool(row.has_driver),
      hasExamCoordinator: toBool(row.has_exam_coordinator),
    },
    ...built,
  };
}
