import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  assignments,
  assignmentSubmissions,
  events,
  examRoomAllocations,
  examRoomInvigilators,
  lessonPlans,
  payslips,
  ptmEvents,
  ptmSlots,
  ptmBookings,
  salaryComponents,
  sections,
  sectionSubjectTeachers,
  staff,
  students,
  subjects,
  syllabusChapters,
  syllabusTopics,
  syllabusUnits,
  teacherFeedCards,
} from "@schoolmitra/database/schema";
import { persistSecurityAuditEvent } from "@/lib/auditLogger";
import { decryptData } from "@/lib/encryption";
import { getSeatingGrid } from "@/lib/examSeatingEngine";
import { computeSalaryBreakdown } from "@/lib/salaryCalculator";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getCachedSession, requireAuth, requireSchool } from "@/lib/serverAuth";
import { getClientRequestContext } from "@/lib/requestContext";
import { deriveTeacherFeed } from "@/lib/teacherEventEngine/deriveTeacherFeed";
import {
  mergeTeacherFeedWithDbState,
  syncTeacherFeedCards,
} from "@/lib/teacherEventEngine/feedPersistence";
import { resolveTeacherScope } from "@/lib/teacherEventEngine/scopeResolver";
import { assembleTeacherSnapshot } from "@/lib/teacherEventEngine/snapshotAssembler";
import { getTeacherWeeklyTimetable } from "@/lib/timetableGenerator";
import { withTenant } from "@/lib/tenant";
import { formatFullName } from "@/lib/utils";
import { sql } from "drizzle-orm";

const TEACHER_ALLOWED_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "TEACHER",
] as const;

function safeDecrypt(val: string | null | undefined, fallback = ""): string {
  if (!val) return fallback;
  try {
    return decryptData(val) || fallback;
  } catch {
    return fallback;
  }
}

export async function getTeacherDashboardDataForActor(input?: {
  locale?: string | undefined;
  previewTeacherId?: string | undefined;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const schoolId = school.id;
  const locale = input?.locale || "en";
  const now = new Date();

  const isPreviewRole =
    ctx.role === "SCHOOL_ADMIN" ||
    ctx.role === "SUPER_ADMIN" ||
    ctx.role === "PRINCIPAL";
  const requestedPreviewTeacherId = isPreviewRole
    ? input?.previewTeacherId?.trim() || undefined
    : undefined;

  const data = await withTenant(schoolId, async (tx) => {
    let targetUserId = ctx.userId;
    if (requestedPreviewTeacherId) {
      const previewStaff = await tx.query.staff.findFirst({
        where: and(
          eq(staff.userId, requestedPreviewTeacherId),
          eq(staff.schoolId, schoolId),
        ),
        columns: { userId: true },
      });
      if (previewStaff?.userId) {
        targetUserId = previewStaff.userId;
      }
    }

    const scope = await resolveTeacherScope(targetUserId, { tx, schoolId });
    const snapshot = await assembleTeacherSnapshot(schoolId, targetUserId, now, tx);
    const cards = deriveTeacherFeed(targetUserId, now, snapshot);
    await syncTeacherFeedCards(schoolId, targetUserId, cards, tx);

    const staffMember = await tx.query.staff.findFirst({
      where: and(eq(staff.userId, targetUserId), eq(staff.schoolId, schoolId)),
    });

    const teacherName = staffMember
      ? formatFullName(
          safeDecrypt(staffMember.firstNameEncrypted),
          safeDecrypt(staffMember.lastNameEncrypted),
          "Educator",
        )
      : "Educator";

    const sectionRows =
      scope.allSectionIds.length > 0
        ? await tx.query.sections.findMany({
            where: and(
              eq(sections.schoolId, schoolId),
              inArray(sections.id, scope.allSectionIds),
            ),
            with: { class: true },
          })
        : [];
    const sectionNames = sectionRows.map(
      (s) => `${s.class?.displayName || ""}-${s.name}`,
    );

    const subjectIds = Array.from(
      new Set(scope.teachingSections.map((ts) => ts.subjectId)),
    );
    const subjectRows =
      subjectIds.length > 0
        ? await tx.query.subjects.findMany({
            where: and(
              eq(subjects.schoolId, schoolId),
              inArray(subjects.id, subjectIds),
            ),
          })
        : [];
    const subjectNames = subjectRows.map((s) => s.name);

    const isClassTeacher = scope.classTeacherSections.length > 0;
    const classTeacherSection = sectionRows.find((s) =>
      scope.classTeacherSections.includes(s.id),
    );
    const classTeacherSectionName = classTeacherSection
      ? `${classTeacherSection.class?.displayName || ""}-${classTeacherSection.name}`
      : undefined;

    const isWorkingDay = snapshot.isWorkingDay;
    const isRestDay = snapshot.isRestDay ?? !isWorkingDay;
    const calendarEventTitle = snapshot.calendarEventTitle;
    const isSetupMissing = snapshot.isSetupMissing ?? false;
    const missingAllocationsSummary = snapshot.missingAllocationsSummary ?? [];

    const totalSections = snapshot.attendanceSections?.length || 0;
    const markedSections =
      snapshot.attendanceSections?.filter((s) => s.isMarked).length || 0;
    const totalStudents =
      snapshot.attendanceSections?.reduce((sum, s) => sum + s.totalStudents, 0) || 0;

    const isDayComplete =
      isWorkingDay && totalSections > 0 && markedSections === totalSections;

    let daySummaryText = "";
    if (isWorkingDay && totalSections > 0 && markedSections < totalSections) {
      daySummaryText =
        locale === "hi"
          ? `${totalSections} में से ${markedSections} कक्षाओं की उपस्थिति दर्ज`
          : `Attendance marked for ${markedSections} of ${totalSections} sections`;
    }

    let dayCompleteText = "";
    if (isDayComplete) {
      dayCompleteText =
        locale === "hi"
          ? `सभी ${totalSections} कक्षाएं पूर्ण। ${totalStudents} विद्यार्थी दर्ज।`
          : `All ${totalSections} sections marked. ${totalStudents} students accounted for.`;
    }

    return {
      initialCards: cards,
      teacherProfile: {
        teacherName,
        schoolName: school.name,
        sectionsTaught: sectionNames,
        subjectsTaught: subjectNames,
        isClassTeacher,
        classTeacherSectionName,
      },
      daySummary: daySummaryText,
      dayCompleteSummary: dayCompleteText,
      isWorkingDay,
      isRestDay,
      calendarEventTitle,
      isSetupMissing,
      missingAllocationsSummary,
      isDayComplete,
      resolvedPreviewTeacherId:
        targetUserId !== ctx.userId ? targetUserId : undefined,
      isDemo: Boolean((school as any).isDemo),
      tenantScope: { schoolId, userId: ctx.userId, role: ctx.role },
      previewContext: isPreviewRole
        ? {
            isPreviewMode: true,
            viewerRole: ctx.role,
            returnHref:
              ctx.role === "PRINCIPAL" ? "/principal/dashboard" : "/dashboard",
            previewTeacherId:
              targetUserId !== ctx.userId ? targetUserId : undefined,
          }
        : undefined,
    };
  });

  return data;
}

export async function getTeacherFeedForActor(previewTeacherIdParam?: string | null) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES).catch(async (err) => {
    if (String(err?.message || "").startsWith("FORBIDDEN")) {
      const deniedSession = await getCachedSession().catch(() => null);
      const reqCtx = getClientRequestContext();
      await persistSecurityAuditEvent({
        event: "UNAUTHORIZED_API_ACCESS",
        userId: deniedSession?.user?.id,
        userEmail: deniedSession?.user?.email ?? undefined,
        userRole: deniedSession?.user?.role,
        schoolId: deniedSession?.user?.schoolId ?? null,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        action: "READ",
        tableName: "api",
        recordId: "/api/teacher/feed",
        purposeId: "rbac_security_enforcement",
        metadata: { endpoint: "/api/teacher/feed", reason: "ROLE_DENIED" },
      });
    }
    throw err;
  });
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  const isPreviewRole =
    ctx.role === "SUPER_ADMIN" ||
    ctx.role === "SCHOOL_ADMIN" ||
    ctx.role === "PRINCIPAL";
  const requestedPreviewTeacherId = isPreviewRole
    ? previewTeacherIdParam?.trim() || undefined
    : undefined;

  const now = new Date();
  return await withTenant(schoolId, async (tx) => {
    let teacherUserId = ctx.userId;
    if (requestedPreviewTeacherId) {
      const previewStaff = await tx.query.staff.findFirst({
        where: and(
          eq(staff.userId, requestedPreviewTeacherId),
          eq(staff.schoolId, schoolId),
        ),
        columns: { userId: true },
      });
      if (previewStaff?.userId) {
        teacherUserId = previewStaff.userId;
      }
    }

    const snapshot = await assembleTeacherSnapshot(schoolId, teacherUserId, now, tx);
    const derivedCards = deriveTeacherFeed(teacherUserId, now, snapshot);
    const existingRows = await tx.query.teacherFeedCards.findMany({
      where: and(
        eq(teacherFeedCards.schoolId, schoolId),
        eq(teacherFeedCards.teacherUserId, teacherUserId),
      ),
      columns: {
        id: true,
        cardType: true,
        payload: true,
        dismissedAt: true,
      },
    });
    const activeCards = mergeTeacherFeedWithDbState(derivedCards, existingRows);
    return {
      success: true,
      cards: activeCards,
      snapshot,
    };
  });
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function dismissTeacherFeedCardForActor(input: {
  cardId?: string | undefined;
  cardType?: string | undefined;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const now = new Date();

  await withTenant(school.id, async (tx) => {
    const condition = input.cardType
      ? and(
          eq(teacherFeedCards.schoolId, school.id),
          eq(teacherFeedCards.teacherUserId, ctx.userId),
          eq(teacherFeedCards.cardType, input.cardType),
        )
      : input.cardId && UUID_REGEX.test(input.cardId)
        ? and(
            eq(teacherFeedCards.schoolId, school.id),
            eq(teacherFeedCards.teacherUserId, ctx.userId),
            eq(teacherFeedCards.id, input.cardId),
          )
        : null;

    if (!condition) return;

    await tx
      .update(teacherFeedCards)
      .set({
        dismissedAt: now,
        payload: sql`jsonb_set(COALESCE(${teacherFeedCards.payload}, '{}'::jsonb), '{viewedAt}', ${JSON.stringify(now.toISOString())}::jsonb)`,
        updatedAt: now,
      })
      .where(condition);
  });

  return { success: true, timestamp: now };
}

export async function getTeacherExamSeatingForActor(scheduleIdParam?: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  const data = await withTenant(school.id, async (tx) => {
    const [publishedAllocs, myDuties] = await Promise.all([
      tx.query.examRoomAllocations.findMany({
        where: and(
          eq(examRoomAllocations.schoolId, school.id),
          eq(examRoomAllocations.isCurrent, true),
          eq(examRoomAllocations.status, "PUBLISHED"),
        ),
        with: {
          schedule: { with: { exam: true, subject: true, class: true } },
          room: true,
          invigilators: true,
        },
        orderBy: [desc(examRoomAllocations.updatedAt)],
      }),
      tx.query.examRoomInvigilators.findMany({
        where: and(
          eq(examRoomInvigilators.schoolId, school.id),
          eq(examRoomInvigilators.userId, ctx.userId),
        ),
        columns: { allocationId: true, role: true },
      }),
    ]);

    return { publishedAllocs, myDuties };
  });

  const dutyRoleByAlloc = new Map(data.myDuties.map((d) => [d.allocationId, d.role]));
  const scheduleMap = new Map<
    string,
    {
      scheduleId: string;
      examName: string;
      subjectName: string;
      className: string;
      examDate: string;
      startTime: string;
      hasMyDuty: boolean;
      myDutyRole?: string | undefined;
    }
  >();

  for (const alloc of data.publishedAllocs) {
    const sched = alloc.schedule;
    if (!sched) continue;
    const prev = scheduleMap.get(sched.id);
    const dutyRole = dutyRoleByAlloc.get(alloc.id);
    if (!prev) {
      scheduleMap.set(sched.id, {
        scheduleId: sched.id,
        examName: sched.exam?.name || "Examination",
        subjectName: sched.subject?.name || "Subject",
        className: sched.class?.displayName || "Class",
        examDate: sched.examDate,
        startTime: sched.startTime,
        hasMyDuty: Boolean(dutyRole),
        myDutyRole: dutyRole,
      });
    } else if (dutyRole && !prev.hasMyDuty) {
      prev.hasMyDuty = true;
      prev.myDutyRole = dutyRole;
    }
  }

  const scheduleList = Array.from(scheduleMap.values()).sort((a, b) =>
    a.examDate.localeCompare(b.examDate),
  );

  const selectedScheduleId =
    (scheduleIdParam && scheduleMap.has(scheduleIdParam) && scheduleIdParam) ||
    scheduleList.find((s) => s.hasMyDuty)?.scheduleId ||
    scheduleList[0]?.scheduleId ||
    null;

  const selectedGrid = selectedScheduleId
    ? await getSeatingGrid({
        schoolId: school.id,
        scheduleId: selectedScheduleId,
        mode: "INVIGILATOR",
        publishedOnly: true,
      })
    : null;

  return {
    scheduleList,
    selectedScheduleId,
    selectedGrid,
    highlightUserId: ctx.userId,
  };
}

export async function getTeacherPayrollForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  return await withTenant(schoolId, async (tx) => {
    const staffMember = await tx.query.staff.findFirst({
      where: and(eq(staff.userId, ctx.userId), eq(staff.schoolId, schoolId)),
      with: { department: true, designation: true },
    });

    const teacherName = staffMember
      ? `${safeDecrypt(staffMember.firstNameEncrypted)} ${safeDecrypt(staffMember.lastNameEncrypted)}`.trim() ||
        "Educator"
      : "Educator";

    let activeSalary: any = null;
    let breakdown: any = null;
    let historicalPayslips: any[] = [];

    if (staffMember) {
      activeSalary = await tx.query.salaryComponents.findFirst({
        where: and(
          eq(salaryComponents.staffId, staffMember.id),
          eq(salaryComponents.schoolId, schoolId),
        ),
        orderBy: [desc(salaryComponents.createdAt)],
      });
      if (activeSalary) {
        breakdown = computeSalaryBreakdown(activeSalary);
      }
      historicalPayslips = await tx.query.payslips.findMany({
        where: and(
          eq(payslips.staffId, staffMember.id),
          eq(payslips.schoolId, schoolId),
        ),
        orderBy: [desc(payslips.createdAt)],
      });
    }

    let bankName = "Salary Account";
    let maskedAccount = "•••• 4242";
    let ifscCode = "HDFC0000123";

    if (staffMember?.bankAccountEncrypted) {
      const dec = safeDecrypt(staffMember.bankAccountEncrypted);
      if (dec && dec.length >= 4) maskedAccount = `•••• ${dec.slice(-4)}`;
    }
    if (staffMember?.bankNameEncrypted) {
      bankName = safeDecrypt(staffMember.bankNameEncrypted) || bankName;
    }
    if (staffMember?.bankIfscEncrypted) {
      ifscCode = safeDecrypt(staffMember.bankIfscEncrypted) || ifscCode;
    }

    return {
      teacherName,
      employeeCode: staffMember?.employeeCode || null,
      designationName: staffMember?.designation?.name || "Teaching Faculty",
      departmentName: staffMember?.department?.name || "Academic Department",
      activeSalary,
      breakdown,
      historicalPayslips,
      bankName,
      maskedAccount,
      ifscCode,
    };
  });
}

export async function getTeacherPtmPageForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const rows = await tx
      .select({
        id: ptmEvents.id,
        eventId: ptmEvents.eventId,
        venue: ptmEvents.venue,
        bookingOpensAt: ptmEvents.bookingOpensAt,
        bookingClosesAt: ptmEvents.bookingClosesAt,
        title: events.title,
        startDate: events.startDate,
      })
      .from(ptmEvents)
      .innerJoin(events, eq(ptmEvents.eventId, events.id))
      .where(
        and(
          eq(ptmEvents.schoolId, school.id),
          ctx.role === "TEACHER" ? eq(ptmEvents.teacherUserId, ctx.userId) : undefined,
        ),
      )
      .orderBy(asc(events.startDate))
      .limit(5);

    const ptmEventSummaries = rows.map((r) => ({
      id: r.id,
      title: r.title,
      venue: r.venue,
      startDate: r.startDate ? new Date(r.startDate).toISOString() : "",
      bookingOpensAt: r.bookingOpensAt ? new Date(r.bookingOpensAt).toISOString() : "",
      bookingClosesAt: r.bookingClosesAt ? new Date(r.bookingClosesAt).toISOString() : "",
    }));

    const firstEventId = rows[0]?.id || "";
    let initialSlots: any[] = [];
    if (firstEventId) {
      const slots = await tx
        .select()
        .from(ptmSlots)
        .where(
          and(
            eq(ptmSlots.ptmEventId, firstEventId),
            eq(ptmSlots.schoolId, school.id),
          ),
        )
        .orderBy(asc(ptmSlots.startAt));

      if (slots.length > 0) {
        const slotIds = slots.map((s) => s.id);
        const bookings = await tx
          .select({
            id: ptmBookings.id,
            slotId: ptmBookings.slotId,
            studentId: ptmBookings.studentId,
            parentUserId: ptmBookings.parentUserId,
            status: ptmBookings.status,
            bookedAt: ptmBookings.bookedAt,
            teacherNote: ptmBookings.teacherNote,
            studentFirstNameEncrypted: students.firstNameEncrypted,
            studentLastNameEncrypted: students.lastNameEncrypted,
          })
          .from(ptmBookings)
          .innerJoin(students, eq(ptmBookings.studentId, students.id))
          .where(
            and(
              inArray(ptmBookings.slotId, slotIds),
              eq(ptmBookings.schoolId, school.id),
              inArray(ptmBookings.status, ["BOOKED", "HELD"]),
            ),
          );
        const bookingBySlot = new Map(bookings.map((b) => [b.slotId, b]));
        initialSlots = slots.map((s) => {
          const b = bookingBySlot.get(s.id);
          const studentName = b
            ? `${safeDecrypt(b.studentFirstNameEncrypted, "Student")} ${safeDecrypt(b.studentLastNameEncrypted)}`.trim()
            : "Student";
          return {
            id: s.id,
            ptmEventId: s.ptmEventId,
            startAt: new Date(s.startAt).toISOString(),
            endAt: new Date(s.endAt).toISOString(),
            status: s.status,
            version: s.version,
            booking: b
              ? {
                  id: b.id,
                  studentId: b.studentId,
                  studentName,
                  parentUserId: b.parentUserId,
                  status: b.status,
                  bookedAt: new Date(b.bookedAt).toISOString(),
                  teacherNote: b.teacherNote,
                }
              : null,
          };
        });
      }
    }

    return {
      ptmEventSummaries,
      firstEventId,
      initialSlots,
    };
  });
}

export async function getTeacherWeeklyTimetableForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const access = assertRouteAccess(ctx.role, "/teacher/timetable", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    throw new Error("FORBIDDEN: Teacher timetable access denied.");
  }
  const school = await requireSchool(ctx);
  const data = await getTeacherWeeklyTimetable(school.id, ctx.userId);
  return {
    ...data,
    currentUserId: ctx.userId,
  };
}

export async function getTeacherWorkStatsForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const allocations = await tx.query.sectionSubjectTeachers.findMany({
      where: and(
        eq(sectionSubjectTeachers.schoolId, school.id),
        eq(sectionSubjectTeachers.teacherId, ctx.userId),
      ),
    });

    const classSubjectIds = Array.from(
      new Set(allocations.map((a) => a.classSubjectId).filter(Boolean)),
    ) as string[];
    const sectionIds = Array.from(
      new Set(allocations.map((a) => a.sectionId).filter(Boolean)),
    ) as string[];

    let pendingHomework = 0;
    let pendingSubmissionsToGrade = 0;

    if (classSubjectIds.length > 0 && sectionIds.length > 0) {
      const teacherAssignments = await tx.query.assignments.findMany({
        where: and(
          eq(assignments.schoolId, school.id),
          inArray(assignments.classSubjectId, classSubjectIds),
          inArray(assignments.sectionId, sectionIds),
        ),
      });

      pendingHomework = teacherAssignments.filter(
        (a) => a.status === "PUBLISHED" || a.status === "DRAFT",
      ).length;

      const assignmentIds = teacherAssignments.map((a) => a.id);
      if (assignmentIds.length > 0) {
        const ungradedSubs = await tx.query.assignmentSubmissions.findMany({
          where: and(
            eq(assignmentSubmissions.schoolId, school.id),
            inArray(assignmentSubmissions.assignmentId, assignmentIds),
            isNull(assignmentSubmissions.gradedAt),
          ),
        });
        pendingSubmissionsToGrade = ungradedSubs.length;
      }
    }

    const duePlans = await tx.query.lessonPlans.findMany({
      where: and(
        eq(lessonPlans.schoolId, school.id),
        eq(lessonPlans.teacherId, ctx.userId),
        ne(lessonPlans.status, "COMPLETED"),
      ),
    });

    let topics: any[] = [];
    if (classSubjectIds.length > 0) {
      const units = await tx.query.syllabusUnits.findMany({
        where: and(
          eq(syllabusUnits.schoolId, school.id),
          inArray(syllabusUnits.classSubjectId, classSubjectIds),
        ),
      });
      const unitIds = units.map((u) => u.id);
      if (unitIds.length > 0) {
        const chapters = await tx.query.syllabusChapters.findMany({
          where: and(
            eq(syllabusChapters.schoolId, school.id),
            inArray(syllabusChapters.unitId, unitIds),
          ),
        });
        const chapterIds = chapters.map((c) => c.id);
        if (chapterIds.length > 0) {
          topics = await tx.query.syllabusTopics.findMany({
            where: and(
              eq(syllabusTopics.schoolId, school.id),
              inArray(syllabusTopics.chapterId, chapterIds),
            ),
          });
        }
      }
    }

    const completedTopics = topics.filter((t) => t.isCompleted).length;
    const syllabusProgressPct =
      topics.length > 0 ? Math.round((completedTopics / topics.length) * 100) : 0;

    return {
      pendingHomework,
      pendingSubmissionsToGrade,
      lessonPlansDue: duePlans.length,
      syllabusProgressPct,
    };
  });
}
