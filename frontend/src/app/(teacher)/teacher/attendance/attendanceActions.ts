"use server";

import { db, withTenant } from "@/db";
import {
  studentAttendance,
  sections,
  students,
  studentClassHistory,
  studentLeaveRequests,
  academicYears,
  academicCalendarEvents,
  domainEvents,
  classes,
  timetablePeriods,
  auditLogs,
  schools,
} from "@/db/schema";
import { eq, and, sql, inArray, lte, gte } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { decryptData } from "@/lib/encryption";
import { assertConsent } from "@/server/middleware/consent";
import { invalidateDashboardCache } from "@/lib/dashboardCache";
import {
  assertTeacherCanMarkAttendance,
  resolveTeacherScope,
} from "@/lib/teacherEventEngine/scopeResolver";
import {
  assertClassTeacherOverride,
  assertSubjectTeacherPermission,
  assertStudentRosterMembership,
  isAdminRole,
} from "@/lib/teacherAuthGuards";
import type { AttendanceMarkedPayload } from "@schoolmitra/domain-events";
import { recordFirstAttendanceOnboarding } from "@/lib/northStarTelemetry";
import { getClientRequestContext } from "@/lib/requestContext";
import { isStudentEffectiveOnDate } from "@schoolmitra/validators";

export type AttendanceStatus =
  | "PRESENT"
  | "ABSENT"
  | "LATE"
  | "HALF_DAY"
  | "LEAVE"
  | "HOLIDAY";

export interface WorkbenchStudent {
  studentId: string;
  rollNumber: string | null;
  firstName: string;
  lastName: string;
  admissionNumber: string;
  status: AttendanceStatus;
  remarks: string;
  isPreApprovedLeave: boolean;
  leaveReason?: string | undefined;
  attendanceRecordId?: string | null | undefined;
}

export interface WorkbenchRosterData {
  sectionId: string;
  sectionName: string;
  className: string;
  dateStr: string;
  academicYearId: string;
  isAlreadyMarked: boolean;
  students: WorkbenchStudent[];
  counts: {
    total: number;
    present: number;
    absent: number;
    late: number;
    halfDay: number;
    leave: number;
  };
}

export interface SaveAttendanceInput {
  sectionId: string;
  dateStr: string;
  periodId?: string | null | undefined;
  reason?: string | undefined;
  records: Array<{
    studentId: string;
    status: AttendanceStatus;
    remarks?: string | undefined;
  }>;
}

export interface SaveAttendanceResult {
  success: boolean;
  sectionName: string;
  className: string;
  dateStr: string;
  totalStudents: number;
  counts: {
    present: number;
    absent: number;
    late: number;
    halfDay: number;
    leave: number;
  };
  summaryToast: string;
}

/**
 * Fetches all assigned sections for the authenticated teacher.
 */
export async function getTeacherAssignedSections() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "TEACHER",
  ] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const scope = await resolveTeacherScope(ctx.userId, { tx, schoolId: school.id });
    const allowedSectionIds = Array.from(
      new Set([
        ...scope.classTeacherSections,
        ...scope.teachingSections.map((ts) => ts.sectionId),
      ])
    );

    if (allowedSectionIds.length === 0) {
      return [];
    }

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
          inArray(sections.id, allowedSectionIds)
        )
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

/**
 * Loads the section roster for attendance marking with pre-approved leaves and current marks.
 */
export async function getTeacherAttendanceRoster(
  sectionId: string,
  dateStr: string
): Promise<WorkbenchRosterData> {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "TEACHER",
  ] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    // 1. Verify Scope
    await assertTeacherCanMarkAttendance(ctx.userId, sectionId, {
      tx,
      schoolId: school.id,
    });

    // 2. Resolve Active Academic Year
    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, school.id),
        eq(academicYears.isActive, true)
      ),
    });

    if (!activeYear) {
      throw new Error("No active academic year found.");
    }

    // 3. Resolve Section and Class Metadata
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

    if (!targetSection[0]) {
      throw new Error("Section not found.");
    }

    const sectionMeta = targetSection[0];

    // 4. Parse Date bounds
    const parsedDate = new Date(dateStr);
    const startOfDay = new Date(new Date(dateStr).setHours(0, 0, 0, 0));
    const endOfDay = new Date(new Date(dateStr).setHours(23, 59, 59, 999));

    // 5. Query Roster, Existing Attendance, and Approved Leaves in parallel
    const [rosterEntries, attendanceRecords, approvedLeaves] = await Promise.all([
      tx.query.studentClassHistory.findMany({
        where: and(
          eq(studentClassHistory.sectionId, sectionId),
          eq(studentClassHistory.academicYearId, activeYear.id)
        ),
        with: {
          student: true,
        },
      }),
      tx.query.studentAttendance.findMany({
        where: and(
          eq(studentAttendance.sectionId, sectionId),
          eq(studentAttendance.academicYearId, activeYear.id),
          sql`${studentAttendance.attendanceDate} >= ${startOfDay}`,
          sql`${studentAttendance.attendanceDate} <= ${endOfDay}`
        ),
      }),
      tx.query.studentLeaveRequests.findMany({
        where: and(
          eq(studentLeaveRequests.schoolId, school.id),
          eq(studentLeaveRequests.status, "APPROVED"),
          sql`${studentLeaveRequests.startDate} <= ${endOfDay}`,
          sql`${studentLeaveRequests.endDate} >= ${startOfDay}`
        ),
      }),
    ]);

    const attendanceMap = new Map(
      attendanceRecords.map((r) => [
        r.studentId,
        { status: r.status as AttendanceStatus, remarks: r.remarks, id: r.id },
      ])
    );

    const approvedLeaveMap = new Map(
      approvedLeaves.map((l) => [l.studentId, l.reason])
    );

    let isAlreadyMarked = false;
    let presentCount = 0;
    let absentCount = 0;
    let lateCount = 0;
    let halfDayCount = 0;
    let leaveCount = 0;

    const mappedStudents: WorkbenchStudent[] = rosterEntries
      .filter((entry) =>
        isStudentEffectiveOnDate((entry.student as any)?.effectiveFromDate, dateStr),
      )
      .map((entry) => {
        const student = entry.student;
        const existingRecord = attendanceMap.get(student.id);
        const approvedReason = approvedLeaveMap.get(student.id);

        if (existingRecord) {
          isAlreadyMarked = true;
        }

        // Default: If marked, use existing mark. If approved leave exists, pre-chip LEAVE. Else default to PRESENT!
        const resolvedStatus: AttendanceStatus = existingRecord
          ? existingRecord.status
          : approvedReason
          ? "LEAVE"
          : "PRESENT";

        const resolvedRemarks = existingRecord?.remarks || (approvedReason ? `Approved Leave: ${approvedReason}` : "");

        if (resolvedStatus === "PRESENT") presentCount++;
        else if (resolvedStatus === "ABSENT") absentCount++;
        else if (resolvedStatus === "LATE") lateCount++;
        else if (resolvedStatus === "HALF_DAY") halfDayCount++;
        else if (resolvedStatus === "LEAVE") leaveCount++;

        return {
          studentId: student.id,
          rollNumber: entry.rollNumber,
          firstName: decryptData(student.firstNameEncrypted) || "Student",
          lastName: decryptData(student.lastNameEncrypted) || "",
          admissionNumber: student.admissionNumber,
          status: resolvedStatus,
          remarks: resolvedRemarks,
          isPreApprovedLeave: !!approvedReason,
          leaveReason: approvedReason || undefined,
          attendanceRecordId: existingRecord?.id || null,
        };
      })
      .sort((a, b) => {
        const rA = parseInt(a.rollNumber || "0", 10);
        const rB = parseInt(b.rollNumber || "0", 10);
        return rA - rB;
      });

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

/**
 * Saves full-section attendance idempotently, emits outbox domain event, and outputs summary toast.
 */
export async function saveTeacherAttendanceRoster(
  input: SaveAttendanceInput
): Promise<SaveAttendanceResult> {
  const { sectionId, dateStr, periodId, records } = input;

  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "TEACHER",
  ] as const);
  const school = await requireSchool(ctx);

  if (records.length === 0) {
    throw new Error("Cannot save empty attendance roster.");
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  if (dateStr > todayStr) {
    throw new Error("Cannot mark attendance for a future date.");
  }

  const dateParts = dateStr.split("-").map(Number);
  if (dateParts.length !== 3 || dateParts.some((n) => !Number.isFinite(n))) {
    throw new Error("Invalid attendance date format. Expected YYYY-MM-DD.");
  }
  const [yr, mo, dy] = dateParts as [number, number, number];
  const targetUtcMs = Date.UTC(yr, mo - 1, dy);
  const nowDate = new Date();
  const todayUtcMs = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate());
  const daysSinceDate = Math.floor((todayUtcMs - targetUtcMs) / 86_400_000);
  const isSunday = new Date(targetUtcMs).getUTCDay() === 0;

  return await withTenant(school.id, async (tx) => {
    // 0. Calendar Holiday / Non-Working Day / Sunday Guard
    if (typeof tx.query?.academicCalendarEvents?.findMany === "function") {
      const calendarEvents = await tx.query.academicCalendarEvents.findMany({
        where: and(
          eq(academicCalendarEvents.schoolId, school.id),
          eq(academicCalendarEvents.isActive, true),
          lte(academicCalendarEvents.startDate, dateStr),
          gte(academicCalendarEvents.endDate, dateStr),
        ),
      });

      const nonWorkingEvent = calendarEvents.find(
        (e: any) => !e.isWorkingDay || e.eventType === "HOLIDAY",
      );
      if (nonWorkingEvent) {
        throw new Error(
          `Cannot mark attendance on holiday or non-working day: ${nonWorkingEvent.title}.`,
        );
      }

      const workingOverride = calendarEvents.find(
        (e: any) => e.isWorkingDay === true && e.eventType !== "HOLIDAY",
      );
      if (isSunday && !workingOverride) {
        throw new Error(
          "Cannot mark attendance on Sunday unless explicitly configured as a working day in the academic calendar.",
        );
      }
    } else if (isSunday) {
      throw new Error("Cannot mark attendance on Sunday.");
    }

    // 1. Verify Scope (S16-F05)
    // - Daily homeroom roll-call (periodId == null): Condition B requires Class Teacher override (or Admin)
    // - Subject period attendance (periodId != null): Condition A requires Subject Teacher allocation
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
          eq(timetablePeriods.schoolId, school.id)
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

    // Anti-Tamper & IDOR Membership Check
    await assertStudentRosterMembership(records.map((r) => r.studentId), sectionId, school.id, tx);

    // 2. Resolve Active Academic Year
    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, school.id),
        eq(academicYears.isActive, true)
      ),
    });

    if (!activeYear) {
      throw new Error("No active academic year found.");
    }

    // 3. Resolve Section and Class Metadata
    const targetSection = await tx
      .select({
        sectionName: sections.name,
        className: classes.displayName,
      })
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

    // 3b. WP5 Effective-Date Guard: prevent attendance backfill before student joining date
    if (studentIds.length > 0 && typeof (tx.query as any)?.students?.findMany === "function") {
      const stuEffectiveRows = await tx.query.students.findMany({
        where: and(
          eq(students.schoolId, school.id),
          inArray(students.id, studentIds),
        ),
        columns: { id: true, effectiveFromDate: true },
      });
      const ineffective = stuEffectiveRows.find(
        (s: any) => !isStudentEffectiveOnDate(s.effectiveFromDate, dateStr),
      );
      if (ineffective) {
        throw new Error(
          `Cannot mark attendance for ${dateStr}: student joined on a later effective date (${ineffective.effectiveFromDate}).`,
        );
      }
    }

    // 4. Assert DPDP consent in parallel
    await Promise.all(
      records.map((r) => assertConsent(r.studentId, "attendance"))
    );

    // D1-L1: Check if any prior attendance existed for this school before this submission
    const priorAttendance = tx.query.studentAttendance?.findFirst
      ? await tx.query.studentAttendance.findFirst({
          where: eq(studentAttendance.schoolId, school.id),
          columns: { id: true },
        })
      : null;

    // 5. Fetch existing records and approved leaves for date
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
              : sql`${studentAttendance.periodId} IS NULL`
          )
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
            sql`${studentLeaveRequests.endDate} >= ${startOfDay}`
          )
        ),
    ]);

    const existingMap = new Map(existingRecords.map((r) => [r.studentId, r]));

    // 5b. Configurable Attendance Edit Window Guard (for edits past window)
    if (existingRecords.length > 0) {
      let editWindowDays = 3;
      const schoolFlags = (school as any)?.featureFlags;
      if (schoolFlags && Number.isFinite(Number(schoolFlags.attendanceEditWindowDays))) {
        editWindowDays = Math.max(0, Number(schoolFlags.attendanceEditWindowDays));
      } else if (typeof (tx.query as any)?.schools?.findFirst === "function") {
        const schoolRow = await tx.query.schools.findFirst({
          where: eq(schools.id, school.id),
          columns: { featureFlags: true },
        });
        const configuredDays = Number((schoolRow?.featureFlags as any)?.attendanceEditWindowDays);
        if (Number.isFinite(configuredDays) && configuredDays >= 0) {
          editWindowDays = configuredDays;
        }
      }

      if (daysSinceDate > editWindowDays && !isAdminRole(ctx.role) && !input.reason?.trim()) {
        throw new Error(
          `Attendance edit window (${editWindowDays} days) has expired for ${dateStr}. A non-empty reason or administrator override is required.`,
        );
      }
    }

    const approvedLeaveMap = new Map(
      approvedLeaves.map((l) => [l.studentId, l.reason])
    );

    let totalPresent = 0;
    let totalAbsent = 0;
    let totalLate = 0;
    let totalHalfDay = 0;
    let totalLeave = 0;

    const toInsert: Array<typeof studentAttendance.$inferInsert> = [];

    for (const record of records) {
      const existing = existingMap.get(record.studentId);
      const approvedReason = approvedLeaveMap.get(record.studentId);

      // Rule: Approved leave suppresses ABSENT into LEAVE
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
        // Update existing row
        await tx
          .update(studentAttendance)
          .set({
            status: finalStatus,
            markedById: ctx.userId,
            remarks: finalRemarks,
            updatedAt: new Date(),
          })
          .where(eq(studentAttendance.id, existing.id));
      } else {
        // Insert new row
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

    // D1-L1: If this is the school's first attendance record, stop the onboarding clock
    if (!priorAttendance && toInsert.length > 0) {
      try {
        await recordFirstAttendanceOnboarding({
          schoolId: school.id,
          userId: ctx.userId,
          role: ctx.role || "TEACHER",
          txDb: tx,
        });
      } catch (clockErr) {
        console.error("[NorthStarTelemetry] Error recording first attendance onboarding clock:", clockErr);
      }
    }

    // 6. Durable Outbox: Insert AttendanceMarkedEvent for cross-role consumption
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

    // 6b. Immutable Audit Log for every attendance save
    const reqCtx = getClientRequestContext();
    await tx.insert(auditLogs).values({
      userId: ctx.userId,
      userEmail: ctx.email || "[audit-system]",
      userRole: ctx.role as any,
      schoolId: school.id,
      action: "WRITE",
      tableName: "student_attendance",
      recordId: `${sectionId}:${dateStr}`,
      purposeId: "attendance",
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      metadata: {
        sectionId,
        dateStr,
        periodId: periodId || null,
        totalStudents: records.length,
        isEdit: existingRecords.length > 0,
        editReason: input.reason?.trim() || null,
      },
    });

    // 7. Invalidate dashboard counters
    await invalidateDashboardCache(school.id);

    // 8. Generate exact summary toast (e.g. "Class 8-B: 37 present, 2 absent, 1 leave")
    const parts: string[] = [];
    if (totalPresent > 0) parts.push(`${totalPresent} present`);
    if (totalAbsent > 0) parts.push(`${totalAbsent} absent`);
    if (totalLate > 0) parts.push(`${totalLate} late`);
    if (totalHalfDay > 0) parts.push(`${totalHalfDay} half-day`);
    if (totalLeave > 0) parts.push(`${totalLeave} leave`);

    const summaryToast = `${className} ${sectionName}: ${parts.join(", ")}`;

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
      summaryToast,
    };
  });
}
