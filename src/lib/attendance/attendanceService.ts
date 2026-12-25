import { withTenant } from "@schoolmitra/database";
import {
  sections,
  studentClassHistory,
  students,
  studentAttendance,
  studentLeaveRequests,
  academicYears,
  classSubjects,
  sectionSubjectTeachers,
  staff,
  staffAttendance,
} from "@schoolmitra/database/schema";
import { eq, and, sql, inArray, gte, lte, isNull } from "drizzle-orm";
import { decryptData } from "@/lib/encryption";
import { logAuditEvent } from "@/lib/auditLogger";
import { assertConsent } from "@/server/middleware/consent";
import { invalidateDashboardCache } from "@/lib/dashboardCache";
import { recordFirstAttendanceOnboarding } from "@/lib/northStarTelemetry";
import {
  isStudentEffectiveOnDate,
  normalizeEffectiveDateOnly,
} from "@schoolmitra/validators";
import { TRPCError } from "@trpc/server";

export const ALLOWED_STUDENT_ATTENDANCE_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "VICE_PRINCIPAL",
  "TEACHER",
] as const;

export const ALLOWED_STAFF_ATTENDANCE_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "VICE_PRINCIPAL",
  "HR_MANAGER",
] as const;

export interface AttendanceActor {
  schoolId: string;
  userId: string;
  role: string;
  email?: string;
}

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) || "";
  } catch {
    return "";
  }
}

function assertRole(role: string, allowed: readonly string[], actionLabel: string) {
  if (!allowed.includes(role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `Access Denied: You do not have permission to ${actionLabel}.`,
    });
  }
}

/**
 * Verifies section existence within caller's tenant AND enforces that TEACHER
 * callers are assigned to the section (classTeacherId, sectionSubjectTeachers,
 * or class-level classSubjects).
 */
export async function assertTeacherSectionAccess(
  tx: any,
  schoolId: string,
  userId: string,
  role: string,
  sectionId: string,
) {
  const section = await tx.query.sections.findFirst({
    where: and(
      eq(sections.id, sectionId),
      eq(sections.schoolId, schoolId),
      eq(sections.isActive, true),
    ),
  });

  if (!section) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Section not found in your school.",
    });
  }

  if (["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "VICE_PRINCIPAL"].includes(role)) {
    return section;
  }

  if (role !== "TEACHER") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Access Denied: You do not have permission to access section attendance.",
    });
  }

  if (section.classTeacherId === userId) {
    return section;
  }

  const sstAlloc = await tx.query.sectionSubjectTeachers.findFirst({
    where: and(
      eq(sectionSubjectTeachers.schoolId, schoolId),
      eq(sectionSubjectTeachers.sectionId, sectionId),
      eq(sectionSubjectTeachers.teacherId, userId),
      eq(sectionSubjectTeachers.isActive, true),
      isNull(sectionSubjectTeachers.effectiveTo),
    ),
  });
  if (sstAlloc) {
    return section;
  }

  const classSubjAlloc = await tx.query.classSubjects.findFirst({
    where: and(
      eq(classSubjects.schoolId, schoolId),
      eq(classSubjects.classId, section.classId),
      eq(classSubjects.assignedTeacherId, userId),
    ),
  });
  if (classSubjAlloc) {
    return section;
  }

  throw new TRPCError({
    code: "FORBIDDEN",
    message: "Access Denied: You can only view or mark attendance for your assigned sections.",
  });
}

export async function getAssignedSectionsForActor(actor: AttendanceActor) {
  assertRole(actor.role, ALLOWED_STUDENT_ATTENDANCE_ROLES, "view section attendance");

  return await withTenant(actor.schoolId, async (tx) => {
    if (["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "VICE_PRINCIPAL"].includes(actor.role)) {
      return await tx.query.sections.findMany({
        where: and(eq(sections.isActive, true), eq(sections.schoolId, actor.schoolId)),
        with: { class: true },
        orderBy: [sections.name],
      });
    }

    const [classTeacherSections, sstAllocs, csAllocs] = await Promise.all([
      tx.query.sections.findMany({
        where: and(
          eq(sections.isActive, true),
          eq(sections.schoolId, actor.schoolId),
          eq(sections.classTeacherId, actor.userId),
        ),
        with: { class: true },
      }),
      tx.query.sectionSubjectTeachers.findMany({
        where: and(
          eq(sectionSubjectTeachers.schoolId, actor.schoolId),
          eq(sectionSubjectTeachers.teacherId, actor.userId),
          eq(sectionSubjectTeachers.isActive, true),
          isNull(sectionSubjectTeachers.effectiveTo),
        ),
        columns: { sectionId: true },
      }),
      tx.query.classSubjects.findMany({
        where: and(
          eq(classSubjects.schoolId, actor.schoolId),
          eq(classSubjects.assignedTeacherId, actor.userId),
        ),
        columns: { classId: true },
      }),
    ]);

    const extraClassIds = Array.from(
      new Set(csAllocs.map((c) => c.classId).filter(Boolean)),
    );
    const extraSectionIds = Array.from(
      new Set(sstAllocs.map((s) => s.sectionId).filter(Boolean)),
    );

    let extraSections: any[] = [];
    if (extraClassIds.length > 0 || extraSectionIds.length > 0) {
      extraSections = await tx.query.sections.findMany({
        where: and(
          eq(sections.isActive, true),
          eq(sections.schoolId, actor.schoolId),
          extraClassIds.length > 0 && extraSectionIds.length > 0
            ? sql`(${sections.id} IN ${extraSectionIds} OR ${sections.classId} IN ${extraClassIds})`
            : extraClassIds.length > 0
              ? inArray(sections.classId, extraClassIds)
              : inArray(sections.id, extraSectionIds),
        ),
        with: { class: true },
      });
    }

    const mergedMap = new Map<string, any>();
    for (const s of classTeacherSections) mergedMap.set(s.id, s);
    for (const s of extraSections) mergedMap.set(s.id, s);
    return Array.from(mergedMap.values());
  });
}

export async function getSectionStudentsForActor(
  actor: AttendanceActor,
  sectionId: string,
  dateStr: string,
  periodId?: string | null,
) {
  assertRole(actor.role, ALLOWED_STUDENT_ATTENDANCE_ROLES, "view section attendance");

  const parsedDate = new Date(dateStr);
  const targetDateIso = normalizeEffectiveDateOnly(dateStr);
  const startOfDay = new Date(new Date(parsedDate).setHours(0, 0, 0, 0));
  const endOfDay = new Date(new Date(parsedDate).setHours(23, 59, 59, 999));

  return await withTenant(actor.schoolId, async (tx) => {
    await assertTeacherSectionAccess(tx, actor.schoolId, actor.userId, actor.role, sectionId);

    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.isActive, true),
        eq(academicYears.schoolId, actor.schoolId),
      ),
    });

    if (!activeYear) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "No active academic year found.",
      });
    }

    const [history, attendanceRecords, approvedLeaves] = await Promise.all([
      tx.query.studentClassHistory.findMany({
        where: and(
          eq(studentClassHistory.schoolId, actor.schoolId),
          eq(studentClassHistory.sectionId, sectionId),
          eq(studentClassHistory.academicYearId, activeYear.id),
        ),
        with: { student: true },
      }),
      tx.query.studentAttendance.findMany({
        where: and(
          eq(studentAttendance.schoolId, actor.schoolId),
          eq(studentAttendance.sectionId, sectionId),
          eq(studentAttendance.academicYearId, activeYear.id),
          periodId
            ? eq(studentAttendance.periodId, periodId)
            : isNull(studentAttendance.periodId),
          sql`${studentAttendance.attendanceDate} >= ${startOfDay}`,
          sql`${studentAttendance.attendanceDate} <= ${endOfDay}`,
        ),
      }),
      tx.query.studentLeaveRequests.findMany({
        where: and(
          eq(studentLeaveRequests.schoolId, actor.schoolId),
          eq(studentLeaveRequests.status, "APPROVED"),
          sql`${studentLeaveRequests.startDate} <= ${endOfDay}`,
          sql`${studentLeaveRequests.endDate} >= ${startOfDay}`,
        ),
      }),
    ]);

    const attendanceMap = new Map(
      attendanceRecords.map((r: any) => [
        r.studentId,
        { status: r.status, remarks: r.remarks, id: r.id },
      ]),
    );
    const approvedLeaveMap = new Map(
      approvedLeaves.map((l: any) => [l.studentId, l.reason]),
    );

    return history
      .filter((h: any) =>
        isStudentEffectiveOnDate(h.student?.effectiveFromDate, targetDateIso),
      )
      .map((h: any) => {
        const student = h.student;
        const record = attendanceMap.get(student.id);
        const approvedReason = approvedLeaveMap.get(student.id);
        const resolvedStatus = record?.status || (approvedReason ? "LEAVE" : null);
        const resolvedRemarks =
          record?.remarks || (approvedReason ? `Planned Leave: ${approvedReason}` : "");

        return {
          studentId: student.id,
          rollNumber: h.rollNumber,
          firstName: safeDecrypt(student.firstNameEncrypted) || "Unknown",
          lastName: safeDecrypt(student.lastNameEncrypted) || "",
          admissionNumber: student.admissionNumber,
          attendanceStatus: resolvedStatus,
          remarks: resolvedRemarks,
          attendanceRecordId: record?.id || null,
        };
      })
      .sort((a: any, b: any) => {
        const rollA = parseInt(a.rollNumber || "0", 10);
        const rollB = parseInt(b.rollNumber || "0", 10);
        return rollA - rollB;
      });
  });
}

export async function markSectionAttendanceForActor(
  actor: AttendanceActor,
  input: {
    sectionId: string;
    date: string;
    periodId?: string | null | undefined;
    records: Array<{
      studentId: string;
      status: "PRESENT" | "ABSENT" | "LATE" | "HALF_DAY" | "LEAVE" | "HOLIDAY";
      remarks?: string | undefined;
    }>;
  },
  auditCtx: any,
) {
  assertRole(actor.role, ALLOWED_STUDENT_ATTENDANCE_ROLES, "mark student attendance");

  const parsedDate = new Date(input.date);
  const targetDateIso = normalizeEffectiveDateOnly(input.date);
  const startOfDay = new Date(new Date(parsedDate).setHours(0, 0, 0, 0));
  const endOfDay = new Date(new Date(parsedDate).setHours(23, 59, 59, 999));
  const studentIds = input.records.map((r) => r.studentId);

  await withTenant(actor.schoolId, async (tx) => {
    await assertTeacherSectionAccess(
      tx,
      actor.schoolId,
      actor.userId,
      actor.role,
      input.sectionId,
    );
  });

  if (studentIds.length > 0) {
    await Promise.all(
      input.records.map((record) => assertConsent(record.studentId, "attendance")),
    );
  }

  await withTenant(actor.schoolId, async (tx) => {
    await assertTeacherSectionAccess(
      tx,
      actor.schoolId,
      actor.userId,
      actor.role,
      input.sectionId,
    );

    if (studentIds.length === 0) {
      return;
    }

    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.isActive, true),
        eq(academicYears.schoolId, actor.schoolId),
      ),
    });

    if (!activeYear) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "No active academic year found.",
      });
    }

    if (targetDateIso) {
      const effRows = await tx.query.students.findMany({
        where: and(
          eq(students.schoolId, actor.schoolId),
          inArray(students.id, studentIds),
        ),
        columns: { id: true, effectiveFromDate: true },
      });
      const ineffective = effRows.find(
        (s: any) => !isStudentEffectiveOnDate(s.effectiveFromDate, targetDateIso),
      );
      if (ineffective) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `PRE_JOIN_DATE_ATTENDANCE_FORBIDDEN: Student '${ineffective.id}' was not yet effective on ${targetDateIso}.`,
        });
      }
    }

    const [priorAttendance, existingRecords, approvedLeaves] = await Promise.all([
      tx.query.studentAttendance.findFirst({
        where: eq(studentAttendance.schoolId, actor.schoolId),
        columns: { id: true },
      }),
      tx
        .select({ id: studentAttendance.id, studentId: studentAttendance.studentId })
        .from(studentAttendance)
        .where(
          and(
            eq(studentAttendance.schoolId, actor.schoolId),
            eq(studentAttendance.sectionId, input.sectionId),
            eq(studentAttendance.academicYearId, activeYear.id),
            inArray(studentAttendance.studentId, studentIds),
            input.periodId
              ? eq(studentAttendance.periodId, input.periodId)
              : isNull(studentAttendance.periodId),
            sql`${studentAttendance.attendanceDate} >= ${startOfDay}`,
            sql`${studentAttendance.attendanceDate} <= ${endOfDay}`,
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
            eq(studentLeaveRequests.schoolId, actor.schoolId),
            inArray(studentLeaveRequests.studentId, studentIds),
            eq(studentLeaveRequests.status, "APPROVED"),
            sql`${studentLeaveRequests.startDate} <= ${endOfDay}`,
            sql`${studentLeaveRequests.endDate} >= ${startOfDay}`,
          ),
        ),
    ]);

    const existingMap = new Map<string, string>(
      existingRecords.map((r: any) => [r.studentId as string, r.id as string]),
    );
    const approvedLeaveMap = new Map(
      approvedLeaves.map((l: any) => [l.studentId as string, l.reason as string]),
    );

    const toInsert: Array<typeof studentAttendance.$inferInsert> = [];
    const toUpdate: Array<{ id: string; status: any; remarks?: string | null }> = [];

    for (const record of input.records) {
      const existingId = existingMap.get(record.studentId);
      const approvedReason = approvedLeaveMap.get(record.studentId);
      const isAbsent = record.status === "ABSENT";
      const finalStatus = approvedReason && isAbsent ? "LEAVE" : record.status;
      const finalRemarks =
        approvedReason && isAbsent
          ? `Approved leave: ${approvedReason}`
          : record.remarks || null;

      if (existingId) {
        toUpdate.push({
          id: existingId,
          status: finalStatus,
          remarks: finalRemarks,
        });
      } else {
        toInsert.push({
          schoolId: actor.schoolId,
          studentId: record.studentId,
          sectionId: input.sectionId,
          academicYearId: activeYear.id,
          attendanceDate: parsedDate,
          periodId: input.periodId ?? null,
          status: finalStatus,
          markedById: actor.userId,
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
          schoolId: actor.schoolId,
          userId: actor.userId,
          role: actor.role || "TEACHER",
          txDb: tx,
        });
      } catch (clockErr) {
        console.error(
          "[NorthStarTelemetry] Error recording first attendance onboarding clock:",
          clockErr,
        );
      }
    }

    if (toUpdate.length > 0) {
      const ids = toUpdate.map((item) => item.id);
      const statusCases = sql.join(
        toUpdate.map(
          (item) =>
            sql`WHEN ${studentAttendance.id} = ${item.id} THEN ${item.status}::attendance_status`,
        ),
        sql` `,
      );
      const remarksCases = sql.join(
        toUpdate.map(
          (item) => sql`WHEN ${studentAttendance.id} = ${item.id} THEN ${item.remarks}`,
        ),
        sql` `,
      );

      await tx
        .update(studentAttendance)
        .set({
          status: sql`CASE ${statusCases} ELSE ${studentAttendance.status} END`,
          remarks: sql`CASE ${remarksCases} ELSE ${studentAttendance.remarks} END`,
          markedById: actor.userId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(studentAttendance.schoolId, actor.schoolId),
            inArray(studentAttendance.id, ids),
          ),
        );
    }

    await logAuditEvent(auditCtx, {
      action: "WRITE",
      tableName: "student_attendance",
      recordId: input.sectionId,
      purposeId: "attendance",
      schoolId: actor.schoolId,
      metadata: {
        sectionId: input.sectionId,
        totalStudents: input.records.length,
        insertedCount: toInsert.length,
        updatedCount: toUpdate.length,
        date: input.date,
      },
    });
  });

  await invalidateDashboardCache(actor.schoolId);
  return { success: true };
}

export async function getAttendanceMonitorPageData(
  actor: AttendanceActor,
  params: { tab?: string | undefined; dateStr: string },
) {
  assertRole(actor.role, ALLOWED_STUDENT_ATTENDANCE_ROLES, "view attendance monitor");

  const activeTab = params.tab === "staff" ? "staff" : "students";
  const isAdminOrPrincipal = [
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "VICE_PRINCIPAL",
  ].includes(actor.role);

  const now = new Date(`${params.dateStr}T00:00:00`);
  const startOfDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  const endOfDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999,
  );

  let markedSectionsCount = 0;
  let pendingSectionsCount = 0;
  let staffRows: Array<{
    staffId: string;
    name: string;
    employeeCode: string | null;
    designationName: string | null;
    status: "PRESENT" | "ABSENT" | "HALF_DAY" | "ON_LEAVE";
  }> = [];

  if (isAdminOrPrincipal) {
    await withTenant(actor.schoolId, async (tx) => {
      const [allSections, markedToday] = await Promise.all([
        tx.query.sections.findMany({
          where: and(eq(sections.schoolId, actor.schoolId), isNull(sections.deletedAt)),
          columns: { id: true },
        }),
        tx
          .select({ sectionId: studentAttendance.sectionId })
          .from(studentAttendance)
          .where(
            and(
              eq(studentAttendance.schoolId, actor.schoolId),
              gte(studentAttendance.attendanceDate, startOfDay),
              lte(studentAttendance.attendanceDate, endOfDay),
            ),
          )
          .groupBy(studentAttendance.sectionId),
      ]);

      const markedSet = new Set(markedToday.map((r) => r.sectionId));
      markedSectionsCount = allSections.filter((s) => markedSet.has(s.id)).length;
      pendingSectionsCount = allSections.length - markedSectionsCount;

      if (activeTab === "staff") {
        const [allStaff, todayStaffAtt] = await Promise.all([
          tx.query.staff.findMany({
            where: and(
              eq(staff.schoolId, actor.schoolId),
              eq(staff.isActive, true),
              isNull(staff.deletedAt),
            ),
            columns: {
              id: true,
              employeeCode: true,
              firstNameEncrypted: true,
              lastNameEncrypted: true,
            },
            with: { designation: { columns: { name: true } } },
          }),
          tx.query.staffAttendance.findMany({
            where: and(
              eq(staffAttendance.schoolId, actor.schoolId),
              gte(staffAttendance.attendanceDate, startOfDay),
              lte(staffAttendance.attendanceDate, endOfDay),
            ),
            columns: { staffId: true, status: true },
          }),
        ]);

        const statusMap = new Map(todayStaffAtt.map((a) => [a.staffId, a.status]));
        staffRows = (allStaff as any[]).map((st) => ({
          staffId: st.id,
          name:
            `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim() ||
            st.employeeCode ||
            "Staff Member",
          employeeCode: st.employeeCode ?? null,
          designationName: st.designation?.name ?? null,
          status: (statusMap.get(st.id) as any) || "PRESENT",
        }));
      }
    });
  }

  let initialSections: any[] = [];
  let initialStudents: any[] = [];
  if (activeTab === "students") {
    try {
      initialSections = await getAssignedSectionsForActor(actor);
      if (initialSections.length > 0 && initialSections[0]?.id) {
        initialStudents = await getSectionStudentsForActor(
          actor,
          initialSections[0].id,
          params.dateStr,
        );
      }
    } catch {
      // Non-fatal fallback
    }
  }

  return {
    todayStr: params.dateStr,
    isAdminOrPrincipal,
    markedSectionsCount,
    pendingSectionsCount,
    staffRows,
    initialSections,
    initialStudents,
  };
}

export async function markStaffAttendanceForActor(
  actor: AttendanceActor,
  input: {
    dateStr: string;
    records: Array<{
      staffId: string;
      status: "PRESENT" | "ABSENT" | "HALF_DAY" | "ON_LEAVE";
    }>;
  },
  auditCtx: any,
) {
  assertRole(actor.role, ALLOWED_STAFF_ATTENDANCE_ROLES, "mark staff attendance");

  const targetDate = new Date(`${input.dateStr}T00:00:00.000Z`);
  const startOfDay = new Date(`${input.dateStr}T00:00:00.000Z`);
  const endOfDay = new Date(`${input.dateStr}T23:59:59.999Z`);

  await withTenant(actor.schoolId, async (tx) => {
    for (const rec of input.records) {
      const existing = await tx.query.staffAttendance.findFirst({
        where: and(
          eq(staffAttendance.schoolId, actor.schoolId),
          eq(staffAttendance.staffId, rec.staffId),
          gte(staffAttendance.attendanceDate, startOfDay),
          lte(staffAttendance.attendanceDate, endOfDay),
        ),
        columns: { id: true },
      });

      if (existing) {
        await tx
          .update(staffAttendance)
          .set({ status: rec.status as any })
          .where(
            and(
              eq(staffAttendance.id, existing.id),
              eq(staffAttendance.schoolId, actor.schoolId),
            ),
          );
      } else {
        await tx.insert(staffAttendance).values({
          schoolId: actor.schoolId,
          staffId: rec.staffId,
          attendanceDate: targetDate,
          status: rec.status as any,
        });
      }
    }

    await logAuditEvent(auditCtx, {
      action: "WRITE",
      tableName: "staff_attendance",
      recordId: input.dateStr,
      purposeId: "hr_attendance",
      schoolId: actor.schoolId,
      metadata: {
        dateStr: input.dateStr,
        totalRecords: input.records.length,
      },
    });
  });

  return {
    success: true as const,
    message: `Saved attendance for ${input.records.length} staff members.`,
  };
}
