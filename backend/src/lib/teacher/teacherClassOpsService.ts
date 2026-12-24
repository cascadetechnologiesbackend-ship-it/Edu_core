import type { AttendanceMarkedPayload } from "../domainEvents";
import {
  isStudentEffectiveOnDate,
  upsertIbUnitPlannerSchema,
} from "@schoolmitra/validators";
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import {
  academicCalendarEvents,
  academicTerms,
  academicYears,
  assignments,
  auditLogs,
  bellSchedule,
  classes,
  classSubjects,
  domainEvents,
  homeroomReportRemarks,
  lessonPlans,
  markEntries,
  ptmBookings,
  ptmEvents,
  ptmSlots,
  schools,
  sections,
  sectionSubjectTeachers,
  staff,
  studentAttendance,
  studentClassHistory,
  studentLeaveRequests,
  students,
  subjects,
  syllabusChapters,
  syllabusTopics,
  syllabusUnits,
  timetablePeriods,
  timetableSubstitutions,
} from "@schoolmitra/database/schema";
import { invalidateDashboardCache } from "@/lib/dashboardCache";
import { decryptData } from "@/lib/encryption";
import { upsertIbUnitPlanner } from "@/lib/ibIgcseService";
import { recordFirstAttendanceOnboarding } from "@/lib/northStarTelemetry";
import { scanContentForPII } from "@/lib/pii/scanEnforcement";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  assertClassTeacherOverride,
  assertStudent360Access,
  assertStudentRosterMembership,
  assertSubjectTeacherPermission,
  isAdminRole,
  TeacherScopeError,
} from "@/lib/teacherAuthGuards";
import {
  assertTeacherCanMarkAttendance,
  projectScopedRosterFeeStatus,
  resolveTeacherScope,
} from "@/lib/teacherEventEngine/scopeResolver";
import {
  checkSubstitutionClash,
  getDayOfWeekEnum,
} from "@/lib/teacherEventEngine/substitutionClash";
import { withTenant } from "@/lib/tenant";
import { formatFullName } from "@/lib/utils";
import { assertConsent } from "@/server/middleware/consent";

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

export async function getTeacherAssignedSectionsForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const scope = await resolveTeacherScope(ctx.userId, { tx, schoolId: school.id });
    const allowedSectionIds = Array.from(
      new Set([
        ...scope.classTeacherSections,
        ...scope.teachingSections.map((ts) => ts.sectionId),
      ]),
    );
    if (allowedSectionIds.length === 0) return [];

    const sectionRecords = await tx
      .select({
        id: sections.id,
        name: sections.name,
        classId: sections.classId,
        className: classes.displayName,
        classGrade: classes.sortOrder,
      })
      .from(sections)
      .innerJoin(classes, eq(sections.classId, classes.id))
      .where(
        and(
          eq(sections.schoolId, school.id),
          eq(sections.isActive, true),
          inArray(sections.id, allowedSectionIds),
        ),
      )
      .orderBy(classes.sortOrder, sections.name);

    return sectionRecords.map((s) => ({
      id: s.id,
      name: s.name,
      className: s.className,
      displayName: `${s.className} - ${s.name}`,
      isClassTeacher: scope.classTeacherSections.includes(s.id),
    }));
  });
}

export async function getTeacherAttendanceRosterForActor(
  sectionId: string,
  dateStr: string,
) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    await assertTeacherCanMarkAttendance(ctx.userId, sectionId, {
      tx,
      schoolId: school.id,
    });

    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, school.id),
        eq(academicYears.isActive, true),
      ),
    });
    if (!activeYear) throw new Error("No active academic year found.");

    const targetSection = await tx
      .select({
        sectionId: sections.id,
        sectionName: sections.name,
        className: classes.displayName,
      })
      .from(sections)
      .innerJoin(classes, eq(sections.classId, classes.id))
      .where(and(eq(sections.id, sectionId), eq(sections.schoolId, school.id)))
      .limit(1);
    if (!targetSection[0]) throw new Error("Section not found.");
    const sectionMeta = targetSection[0];

    const startOfDay = new Date(new Date(dateStr).setHours(0, 0, 0, 0));
    const endOfDay = new Date(new Date(dateStr).setHours(23, 59, 59, 999));

    const [rosterEntries, attendanceRecords, approvedLeaves] = await Promise.all([
      tx.query.studentClassHistory.findMany({
        where: and(
          eq(studentClassHistory.sectionId, sectionId),
          eq(studentClassHistory.academicYearId, activeYear.id),
        ),
        with: { student: true },
      }),
      tx.query.studentAttendance.findMany({
        where: and(
          eq(studentAttendance.schoolId, school.id),
          eq(studentAttendance.sectionId, sectionId),
          eq(studentAttendance.academicYearId, activeYear.id),
          sql`${studentAttendance.attendanceDate} >= ${startOfDay}`,
          sql`${studentAttendance.attendanceDate} <= ${endOfDay}`,
        ),
      }),
      tx.query.studentLeaveRequests.findMany({
        where: and(
          eq(studentLeaveRequests.schoolId, school.id),
          eq(studentLeaveRequests.status, "APPROVED"),
          sql`${studentLeaveRequests.startDate} <= ${endOfDay}`,
          sql`${studentLeaveRequests.endDate} >= ${startOfDay}`,
        ),
      }),
    ]);

    const attendanceMap = new Map(
      attendanceRecords.map((r) => [
        r.studentId,
        { status: r.status, remarks: r.remarks, id: r.id },
      ]),
    );
    const approvedLeaveMap = new Map(approvedLeaves.map((l) => [l.studentId, l.reason]));

    let isAlreadyMarked = false;
    let presentCount = 0;
    let absentCount = 0;
    let lateCount = 0;
    let halfDayCount = 0;
    let leaveCount = 0;

    const mappedStudents = rosterEntries
      .filter((entry) =>
        isStudentEffectiveOnDate((entry.student as any)?.effectiveFromDate, dateStr),
      )
      .map((entry) => {
        const student = entry.student;
        const existingRecord = attendanceMap.get(student.id);
        const approvedReason = approvedLeaveMap.get(student.id);
        if (existingRecord) isAlreadyMarked = true;

        const resolvedStatus = existingRecord
          ? existingRecord.status
          : approvedReason
            ? "LEAVE"
            : "PRESENT";
        const resolvedRemarks =
          existingRecord?.remarks ||
          (approvedReason ? `Approved Leave: ${approvedReason}` : "");

        if (resolvedStatus === "PRESENT") presentCount++;
        else if (resolvedStatus === "ABSENT") absentCount++;
        else if (resolvedStatus === "LATE") lateCount++;
        else if (resolvedStatus === "HALF_DAY") halfDayCount++;
        else if (resolvedStatus === "LEAVE") leaveCount++;

        return {
          studentId: student.id,
          rollNumber: entry.rollNumber,
          firstName: safeDecrypt(student.firstNameEncrypted, "Student"),
          lastName: safeDecrypt(student.lastNameEncrypted),
          admissionNumber: student.admissionNumber,
          status: resolvedStatus,
          remarks: resolvedRemarks,
          isPreApprovedLeave: !!approvedReason,
          leaveReason: approvedReason || undefined,
          attendanceRecordId: existingRecord?.id || null,
        };
      })
      .sort((a, b) => parseInt(a.rollNumber || "0", 10) - parseInt(b.rollNumber || "0", 10));

    return {
      sectionId,
      sectionName: sectionMeta.sectionName,
      className: sectionMeta.className,
      dateStr,
      academicYearId: activeYear.id,
      isAlreadyMarked,
      students: mappedStudents,
      counts: {
        total: mappedStudents.length,
        present: presentCount,
        absent: absentCount,
        late: lateCount,
        halfDay: halfDayCount,
        leave: leaveCount,
      },
    };
  });
}

export async function saveTeacherAttendanceRosterForActor(input: {
  sectionId: string;
  dateStr: string;
  periodId?: string | null | undefined;
  reason?: string | undefined;
  records: Array<{
    studentId: string;
    status: "PRESENT" | "ABSENT" | "LATE" | "HALF_DAY" | "LEAVE" | "HOLIDAY";
    remarks?: string | undefined;
  }>;
}) {
  const { sectionId, dateStr, periodId, records } = input;
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  if (records.length === 0) throw new Error("Cannot save empty attendance roster.");
  const todayStr = new Date().toISOString().slice(0, 10);
  if (dateStr > todayStr) throw new Error("Cannot mark attendance for a future date.");

  const dateParts = dateStr.split("-").map(Number);
  if (dateParts.length !== 3 || dateParts.some((n) => !Number.isFinite(n))) {
    throw new Error("Invalid attendance date format. Expected YYYY-MM-DD.");
  }
  const [yr, mo, dy] = dateParts as [number, number, number];
  const targetUtcMs = Date.UTC(yr, mo - 1, dy);
  const nowDate = new Date();
  const todayUtcMs = Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate(),
  );
  const daysSinceDate = Math.floor((todayUtcMs - targetUtcMs) / 86_400_000);
  const isSunday = new Date(targetUtcMs).getUTCDay() === 0;

  return await withTenant(school.id, async (tx) => {
    const calendarEvents = await tx.query.academicCalendarEvents.findMany({
      where: and(
        eq(academicCalendarEvents.schoolId, school.id),
        eq(academicCalendarEvents.isActive, true),
        lte(academicCalendarEvents.startDate, dateStr),
        gte(academicCalendarEvents.endDate, dateStr),
      ),
    });

    const nonWorkingEvent = calendarEvents.find(
      (e) => !e.isWorkingDay || e.eventType === "HOLIDAY",
    );
    if (nonWorkingEvent) {
      throw new Error(
        `Cannot mark attendance on holiday or non-working day: ${nonWorkingEvent.title}.`,
      );
    }
    const workingOverride = calendarEvents.find(
      (e) => e.isWorkingDay === true && e.eventType !== "HOLIDAY",
    );
    if (isSunday && !workingOverride) {
      throw new Error(
        "Cannot mark attendance on Sunday unless explicitly configured as a working day in the academic calendar.",
      );
    }

    if (!periodId) {
      await assertClassTeacherOverride(ctx.userId, sectionId, {
        tx,
        schoolId: school.id,
        role: ctx.role,
      });
    } else {
      const period = await tx.query.timetablePeriods.findFirst({
        where: and(
          eq(timetablePeriods.id, periodId),
          eq(timetablePeriods.schoolId, school.id),
        ),
      });
      if (period?.subjectId) {
        await assertSubjectTeacherPermission(ctx.userId, sectionId, period.subjectId, {
          tx,
          schoolId: school.id,
          role: ctx.role,
        });
      } else {
        await assertTeacherCanMarkAttendance(ctx.userId, sectionId, {
          tx,
          schoolId: school.id,
        });
      }
    }

    await assertStudentRosterMembership(
      records.map((r) => r.studentId),
      sectionId,
      school.id,
      tx,
    );

    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, school.id),
        eq(academicYears.isActive, true),
      ),
    });
    if (!activeYear) throw new Error("No active academic year found.");

    const targetSection = await tx
      .select({ sectionName: sections.name, className: classes.displayName })
      .from(sections)
      .innerJoin(classes, eq(sections.classId, classes.id))
      .where(and(eq(sections.id, sectionId), eq(sections.schoolId, school.id)))
      .limit(1);

    const sectionName = targetSection[0]?.sectionName || "Section";
    const className = targetSection[0]?.className || "Class";
    const parsedDate = new Date(dateStr);
    const startOfDay = new Date(new Date(dateStr).setHours(0, 0, 0, 0));
    const endOfDay = new Date(new Date(dateStr).setHours(23, 59, 59, 999));
    const studentIds = records.map((r) => r.studentId);

    if (studentIds.length > 0) {
      const stuEffectiveRows = await tx.query.students.findMany({
        where: and(eq(students.schoolId, school.id), inArray(students.id, studentIds)),
        columns: { id: true, effectiveFromDate: true },
      });
      const ineffective = stuEffectiveRows.find(
        (s) => !isStudentEffectiveOnDate(s.effectiveFromDate, dateStr),
      );
      if (ineffective) {
        throw new Error(
          `Cannot mark attendance for ${dateStr}: student joined on a later effective date (${ineffective.effectiveFromDate}).`,
        );
      }
    }

    await Promise.all(records.map((r) => assertConsent(r.studentId, "attendance")));

    const priorAttendance = await tx.query.studentAttendance.findFirst({
      where: eq(studentAttendance.schoolId, school.id),
      columns: { id: true },
    });

    const [existingRecords, approvedLeaves] = await Promise.all([
      tx
        .select()
        .from(studentAttendance)
        .where(
          and(
            eq(studentAttendance.schoolId, school.id),
            eq(studentAttendance.sectionId, sectionId),
            inArray(studentAttendance.studentId, studentIds),
            sql`${studentAttendance.attendanceDate} >= ${startOfDay}`,
            sql`${studentAttendance.attendanceDate} <= ${endOfDay}`,
            periodId
              ? eq(studentAttendance.periodId, periodId)
              : sql`${studentAttendance.periodId} IS NULL`,
          ),
        ),
      tx
        .select({
          studentId: studentLeaveRequests.studentId,
          reason: studentLeaveRequests.reason,
        })
        .from(studentLeaveRequests)
        .where(
          and(
            eq(studentLeaveRequests.schoolId, school.id),
            inArray(studentLeaveRequests.studentId, studentIds),
            eq(studentLeaveRequests.status, "APPROVED"),
            sql`${studentLeaveRequests.startDate} <= ${endOfDay}`,
            sql`${studentLeaveRequests.endDate} >= ${startOfDay}`,
          ),
        ),
    ]);

    const existingMap = new Map(existingRecords.map((r) => [r.studentId, r]));
    if (existingRecords.length > 0) {
      let editWindowDays = 3;
      const schoolRow = await tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
        columns: { featureFlags: true },
      });
      const configuredDays = Number(
        (schoolRow?.featureFlags as any)?.attendanceEditWindowDays,
      );
      if (Number.isFinite(configuredDays) && configuredDays >= 0) {
        editWindowDays = configuredDays;
      }
      if (daysSinceDate > editWindowDays && !isAdminRole(ctx.role) && !input.reason?.trim()) {
        throw new Error(
          `Attendance edit window (${editWindowDays} days) has expired for ${dateStr}. A non-empty reason or administrator override is required.`,
        );
      }
    }

    const approvedLeaveMap = new Map(approvedLeaves.map((l) => [l.studentId, l.reason]));

    let totalPresent = 0;
    let totalAbsent = 0;
    let totalLate = 0;
    let totalHalfDay = 0;
    let totalLeave = 0;
    const toInsert: Array<typeof studentAttendance.$inferInsert> = [];

    for (const record of records) {
      const existing = existingMap.get(record.studentId);
      const approvedReason = approvedLeaveMap.get(record.studentId);
      let finalStatus = record.status;
      if (approvedReason && finalStatus === "ABSENT") {
        finalStatus = "LEAVE";
      }

      if (finalStatus === "PRESENT") totalPresent++;
      else if (finalStatus === "ABSENT") totalAbsent++;
      else if (finalStatus === "LATE") totalLate++;
      else if (finalStatus === "HALF_DAY") totalHalfDay++;
      else if (finalStatus === "LEAVE") totalLeave++;

      const finalRemarks =
        approvedReason && finalStatus === "LEAVE"
          ? `Approved leave: ${approvedReason}`
          : record.remarks || null;

      if (existing) {
        await tx
          .update(studentAttendance)
          .set({
            status: finalStatus,
            markedById: ctx.userId,
            remarks: finalRemarks,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(studentAttendance.id, existing.id),
              eq(studentAttendance.schoolId, school.id),
            ),
          );
      } else {
        toInsert.push({
          schoolId: school.id,
          studentId: record.studentId,
          sectionId,
          academicYearId: activeYear.id,
          attendanceDate: parsedDate,
          periodId: periodId || null,
          status: finalStatus,
          source: "ROUTINE",
          markedById: ctx.userId,
          remarks: finalRemarks,
        });
      }
    }

    if (toInsert.length > 0) {
      await tx.insert(studentAttendance).values(toInsert);
    }

    if (!priorAttendance && toInsert.length > 0) {
      try {
        await recordFirstAttendanceOnboarding({
          schoolId: school.id,
          userId: ctx.userId,
          role: ctx.role || "TEACHER",
          txDb: tx,
        });
      } catch {
        // Non-blocking
      }
    }

    const domainEventPayload: AttendanceMarkedPayload = {
      sectionId,
      date: dateStr,
      totalPresent,
      totalAbsent,
      markedByUserId: ctx.userId,
    };

    await tx.insert(domainEvents).values({
      schoolId: school.id,
      aggregateId: sectionId,
      eventType: "AttendanceMarkedEvent",
      payload: {
        ...domainEventPayload,
        totalLate,
        totalHalfDay,
        totalLeave,
        totalStudents: records.length,
        periodId: periodId || null,
        studentStatuses: records.map((r) => ({
          studentId: r.studentId,
          status: r.status,
        })),
      },
      status: "PENDING",
    });

    await tx.insert(auditLogs).values({
      userId: ctx.userId,
      userEmail: ctx.email || "[audit-system]",
      userRole: ctx.role as any,
      schoolId: school.id,
      action: "WRITE",
      tableName: "student_attendance",
      recordId: `${sectionId}:${dateStr}`,
      purposeId: "attendance",
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        sectionId,
        dateStr,
        periodId: periodId || null,
        totalStudents: records.length,
        isEdit: existingRecords.length > 0,
        editReason: input.reason?.trim() || null,
      },
    });

    await invalidateDashboardCache(school.id);

    const parts: string[] = [];
    if (totalPresent > 0) parts.push(`${totalPresent} present`);
    if (totalAbsent > 0) parts.push(`${totalAbsent} absent`);
    if (totalLate > 0) parts.push(`${totalLate} late`);
    if (totalHalfDay > 0) parts.push(`${totalHalfDay} half-day`);
    if (totalLeave > 0) parts.push(`${totalLeave} leave`);

    return {
      success: true,
      sectionName,
      className,
      dateStr,
      totalStudents: records.length,
      counts: {
        present: totalPresent,
        absent: totalAbsent,
        late: totalLate,
        halfDay: totalHalfDay,
        leave: totalLeave,
      },
      summaryToast: `${className} ${sectionName}: ${parts.join(", ")}`,
    };
  });
}

export async function getTeacherPendingLeaveRequestsForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const now = new Date();

  return await withTenant(school.id, async (tx) => {
    let assignedSectionIds: string[] = [];
    if (ctx.role === "TEACHER") {
      const assignedSections = await tx
        .select({ id: sections.id })
        .from(sections)
        .where(
          and(
            eq(sections.schoolId, school.id),
            eq(sections.classTeacherId, ctx.userId),
          ),
        );
      assignedSectionIds = assignedSections.map((s) => s.id);
      if (assignedSectionIds.length === 0) return [];
    }

    const studentRows = await tx
      .select({
        id: students.id,
        firstNameEncrypted: students.firstNameEncrypted,
        lastNameEncrypted: students.lastNameEncrypted,
        rollNumber: students.rollNumber,
        currentClassId: students.currentClassId,
        currentSectionId: students.currentSectionId,
      })
      .from(students)
      .where(
        ctx.role === "TEACHER"
          ? and(
              eq(students.schoolId, school.id),
              inArray(students.currentSectionId, assignedSectionIds),
              eq(students.isActive, true),
            )
          : and(eq(students.schoolId, school.id), eq(students.isActive, true)),
      );
    if (studentRows.length === 0) return [];

    const studentMap = new Map(studentRows.map((s) => [s.id, s]));
    const studentIds = studentRows.map((s) => s.id);

    const pendingRequests = await tx
      .select({
        id: studentLeaveRequests.id,
        studentId: studentLeaveRequests.studentId,
        leaveType: studentLeaveRequests.leaveType,
        startDate: studentLeaveRequests.startDate,
        endDate: studentLeaveRequests.endDate,
        reason: studentLeaveRequests.reason,
        attachmentS3Key: studentLeaveRequests.attachmentS3Key,
        createdAt: studentLeaveRequests.createdAt,
      })
      .from(studentLeaveRequests)
      .where(
        and(
          eq(studentLeaveRequests.schoolId, school.id),
          eq(studentLeaveRequests.status, "PENDING"),
          inArray(studentLeaveRequests.studentId, studentIds),
        ),
      )
      .orderBy(studentLeaveRequests.createdAt);

    if (pendingRequests.length === 0) return [];

    const [classRows, sectionRows] = await Promise.all([
      tx.select().from(classes).where(eq(classes.schoolId, school.id)),
      tx.select().from(sections).where(eq(sections.schoolId, school.id)),
    ]);

    const classMap = new Map(classRows.map((c) => [c.id, c.displayName || c.gradeLevel]));
    const sectionMap = new Map(sectionRows.map((s) => [s.id, s.name]));

    return pendingRequests.map((req) => {
      const student = studentMap.get(req.studentId);
      const first = student ? safeDecrypt(student.firstNameEncrypted, "Student") : "Student";
      const last = student ? safeDecrypt(student.lastNameEncrypted) : "";
      const createdTime = new Date(req.createdAt).getTime();
      return {
        id: req.id,
        studentId: req.studentId,
        studentName: `${first} ${last}`.trim(),
        rollNumber: student?.rollNumber || null,
        className:
          (student?.currentClassId && classMap.get(student.currentClassId)) || "Class",
        sectionName:
          (student?.currentSectionId && sectionMap.get(student.currentSectionId)) || "",
        leaveType: req.leaveType,
        startDate: new Date(req.startDate).toISOString().slice(0, 10),
        endDate: new Date(req.endDate).toISOString().slice(0, 10),
        reason: req.reason,
        attachmentS3Key: req.attachmentS3Key || null,
        createdAt: new Date(req.createdAt).toISOString(),
        hoursPending: Math.max(0, Math.round((now.getTime() - createdTime) / 3600000)),
      };
    });
  });
}

export async function decideLeaveRequestForTeacher(
  leaveRequestId: string,
  decision: "APPROVED" | "REJECTED",
  note?: string,
) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const now = new Date();

  return await withTenant(school.id, async (tx) => {
    const [req] = await tx
      .select()
      .from(studentLeaveRequests)
      .where(
        and(
          eq(studentLeaveRequests.id, leaveRequestId),
          eq(studentLeaveRequests.schoolId, school.id),
        ),
      )
      .limit(1);

    if (!req) return { success: false, error: "Leave request not found." };
    if (req.status !== "PENDING") {
      return {
        success: false,
        error: `Leave request has already been ${req.status.toLowerCase()}.`,
      };
    }

    const [studentRow] = await tx
      .select({ currentSectionId: students.currentSectionId })
      .from(students)
      .where(and(eq(students.id, req.studentId), eq(students.schoolId, school.id)))
      .limit(1);

    if (!studentRow?.currentSectionId) {
      return { success: false, error: "Student has no assigned section." };
    }

    await assertClassTeacherOverride(ctx.userId, studentRow.currentSectionId, {
      tx,
      schoolId: school.id,
      role: ctx.role,
    });

    await tx
      .update(studentLeaveRequests)
      .set({
        status: decision,
        decidedByUserId: ctx.userId,
        decidedAt: now,
        decisionNote: note?.trim() || null,
        updatedAt: now,
      })
      .where(
        and(
          eq(studentLeaveRequests.id, leaveRequestId),
          eq(studentLeaveRequests.schoolId, school.id),
        ),
      );

    if (decision === "APPROVED") {
      const [activeYear] = await tx
        .select()
        .from(academicYears)
        .where(
          and(
            eq(academicYears.schoolId, school.id),
            eq(academicYears.isActive, true),
          ),
        )
        .limit(1);

      if (activeYear && studentRow.currentSectionId) {
        const current = new Date(req.startDate);
        const end = new Date(req.endDate);
        current.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);

        while (current <= end) {
          const dayStart = new Date(current);
          dayStart.setHours(0, 0, 0, 0);
          const dayEnd = new Date(current);
          dayEnd.setHours(23, 59, 59, 999);

          const [existingAtt] = await tx
            .select()
            .from(studentAttendance)
            .where(
              and(
                eq(studentAttendance.schoolId, school.id),
                eq(studentAttendance.studentId, req.studentId),
                sql`${studentAttendance.attendanceDate} >= ${dayStart}`,
                sql`${studentAttendance.attendanceDate} <= ${dayEnd}`,
                sql`${studentAttendance.periodId} IS NULL`,
              ),
            )
            .limit(1);

          if (existingAtt) {
            await tx
              .update(studentAttendance)
              .set({
                status: "LEAVE",
                remarks: `Approved leave: ${req.reason}`,
                updatedAt: now,
              })
              .where(
                and(
                  eq(studentAttendance.id, existingAtt.id),
                  eq(studentAttendance.schoolId, school.id),
                ),
              );
          } else {
            await tx.insert(studentAttendance).values({
              schoolId: school.id,
              studentId: req.studentId,
              sectionId: studentRow.currentSectionId,
              academicYearId: activeYear.id,
              attendanceDate: dayStart,
              status: "LEAVE",
              markedById: ctx.userId,
              remarks: `Approved leave: ${req.reason}`,
            });
          }
          current.setDate(current.getDate() + 1);
        }
      }
    }

    return {
      success: true,
      decision,
      message: `Leave request ${decision.toLowerCase()} successfully.`,
    };
  });
}

function getTimelineDayOfWeekEnum(
  date: Date,
): "MONDAY" | "TUESDAY" | "WEDNESDAY" | "THURSDAY" | "FRIDAY" | "SATURDAY" | null {
  const day = date.getDay();
  switch (day) {
    case 1:
      return "MONDAY";
    case 2:
      return "TUESDAY";
    case 3:
      return "WEDNESDAY";
    case 4:
      return "THURSDAY";
    case 5:
      return "FRIDAY";
    case 6:
      return "SATURDAY";
    default:
      return null;
  }
}

export async function getTeacherMyDayTimelineForActor(dateStr?: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  const targetDate = dateStr ? new Date(dateStr) : new Date();
  const calendarDay = targetDate.toISOString().slice(0, 10);
  const dayOfWeekEnumVal = getTimelineDayOfWeekEnum(targetDate);
  const dayOfWeekName = targetDate.toLocaleDateString("en-US", { weekday: "long" });

  return await withTenant(school.id, async (tx) => {
    const isSunday = targetDate.getDay() === 0;
    const calendarEvents = await tx.query.academicCalendarEvents.findMany({
      where: and(
        eq(academicCalendarEvents.schoolId, school.id),
        eq(academicCalendarEvents.isActive, true),
        lte(academicCalendarEvents.startDate, calendarDay),
        gte(academicCalendarEvents.endDate, calendarDay),
      ),
    });

    const nonWorkingEvent = calendarEvents.find((e) => !e.isWorkingDay);
    const workingCompEvent = calendarEvents.find((e) => e.isWorkingDay);
    const isRestDay = (isSunday && !workingCompEvent) || Boolean(nonWorkingEvent);
    const holidayTitle = nonWorkingEvent?.title || (isSunday ? "Sunday" : undefined);

    if (isRestDay) {
      return {
        date: calendarDay,
        dayOfWeek: dayOfWeekName,
        dayType: "REST_DAY" as const,
        holidayTitle,
        isWorkingDay: false,
        isRestDay: true,
        isSetupMissing: false,
        missingAllocationsSummary: [],
        timeline: [],
        syllabusTopics: [],
      };
    }

    const dayOfWeek = dayOfWeekEnumVal || "MONDAY";
    const dayPattern = dayOfWeek === "SATURDAY" ? "SATURDAY" : "WEEKDAY";

    const [bells, scheduled, scope, subs, plans, allClassSubjects] =
      await Promise.all([
        tx.query.bellSchedule.findMany({
          where: and(
            eq(bellSchedule.schoolId, school.id),
            eq(bellSchedule.isActive, true),
            isNull(bellSchedule.classId),
            eq(bellSchedule.dayPattern, dayPattern),
          ),
          orderBy: [bellSchedule.periodNumber],
        }),
        tx.query.timetablePeriods.findMany({
          where: and(
            eq(timetablePeriods.schoolId, school.id),
            eq(timetablePeriods.teacherId, ctx.userId),
            eq(timetablePeriods.dayOfWeek, dayOfWeek),
            eq(timetablePeriods.isActive, true),
          ),
          with: { section: { with: { class: true } }, subject: true },
        }),
        resolveTeacherScope(ctx.userId, { tx, schoolId: school.id }),
        tx.query.timetableSubstitutions.findMany({
          where: and(
            eq(timetableSubstitutions.schoolId, school.id),
            eq(timetableSubstitutions.date, calendarDay),
            sql`(${timetableSubstitutions.originalTeacherId} = ${ctx.userId} OR ${timetableSubstitutions.substituteTeacherId} = ${ctx.userId})`,
          ),
          with: {
            timetablePeriod: {
              with: { subject: true, section: { with: { class: true } } },
            },
            section: { with: { class: true } },
            subject: true,
          },
        }),
        tx.query.lessonPlans.findMany({
          where: and(
            eq(lessonPlans.schoolId, school.id),
            eq(lessonPlans.teacherId, ctx.userId),
            isNull(lessonPlans.deletedAt),
          ),
        }),
        tx.query.classSubjects.findMany({
          where: eq(classSubjects.schoolId, school.id),
        }),
      ]);

    const hasAllocations =
      scope.teachingSections.length > 0 || scope.classTeacherSections.length > 0;
    const isSetupMissing = hasAllocations && scheduled.length === 0;

    const missingAllocationsSummary: string[] = [];
    if (isSetupMissing) {
      const subjectIds = Array.from(new Set(scope.teachingSections.map((ts) => ts.subjectId)));
      const secRows =
        scope.allSectionIds.length > 0
          ? await tx.query.sections.findMany({
              where: and(
                eq(sections.schoolId, school.id),
                inArray(sections.id, scope.allSectionIds),
              ),
              with: { class: true },
            })
          : [];
      const subRows =
        subjectIds.length > 0
          ? await tx.query.subjects.findMany({
              where: and(
                eq(subjects.schoolId, school.id),
                inArray(subjects.id, subjectIds),
              ),
            })
          : [];
      const secMap = new Map(
        secRows.map((s) => [s.id, `${s.class?.displayName || "Class"}-${s.name}`]),
      );
      const subMap = new Map(subRows.map((s) => [s.id, s.name]));
      for (const ts of scope.teachingSections) {
        missingAllocationsSummary.push(
          `${secMap.get(ts.sectionId) || "Section"} ${subMap.get(ts.subjectId) || "Subject"}`,
        );
      }
      if (scope.classTeacherSections.length > 0 && missingAllocationsSummary.length === 0) {
        for (const csId of scope.classTeacherSections) {
          missingAllocationsSummary.push(`${secMap.get(csId) || "Homeroom Section"} (Homeroom)`);
        }
      }
    }

    const scheduledMap = new Map<number, any>(scheduled.map((p) => [p.periodNumber, p]));
    const csMap = new Map<string, string>();
    for (const cs of allClassSubjects) csMap.set(`${cs.classId}_${cs.subjectId}`, cs.id);

    const classSubjectIds = Array.from(new Set(Array.from(csMap.values())));
    const syllabusTopicsList: Array<{ id: string; title: string; classSubjectId: string }> =
      [];
    if (classSubjectIds.length > 0) {
      const units = await tx.query.syllabusUnits.findMany({
        where: and(
          eq(syllabusUnits.schoolId, school.id),
          inArray(syllabusUnits.classSubjectId, classSubjectIds),
        ),
        with: { chapters: { with: { topics: true } } },
      });
      for (const u of units) {
        for (const ch of u.chapters || []) {
          for (const t of ch.topics || []) {
            syllabusTopicsList.push({
              id: t.id,
              title: `${u.name} > ${ch.name} > ${t.name}`,
              classSubjectId: u.classSubjectId,
            });
          }
        }
      }
    }

    const nowHours = targetDate.getHours() + targetDate.getMinutes() / 60;
    const startOfDay = new Date(targetDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(targetDate);
    endOfDay.setHours(23, 59, 59, 999);

    const todayAttendance = await tx.query.studentAttendance.findMany({
      where: and(
        eq(studentAttendance.schoolId, school.id),
        gte(studentAttendance.attendanceDate, startOfDay),
        lte(studentAttendance.attendanceDate, endOfDay),
      ),
      columns: { sectionId: true },
    });
    const markedSectionsSet = new Set(todayAttendance.map((a) => a.sectionId));

    const bellList =
      bells.length > 0
        ? bells
        : Array.from({ length: 8 }, (_, i) => ({
            periodNumber: i + 1,
            name: `Period ${i + 1}`,
            startTime: `${String(8 + i).padStart(2, "0")}:00`,
            endTime: `${String(8 + i).padStart(2, "0")}:45`,
            periodType: "REGULAR" as const,
          }));

    const timeline = bellList.map((b) => {
      const scheduledPeriod = scheduledMap.get(b.periodNumber);
      const incomingCover = subs.find(
        (s) =>
          s.substituteTeacherId === ctx.userId &&
          s.timetablePeriod?.periodNumber === b.periodNumber &&
          s.status === "CONFIRMED",
      );
      const outgoingSub = scheduledPeriod
        ? subs.find(
            (s) =>
              s.timetablePeriodId === scheduledPeriod.id &&
              s.originalTeacherId === ctx.userId,
          )
        : null;

      let substitutionInfo: any = undefined;
      let effectivePeriod = scheduledPeriod;
      if (incomingCover) {
        effectivePeriod = incomingCover.timetablePeriod;
        substitutionInfo = {
          type: "INCOMING_COVER",
          partnerTeacherName: "Staff Colleague",
          status: "CONFIRMED",
        };
      } else if (outgoingSub) {
        substitutionInfo = {
          type: "OUTGOING_COVER",
          partnerTeacherName:
            outgoingSub.status === "CONFIRMED" ? "Cover Assigned" : "Awaiting Cover",
          status: outgoingSub.status,
        };
      }

      const slotStartTime = String(effectivePeriod?.startTime || b.startTime).slice(0, 5);
      const slotEndTime = String(effectivePeriod?.endTime || b.endTime).slice(0, 5);
      const [startH, startM] = slotStartTime.split(":").map(Number);
      const [endH, endM] = slotEndTime.split(":").map(Number);
      const startDec = (startH ?? 8) + (startM ?? 0) / 60;
      const endDec = (endH ?? 9) + (endM ?? 0) / 60;
      const isNow = nowHours >= startDec && nowHours < endDec;
      const isPast = nowHours >= endDec;
      const isFree =
        !effectivePeriod ||
        b.periodType === "BREAK" ||
        b.periodType === "LUNCH" ||
        b.periodType === "FREE";

      const classId = effectivePeriod?.section?.class?.id;
      const subjectId = effectivePeriod?.subject?.id;
      const classSubjectId =
        classId && subjectId ? csMap.get(`${classId}_${subjectId}`) : undefined;

      let lessonPlanInfo: any = undefined;
      if (effectivePeriod?.subjectId && classSubjectId) {
        const lp =
          plans.find(
            (p) => p.classSubjectId === classSubjectId && p.status !== "COMPLETED",
          ) || plans.find((p) => p.classSubjectId === classSubjectId);
        if (lp) {
          lessonPlanInfo = {
            id: lp.id,
            title: lp.title,
            chapterName: lp.chapterName,
            status: lp.status,
            objectives: lp.objectives,
            homework: lp.homework,
            syllabusTopicId: lp.syllabusTopicId,
          };
        }
      }

      return {
        periodNumber: b.periodNumber,
        name: b.name,
        startTime: slotStartTime,
        endTime: slotEndTime,
        periodType: b.periodType,
        isFree,
        classId,
        className:
          effectivePeriod?.section?.class?.displayName ||
          effectivePeriod?.section?.class?.name,
        sectionId: effectivePeriod?.section?.id,
        sectionName: effectivePeriod?.section?.name,
        subjectId,
        subjectName: effectivePeriod?.subject?.name,
        classSubjectId,
        roomNumber:
          effectivePeriod?.roomNumber || effectivePeriod?.section?.roomNumber || "Room 101",
        isNow,
        isPast,
        isAttendanceMarked: effectivePeriod?.section?.id
          ? markedSectionsSet.has(effectivePeriod.section.id)
          : true,
        substitution: substitutionInfo,
        lessonPlan: lessonPlanInfo,
      };
    });

    return {
      date: calendarDay,
      dayOfWeek: dayOfWeekName,
      dayType: (isSetupMissing ? "SETUP_MISSING" : "INSTRUCTIONAL") as
        | "SETUP_MISSING"
        | "INSTRUCTIONAL",
      holidayTitle,
      isWorkingDay: true,
      isRestDay: false,
      isSetupMissing,
      missingAllocationsSummary,
      timeline,
      syllabusTopics: syllabusTopicsList,
    };
  });
}

export async function completeLessonPlanForActor(payload: {
  lessonPlanId?: string | undefined;
  title?: string | undefined;
  chapterName?: string | undefined;
  classSubjectId?: string | undefined;
  sectionId?: string | undefined;
  syllabusTopicId?: string | undefined;
  objectives?: string | undefined;
  teachingMethods?: string | undefined;
  resources?: string | undefined;
  homework?: string | undefined;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  if (payload.homework) {
    try {
      const piiCheck = await scanContentForPII({
        schoolId: school.id,
        actorUserId: ctx.userId,
        surface: "teacher.classwork.complete",
        sourceTable: "lesson_plans",
        text: payload.homework,
      });
      if (piiCheck.decision === "BLOCKED") {
        return {
          success: false,
          message:
            "Homework contains sensitive personal data (PII) and cannot be submitted.",
        };
      }
    } catch {
      // Non-blocking fallback
    }
  }

  return await withTenant(school.id, async (tx) => {
    let resolvedClassSubjectId = payload.classSubjectId;
    if (payload.lessonPlanId) {
      const existingPlan = await tx.query.lessonPlans.findFirst({
        where: and(
          eq(lessonPlans.id, payload.lessonPlanId),
          eq(lessonPlans.schoolId, school.id),
        ),
      });
      if (!existingPlan) {
        throw new TeacherScopeError("Lesson plan not found.", 404, "SUBJECT_TEACHER_FORBIDDEN");
      }
      if (!resolvedClassSubjectId) resolvedClassSubjectId = existingPlan.classSubjectId;
    }

    if (!resolvedClassSubjectId && payload.sectionId) {
      const sst = await tx.query.sectionSubjectTeachers.findFirst({
        where: and(
          eq(sectionSubjectTeachers.schoolId, school.id),
          eq(sectionSubjectTeachers.sectionId, payload.sectionId),
          eq(sectionSubjectTeachers.isActive, true),
          ...(isAdminRole(ctx.role) ? [] : [eq(sectionSubjectTeachers.teacherId, ctx.userId)]),
        ),
      });
      if (sst) resolvedClassSubjectId = sst.classSubjectId;
    }

    if (!resolvedClassSubjectId) {
      throw new TeacherScopeError(
        "Class subject context is required to complete a lesson plan.",
        403,
        "SUBJECT_TEACHER_FORBIDDEN",
      );
    }

    const csRecord = await tx.query.classSubjects.findFirst({
      where: and(
        eq(classSubjects.id, resolvedClassSubjectId),
        eq(classSubjects.schoolId, school.id),
      ),
    });
    if (!csRecord) {
      throw new TeacherScopeError(
        "Class subject not found or access denied.",
        403,
        "SUBJECT_TEACHER_FORBIDDEN",
      );
    }

    if (payload.sectionId) {
      await assertSubjectTeacherPermission(ctx.userId, payload.sectionId, csRecord.subjectId, {
        tx,
        schoolId: school.id,
        role: ctx.role,
      });
    } else if (!isAdminRole(ctx.role)) {
      const scope = await resolveTeacherScope(ctx.userId, { tx, schoolId: school.id });
      const matchedSection = scope.teachingSections.find(
        (ts) => ts.classSubjectId === csRecord.id || ts.subjectId === csRecord.subjectId,
      );
      if (!matchedSection) {
        throw new TeacherScopeError(
          `Teacher is not allocated to teach subject ${csRecord.subjectId}`,
          403,
          "SUBJECT_TEACHER_FORBIDDEN",
        );
      }
      await assertSubjectTeacherPermission(
        ctx.userId,
        matchedSection.sectionId,
        csRecord.subjectId,
        { tx, schoolId: school.id, role: ctx.role },
      );
    }

    if (payload.lessonPlanId) {
      await tx
        .update(lessonPlans)
        .set({
          status: "COMPLETED",
          completedDate: new Date(),
          title: payload.title || "Daily Curriculum Lesson",
          chapterName: payload.chapterName || "Standard Unit",
          objectives: payload.objectives || null,
          teachingMethods: payload.teachingMethods || null,
          resources: payload.resources || null,
          homework: payload.homework || null,
          syllabusTopicId: payload.syllabusTopicId || null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(lessonPlans.id, payload.lessonPlanId),
            eq(lessonPlans.schoolId, school.id),
            ...(isAdminRole(ctx.role) ? [] : [eq(lessonPlans.teacherId, ctx.userId)]),
          ),
        );
    } else {
      await tx.insert(lessonPlans).values({
        schoolId: school.id,
        classSubjectId: resolvedClassSubjectId,
        teacherId: ctx.userId,
        title: payload.title || "Daily Curriculum Lesson",
        chapterName: payload.chapterName || "Standard Unit",
        objectives: payload.objectives || null,
        teachingMethods: payload.teachingMethods || null,
        resources: payload.resources || null,
        homework: payload.homework || null,
        syllabusTopicId: payload.syllabusTopicId || null,
        status: "COMPLETED",
        plannedDate: new Date(),
        completedDate: new Date(),
      });
    }

    await tx.insert(domainEvents).values({
      schoolId: school.id,
      aggregateId: ctx.userId,
      eventType: "LessonPlanCompletedEvent",
      payload: {
        teacherUserId: ctx.userId,
        lessonPlanId: payload.lessonPlanId || null,
        classSubjectId: resolvedClassSubjectId,
        syllabusTopicId: payload.syllabusTopicId || null,
        title: payload.title || "Daily Curriculum Lesson",
        completedAt: new Date().toISOString(),
        homework: payload.homework || null,
      },
      status: "PENDING",
    });

    await tx.insert(auditLogs).values({
      userId: ctx.userId,
      userEmail: ctx.email || "[audit-system]",
      userRole: ctx.role as any,
      schoolId: school.id,
      action: "WRITE",
      tableName: "lesson_plans",
      recordId: payload.lessonPlanId || resolvedClassSubjectId,
      purposeId: "curriculum_delivery",
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        lessonPlanId: payload.lessonPlanId || null,
        classSubjectId: resolvedClassSubjectId,
        sectionId: payload.sectionId || null,
        syllabusTopicId: payload.syllabusTopicId || null,
      },
    });

    return {
      success: true,
      message: "Lesson marked complete. Curriculum coverage updated.",
    };
  });
}

export async function getTeacherSectionRostersForActor(sectionIdParam?: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const scope = await resolveTeacherScope(ctx.userId, { tx, schoolId: school.id });
    if (scope.allSectionIds.length === 0) {
      return { sections: [], selectedSectionId: "", students: [] };
    }

    const sectionRows = await tx.query.sections.findMany({
      where: and(
        eq(sections.schoolId, school.id),
        inArray(sections.id, scope.allSectionIds),
        eq(sections.isActive, true),
      ),
      with: { class: true },
    });

    const sectionSummaries = sectionRows.map((sec) => ({
      id: sec.id,
      name: sec.name,
      className: sec.class?.displayName || sec.class?.gradeLevel || "Class",
      classId: sec.classId,
      roomNumber: sec.roomNumber,
      capacity: sec.capacity || 40,
      isClassTeacher: sec.classTeacherId === ctx.userId,
      studentCount: 0,
    }));

    const activeSectionId =
      sectionIdParam && scope.allSectionIds.includes(sectionIdParam)
        ? sectionIdParam
        : scope.allSectionIds[0]!;

    const [enrolled, feeProjections] = await Promise.all([
      tx.query.students.findMany({
        where: and(
          eq(students.schoolId, school.id),
          eq(students.currentSectionId, activeSectionId),
          eq(students.isActive, true),
        ),
        orderBy: [students.admissionNumber],
      }),
      projectScopedRosterFeeStatus(ctx.userId, activeSectionId, {
        tx,
        schoolId: school.id,
      }),
    ]);

    const feeStatusMap = new Map(feeProjections.map((p) => [p.studentId, p.status]));
    const studentIds = enrolled.map((s) => s.id);
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [attendanceRecords, latestAssignment] = await Promise.all([
      studentIds.length > 0
        ? tx.query.studentAttendance.findMany({
            where: and(
              eq(studentAttendance.schoolId, school.id),
              eq(studentAttendance.sectionId, activeSectionId),
              gte(studentAttendance.attendanceDate, thirtyDaysAgo),
              inArray(studentAttendance.studentId, studentIds),
            ),
          })
        : Promise.resolve([]),
      tx.query.assignments.findFirst({
        where: and(
          eq(assignments.schoolId, school.id),
          eq(assignments.sectionId, activeSectionId),
        ),
        orderBy: [desc(assignments.dueDate)],
        with: { submissions: true },
      }),
    ]);

    const attendanceByStudent = new Map<string, { present: number; total: number }>();
    for (const rec of attendanceRecords) {
      const cur = attendanceByStudent.get(rec.studentId) || { present: 0, total: 0 };
      cur.total++;
      if (rec.status === "PRESENT" || rec.status === "LATE" || rec.status === "HALF_DAY") {
        cur.present++;
      }
      attendanceByStudent.set(rec.studentId, cur);
    }

    const submissionMap = new Map<string, any>();
    if (latestAssignment?.submissions) {
      for (const sub of latestAssignment.submissions) submissionMap.set(sub.studentId, sub);
    }

    const rosterRows = enrolled.map((st) => {
      const att = attendanceByStudent.get(st.id);
      const rate =
        att && att.total > 0 ? Math.round((att.present / att.total) * 100) : 100;
      const chip: "EXCELLENT" | "AVERAGE" | "AT_RISK" =
        rate >= 85 ? "EXCELLENT" : rate >= 75 ? "AVERAGE" : "AT_RISK";

      const sub = submissionMap.get(st.id);
      let submissionInfo: any = undefined;
      if (latestAssignment) {
        let subStatus: "GRADED" | "SUBMITTED" | "LATE" | "MISSING" = "MISSING";
        if (sub) {
          if (sub.marksAwarded !== null && sub.marksAwarded !== undefined) subStatus = "GRADED";
          else if (sub.isLate) subStatus = "LATE";
          else subStatus = "SUBMITTED";
        }
        submissionInfo = {
          assignmentTitle: latestAssignment.title,
          status: subStatus,
          marksAwarded: sub?.marksAwarded || null,
          maxMarks: latestAssignment.maxMarks || 100,
        };
      }

      return {
        studentId: st.id,
        name: formatFullName(
          safeDecrypt(st.firstNameEncrypted),
          safeDecrypt(st.lastNameEncrypted),
          "Student",
        ),
        admissionNumber: st.admissionNumber,
        rollNumber: st.rollNumber,
        attendanceRate30d: rate,
        attendanceStatusChip: chip,
        feeStatus: feeStatusMap.get(st.id) || ("PAID" as const),
        latestSubmission: submissionInfo,
      };
    });

    return {
      sections: sectionSummaries,
      selectedSectionId: activeSectionId,
      students: rosterRows,
    };
  });
}

export async function getTeacherStudent360DrawerForActor(studentId: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const { scope, student, accessLevel } = await assertStudent360Access(
      ctx.userId,
      studentId,
      { tx, schoolId: school.id, role: ctx.role },
    );

    try {
      await assertConsent(studentId, "academic_records", tx);
    } catch {
      // Non-blocking fallback if unseeded
    }

    const fullName =
      `${safeDecrypt(student.firstNameEncrypted)} ${safeDecrypt(student.lastNameEncrypted)}`.trim();

    const sec = student.currentSectionId
      ? await tx.query.sections.findFirst({
          where: and(
            eq(sections.id, student.currentSectionId),
            eq(sections.schoolId, school.id),
          ),
          with: { class: true },
        })
      : null;

    let feeStatus: "PAID" | "DUE" | "OVERDUE" | null = null;
    if (accessLevel === "FULL_HOMEROOM" && student.currentSectionId) {
      const feeProjections = await projectScopedRosterFeeStatus(
        ctx.userId,
        student.currentSectionId,
        { tx, schoolId: school.id },
      );
      feeStatus = feeProjections.find((p) => p.studentId === studentId)?.status || "PAID";
    }

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [attRows, teacherAssignments, examMarks] = await Promise.all([
      tx.query.studentAttendance.findMany({
        where: and(
          eq(studentAttendance.schoolId, school.id),
          eq(studentAttendance.studentId, studentId),
          gte(studentAttendance.attendanceDate, thirtyDaysAgo),
        ),
        orderBy: [desc(studentAttendance.attendanceDate)],
      }),
      tx.query.assignments.findMany({
        where: and(
          eq(assignments.schoolId, school.id),
          sql`(${assignments.createdByTeacherId} = ${ctx.userId} OR ${assignments.sectionId} IN (${
            scope.allSectionIds.length > 0
              ? sql.join(scope.allSectionIds.map((id) => sql`${id}`), sql`, `)
              : sql`'00000000-0000-0000-0000-000000000000'`
          }))`,
        ),
        orderBy: [desc(assignments.dueDate)],
        limit: 10,
        with: {
          submissions: {
            where: (s, { eq: eqFn }) => eqFn(s.studentId, studentId),
          },
        },
      }),
      tx.query.markEntries.findMany({
        where: and(
          eq(markEntries.schoolId, school.id),
          eq(markEntries.studentId, studentId),
        ),
        with: { exam: true, subject: true },
        orderBy: [desc(markEntries.enteredAt)],
        limit: 15,
      }),
    ]);

    const attendanceCalendar = attRows.map((r) => ({
      date: new Date(r.attendanceDate).toISOString().slice(0, 10),
      status: r.status as any,
    }));
    const presentDays = attRows.filter(
      (r) => r.status === "PRESENT" || r.status === "LATE" || r.status === "HALF_DAY",
    ).length;
    const totalDays = attRows.length;
    const attendancePercent =
      totalDays > 0 ? Math.round((presentDays / totalDays) * 100) : 100;

    let filteredAssignments = teacherAssignments;
    if (accessLevel === "RESTRICTED_SUBJECT") {
      const taughtClassSubjectIds = new Set(
        scope.teachingSections
          .filter((ts) => ts.sectionId === student.currentSectionId)
          .map((ts) => ts.classSubjectId),
      );
      filteredAssignments = teacherAssignments.filter(
        (a) =>
          taughtClassSubjectIds.has(a.classSubjectId) ||
          a.createdByTeacherId === ctx.userId,
      );
    }

    let filteredExamMarks = examMarks;
    if (accessLevel === "RESTRICTED_SUBJECT") {
      const teacherTaughtSubjectIds = new Set(
        scope.teachingSections
          .filter((ts) => ts.sectionId === student.currentSectionId)
          .map((ts) => ts.subjectId),
      );
      filteredExamMarks = examMarks.filter((m) =>
        teacherTaughtSubjectIds.has(m.subjectId),
      );
    }

    let homeroomRemarksData: any = undefined;
    if (accessLevel === "FULL_HOMEROOM") {
      const latestRemarks = await tx.query.homeroomReportRemarks.findFirst({
        where: and(
          eq(homeroomReportRemarks.schoolId, school.id),
          eq(homeroomReportRemarks.studentId, studentId),
        ),
        orderBy: [desc(homeroomReportRemarks.signedOffAt)],
      });
      if (latestRemarks) {
        homeroomRemarksData = {
          remarks: latestRemarks.remarks,
          conductGrade: latestRemarks.conductGrade,
          signedOffAt: new Date(latestRemarks.signedOffAt).toISOString(),
        };
      }
    }

    return {
      studentId: student.id,
      name: fullName,
      admissionNumber: student.admissionNumber,
      rollNumber: student.rollNumber,
      className: sec?.class?.displayName || "Class",
      sectionName: sec?.name || "Section",
      accessLevel,
      feeStatus: feeStatus ?? undefined,
      attendanceCalendar,
      attendanceSummary: { totalDays, presentDays, attendancePercent },
      assignmentHistory: filteredAssignments.map((a) => {
        const sub = a.submissions?.[0];
        return {
          assignmentId: a.id,
          title: a.title,
          dueDate: new Date(a.dueDate).toISOString().slice(0, 10),
          marksAwarded: sub?.marksAwarded ?? null,
          maxMarks: a.maxMarks || 100,
          isLate: sub?.isLate || false,
          remarks: sub?.remarks || null,
        };
      }),
      examMarksHistory: filteredExamMarks.map((m) => ({
        examName: m.exam?.name || "Term Exam",
        subjectName: m.subject?.name || "Subject",
        marksObtained: m.marksObtained !== null ? Number(m.marksObtained) : null,
        isAbsent: m.isAbsent || false,
      })),
      homeroomRemarks: homeroomRemarksData,
    };
  });
}

export async function getTeacherWorkspaceScopeForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const scope = await resolveTeacherScope(ctx.userId, { tx, schoolId: school.id });

    let homeroomSection: any = null;
    if (scope.classTeacherSections.length > 0) {
      const htSectionId = scope.classTeacherSections[0]!;
      const sec = await tx.query.sections.findFirst({
        where: and(eq(sections.id, htSectionId), eq(sections.schoolId, school.id)),
        with: { class: true },
      });
      if (sec) {
        const studentCountResult = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(students)
          .where(
            and(
              eq(students.schoolId, school.id),
              eq(students.currentSectionId, sec.id),
              eq(students.isActive, true),
            ),
          );
        homeroomSection = {
          sectionId: sec.id,
          classId: sec.classId,
          className: sec.class?.displayName || sec.class?.gradeLevel || "Class",
          sectionName: sec.name,
          studentCount: studentCountResult[0]?.count ?? 0,
          roomNumber: sec.roomNumber || null,
        };
      }
    }

    const sectionIds = Array.from(new Set(scope.teachingSections.map((ts) => ts.sectionId)));
    const subjectIds = Array.from(new Set(scope.teachingSections.map((ts) => ts.subjectId)));
    const [sectionRows, subjectRows, counts] = await Promise.all([
      sectionIds.length > 0
        ? tx.query.sections.findMany({
            where: and(eq(sections.schoolId, school.id), inArray(sections.id, sectionIds)),
            with: { class: true },
          })
        : Promise.resolve([]),
      subjectIds.length > 0
        ? tx.query.subjects.findMany({
            where: and(eq(subjects.schoolId, school.id), inArray(subjects.id, subjectIds)),
          })
        : Promise.resolve([]),
      sectionIds.length > 0
        ? tx
            .select({
              sectionId: students.currentSectionId,
              count: sql<number>`count(*)::int`,
            })
            .from(students)
            .where(
              and(
                eq(students.schoolId, school.id),
                inArray(students.currentSectionId, sectionIds),
                eq(students.isActive, true),
              ),
            )
            .groupBy(students.currentSectionId)
        : Promise.resolve([]),
    ]);

    const secMap = new Map(sectionRows.map((s) => [s.id, s]));
    const subMap = new Map(subjectRows.map((s) => [s.id, s]));
    const countsBySection = new Map<string, number>();
    for (const c of counts) if (c.sectionId) countsBySection.set(c.sectionId, c.count);

    return {
      isClassTeacher: scope.classTeacherSections.length > 0,
      homeroomSection,
      subjectAllocations: scope.teachingSections.map((ts) => {
        const s = secMap.get(ts.sectionId);
        const sub = subMap.get(ts.subjectId);
        return {
          sectionId: ts.sectionId,
          classId: s?.classId || "",
          className: s?.class?.displayName || s?.class?.gradeLevel || "Class",
          sectionName: s?.name || "Section",
          classSubjectId: ts.classSubjectId,
          subjectId: ts.subjectId,
          subjectName: sub?.name || ts.subjectName || "Subject",
          isAlsoHomeroom: scope.classTeacherSections.includes(ts.sectionId),
          studentCount: countsBySection.get(ts.sectionId) ?? 0,
        };
      }),
    };
  });
}

export async function getCompiledReportCardMatrixForActor(
  sectionId: string,
  termId?: string,
) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  await assertClassTeacherOverride(ctx.userId, sectionId, {
    schoolId: school.id,
    role: ctx.role,
  });

  return await withTenant(school.id, async (tx) => {
    const sec = await tx.query.sections.findFirst({
      where: and(eq(sections.id, sectionId), eq(sections.schoolId, school.id)),
      with: { class: true },
    });
    if (!sec) throw new Error(`Section ${sectionId} not found`);

    const [termRows, classSubjectRows, scope, enrolledStudents] = await Promise.all([
      tx.query.academicTerms.findMany({
        where: eq(academicTerms.schoolId, school.id),
        orderBy: [desc(academicTerms.startDate)],
      }),
      tx.query.classSubjects.findMany({
        where: and(
          eq(classSubjects.schoolId, school.id),
          eq(classSubjects.classId, sec.classId),
        ),
        with: { subject: true },
      }),
      resolveTeacherScope(ctx.userId, { tx, schoolId: school.id }),
      tx.query.students.findMany({
        where: and(
          eq(students.schoolId, school.id),
          eq(students.currentSectionId, sectionId),
          eq(students.isActive, true),
        ),
        orderBy: [students.admissionNumber],
      }),
    ]);

    const activeTerm = termId
      ? termRows.find((t) => t.id === termId) || termRows[0] || null
      : termRows.find((t) => t.isActive) || termRows[0] || null;

    const teacherTaughtSubjectIds = new Set(
      scope.teachingSections
        .filter((ts) => ts.sectionId === sectionId)
        .map((ts) => ts.subjectId),
    );
    const subjectList = classSubjectRows.map((cs) => ({
      id: cs.subject.id,
      name: cs.subject.name,
      code: cs.subject.code || null,
      isMySubject: teacherTaughtSubjectIds.has(cs.subject.id),
    }));

    const studentIds = enrolledStudents.map((s) => s.id);
    const marksMap = new Map<
      string,
      Map<string, { marksObtained: number | null; maxMarks: number | null; isAbsent: boolean }>
    >();

    if (studentIds.length > 0) {
      const markRowList = await tx.query.markEntries.findMany({
        where: and(
          eq(markEntries.schoolId, school.id),
          inArray(markEntries.studentId, studentIds),
        ),
        with: { exam: true },
      });
      for (const m of markRowList) {
        let sMap = marksMap.get(m.studentId);
        if (!sMap) {
          sMap = new Map();
          marksMap.set(m.studentId, sMap);
        }
        sMap.set(m.subjectId, {
          marksObtained: m.marksObtained !== null ? Number(m.marksObtained) : null,
          maxMarks: 100,
          isAbsent: m.isAbsent || false,
        });
      }
    }

    const remarksMap = new Map<string, any>();
    if (studentIds.length > 0 && activeTerm) {
      const remarkRows = await tx.query.homeroomReportRemarks.findMany({
        where: and(
          eq(homeroomReportRemarks.schoolId, school.id),
          eq(homeroomReportRemarks.academicTermId, activeTerm.id),
          inArray(homeroomReportRemarks.studentId, studentIds),
        ),
        with: { signedOffBy: true },
      });
      for (const r of remarkRows) remarksMap.set(r.studentId, r);
    }

    const studentRows = enrolledStudents.map((st) => {
      const sMap = marksMap.get(st.id) || new Map();
      const subjectMarksObj: Record<string, any> = {};
      let totalObtained = 0;
      let totalMax = 0;
      for (const sub of subjectList) {
        const entry = sMap.get(sub.id) || {
          marksObtained: null,
          maxMarks: 100,
          isAbsent: false,
        };
        subjectMarksObj[sub.id] = entry;
        if (entry.marksObtained !== null && !entry.isAbsent) {
          totalObtained += entry.marksObtained;
          totalMax += entry.maxMarks || 100;
        } else if (entry.isAbsent) {
          totalMax += entry.maxMarks || 100;
        }
      }
      const percentage = totalMax > 0 ? Math.round((totalObtained / totalMax) * 100) : 0;
      const remarkEntry = remarksMap.get(st.id);

      let signedOffByName: string | null = null;
      if (remarkEntry?.signedOffBy) {
        const fn = safeDecrypt(remarkEntry.signedOffBy.firstNameEncrypted);
        const ln = safeDecrypt(remarkEntry.signedOffBy.lastNameEncrypted);
        signedOffByName =
          `${fn} ${ln}`.trim() || remarkEntry.signedOffBy.name || "Class Teacher";
      }

      return {
        studentId: st.id,
        name: formatFullName(
          safeDecrypt(st.firstNameEncrypted),
          safeDecrypt(st.lastNameEncrypted),
          "Student",
        ),
        admissionNumber: st.admissionNumber,
        rollNumber: st.rollNumber,
        marks: subjectMarksObj,
        totalMarksObtained: totalObtained,
        maxTotalMarks: totalMax,
        percentage,
        remarks: remarkEntry?.remarks || null,
        conductGrade: remarkEntry?.conductGrade || null,
        signedOffAt: remarkEntry?.signedOffAt
          ? new Date(remarkEntry.signedOffAt).toISOString()
          : null,
        signedOffByName,
      };
    });

    return {
      section: {
        id: sec.id,
        name: sec.name,
        className: sec.class?.displayName || sec.class?.gradeLevel || "Class",
        classId: sec.classId,
      },
      currentTerm: activeTerm ? { id: activeTerm.id, name: activeTerm.name } : null,
      terms: termRows.map((t) => ({ id: t.id, name: t.name })),
      subjects: subjectList,
      students: studentRows,
      canSignOff: true,
    };
  });
}

export async function saveHomeroomRemarksForActor(payload: {
  studentId: string;
  academicTermId: string;
  remarks: string;
  conductGrade?: string | null | undefined;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  if (!payload.studentId || !payload.academicTermId || !payload.remarks?.trim()) {
    throw new Error("Student, academic term, and remarks are required.");
  }

  return await withTenant(school.id, async (tx) => {
    const student = await tx.query.students.findFirst({
      where: and(eq(students.id, payload.studentId), eq(students.schoolId, school.id)),
    });
    if (!student || !student.currentSectionId) {
      throw new Error("Student not found or not assigned to a section.");
    }

    await assertClassTeacherOverride(ctx.userId, student.currentSectionId, {
      tx,
      schoolId: school.id,
      role: ctx.role,
    });

    const term = await tx.query.academicTerms.findFirst({
      where: and(
        eq(academicTerms.id, payload.academicTermId),
        eq(academicTerms.schoolId, school.id),
      ),
    });
    if (!term) throw new Error("Academic term not found.");

    const existing = await tx.query.homeroomReportRemarks.findFirst({
      where: and(
        eq(homeroomReportRemarks.schoolId, school.id),
        eq(homeroomReportRemarks.studentId, payload.studentId),
        eq(homeroomReportRemarks.academicTermId, payload.academicTermId),
      ),
    });

    if (existing) {
      await tx
        .update(homeroomReportRemarks)
        .set({
          remarks: payload.remarks.trim(),
          conductGrade: payload.conductGrade?.trim() || null,
          signedOffById: ctx.userId,
          signedOffAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(homeroomReportRemarks.id, existing.id),
            eq(homeroomReportRemarks.schoolId, school.id),
          ),
        );
    } else {
      await tx.insert(homeroomReportRemarks).values({
        schoolId: school.id,
        studentId: payload.studentId,
        academicYearId: term.academicYearId,
        academicTermId: payload.academicTermId,
        remarks: payload.remarks.trim(),
        conductGrade: payload.conductGrade?.trim() || null,
        signedOffById: ctx.userId,
        signedOffAt: new Date(),
      });
    }

    await tx.insert(auditLogs).values({
      userId: ctx.userId,
      userEmail: ctx.email || "[audit-system]",
      userRole: ctx.role as any,
      schoolId: school.id,
      action: "WRITE",
      tableName: "homeroom_report_remarks",
      recordId: payload.studentId,
      purposeId: "academic_records",
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        studentId: payload.studentId,
        academicTermId: payload.academicTermId,
        conductGrade: payload.conductGrade?.trim() || null,
        isUpdate: Boolean(existing),
      },
    });

    return {
      success: true,
      message: "Homeroom remarks and report card sign-off saved successfully.",
    };
  });
}

export async function getTeacherSubstitutionsForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const rawSubs = await tx.query.timetableSubstitutions.findMany({
      where: and(
        eq(timetableSubstitutions.schoolId, school.id),
        sql`(${timetableSubstitutions.originalTeacherId} = ${ctx.userId} OR ${timetableSubstitutions.substituteTeacherId} = ${ctx.userId})`,
      ),
      with: {
        timetablePeriod: {
          with: { subject: true, section: { with: { class: true } } },
        },
        section: { with: { class: true } },
        subject: true,
      },
      orderBy: [
        desc(timetableSubstitutions.date),
        desc(timetableSubstitutions.createdAt),
      ],
    });

    const userIds = new Set<string>();
    for (const s of rawSubs) {
      if (s.originalTeacherId) userIds.add(s.originalTeacherId);
      if (s.substituteTeacherId) userIds.add(s.substituteTeacherId);
    }

    const staffMembers =
      userIds.size > 0
        ? await tx.query.staff.findMany({
            where: and(
              eq(staff.schoolId, school.id),
              inArray(staff.userId, Array.from(userIds)),
            ),
          })
        : [];
    const teacherNameMap = new Map<string, string>();
    for (const sm of staffMembers) {
      if (sm.userId) {
        teacherNameMap.set(
          sm.userId,
          `${safeDecrypt(sm.firstNameEncrypted)} ${safeDecrypt(sm.lastNameEncrypted)}`.trim() ||
            "Staff Colleague",
        );
      }
    }

    const incoming: any[] = [];
    const outgoing: any[] = [];
    for (const s of rawSubs) {
      const isIncoming = s.substituteTeacherId === ctx.userId;
      const period = s.timetablePeriod;
      const sec = s.section || period?.section;
      const subj = s.subject || period?.subject;

      let clashInfo: { hasConflict: boolean; conflictReason?: string | undefined } = {
        hasConflict: false,
      };
      if (isIncoming && s.status === "PENDING") {
        clashInfo = await checkSubstitutionClash(s.id, ctx.userId, tx, school.id);
      }

      const otherTeacherId = isIncoming ? s.originalTeacherId : s.substituteTeacherId;
      const otherTeacherName = otherTeacherId
        ? teacherNameMap.get(otherTeacherId) ||
          (isIncoming ? "Staff Colleague" : "Awaiting Assignment")
        : "Awaiting Assignment";

      const item = {
        id: s.id,
        direction: (isIncoming ? "INCOMING" : "OUTGOING") as "INCOMING" | "OUTGOING",
        date: s.date,
        timetablePeriodId: s.timetablePeriodId,
        periodNumber: period?.periodNumber || 1,
        startTime: period?.startTime || "09:00",
        endTime: period?.endTime || "09:45",
        className: sec?.class?.displayName || sec?.class?.gradeLevel || "Class",
        sectionName: sec?.name || "Section",
        sectionId: s.sectionId,
        subjectName: subj?.name || "General",
        otherTeacherId: otherTeacherId || "",
        otherTeacherName,
        reason: s.reason,
        status: s.status as "PENDING" | "CONFIRMED" | "CANCELLED",
        hasConflict: clashInfo.hasConflict,
        conflictReason: clashInfo.conflictReason,
        createdAt: s.createdAt
          ? new Date(s.createdAt).toISOString()
          : new Date().toISOString(),
      };
      if (isIncoming) incoming.push(item);
      else outgoing.push(item);
    }

    return { incoming, outgoing };
  });
}

export async function getTeacherTimetablePeriodsForDateForActor(dateStr: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const targetDate = new Date(`${dateStr}T12:00:00Z`);
  const dayOfWeek = getDayOfWeekEnum(targetDate);

  return await withTenant(school.id, async (tx) => {
    const periods = await tx.query.timetablePeriods.findMany({
      where: and(
        eq(timetablePeriods.schoolId, school.id),
        eq(timetablePeriods.teacherId, ctx.userId),
        eq(timetablePeriods.dayOfWeek, dayOfWeek),
        eq(timetablePeriods.isActive, true),
      ),
      with: { section: { with: { class: true } }, subject: true },
      orderBy: [timetablePeriods.periodNumber],
    });

    return periods.map((p) => ({
      id: p.id,
      periodNumber: p.periodNumber,
      startTime: p.startTime,
      endTime: p.endTime,
      className: p.section?.class?.displayName || p.section?.class?.gradeLevel || "Class",
      sectionName: p.section?.name || "Section",
      subjectName: p.subject?.name || "Subject",
    }));
  });
}

export async function requestAbsenceCoverageForActor(input: {
  date: string;
  timetablePeriodIds: string[];
  reason: string;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  if (!input.date || !input.timetablePeriodIds?.length) {
    throw new Error("Please specify date and select at least one period for absence cover");
  }

  return await withTenant(school.id, async (tx) => {
    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, school.id),
        eq(academicYears.isActive, true),
      ),
    });
    if (!activeYear) throw new Error("No active academic year found");

    const periods = await tx.query.timetablePeriods.findMany({
      where: and(
        eq(timetablePeriods.schoolId, school.id),
        inArray(timetablePeriods.id, input.timetablePeriodIds),
        eq(timetablePeriods.teacherId, ctx.userId),
      ),
    });
    if (periods.length === 0) {
      throw new Error("None of the selected periods belong to your schedule");
    }

    const createdIds: string[] = [];
    for (const p of periods) {
      const existing = await tx.query.timetableSubstitutions.findFirst({
        where: and(
          eq(timetableSubstitutions.schoolId, school.id),
          eq(timetableSubstitutions.date, input.date),
          eq(timetableSubstitutions.sectionId, p.sectionId),
          eq(timetableSubstitutions.timetablePeriodId, p.id),
        ),
      });
      if (existing) {
        if (existing.status === "CANCELLED") {
          await tx
            .update(timetableSubstitutions)
            .set({
              status: "PENDING",
              substituteTeacherId: null,
              reason: input.reason,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(timetableSubstitutions.id, existing.id),
                eq(timetableSubstitutions.schoolId, school.id),
              ),
            );
        }
        createdIds.push(existing.id);
      } else {
        const [inserted] = await tx
          .insert(timetableSubstitutions)
          .values({
            schoolId: school.id,
            academicYearId: activeYear.id,
            date: input.date,
            timetablePeriodId: p.id,
            sectionId: p.sectionId,
            originalTeacherId: ctx.userId,
            substituteTeacherId: null,
            subjectId: p.subjectId,
            reason: input.reason,
            status: "PENDING",
          })
          .returning({ id: timetableSubstitutions.id });
        if (inserted?.id) createdIds.push(inserted.id);
      }
    }

    return {
      success: true,
      createdCount: createdIds.length,
      createdIds,
    };
  });
}

export async function acceptSubstitutionForActor(substitutionId: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const sub = await tx.query.timetableSubstitutions.findFirst({
      where: and(
        eq(timetableSubstitutions.schoolId, school.id),
        eq(timetableSubstitutions.id, substitutionId),
      ),
    });
    if (!sub) throw new Error("Substitution request not found");
    if (sub.substituteTeacherId !== ctx.userId) {
      throw new Error(
        "Unauthorized: you are not the assigned substitute teacher for this request",
      );
    }
    if (sub.status !== "PENDING") {
      throw new Error(`Cannot accept substitution in status ${sub.status}`);
    }

    const clash = await checkSubstitutionClash(substitutionId, ctx.userId, tx, school.id);
    if (clash.hasConflict) {
      throw new Error(
        `Cannot accept substitution: schedule conflict detected. ${clash.conflictReason}`,
      );
    }

    await tx
      .update(timetableSubstitutions)
      .set({ status: "CONFIRMED", updatedAt: new Date() })
      .where(
        and(
          eq(timetableSubstitutions.schoolId, school.id),
          eq(timetableSubstitutions.id, substitutionId),
        ),
      );

    return { success: true, substitutionId, status: "CONFIRMED" as const };
  });
}

export async function declineSubstitutionForActor(
  substitutionId: string,
  _reason?: string,
) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const sub = await tx.query.timetableSubstitutions.findFirst({
      where: and(
        eq(timetableSubstitutions.schoolId, school.id),
        eq(timetableSubstitutions.id, substitutionId),
      ),
    });
    if (!sub) throw new Error("Substitution request not found");
    if (sub.substituteTeacherId !== ctx.userId) {
      throw new Error(
        "Unauthorized: you are not the assigned substitute teacher for this request",
      );
    }
    if (sub.status !== "PENDING") {
      throw new Error(`Cannot decline substitution in status ${sub.status}`);
    }

    await tx
      .update(timetableSubstitutions)
      .set({
        substituteTeacherId: null,
        status: "PENDING",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(timetableSubstitutions.schoolId, school.id),
          eq(timetableSubstitutions.id, substitutionId),
        ),
      );

    return {
      success: true,
      substitutionId,
      status: "PENDING" as const,
      unassigned: true,
      message: "Substitution declined and returned to unassigned pool.",
    };
  });
}

export async function cancelAbsenceRequestForActor(substitutionId: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const sub = await tx.query.timetableSubstitutions.findFirst({
      where: and(
        eq(timetableSubstitutions.schoolId, school.id),
        eq(timetableSubstitutions.id, substitutionId),
      ),
    });
    if (!sub) throw new Error("Substitution not found");
    if (sub.originalTeacherId !== ctx.userId) {
      throw new Error("Unauthorized: you can only cancel your own absence requests");
    }

    await tx
      .update(timetableSubstitutions)
      .set({ status: "CANCELLED", updatedAt: new Date() })
      .where(
        and(
          eq(timetableSubstitutions.schoolId, school.id),
          eq(timetableSubstitutions.id, substitutionId),
        ),
      );

    return { success: true, substitutionId, status: "CANCELLED" as const };
  });
}

export async function publishPTMSlotsForActor(input: {
  eventId: string;
  classId?: string | undefined;
  teacherUserId?: string | undefined;
  venue?: string | undefined;
  bookingOpensAt: string;
  bookingClosesAt: string;
  slotMinutes?: number | undefined;
  slots: { startAt: string; endAt: string }[];
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const teacherId = input.teacherUserId || ctx.userId;

  if (
    !input.eventId ||
    !input.bookingOpensAt ||
    !input.bookingClosesAt ||
    !input.slots?.length
  ) {
    return {
      success: false,
      error: "Please provide event ID, booking window, and at least one slot.",
    };
  }
  const opensAt = new Date(input.bookingOpensAt);
  const closesAt = new Date(input.bookingClosesAt);
  const slotMinutes = input.slotMinutes ?? 10;
  if (isNaN(opensAt.getTime()) || isNaN(closesAt.getTime())) {
    return { success: false, error: "Invalid booking window date format." };
  }
  if (opensAt >= closesAt) {
    return { success: false, error: "Booking opens time must be before closes time." };
  }

  return await withTenant(school.id, async (tx) => {
    const [ptmEvent] = await tx
      .insert(ptmEvents)
      .values({
        schoolId: school.id,
        eventId: input.eventId,
        classId: input.classId || null,
        teacherUserId: teacherId,
        venue: input.venue?.trim() || null,
        bookingOpensAt: opensAt,
        bookingClosesAt: closesAt,
        slotMinutes,
      })
      .returning({ id: ptmEvents.id });
    if (!ptmEvent) return { success: false, error: "Failed to create PTM event." };

    const slotValues = input.slots.map((s) => ({
      schoolId: school.id,
      ptmEventId: ptmEvent.id,
      teacherUserId: teacherId,
      startAt: new Date(s.startAt),
      endAt: new Date(s.endAt),
      status: "FREE" as const,
      version: 1,
    }));
    await tx.insert(ptmSlots).values(slotValues);

    return {
      success: true,
      ptmEventId: ptmEvent.id,
      slotsCreated: slotValues.length,
      message: `Published ${slotValues.length} PTM slots successfully.`,
    };
  });
}

export async function getTeacherPTMSlotsForActor(ptmEventId: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const slots = await tx
      .select()
      .from(ptmSlots)
      .where(
        and(eq(ptmSlots.ptmEventId, ptmEventId), eq(ptmSlots.schoolId, school.id)),
      )
      .orderBy(asc(ptmSlots.startAt));
    if (slots.length === 0) return [];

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

    return slots.map((s) => {
      const b = bookingBySlot.get(s.id);
      const studentName = b
        ? `${safeDecrypt(b.studentFirstNameEncrypted, "Student")} ${safeDecrypt(b.studentLastNameEncrypted)}`.trim()
        : "Student";
      return {
        id: s.id,
        ptmEventId: s.ptmEventId,
        startAt: new Date(s.startAt).toISOString(),
        endAt: new Date(s.endAt).toISOString(),
        status: s.status as "FREE" | "BOOKED" | "BLOCKED",
        version: s.version,
        booking: b
          ? {
              id: b.id,
              studentId: b.studentId,
              studentName,
              parentUserId: b.parentUserId,
              status: b.status as "BOOKED" | "HELD",
              bookedAt: new Date(b.bookedAt).toISOString(),
              teacherNote: b.teacherNote,
            }
          : null,
      };
    });
  });
}

export async function markPTMSlotHeldForActor(bookingId: string, teacherNote?: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [booking] = await tx
      .select()
      .from(ptmBookings)
      .where(and(eq(ptmBookings.id, bookingId), eq(ptmBookings.schoolId, school.id)))
      .limit(1);
    if (!booking) return { success: false, error: "Booking not found." };
    if (booking.status !== "BOOKED") {
      return { success: false, error: "Only active booked slots can be marked held." };
    }

    await tx
      .update(ptmBookings)
      .set({
        status: "HELD",
        teacherNote: teacherNote?.trim() || null,
      })
      .where(and(eq(ptmBookings.id, bookingId), eq(ptmBookings.schoolId, school.id)));

    return { success: true, message: "PTM meeting marked as completed." };
  });
}

export async function saveIbUnitPlannerForTeacher(input: {
  id?: string | undefined;
  classId: string;
  subjectId: string;
  statementOfInquiry: string;
  keyConcepts: string[];
  relatedConcepts?: string | null | undefined;
  globalContext?: string | null | undefined;
  atlSkills: string[];
  learningOutcomes?: string | null | undefined;
  resources?: string | null | undefined;
  status: "DRAFT" | "COLLABORATED" | "REFLECTED";
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const parsed = upsertIbUnitPlannerSchema.parse(input);
  return await upsertIbUnitPlanner(school.id, parsed, {
    userId: ctx.userId,
    email: ctx.email || "teacher@schoolmitra.internal",
    role: ctx.role,
  });
}

export async function getTeacherSyllabusDataForActor(selectedClassSubjectId?: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [sstRows, csRows] = await Promise.all([
      tx.query.sectionSubjectTeachers.findMany({
        where: and(
          eq(sectionSubjectTeachers.schoolId, school.id),
          ctx.role === "TEACHER"
            ? eq(sectionSubjectTeachers.teacherId, ctx.userId)
            : undefined,
        ),
        with: { classSubject: { with: { subject: true, class: true } } },
      }),
      tx.query.classSubjects.findMany({
        where: and(
          eq(classSubjects.schoolId, school.id),
          ctx.role === "TEACHER"
            ? eq(classSubjects.assignedTeacherId, ctx.userId)
            : undefined,
        ),
        with: { subject: true, class: true },
      }),
    ]);

    const subjectMap = new Map<
      string,
      { classSubjectId: string; className: string; subjectName: string }
    >();
    for (const sst of sstRows) {
      if (!sst.classSubject) continue;
      const cs = sst.classSubject;
      subjectMap.set(cs.id, {
        classSubjectId: cs.id,
        className: cs.class?.displayName || cs.class?.gradeLevel || "Class",
        subjectName: cs.subject?.name || "Subject",
      });
    }
    for (const cs of csRows) {
      if (!subjectMap.has(cs.id)) {
        subjectMap.set(cs.id, {
          classSubjectId: cs.id,
          className: cs.class?.displayName || cs.class?.gradeLevel || "Class",
          subjectName: cs.subject?.name || "Subject",
        });
      }
    }

    if (subjectMap.size === 0) {
      const allCS = await tx.query.classSubjects.findMany({
        where: eq(classSubjects.schoolId, school.id),
        with: { subject: true, class: true },
        limit: 10,
      });
      for (const cs of allCS) {
        subjectMap.set(cs.id, {
          classSubjectId: cs.id,
          className: cs.class?.displayName || cs.class?.gradeLevel || "Class",
          subjectName: cs.subject?.name || "Subject",
        });
      }
    }

    const availableSubjectsList = Array.from(subjectMap.values());
    const activeClassSubjectId =
      selectedClassSubjectId && subjectMap.has(selectedClassSubjectId)
        ? selectedClassSubjectId
        : availableSubjectsList[0]?.classSubjectId;

    if (!activeClassSubjectId) {
      return {
        subjects: [],
        selectedSubject: null,
        units: [],
        overallProgress: {
          totalUnits: 0,
          totalChapters: 0,
          totalTopics: 0,
          taughtTopics: 0,
          progressPercent: 0,
        },
        paceInsight: {
          status: "ON_TRACK" as const,
          progressPercent: 0,
          expectedPercent: 50,
          message: "No syllabus curriculum configured yet.",
          messageHi: "अभी कोई पाठ्यक्रम कॉन्फ़िगर नहीं किया गया है।",
        },
      };
    }

    const [completedPlans, unitRows] = await Promise.all([
      tx.query.lessonPlans.findMany({
        where: and(
          eq(lessonPlans.schoolId, school.id),
          eq(lessonPlans.classSubjectId, activeClassSubjectId),
          eq(lessonPlans.status, "COMPLETED"),
          isNull(lessonPlans.deletedAt),
        ),
      }),
      tx.query.syllabusUnits.findMany({
        where: and(
          eq(syllabusUnits.schoolId, school.id),
          eq(syllabusUnits.classSubjectId, activeClassSubjectId),
          eq(syllabusUnits.isActive, true),
          isNull(syllabusUnits.deletedAt),
        ),
        orderBy: [asc(syllabusUnits.sortOrder)],
        with: {
          chapters: {
            where: (ch, { and: andFn, eq: eqFn, isNull: isNullFn }) =>
              andFn(eqFn(ch.isActive, true), isNullFn(ch.deletedAt)),
            orderBy: (ch, { asc: ascFn }) => [ascFn(ch.sortOrder)],
            with: {
              topics: {
                where: (tp, { and: andFn, eq: eqFn, isNull: isNullFn }) =>
                  andFn(eqFn(tp.isActive, true), isNullFn(tp.deletedAt)),
                orderBy: (tp, { asc: ascFn }) => [ascFn(tp.sortOrder)],
              },
            },
          },
        },
      }),
    ]);

    const taughtTopicIds = new Map<string, string>();
    for (const plan of completedPlans) {
      if (plan.syllabusTopicId) {
        taughtTopicIds.set(
          plan.syllabusTopicId,
          plan.completedDate
            ? new Date(plan.completedDate).toISOString()
            : new Date().toISOString(),
        );
      }
    }

    let overallTopicsCount = 0;
    let overallTaughtCount = 0;
    let overallChaptersCount = 0;

    const units = unitRows.map((u) => {
      let unitTotalTopics = 0;
      let unitTaughtTopics = 0;
      const chapters = (u.chapters || []).map((ch) => {
        overallChaptersCount++;
        const topics = (ch.topics || []).map((t: any) => {
          overallTopicsCount++;
          unitTotalTopics++;
          const isTaught = taughtTopicIds.has(t.id);
          if (isTaught) {
            overallTaughtCount++;
            unitTaughtTopics++;
          }
          return {
            id: t.id,
            name: t.name || t.title || "Topic",
            description: t.description || null,
            sortOrder: t.sortOrder || 1,
            estimatedPeriods: t.estimatedPeriods || 1,
            isTaught,
            taughtDate: taughtTopicIds.get(t.id) || null,
          };
        });
        const chTaught = topics.filter((t) => t.isTaught).length;
        const chTotal = topics.length;
        return {
          id: ch.id,
          name: ch.name || "Chapter",
          ncertReference: ch.ncertReference || null,
          sortOrder: ch.sortOrder || 1,
          topics,
          totalTopics: chTotal,
          taughtTopics: chTaught,
          progressPercent: chTotal > 0 ? Math.round((chTaught / chTotal) * 100) : 0,
        };
      });

      return {
        id: u.id,
        name: u.name || "Unit",
        description: u.description || null,
        sortOrder: u.sortOrder || 1,
        chapters,
        totalTopics: unitTotalTopics,
        taughtTopics: unitTaughtTopics,
        progressPercent:
          unitTotalTopics > 0 ? Math.round((unitTaughtTopics / unitTotalTopics) * 100) : 0,
      };
    });

    const overallProgressPercent =
      overallTopicsCount > 0
        ? Math.round((overallTaughtCount / overallTopicsCount) * 100)
        : 0;
    const month = new Date().getMonth();
    const elapsedMonths = Math.max(0, (month + 9) % 12);
    const expectedPercent = Math.min(
      100,
      Math.max(10, Math.round((elapsedMonths / 10) * 100)),
    );

    let status: "AHEAD" | "ON_TRACK" | "BEHIND" = "ON_TRACK";
    let message = `Curriculum pace is on track (${overallProgressPercent}% covered vs ${expectedPercent}% expected for this term).`;
    let messageHi = `पाठ्यक्रम गति समय पर है (${overallProgressPercent}% पूर्ण बनाम ${expectedPercent}% अपेक्षित)।`;
    if (overallProgressPercent >= expectedPercent + 10) {
      status = "AHEAD";
      message = `Curriculum pace is ahead of schedule (${overallProgressPercent}% covered vs ${expectedPercent}% expected).`;
      messageHi = `पाठ्यक्रम गति निर्धारित लक्ष्य से आगे है (${overallProgressPercent}% पूर्ण बनाम ${expectedPercent}% अपेक्षित)।`;
    } else if (overallProgressPercent < expectedPercent - 15) {
      status = "BEHIND";
      message = `Curriculum coverage is slightly behind schedule (${overallProgressPercent}% covered vs ${expectedPercent}% expected). Additional periods recommended.`;
      messageHi = `पाठ्यक्रम कवरेज अपेक्षित गति से धीमा है (${overallProgressPercent}% पूर्ण बनाम ${expectedPercent}% अपेक्षित)।`;
    }

    const subjectsSummary = availableSubjectsList.map((s) => ({
      classSubjectId: s.classSubjectId,
      className: s.className,
      subjectName: s.subjectName,
      totalTopics: s.classSubjectId === activeClassSubjectId ? overallTopicsCount : 0,
      taughtTopics: s.classSubjectId === activeClassSubjectId ? overallTaughtCount : 0,
      progressPercent:
        s.classSubjectId === activeClassSubjectId ? overallProgressPercent : 0,
    }));

    return {
      subjects: subjectsSummary,
      selectedSubject:
        subjectsSummary.find((s) => s.classSubjectId === activeClassSubjectId) || null,
      units,
      overallProgress: {
        totalUnits: units.length,
        totalChapters: overallChaptersCount,
        totalTopics: overallTopicsCount,
        taughtTopics: overallTaughtCount,
        progressPercent: overallProgressPercent,
      },
      paceInsight: {
        status,
        progressPercent: overallProgressPercent,
        expectedPercent,
        message,
        messageHi,
      },
    };
  });
}

export async function markTopicTaughtForActor(input: {
  topicId: string;
  isTaught: boolean;
  taughtDate?: string | Date | undefined;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const topic = await tx.query.syllabusTopics.findFirst({
      where: and(
        eq(syllabusTopics.schoolId, school.id),
        eq(syllabusTopics.id, input.topicId),
      ),
      with: { chapter: { with: { unit: true } } },
    });
    if (!topic || !topic.chapter?.unit?.classSubjectId) {
      throw new Error("Syllabus topic not found.");
    }

    const classSubjectId = topic.chapter.unit.classSubjectId;
    if (ctx.role === "TEACHER") {
      const [isAllocated, isClassSubjectAssigned] = await Promise.all([
        tx.query.sectionSubjectTeachers.findFirst({
          where: and(
            eq(sectionSubjectTeachers.schoolId, school.id),
            eq(sectionSubjectTeachers.teacherId, ctx.userId),
            eq(sectionSubjectTeachers.classSubjectId, classSubjectId),
          ),
        }),
        tx.query.classSubjects.findFirst({
          where: and(
            eq(classSubjects.schoolId, school.id),
            eq(classSubjects.id, classSubjectId),
            eq(classSubjects.assignedTeacherId, ctx.userId),
          ),
        }),
      ]);
      if (!isAllocated && !isClassSubjectAssigned) {
        throw new Error(
          "Unauthorized: Teacher is not allocated to teach this subject.",
        );
      }
    }

    const effectiveDate = input.isTaught
      ? input.taughtDate
        ? new Date(input.taughtDate)
        : new Date()
      : null;

    if (input.isTaught) {
      const existingPlan = await tx.query.lessonPlans.findFirst({
        where: and(
          eq(lessonPlans.schoolId, school.id),
          eq(lessonPlans.classSubjectId, classSubjectId),
          eq(lessonPlans.syllabusTopicId, topic.id),
          isNull(lessonPlans.deletedAt),
        ),
      });

      if (existingPlan) {
        await tx
          .update(lessonPlans)
          .set({
            status: "COMPLETED",
            completedDate: effectiveDate,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(lessonPlans.schoolId, school.id),
              eq(lessonPlans.id, existingPlan.id),
            ),
          );
      } else {
        await tx.insert(lessonPlans).values({
          schoolId: school.id,
          classSubjectId,
          teacherId: ctx.userId,
          syllabusTopicId: topic.id,
          title: topic.name,
          chapterName: topic.chapter.name,
          status: "COMPLETED",
          completedDate: effectiveDate,
        });
      }

      await tx.insert(domainEvents).values({
        schoolId: school.id,
        aggregateId: topic.id,
        eventType: "SyllabusTopicCoveredEvent",
        payload: {
          topicId: topic.id,
          topicTitle: topic.name,
          classSubjectId,
          schoolId: school.id,
          teacherUserId: ctx.userId,
          coveredAt: effectiveDate
            ? new Date(effectiveDate).toISOString()
            : undefined,
        },
        status: "PENDING",
      });
    } else {
      await tx
        .update(lessonPlans)
        .set({ status: "PLANNED", completedDate: null, updatedAt: new Date() })
        .where(
          and(
            eq(lessonPlans.schoolId, school.id),
            eq(lessonPlans.classSubjectId, classSubjectId),
            eq(lessonPlans.syllabusTopicId, topic.id),
            isNull(lessonPlans.deletedAt),
          ),
        );
    }

    return {
      success: true,
      isTaught: input.isTaught,
      taughtDate: effectiveDate ? new Date(effectiveDate).toISOString() : null,
      message: input.isTaught ? "Topic marked as covered." : "Topic marked as pending.",
    };
  });
}
