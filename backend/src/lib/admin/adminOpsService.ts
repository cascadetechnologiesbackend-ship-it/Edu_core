import {
  and,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { withPlatformContext, withTenant } from "@schoolmitra/database/tenant";
import { db } from "@schoolmitra/database";
import {
  academicCalendarEvents,
  academicYears,
  assignments,
  auditLogs,
  bookIssues,
  books,
  classes,
  consentPurposes,
  consentRecords,
  dataBreachLog,
  dpdpGrievances,
  feeInvoices,
  feePayments,
  leaveRequests,
  lessonPlans,
  noticeAcknowledgments,
  notices,
  piiAuditTrails,
  privacyNotices,
  pushNotificationLogs,
  rightsRequests,
  routes,
  schools,
  sections,
  smsLogs,
  staff,
  studentAttendance,
  studentBusPasses,
  students,
  subjects,
  timetableSubstitutions,
  users,
  vehicles,
  vendorRegister,
} from "@schoolmitra/database/schema";
import { getCachedSession, requireAuth, requireSchool } from "../serverAuth";
import { decryptData } from "../encryption";
import { assertRouteAccess } from "../routeGuards";
import {
  getDayOneReadiness,
  emitDayOneJourneyFinishedIfReady,
} from "../dayOneReadiness";
import { getNorthStarMetricsSummary } from "../northStarTelemetry";
import { isWebPushConfigured } from "../webPushDispatcher";
import { isSmsConfigured } from "../sms";
import { isEmailConfigured } from "../email";
import { getOrComputeDashboardSummary } from "../dashboardCache";
import { calculateSchoolProfileCompleteness } from "../profileCompleteness";
import {
  calculateAcknowledgmentPercentage,
  evaluateBulkReminderBatch,
  type BulkReminderResult,
  type NoticeAcknowledgmentReport,
  type NoticeParentRecipient,
} from "../noticeAcknowledgmentEngine";
import { scanContentForPII } from "../pii/scanEnforcement";
import { redactPII } from "../pii/dpdpNer";
import { getClientRequestContext } from "../requestContext";
import { triggerBreachEmergencyAlert } from "../dpdpEscalation";
import { executeRetentionPolicy } from "../../workers/retention";

export interface SearchResultItem {
  id: string;
  title: string;
  subtitle?: string;
  category: "Jump to" | "Actions";
  href: string;
  badge?: string;
}

export async function searchEverythingForActor(query: string = ""): Promise<SearchResultItem[]> {
  try {
    const ctx = await requireAuth();
    const school = await requireSchool(ctx);
    const trimmed = query.trim().toLowerCase();
    const results: SearchResultItem[] = [];

    const isAdmin = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(ctx.role);

    const baseActions: SearchResultItem[] = [
      {
        id: "action-students",
        title: "Open Student Directory",
        subtitle: "Search, filter, and inspect enrolled students",
        category: "Actions",
        href: "/students",
        badge: "Students",
      },
      {
        id: "action-academics",
        title: "Academics Hub",
        subtitle: "Classrooms, sections, and curriculum progress",
        category: "Actions",
        href: "/academics",
        badge: "AMS",
      },
    ];

    if (isAdmin) {
      baseActions.unshift(
        {
          id: "action-create-class",
          title: "Create Class",
          subtitle: "Launch class & section setup wizard",
          category: "Actions",
          href: "/academics?create=true",
          badge: "Setup",
        },
        {
          id: "action-subjects",
          title: "Manage Subjects Catalog",
          subtitle: "View and edit catalog subjects",
          category: "Actions",
          href: "/academics/subjects",
          badge: "Curriculum",
        },
        {
          id: "action-mapping",
          title: "Map Subjects Matrix",
          subtitle: "Attach subjects and assign teachers across classes",
          category: "Actions",
          href: "/academics/mapping",
          badge: "Matrix",
        },
        {
          id: "action-hr",
          title: "Staff & HR Dashboard",
          subtitle: "Manage teaching and non-teaching staff onboarding",
          category: "Actions",
          href: "/hr",
          badge: "Staff",
        },
      );
    }

    const matchingActions = trimmed
      ? baseActions.filter(
          (a) =>
            a.title.toLowerCase().includes(trimmed) ||
            (a.subtitle && a.subtitle.toLowerCase().includes(trimmed)),
        )
      : baseActions;

    results.push(...matchingActions);

    if (trimmed.length > 0) {
      await withTenant(school.id, async (tx) => {
        const classRows = await tx.query.classes.findMany({
          where: and(
            eq(classes.schoolId, school.id),
            or(
              ilike(classes.displayName, `%${trimmed}%`),
              ilike(classes.gradeLevel, `%${trimmed}%`),
            ),
          ),
          limit: 5,
          columns: { id: true, displayName: true, gradeLevel: true },
        });

        for (const cls of classRows) {
          results.push({
            id: `class-${cls.id}`,
            title: cls.displayName,
            subtitle: `Grade ${cls.gradeLevel} • Open Class Hub`,
            category: "Jump to",
            href: `/academics/classes/${cls.id}`,
            badge: "Class",
          });
        }

        const subjectRows = await tx.query.subjects.findMany({
          where: and(
            eq(subjects.schoolId, school.id),
            or(ilike(subjects.name, `%${trimmed}%`), ilike(subjects.code, `%${trimmed}%`)),
          ),
          limit: 5,
          columns: { id: true, name: true, code: true, subjectType: true },
        });

        for (const sub of subjectRows) {
          results.push({
            id: `subject-${sub.id}`,
            title: sub.name,
            subtitle: `Code: ${sub.code} • ${sub.subjectType}`,
            category: "Jump to",
            href: "/academics/subjects",
            badge: "Subject",
          });
        }

        const studentRows = await tx.query.students.findMany({
          where: and(
            eq(students.schoolId, school.id),
            or(
              ilike(students.admissionNumber, `%${trimmed}%`),
              ilike(students.rollNumber, `%${trimmed}%`),
            ),
          ),
          limit: 5,
          columns: {
            id: true,
            admissionNumber: true,
            rollNumber: true,
            firstNameEncrypted: true,
            lastNameEncrypted: true,
          },
        });

        for (const s of studentRows) {
          let fullName = "Student";
          try {
            const fn = s.firstNameEncrypted ? decryptData(s.firstNameEncrypted) : "";
            const ln = s.lastNameEncrypted ? decryptData(s.lastNameEncrypted) : "";
            fullName = `${fn} ${ln}`.trim() || `Adm #${s.admissionNumber}`;
          } catch {
            fullName = `Adm #${s.admissionNumber}`;
          }

          results.push({
            id: `student-${s.id}`,
            title: fullName,
            subtitle: `Adm: ${s.admissionNumber}${s.rollNumber ? ` • Roll: ${s.rollNumber}` : ""}`,
            category: "Jump to",
            href: `/students/${s.id}`,
            badge: "Student 360",
          });
        }

        const staffRows = await tx.query.staff.findMany({
          where: eq(staff.schoolId, school.id),
          limit: 40,
          columns: {
            id: true,
            employeeCode: true,
            firstNameEncrypted: true,
            lastNameEncrypted: true,
            isActive: true,
          },
          with: {
            designation: { columns: { name: true } },
          },
        });

        let staffMatches = 0;
        for (const st of staffRows) {
          if (staffMatches >= 6) break;
          let fullName = st.employeeCode;
          try {
            const fn = st.firstNameEncrypted ? decryptData(st.firstNameEncrypted) : "";
            const ln = st.lastNameEncrypted ? decryptData(st.lastNameEncrypted) : "";
            fullName = `${fn} ${ln}`.trim() || st.employeeCode;
          } catch {
            fullName = st.employeeCode;
          }

          const codeMatch = st.employeeCode.toLowerCase().includes(trimmed);
          const nameMatch = fullName.toLowerCase().includes(trimmed);
          if (!codeMatch && !nameMatch) continue;

          staffMatches++;
          results.push({
            id: `staff-${st.id}`,
            title: fullName,
            subtitle: `${st.employeeCode}${st.designation?.name ? ` • ${st.designation.name}` : ""}${!st.isActive ? " • Inactive" : ""}`,
            category: "Jump to",
            href: `/hr/staff/${st.id}`,
            badge: st.employeeCode,
          });
        }
      });
    }

    return results;
  } catch (error) {
    console.error("searchEverythingForActor error:", error);
    return [];
  }
}

export async function getDayOnePageDataForActor(requestedSchoolId?: string) {
  const ctx = await requireAuth();
  const access = assertRouteAccess(
    ctx.role,
    "/admin/day-one",
    ctx.schoolId
      ? { id: ctx.userId, email: ctx.email, schoolId: ctx.schoolId }
      : { id: ctx.userId, email: ctx.email },
  );

  if (!access.allowed) {
    return {
      allowed: false as const,
      redirectUrl: access.redirectUrl || "/dashboard",
    };
  }

  let schoolId = ctx.schoolId || "";
  if (requestedSchoolId && ctx.role === "SUPER_ADMIN") {
    schoolId = requestedSchoolId;
  } else if (!schoolId && ctx.role === "SUPER_ADMIN") {
    const activeSchool = await withPlatformContext(async (tx) => {
      return await tx.query.schools.findFirst({
        where: eq(schools.isActive, true),
        columns: { id: true },
      });
    });
    schoolId = activeSchool?.id || "";
  }

  if (!schoolId) {
    return {
      allowed: false as const,
      redirectUrl: "/dashboard",
    };
  }

  const readiness = await getDayOneReadiness(schoolId);
  const northStarSummary = await getNorthStarMetricsSummary(schoolId).catch(() => null);

  if (readiness.isReadyForDayOne) {
    await emitDayOneJourneyFinishedIfReady({
      schoolId,
      userId: ctx.userId,
      ...(ctx.role ? { role: ctx.role } : {}),
      report: readiness,
    }).catch(() => null);
  }

  return {
    allowed: true as const,
    schoolId,
    readiness,
    onboardingDays: northStarSummary?.onboardingDays ?? null,
  };
}

export async function getNotificationDeliveryHealthForActor() {
  const ctx = await requireAuth();
  const role = ctx.role;
  const access = assertRouteAccess(role, "/admin", { id: ctx.userId, email: ctx.email });
  if (!access.allowed && role !== "SCHOOL_ADMIN" && role !== "SUPER_ADMIN" && role !== "PRINCIPAL") {
    return {
      allowed: false as const,
      redirectUrl: access.redirectUrl || "/login",
    };
  }

  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return {
      allowed: false as const,
      redirectUrl: "/login",
    };
  }

  const now = new Date();
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  sevenDaysAgo.setHours(0, 0, 0, 0);

  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);

  const data = await withTenant(schoolId, async (tx) => {
    const schoolRow = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { name: true, udiseCode: true },
    });

    const pushRows = await tx.query.pushNotificationLogs.findMany({
      where: and(
        eq(pushNotificationLogs.schoolId, schoolId),
        gte(pushNotificationLogs.createdAt, sevenDaysAgo),
      ),
      orderBy: [desc(pushNotificationLogs.createdAt)],
      limit: 100,
    });

    let pushDelivered = 0;
    let pushFailed = 0;
    let pushDeferred = 0;
    let pushSkipped = 0;

    for (const r of pushRows) {
      if (r.status === "DELIVERED") pushDelivered++;
      else if (r.status === "FAILED") pushFailed++;
      else if (r.status === "DEFERRED_QUIET_HOURS" || r.status === "QUEUED_QUIET_HOURS")
        pushDeferred++;
      else if (r.status === "SKIPPED_UNCONFIGURED" || r.status === "SKIPPED_NO_SUBSCRIPTION")
        pushSkipped++;
    }

    const smsRows = await tx.query.smsLogs.findMany({
      where: and(
        eq(smsLogs.schoolId, schoolId),
        gte(smsLogs.createdAt, sevenDaysAgo),
      ),
      orderBy: [desc(smsLogs.createdAt)],
      limit: 100,
    });

    let smsSent = 0;
    let smsFailed = 0;
    let smsQueued = 0;
    let smsTodaySent = 0;

    for (const s of smsRows) {
      if (s.status === "SENT") {
        smsSent++;
        if (s.createdAt >= startOfToday) {
          smsTodaySent++;
        }
      } else if (s.status === "FAILED") {
        smsFailed++;
      } else if (s.status === "QUEUED") {
        smsQueued++;
      }
    }

    return {
      schoolInfo: schoolRow ?? null,
      pushStats: {
        total: pushRows.length,
        delivered: pushDelivered,
        failed: pushFailed,
        deferred: pushDeferred,
        skipped: pushSkipped,
      },
      smsStats: {
        total: smsRows.length,
        sent: smsSent,
        failed: smsFailed,
        queued: smsQueued,
        todaySent: smsTodaySent,
        dailyCap: 500,
        remainingCap: Math.max(0, 500 - smsTodaySent),
      },
      recentLogs: {
        push: pushRows.slice(0, 5),
        sms: smsRows.slice(0, 5),
      },
    };
  });

  return {
    allowed: true as const,
    ...data,
    webPushOk: isWebPushConfigured(),
    smsOk: isSmsConfigured(),
    emailOk: isEmailConfigured(),
  };
}

export async function getDashboardNorthStarForActor() {
  const ctx = await requireAuth();
  if (!ctx.schoolId) return { onboardingDays: null };
  const northStarSummary = await getNorthStarMetricsSummary(ctx.schoolId).catch(() => null);
  return { onboardingDays: northStarSummary?.onboardingDays ?? null };
}

export async function getDashboardOperationalPulseForActor() {
  const ctx = await requireAuth();
  const schoolId = ctx.schoolId || "";
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate(),
  ).padStart(2, "0")}`;
  const pulseStartOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const pulseEndOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  let unmarkedSectionsCount = 0;
  let unmarkedSectionNames: string[] = [];
  let teachersOnLeaveTodayCount = 0;
  let pendingSubstitutionsCount = 0;
  let activeCalendarEventsToday: { id: string; title: string; eventType: string | null }[] = [];

  if (schoolId) {
    try {
      await withTenant(schoolId, async (tx) => {
        const [
          allActiveSections,
          markedAttendanceToday,
          approvedLeavesToday,
          subsToday,
          eventsToday,
        ] = await Promise.all([
          tx.query.sections.findMany({
            where: and(eq(sections.schoolId, schoolId), isNull(sections.deletedAt)),
            columns: { id: true, name: true },
            with: { class: { columns: { displayName: true } } },
          }),
          tx
            .select({ sectionId: studentAttendance.sectionId })
            .from(studentAttendance)
            .where(
              and(
                eq(studentAttendance.schoolId, schoolId),
                gte(studentAttendance.attendanceDate, pulseStartOfDay),
                lte(studentAttendance.attendanceDate, pulseEndOfDay),
              ),
            )
            .groupBy(studentAttendance.sectionId),
          tx.query.leaveRequests.findMany({
            where: and(
              eq(leaveRequests.schoolId, schoolId),
              eq(leaveRequests.status, "HR_APPROVED"),
              lte(leaveRequests.startDate, pulseEndOfDay),
              gte(leaveRequests.endDate, pulseStartOfDay),
            ),
            columns: { id: true, staffId: true },
          }),
          tx.query.timetableSubstitutions.findMany({
            where: and(
              eq(timetableSubstitutions.schoolId, schoolId),
              eq(timetableSubstitutions.date, todayIso),
            ),
            columns: { id: true, status: true, substituteTeacherId: true },
          }),
          tx.query.academicCalendarEvents.findMany({
            where: and(
              eq(academicCalendarEvents.schoolId, schoolId),
              isNull(academicCalendarEvents.deletedAt),
              lte(academicCalendarEvents.startDate, todayIso),
              gte(academicCalendarEvents.endDate, todayIso),
            ),
            columns: { id: true, title: true, eventType: true },
            limit: 5,
          }),
        ]);

        const markedSet = new Set(markedAttendanceToday.map((r) => r.sectionId));
        const unmarked = (allActiveSections as Array<{ id: string; name: string; class?: { displayName?: string } }>).filter(
          (s) => !markedSet.has(s.id),
        );
        unmarkedSectionsCount = unmarked.length;
        unmarkedSectionNames = unmarked
          .slice(0, 5)
          .map((s) => `${s.class?.displayName ?? "Class"} ${s.name}`.trim());

        teachersOnLeaveTodayCount = new Set(
          approvedLeavesToday.map((l) => l.staffId).filter(Boolean),
        ).size;

        pendingSubstitutionsCount = subsToday.filter(
          (s) => !s.substituteTeacherId || s.status === "PENDING",
        ).length;

        activeCalendarEventsToday = eventsToday;
      });
    } catch {
      // Non-fatal fallback
    }
  }

  return {
    todayIso,
    unmarkedSectionsCount,
    unmarkedSectionNames,
    teachersOnLeaveTodayCount,
    pendingSubstitutionsCount,
    activeCalendarEventsToday,
  };
}

export interface AdminDashboardSummary {
  activeYearLabel: string;
  totalStudents: number;
  attendancePercent: string;
  attendanceSubtext: string;
  feeCollectedTodayStr: string;
  feeCollectedSubtext: string;
  outstandingDuesStr: string;
  outstandingSubtext: string;
  newAdmissionsToday: number;
  attendanceTrend30d: Array<{
    date: string;
    present: number;
    total: number;
    rate: number;
  }>;
  pendingTasks: Array<{
    label: string;
    href: string;
    urgency: "warning" | "danger" | "info";
  }>;
  examLifecycle?: {
    pendingMarksLocks: number;
    activeAdmitCardExams: number;
    releasedResultExams: number;
    ongoingExams: number;
  };
}

export async function getDashboardPageDataForActor() {
  const ctx = await requireAuth();
  const session = await getCachedSession();
  const role = ctx.role;
  const access = assertRouteAccess(role, "/dashboard", { id: ctx.userId, email: ctx.email });
  if (!access.allowed) {
    return {
      allowed: false as const,
      redirectUrl: access.redirectUrl || "/login",
    };
  }

  const schoolId = ctx.schoolId || "";
  const userName = session?.user?.name || "Admin";

  if (role === "TEACHER") {
    if (!schoolId) {
      return {
        allowed: true as const,
        roleBranch: "TEACHER" as const,
        userName,
        assignedClassroomsCount: 0,
        assignedSectionNames: "",
        totalStudentsUnderCare: 0,
        markedTodayCount: 0,
        attendancePct: "0%",
        activePublishedAssignments: 0,
        activeLessonPlansCount: 0,
      };
    }

    const data = await withTenant(schoolId, async (tx) => {
      const activeTeacherSections = ctx.userId
        ? await tx.query.sections.findMany({
            where: eq(sections.classTeacherId, ctx.userId),
          })
        : [];
      const sectionIds = activeTeacherSections.map((s) => s.id);
      const todayStr = new Date().toISOString().slice(0, 10);
      const [studentCountRow, markedCountRow, pendingAssignmentsRow, pendingLessonsRow] =
        sectionIds.length > 0
          ? await Promise.all([
              tx
                .select({ count: sql<number>`count(*)::int` })
                .from(students)
                .where(
                  and(
                    eq(students.schoolId, schoolId),
                    inArray(students.currentSectionId, sectionIds),
                    eq(students.isActive, true),
                  ),
                ),
              tx
                .select({ count: sql<number>`count(distinct ${studentAttendance.studentId})::int` })
                .from(studentAttendance)
                .where(
                  and(
                    eq(studentAttendance.schoolId, schoolId),
                    inArray(studentAttendance.sectionId, sectionIds),
                    gte(studentAttendance.attendanceDate, new Date(todayStr)),
                  ),
                ),
              tx
                .select({ count: sql<number>`count(*)::int` })
                .from(assignments)
                .where(
                  and(
                    eq(assignments.schoolId, schoolId),
                    eq(assignments.createdByTeacherId, ctx.userId),
                    eq(assignments.status, "PUBLISHED"),
                    isNull(assignments.deletedAt),
                  ),
                ),
              tx
                .select({ count: sql<number>`count(*)::int` })
                .from(lessonPlans)
                .where(
                  and(
                    eq(lessonPlans.schoolId, schoolId),
                    eq(lessonPlans.teacherId, ctx.userId),
                    inArray(lessonPlans.status, ["PLANNED", "IN_PROGRESS"]),
                    isNull(lessonPlans.deletedAt),
                  ),
                ),
            ])
          : [[{ count: 0 }], [{ count: 0 }], [{ count: 0 }], [{ count: 0 }]];

      const totalStudentsUnderCare = studentCountRow[0]?.count ?? 0;
      const markedTodayCount = markedCountRow[0]?.count ?? 0;
      const attendancePct =
        totalStudentsUnderCare > 0
          ? `${Math.round((markedTodayCount / totalStudentsUnderCare) * 100)}%`
          : "0%";

      return {
        assignedClassroomsCount: activeTeacherSections.length,
        assignedSectionNames: activeTeacherSections.map((s) => s.name).join(", "),
        totalStudentsUnderCare,
        markedTodayCount,
        attendancePct,
        activePublishedAssignments: pendingAssignmentsRow[0]?.count ?? 0,
        activeLessonPlansCount: pendingLessonsRow[0]?.count ?? 0,
      };
    });

    return {
      allowed: true as const,
      roleBranch: "TEACHER" as const,
      userName,
      ...data,
    };
  }

  if (role === "LIBRARIAN") {
    const data = schoolId
      ? await withTenant(schoolId, async (tx) => {
          const booksCount = await tx
            .select({ count: sql<number>`count(*)` })
            .from(books)
            .where(eq(books.schoolId, schoolId));
          const activeIssues = await tx
            .select({ count: sql<number>`count(*)` })
            .from(bookIssues)
            .where(and(eq(bookIssues.schoolId, schoolId), eq(bookIssues.status, "ISSUED")));
          const overdueIssues = await tx
            .select({ count: sql<number>`count(*)` })
            .from(bookIssues)
            .where(
              and(
                eq(bookIssues.schoolId, schoolId),
                isNull(bookIssues.returnedAt),
                ne(bookIssues.status, "RETURNED"),
                ne(bookIssues.status, "LOST"),
                or(eq(bookIssues.status, "OVERDUE"), lt(bookIssues.dueDate, new Date())),
              ),
            );
          return {
            booksCount: Number(booksCount[0]?.count || 0),
            issuedCount: Number(activeIssues[0]?.count || 0),
            overdueCount: Number(overdueIssues[0]?.count || 0),
          };
        })
      : { booksCount: 0, issuedCount: 0, overdueCount: 0 };

    return {
      allowed: true as const,
      roleBranch: "LIBRARIAN" as const,
      userName,
      ...data,
    };
  }

  if (role === "TRANSPORT_MANAGER") {
    const data = schoolId
      ? await withTenant(schoolId, async (tx) => {
          const vehiclesCount = await tx
            .select({ count: sql<number>`count(*)` })
            .from(vehicles)
            .where(eq(vehicles.schoolId, schoolId));
          const routesCount = await tx
            .select({ count: sql<number>`count(*)` })
            .from(routes)
            .where(eq(routes.schoolId, schoolId));
          const activePasses = await tx
            .select({ count: sql<number>`count(*)` })
            .from(studentBusPasses)
            .where(and(eq(studentBusPasses.schoolId, schoolId), eq(studentBusPasses.isActive, true)));
          return {
            vehiclesCount: Number(vehiclesCount[0]?.count || 0),
            routesCount: Number(routesCount[0]?.count || 0),
            activePassesCount: Number(activePasses[0]?.count || 0),
          };
        })
      : { vehiclesCount: 0, routesCount: 0, activePassesCount: 0 };

    return {
      allowed: true as const,
      roleBranch: "TRANSPORT_MANAGER" as const,
      userName,
      ...data,
    };
  }

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  let school: Record<string, any> | null = null;
  if (ctx.schoolId) {
    try {
      school = await requireSchool(ctx);
    } catch {
      school = await withTenant(ctx.schoolId, async (tx) => {
        return (await tx.query.schools.findFirst({
          where: eq(schools.id, ctx.schoolId!),
        })) ?? null;
      }).catch(() => null);
    }
  }

  let summary: AdminDashboardSummary;
  if (!schoolId) {
    summary = {
      activeYearLabel: "2026-27",
      totalStudents: 0,
      attendancePercent: "Not Marked",
      attendanceSubtext: "No attendance recorded today",
      feeCollectedTodayStr: "₹0",
      feeCollectedSubtext: "0 transactions today",
      outstandingDuesStr: "₹0",
      outstandingSubtext: "No outstanding dues",
      newAdmissionsToday: 0,
      attendanceTrend30d: [],
      pendingTasks: [],
      examLifecycle: {
        pendingMarksLocks: 0,
        activeAdmitCardExams: 0,
        releasedResultExams: 0,
        ongoingExams: 0,
      },
    };
  } else {
    summary = await getOrComputeDashboardSummary<AdminDashboardSummary>(schoolId, async () => {
      const thirtyDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);

      return await withTenant(schoolId, async (tx) => {
        const [
          activeYear,
          consolidatedCountsRaw,
          todayAttendance,
          todayFeePayments,
          outstandingInvoices,
          trendRowsRaw,
        ] = await Promise.all([
          tx.query.academicYears.findFirst({
            where: and(eq(academicYears.schoolId, schoolId), eq(academicYears.isActive, true)),
          }),
          tx.execute(sql`
            SELECT 
              (SELECT count(*) FROM students WHERE school_id = ${schoolId})::int as total_students,
              (SELECT count(*) FROM admission_applications WHERE school_id = ${schoolId} AND status IN ('APPLIED', 'SCREENING'))::int as pending_admissions,
              (SELECT count(*) FROM students WHERE school_id = ${schoolId} AND created_at >= ${startOfDay} AND created_at <= ${endOfDay})::int as new_admissions_today,
              (SELECT count(*) FROM leave_requests WHERE school_id = ${schoolId} AND status = 'PENDING')::int as pending_leaves,
              (SELECT count(*) FROM rights_requests WHERE school_id = ${schoolId} AND status IN ('SUBMITTED', 'ACKNOWLEDGED', 'IN_PROGRESS'))::int as pending_rights,
              (SELECT count(*) FROM exam_marks_locks WHERE school_id = ${schoolId} AND status = 'SUBMITTED')::int as pending_marks_locks,
              (SELECT count(DISTINCT exam_id) FROM exam_admit_card_settings WHERE school_id = ${schoolId} AND is_released = true)::int as active_admit_card_exams,
              (SELECT count(*) FROM result_settings WHERE school_id = ${schoolId} AND release_at <= NOW())::int as released_result_exams,
              (SELECT count(*) FROM exams WHERE school_id = ${schoolId} AND deleted_at IS NULL AND start_date <= NOW() AND end_date >= NOW())::int as ongoing_exams
          `),
          tx
            .select({
              status: studentAttendance.status,
              count: sql<number>`count(*)`,
            })
            .from(studentAttendance)
            .where(
              and(
                eq(studentAttendance.schoolId, schoolId),
                sql`${studentAttendance.attendanceDate} >= ${startOfDay} AND ${studentAttendance.attendanceDate} <= ${endOfDay}`,
                or(isNull(studentAttendance.source), ne(studentAttendance.source, "EXAM")),
              ),
            )
            .groupBy(studentAttendance.status),
          tx
            .select({
              totalAmount: sql<string>`COALESCE(SUM(${feePayments.amountPaid}), 0)`,
              txCount: sql<number>`count(*)`,
            })
            .from(feePayments)
            .where(
              and(
                eq(feePayments.schoolId, schoolId),
                sql`${feePayments.paymentDate} >= ${startOfDay} AND ${feePayments.paymentDate} <= ${endOfDay}`,
              ),
            ),
          tx
            .select({
              totalBalance: sql<string>`COALESCE(SUM(${feeInvoices.balanceAmount}), 0)`,
              overdueCount: sql<number>`count(CASE WHEN ${feeInvoices.status} = 'OVERDUE' THEN 1 END)`,
            })
            .from(feeInvoices)
            .where(
              and(
                eq(feeInvoices.schoolId, schoolId),
                inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
              ),
            ),
          tx
            .select({
              day: sql<string>`TO_CHAR(${studentAttendance.attendanceDate}::date, 'YYYY-MM-DD')`,
              total: sql<number>`count(*)::int`,
              present: sql<number>`count(CASE WHEN ${studentAttendance.status} IN ('PRESENT', 'LATE', 'HALF_DAY') THEN 1 END)::int`,
            })
            .from(studentAttendance)
            .where(
              and(
                eq(studentAttendance.schoolId, schoolId),
                gte(studentAttendance.attendanceDate, thirtyDaysAgo),
                ne(studentAttendance.status, "HOLIDAY"),
                or(isNull(studentAttendance.source), ne(studentAttendance.source, "EXAM")),
              ),
            )
            .groupBy(sql`${studentAttendance.attendanceDate}::date`)
            .orderBy(sql`${studentAttendance.attendanceDate}::date`),
        ]);

        const countsRow =
          ((consolidatedCountsRaw as any)?.rows && (consolidatedCountsRaw as any).rows[0]) ||
          (consolidatedCountsRaw as any)[0] ||
          {};
        const totalStudents = Number(countsRow.total_students || 0);
        const pendingAdmissionsCount = Number(countsRow.pending_admissions || 0);
        const newAdmissionsToday = Number(countsRow.new_admissions_today || 0);
        const pendingLeavesCount = Number(countsRow.pending_leaves || 0);
        const pendingRightsCount = Number(countsRow.pending_rights || 0);
        const pendingMarksLocksCount = Number(countsRow.pending_marks_locks || 0);
        const activeAdmitCardExamsCount = Number(countsRow.active_admit_card_exams || 0);
        const releasedResultExamsCount = Number(countsRow.released_result_exams || 0);
        const ongoingExamsCount = Number(countsRow.ongoing_exams || 0);

        let totalMarkedToday = 0;
        let presentToday = 0;
        for (const row of todayAttendance) {
          const c = Number(row.count) || 0;
          totalMarkedToday += c;
          if (row.status === "PRESENT" || row.status === "LATE" || row.status === "HALF_DAY") {
            presentToday += c;
          }
        }

        const attendancePercent =
          totalMarkedToday > 0 ? `${Math.round((presentToday / totalMarkedToday) * 100)}%` : "Not Marked";
        const attendanceSubtext =
          totalMarkedToday > 0
            ? `${presentToday} of ${totalMarkedToday} marked present`
            : "No attendance recorded today";

        const feeCollectedTodayNum = Number(todayFeePayments[0]?.totalAmount || 0);
        const feeTxCount = Number(todayFeePayments[0]?.txCount || 0);
        const feeCollectedTodayStr = `₹${feeCollectedTodayNum.toLocaleString("en-IN")}`;
        const feeCollectedSubtext =
          feeTxCount > 0
            ? `${feeTxCount} transaction${feeTxCount === 1 ? "" : "s"} today`
            : "0 transactions today";

        const outstandingDuesNum = Number(outstandingInvoices[0]?.totalBalance || 0);
        const overdueCount = Number(outstandingInvoices[0]?.overdueCount || 0);
        const outstandingDuesStr = `₹${outstandingDuesNum.toLocaleString("en-IN")}`;
        const outstandingSubtext =
          overdueCount > 0
            ? `${overdueCount} overdue invoice${overdueCount === 1 ? "" : "s"}`
            : outstandingDuesNum > 0
              ? "Pending balance"
              : "No outstanding dues";

        const pendingTasksList: Array<{
          label: string;
          href: string;
          urgency: "warning" | "danger" | "info";
        }> = [];

        if (newAdmissionsToday > 0) {
          pendingTasksList.push({
            label: `${newAdmissionsToday} new student admission${newAdmissionsToday === 1 ? "" : "s"} enrolled today`,
            href: "/students",
            urgency: "info",
          });
        }
        if (pendingMarksLocksCount > 0) {
          pendingTasksList.push({
            label: `${pendingMarksLocksCount} class-subject marks submission${pendingMarksLocksCount === 1 ? "" : "s"} awaiting final lock`,
            href: "/exams/marks",
            urgency: "warning",
          });
        }
        if (pendingAdmissionsCount > 0) {
          pendingTasksList.push({
            label: `${pendingAdmissionsCount} admission application${pendingAdmissionsCount === 1 ? "" : "s"} pending review`,
            href: "/admissions",
            urgency: "warning",
          });
        }
        if (pendingLeavesCount > 0) {
          pendingTasksList.push({
            label: `${pendingLeavesCount} staff leave request${pendingLeavesCount === 1 ? "" : "s"} awaiting approval`,
            href: "/hr",
            urgency: "warning",
          });
        }
        if (overdueCount > 0) {
          pendingTasksList.push({
            label: `${overdueCount} student fee invoice${overdueCount === 1 ? "" : "s"} overdue`,
            href: "/fees",
            urgency: "danger",
          });
        }
        if (pendingRightsCount > 0) {
          pendingTasksList.push({
            label: `${pendingRightsCount} DPDP rights request${pendingRightsCount === 1 ? "" : "s"} awaiting response`,
            href: "/dpdp",
            urgency: "danger",
          });
        }

        const attendanceTrend30d = (trendRowsRaw || []).map((row) => {
          const total = Number(row.total || 0);
          const present = Number(row.present || 0);
          return {
            date: row.day,
            present,
            total,
            rate: total > 0 ? Math.round((present / total) * 100) : 0,
          };
        });

        return {
          activeYearLabel: activeYear?.label || "2026-27",
          totalStudents,
          attendancePercent,
          attendanceSubtext,
          feeCollectedTodayStr,
          feeCollectedSubtext,
          outstandingDuesStr,
          outstandingSubtext,
          newAdmissionsToday,
          attendanceTrend30d,
          pendingTasks: pendingTasksList,
          examLifecycle: {
            pendingMarksLocks: pendingMarksLocksCount,
            activeAdmitCardExams: activeAdmitCardExamsCount,
            releasedResultExams: releasedResultExamsCount,
            ongoingExams: ongoingExamsCount,
          },
        };
      });
    });
  }

  const schoolCompleteness = school
    ? calculateSchoolProfileCompleteness({
        name: school.name,
        address: school.address,
        city: school.city,
        state: school.state,
        pincode: school.pincode,
        phone: school.phone,
        email: school.email,
        principalName: school.principalName,
        establishedYear: school.establishedYear,
        board: school.board,
        udiseCode: school.udiseCode,
        logoS3Key: school.logoS3Key,
        themeColors: school.themeColors,
        website: school.website,
        motto: school.motto,
        about: school.about,
        socialHandles: school.socialHandles,
      })
    : null;

  return {
    allowed: true as const,
    roleBranch: "ADMIN" as const,
    userName,
    schoolName: (school?.name as string | undefined) || "School ERP",
    summary,
    schoolCompleteness,
  };
}

// ─── Notices Operations ────────────────────────────────────────────────────────

export async function getNoticeAcknowledgmentReportForActor(
  noticeId: string,
): Promise<{ success: boolean; report?: NoticeAcknowledgmentReport; error?: string }> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      const [notice] = await tx
        .select()
        .from(notices)
        .where(and(eq(notices.id, noticeId), eq(notices.schoolId, school.id)));

      if (!notice) {
        return { success: false, error: "Notice not found." };
      }

      const acks = await tx
        .select()
        .from(noticeAcknowledgments)
        .where(
          and(
            eq(noticeAcknowledgments.noticeId, noticeId),
            eq(noticeAcknowledgments.schoolId, school.id),
          ),
        );

      const ackMap = new Map<string, { acknowledgedAt: Date; source: "FEED" | "PORTAL" }>();
      for (const a of acks) {
        ackMap.set(a.parentUserId, {
          acknowledgedAt: a.acknowledgedAt,
          source: a.source as "FEED" | "PORTAL",
        });
      }

      const studentRows = await tx
        .select({
          studentId: students.id,
          primaryParentUserId: students.primaryParentUserId,
          classId: students.currentClassId,
          sectionId: students.currentSectionId,
          studentName: students.firstNameEncrypted,
        })
        .from(students)
        .where(and(eq(students.schoolId, school.id), eq(students.isActive, true)));

      let filteredStudents = studentRows;
      const filter = notice.audienceFilter as { classId?: string; sectionId?: string } | null;
      if (notice.audienceType === "CLASS" && filter?.classId) {
        filteredStudents = filteredStudents.filter((s) => s.classId === filter.classId);
      } else if (notice.audienceType === "SECTION" && filter?.sectionId) {
        filteredStudents = filteredStudents.filter((s) => s.sectionId === filter.sectionId);
      }

      const parentUserMap = new Map<string, (typeof filteredStudents)[0]>();
      for (const s of filteredStudents) {
        if (s.primaryParentUserId && !parentUserMap.has(s.primaryParentUserId)) {
          parentUserMap.set(s.primaryParentUserId, s);
        }
      }

      const parentUserIds = Array.from(parentUserMap.keys());
      const parentUsers =
        parentUserIds.length > 0
          ? await tx
              .select({ id: users.id, email: users.email })
              .from(users)
              .where(and(eq(users.schoolId, school.id), inArray(users.id, parentUserIds)))
          : [];

      const parentEmailMap = new Map<string, string>();
      for (const u of parentUsers) {
        if (u.email) parentEmailMap.set(u.id, u.email);
      }

      const now = new Date();
      const pubDate = notice.publishedAt ? new Date(notice.publishedAt) : now;
      const hoursSinceNotice = Math.max(
        0,
        Math.round((now.getTime() - pubDate.getTime()) / (1000 * 60 * 60)),
      );

      const acknowledgedList: NoticeParentRecipient[] = [];
      const unacknowledgedList: NoticeParentRecipient[] = [];

      for (const [pUserId, s] of parentUserMap.entries()) {
        const ack = ackMap.get(pUserId);
        const recipient: NoticeParentRecipient = {
          parentUserId: pUserId,
          parentEmail: parentEmailMap.get(pUserId) || "Parent",
          studentId: s.studentId,
          studentName: "Student",
          acknowledged: Boolean(ack),
          acknowledgedAt: ack?.acknowledgedAt?.toISOString() || null,
          source: ack?.source || null,
          hoursSinceNotice,
        };
        if (ack) acknowledgedList.push(recipient);
        else unacknowledgedList.push(recipient);
      }

      const totalTargeted = parentUserMap.size;
      const acknowledgedCount = acknowledgedList.length;
      const percentage = calculateAcknowledgmentPercentage(acknowledgedCount, totalTargeted);

      return {
        success: true,
        report: {
          noticeId: notice.id,
          title: notice.title,
          publishedAt: pubDate.toISOString(),
          requiresAcknowledgment: Boolean((notice as { requiresAcknowledgment?: boolean }).requiresAcknowledgment),
          totalTargeted,
          acknowledgedCount,
          percentage,
          acknowledgedList,
          unacknowledgedList,
        },
      };
    });
  } catch (error: any) {
    console.error("[getNoticeAcknowledgmentReportForActor] Error:", error);
    return {
      success: false,
      error: error?.message || "Failed to load notice acknowledgment report.",
    };
  }
}

export async function bulkRemindUnacknowledgedParentsForActor(
  noticeId: string,
): Promise<BulkReminderResult> {
  try {
    const reportRes = await getNoticeAcknowledgmentReportForActor(noticeId);
    if (!reportRes.success || !reportRes.report) {
      return {
        success: false,
        totalTargeted: 0,
        remindedCount: 0,
        queuedForMorningCount: 0,
        skippedDailyCapCount: 0,
        error: reportRes.error || "Failed to load report",
      };
    }

    const { report } = reportRes;
    const unacknowledged = report.unacknowledgedList;
    if (unacknowledged.length === 0) {
      return {
        success: true,
        totalTargeted: 0,
        remindedCount: 0,
        queuedForMorningCount: 0,
        skippedDailyCapCount: 0,
      };
    }

    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);

      const recentLogs = await tx
        .select({
          recipientUserId: pushNotificationLogs.recipientUserId,
          count: sql<number>`count(*)`.as("count"),
        })
        .from(pushNotificationLogs)
        .where(
          and(
            eq(pushNotificationLogs.schoolId, school.id),
            sql`${pushNotificationLogs.sentAt} >= ${startOfDay}`,
          ),
        )
        .groupBy(pushNotificationLogs.recipientUserId);

      const parentPushCounts = new Map<string, number>();
      for (const log of recentLogs) {
        if (log.recipientUserId) {
          parentPushCounts.set(log.recipientUserId, Number(log.count));
        }
      }

      const evaluation = evaluateBulkReminderBatch(
        unacknowledged.map((u) => ({ parentUserId: u.parentUserId, studentId: u.studentId })),
        {
          noticePublishedAt: new Date(report.publishedAt),
          parentPushCounts,
        },
      );

      for (const item of evaluation.reminded) {
        try {
          await tx.insert(pushNotificationLogs).values({
            schoolId: school.id,
            recipientUserId: item.parentUserId,
            title: "Important School Notice Reminder",
            body: `Please review and acknowledge: ${report.title}`,
            status: "DELIVERED",
            sentAt: new Date(),
          });
        } catch {
          // Best effort logging
        }
      }

      return {
        success: true,
        totalTargeted: unacknowledged.length,
        remindedCount: evaluation.reminded.length,
        queuedForMorningCount: evaluation.queued.length,
        skippedDailyCapCount: evaluation.skippedCap.length,
      };
    });
  } catch (error: any) {
    console.error("[bulkRemindUnacknowledgedParentsForActor] Error:", error);
    return {
      success: false,
      totalTargeted: 0,
      remindedCount: 0,
      queuedForMorningCount: 0,
      skippedDailyCapCount: 0,
      error: error?.message || "Failed to dispatch reminders.",
    };
  }
}

export async function createOrUpdateNoticeForActor(input: {
  id?: string | undefined;
  title: string;
  content: string;
  audienceType: "ALL" | "PARENTS" | "TEACHERS" | "STUDENTS" | "STAFF" | "CLASS" | "SECTION";
  audienceFilter?: unknown;
  decisionOverride?: "CONFIRMED_SEND" | "MASKED" | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
  const school = await requireSchool(ctx);

  const fullText = `${input.title}\n${input.content}`;
  const piiCheck = await scanContentForPII({
    schoolId: school.id,
    actorUserId: ctx.userId,
    surface: "admin.notice.compose",
    sourceTable: "notices",
    sourceId: input.id || null,
    text: fullText,
    ...(input.decisionOverride ? { decisionOverride: input.decisionOverride } : {}),
  });

  if (piiCheck.decision === "BLOCKED") {
    return {
      success: false as const,
      blocked: true as const,
      decision: "BLOCKED" as const,
      detectedTypes: piiCheck.detectedTypes,
      error: `Notice contains critical personal data (${piiCheck.detectedTypes.join(", ")}). You must remove this sensitive data before publishing.`,
    };
  }

  if (piiCheck.riskLevel === "HIGH" && !input.decisionOverride) {
    return {
      success: false as const,
      requiresConfirmation: true as const,
      riskLevel: "HIGH" as const,
      detectedTypes: piiCheck.detectedTypes,
      message:
        "Notice contains sensitive contact details. Choose whether to mask these values or confirm sending as-is.",
    };
  }

  let finalTitle = input.title;
  let finalContent = input.content;

  if (input.decisionOverride === "MASKED") {
    finalTitle = redactPII(input.title, { mode: "MASK_PARTIAL" }).redactedText;
    finalContent = redactPII(input.content, { mode: "MASK_PARTIAL" }).redactedText;
  }

  return await withTenant(school.id, async (tx) => {
    if (input.id) {
      const [updated] = await tx
        .update(notices)
        .set({
          title: finalTitle,
          content: finalContent,
          audienceType: input.audienceType,
          audienceFilter: (input.audienceFilter as Record<string, unknown> | null) || null,
          updatedAt: new Date(),
        })
        .where(and(eq(notices.id, input.id), eq(notices.schoolId, school.id)))
        .returning({ id: notices.id });
      return { success: true as const, noticeId: updated?.id };
    } else {
      const [inserted] = await tx
        .insert(notices)
        .values({
          schoolId: school.id,
          title: finalTitle,
          content: finalContent,
          audienceType: input.audienceType,
          audienceFilter: (input.audienceFilter as Record<string, unknown> | null) || null,
          createdById: ctx.userId,
          isPublished: true,
          publishedAt: new Date(),
        })
        .returning({ id: notices.id });
      return { success: true as const, noticeId: inserted?.id };
    }
  });
}

// ─── DPDP Compliance Operations ───────────────────────────────────────────────

export type DpdpActionResult = {
  success: boolean;
  message?: string;
};

export async function getDpdpDashboardDataForActor() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "HR_MANAGER"] as const);
  const access = assertRouteAccess(ctx.role, "/dpdp", { id: ctx.userId, email: ctx.email });
  if (!access.allowed) {
    return {
      allowed: false as const,
      redirectUrl: access.redirectUrl || "/login",
    };
  }

  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return {
      allowed: false as const,
      redirectUrl: "/login",
    };
  }

  const data = await withTenant(schoolId, async (tx) => {
    const purposes = await tx.query.consentPurposes.findMany({
      where: eq(consentPurposes.isActive, true),
    });
    const [studentCountRes] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(students)
      .where(
        and(eq(students.schoolId, schoolId), eq(students.isActive, true), isNull(students.deletedAt)),
      );
    const consentCounts = await tx
      .select({
        purposeId: consentRecords.purposeId,
        grantedCount: sql<number>`count(distinct ${consentRecords.studentId})::int`,
      })
      .from(consentRecords)
      .where(
        and(
          eq(consentRecords.schoolId, schoolId),
          eq(consentRecords.granted, true),
          isNull(consentRecords.withdrawnAt),
        ),
      )
      .groupBy(consentRecords.purposeId);
    const pendingRequests = await tx.query.rightsRequests.findMany({
      where: eq(rightsRequests.schoolId, schoolId),
      orderBy: (t, { asc }) => [asc(t.dueAt)],
      limit: 50,
    });
    const pendingGrievances = await tx.query.dpdpGrievances.findMany({
      where: eq(dpdpGrievances.schoolId, schoolId),
      orderBy: (t, { asc }) => [asc(t.dueAt)],
      limit: 50,
    });
    const softDeletedStudents = await tx.query.students.findMany({
      where: and(eq(students.schoolId, schoolId), isNotNull(students.deletedAt)),
      limit: 50,
    });
    const softDeletedStaff = await tx.query.staff.findMany({
      where: and(eq(staff.schoolId, schoolId), isNotNull(staff.deletedAt)),
      limit: 50,
    });
    const vendors = await tx.query.vendorRegister.findMany({
      where: and(eq(vendorRegister.schoolId, schoolId), isNull(vendorRegister.deletedAt)),
      orderBy: (t, { desc }) => [desc(t.createdAt)],
      limit: 50,
    });
    const breaches = await tx.query.dataBreachLog.findMany({
      where: eq(dataBreachLog.schoolId, schoolId),
      orderBy: (t, { desc }) => [desc(t.detectedAt)],
      limit: 50,
    });
    const logs = await tx.query.auditLogs.findMany({
      where: eq(auditLogs.schoolId, schoolId),
      orderBy: (t, { desc }) => [desc(t.createdAt)],
      limit: 100,
    });
    const incidents = await tx.query.piiAuditTrails.findMany({
      where: eq(piiAuditTrails.schoolId, schoolId),
      orderBy: (t, { desc }) => [desc(t.createdAt)],
      limit: 100,
    });

    const totalStudentsCount = Number(studentCountRes?.count ?? 0);
    const consentCountMap = new Map(
      consentCounts.map((c) => [c.purposeId, Number(c.grantedCount)]),
    );

    const consentMetrics = purposes.map((p) => {
      const grantedCount = Number(consentCountMap.get(p.purposeId) ?? 0);
      const percentage =
        totalStudentsCount > 0 ? Math.round((grantedCount / totalStudentsCount) * 100) : 0;
      return {
        purposeId: p.purposeId,
        labelEn: p.labelEn,
        mandatory: p.mandatory,
        grantedCount,
        percentage,
      };
    });

    const mappedStudents = softDeletedStudents.map((s) => ({
      ...s,
      displayName:
        `${decryptData(s.firstNameEncrypted) || ""} ${decryptData(s.lastNameEncrypted) || ""}`.trim() ||
        "Student",
    }));

    const mappedStaff = softDeletedStaff.map((st) => ({
      ...st,
      displayName:
        `${decryptData(st.firstNameEncrypted) || ""} ${decryptData(st.lastNameEncrypted) || ""}`.trim() ||
        "Staff",
    }));

    const mappedIncidents = incidents.map((inc) => ({
      id: inc.id,
      sourceTable: inc.sourceTable,
      sourceId: inc.sourceId,
      surface: inc.surface,
      detectedTypes: (inc.detectedTypes as string[]) || [],
      riskLevel: inc.riskLevel,
      matchCount: inc.matchCount,
      decision: inc.decision,
      redactionMode: inc.redactionMode,
      actorUserId: inc.actorUserId,
      contentHash: inc.contentHash,
      createdAt: inc.createdAt,
    }));

    return {
      totalStudentsCount,
      consentMetrics,
      pendingRequests,
      pendingGrievances,
      softDeletedStudents: mappedStudents,
      softDeletedStaff: mappedStaff,
      vendors,
      breaches,
      logs,
      piiIncidents: mappedIncidents,
    };
  });

  return {
    allowed: true as const,
    ...data,
  };
}

export async function toggleLegalHoldForActor(
  recordId: string,
  targetTable: "students" | "staff",
  hold: boolean,
): Promise<DpdpActionResult> {
  try {
    const ctx = await requireAuth(["HR_MANAGER", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    const schoolId = school.id;

    return await withTenant(schoolId, async (tx) => {
      if (targetTable === "students") {
        await tx
          .update(students)
          .set({ legalHold: hold, updatedAt: new Date() })
          .where(and(eq(students.id, recordId), eq(students.schoolId, school.id)));
      } else {
        await tx
          .update(staff)
          .set({ legalHold: hold, updatedAt: new Date() })
          .where(and(eq(staff.id, recordId), eq(staff.schoolId, school.id)));
      }

      const reqCtx = getClientRequestContext();
      await tx.insert(auditLogs).values({
        userId: ctx.userId,
        userEmail: "[audit-redacted]",
        userRole: ctx.role as any,
        schoolId,
        action: "WRITE",
        tableName: targetTable,
        recordId,
        purposeId: "legal_compliance",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: { legalHoldChanged: hold },
      });

      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message || "Failed to toggle legal hold" };
  }
}

export async function createVendorForActor(input: {
  vendorName: string;
  vendorType: string;
  dataShared: string[];
  purposeOfSharing: string;
  dpaStatus: "SIGNED" | "PENDING" | "EXPIRED";
  dpaExpiresAt?: string | undefined;
  contactEmail?: string | undefined;
  privacyPolicyUrl?: string | undefined;
}): Promise<DpdpActionResult> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      await tx.insert(vendorRegister).values({
        schoolId: school.id,
        vendorName: input.vendorName,
        vendorType: input.vendorType,
        dataShared: input.dataShared,
        purposeOfSharing: input.purposeOfSharing,
        dpaStatus: input.dpaStatus,
        dpaSignedAt: input.dpaStatus === "SIGNED" ? new Date() : null,
        dpaExpiresAt: input.dpaExpiresAt ? new Date(input.dpaExpiresAt) : null,
        contactEmail: input.contactEmail || null,
        privacyPolicyUrl: input.privacyPolicyUrl || null,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message || "Failed to create vendor" };
  }
}

export async function updateVendorDpaStatusForActor(
  vendorId: string,
  status: string,
  expiry?: string,
): Promise<DpdpActionResult> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      await tx
        .update(vendorRegister)
        .set({
          dpaStatus: status as any,
          dpaSignedAt: status === "SIGNED" ? new Date() : null,
          dpaExpiresAt: expiry ? new Date(expiry) : null,
          updatedAt: new Date(),
        })
        .where(and(eq(vendorRegister.id, vendorId), eq(vendorRegister.schoolId, school.id)));
      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message || "Failed to update vendor DPA status" };
  }
}

export async function publishPrivacyNoticeForActor(input: {
  version: string;
  titleEn: string;
  titleHi: string;
  contentEn: string;
  contentHi: string;
  changedPurposeIds: string[];
}): Promise<DpdpActionResult> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    const now = new Date();

    return await withTenant(school.id, async (tx) => {
      await tx
        .update(privacyNotices)
        .set({ isActive: false })
        .where(eq(privacyNotices.schoolId, school.id));

      await tx.insert(privacyNotices).values({
        schoolId: school.id,
        version: input.version,
        titleEn: input.titleEn,
        titleHi: input.titleHi,
        contentEn: input.contentEn,
        contentHi: input.contentHi,
        publishedAt: now,
        isActive: true,
        changedPurposeIds: input.changedPurposeIds,
        createdAt: now,
      });

      if (input.changedPurposeIds && input.changedPurposeIds.length > 0) {
        await tx
          .update(consentRecords)
          .set({
            withdrawnAt: now,
            withdrawalReason: `Re-consent required due to updated Privacy Notice v${input.version}`,
          })
          .where(
            and(
              eq(consentRecords.schoolId, school.id),
              inArray(consentRecords.purposeId, input.changedPurposeIds),
            ),
          );
      }

      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message || "Failed to publish privacy notice" };
  }
}

export async function reportDataBreachForActor(input: {
  description: string;
  affectedRecordsCount: number;
  affectedDataCategories: string[];
  containmentActions: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
}): Promise<DpdpActionResult> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);
    const now = new Date();
    const boardDeadline = new Date(now.getTime() + 72 * 60 * 60 * 1000);
    const ref = `BR-${now.getFullYear()}-${Math.floor(100 + Math.random() * 900)}`;

    return await withTenant(school.id, async (tx) => {
      await tx.insert(dataBreachLog).values({
        schoolId: school.id,
        incidentReference: ref,
        detectedAt: now,
        reportedByUserId: ctx.userId,
        severity: input.severity,
        status: "DETECTED",
        description: input.description,
        affectedRecordsCount: input.affectedRecordsCount,
        affectedDataCategories: input.affectedDataCategories,
        containmentActions: input.containmentActions,
        boardNotificationDeadline: boardDeadline,
        createdAt: now,
        updatedAt: now,
      });

      if (input.severity === "HIGH" || input.severity === "CRITICAL") {
        await triggerBreachEmergencyAlert({
          schoolId: school.id,
          incidentReference: ref,
          severity: input.severity,
          description: input.description,
          boardNotificationDeadline: boardDeadline,
        });
      }

      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message || "Failed to report data breach" };
  }
}

export async function markBreachBoardNotifiedForActor(breachId: string): Promise<DpdpActionResult> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      await tx
        .update(dataBreachLog)
        .set({
          status: "BOARD_NOTIFIED",
          boardNotifiedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(dataBreachLog.id, breachId), eq(dataBreachLog.schoolId, school.id)));
      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message || "Failed to update breach status" };
  }
}

export async function markBreachParentsNotifiedForActor(breachId: string): Promise<DpdpActionResult> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      await tx
        .update(dataBreachLog)
        .set({
          status: "PARENTS_NOTIFIED",
          parentsNotifiedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(dataBreachLog.id, breachId), eq(dataBreachLog.schoolId, school.id)));
      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message || "Failed to update breach status" };
  }
}

export async function resolveRightsRequestForActor(
  id: string,
  approve: boolean,
  responseDetails: string,
): Promise<DpdpActionResult> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      await tx
        .update(rightsRequests)
        .set({
          status: approve ? "COMPLETED" : "REJECTED",
          responseDetails,
          respondedAt: new Date(),
          respondedByUserId: ctx.userId,
          updatedAt: new Date(),
        })
        .where(and(eq(rightsRequests.id, id), eq(rightsRequests.schoolId, school.id)));
      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message || "Failed to resolve rights request" };
  }
}

export async function resolveGrievanceForActor(
  id: string,
  responseDetails: string,
): Promise<DpdpActionResult> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      await tx
        .update(dpdpGrievances)
        .set({
          status: "COMPLETED",
          resolutionDetails: responseDetails,
          resolvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(dpdpGrievances.id, id), eq(dpdpGrievances.schoolId, school.id)));
      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message || "Failed to resolve grievance" };
  }
}

export async function triggerManualRetentionRunForActor() {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const res = await withTenant(school.id, async (tx) => {
      return await executeRetentionPolicy(school.id, tx);
    });
    return {
      ...res,
      success: res.success ?? true,
    };
  } catch (error: any) {
    return { success: false, message: error?.message || "Failed to run retention policy" };
  }
}
