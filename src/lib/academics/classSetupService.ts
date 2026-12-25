import { withTenant } from "@schoolmitra/database";
import {
  classes,
  sections,
  classTeacherAssignments,
  classSubjects,
  sectionSubjectTeachers,
  lessonPlans,
  assignments,
  assignmentSubmissions,
  syllabusUnits,
  syllabusChapters,
  syllabusTopics,
  timetablePeriods,
  timetableSubstitutions,
  assessments,
  students,
  studentClassHistory,
  studentAttendance,
  feeStructures,
  feeInvoices,
  examSchedules,
  examMarksLocks,
  reportCardJobs,
  rooms,
  schools,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database/schema";
import {
  eq,
  and,
  asc,
  desc,
  isNull,
  inArray,
  count,
  countDistinct,
  gte,
  or,
} from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { decryptData } from "@/lib/encryption";
import {
  AcademicsActor,
  getActiveAcademicYear,
  calculateSyllabusProgress,
  verifyTeacherAccessToClassSubject,
} from "./academicsAuthHelper";
import { clearTeacherScopeCache } from "@/lib/teacherEventEngine/scopeResolver";
import { getCanonicalTeachingStaff } from "@/lib/hr/teachingStaffService";
import { getTeachingStaffDiagnostics } from "@/lib/hr/hrService";
import { getClientRequestContext } from "@/lib/requestContext";
import { validateSectionRoom } from "@/lib/roomsService";
import { getSubjects, getTeachersList } from "./academicsCoreService";
import { getSyllabusUnits } from "./syllabusService";
import { getSubjectSyllabusProgress } from "./reportsService";

const ADMIN_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
const ALLOCATION_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "HR_MANAGER",
]);

function assertAdmin(actor: AcademicsActor) {
  if (!ADMIN_ROLES.has(actor.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }
}

function assertCanAllocateTeachers(actor: AcademicsActor) {
  if (!ALLOCATION_ROLES.has(actor.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Access denied: teacher allocation permission required.",
    });
  }
}

async function enrichWithTeachingStaff(schoolId: string, cls: any) {
  if (!cls) return cls;
  try {
    const teachingStaff = await getCanonicalTeachingStaff(schoolId);
    const staffMap = new Map(
      teachingStaff.map((t) => [
        t.id,
        {
          displayName: `${t.name} (${t.employeeCode})`,
          name: t.name,
          employeeCode: t.employeeCode,
          designationName: t.designationName,
        },
      ]),
    );

    const enrichedSections = cls.sections?.map((sec: any) => {
      if (!sec.classTeacher) return sec;
      const meta = staffMap.get(sec.classTeacher.id);
      return {
        ...sec,
        classTeacher: {
          ...sec.classTeacher,
          displayName: meta?.displayName || sec.classTeacher.email,
          name: meta?.name,
        },
      };
    });

    const enrichedClassSubjects = cls.classSubjects?.map((cs: any) => {
      if (!cs.teacher) return cs;
      const meta = staffMap.get(cs.teacher.id);
      return {
        ...cs,
        teacher: {
          ...cs.teacher,
          displayName: meta?.displayName || cs.teacher.email,
          name: meta?.name,
        },
      };
    });

    return {
      ...cls,
      sections: enrichedSections ?? cls.sections,
      classSubjects: enrichedClassSubjects ?? cls.classSubjects,
    };
  } catch {
    return cls;
  }
}

export async function createClassSetup(
  actor: AcademicsActor,
  data: {
    gradeLevel: string;
    displayName: string;
    sortOrder: number;
    sections: {
      name: string;
      capacity: number;
      classTeacherId?: string | null | undefined;
      roomId?: string | null | undefined;
      roomNumber?: string | null | undefined;
    }[];
    subjectIds: string[];
  },
): Promise<{ success: boolean; classId?: string; error?: string }> {
  try {
    assertAdmin(actor);
    const activeYear = await getActiveAcademicYear(actor.schoolId);

    return await withTenant(actor.schoolId, async (tx) => {
      const existingClass = await tx.query.classes.findFirst({
        where: and(
          eq(classes.schoolId, actor.schoolId),
          eq(classes.academicYearId, activeYear.id),
          eq(classes.gradeLevel, data.gradeLevel as any),
        ),
      });

      if (existingClass) {
        throw new Error(
          `A class for grade "${data.displayName || data.gradeLevel}" already exists in this academic year.`,
        );
      }

      const [newClass] = await tx
        .insert(classes)
        .values({
          schoolId: actor.schoolId,
          academicYearId: activeYear.id,
          gradeLevel: data.gradeLevel as any,
          displayName: data.displayName,
          sortOrder: data.sortOrder,
        })
        .returning({ id: classes.id });

      if (!newClass) throw new Error("Failed to create classroom");

      if (data.sections && data.sections.length > 0) {
        const resolvedSections = await Promise.all(
          data.sections.map(async (s) => {
            let resolvedRoomId: string | null = null;
            let resolvedRoomNumber: string | null = s.roomNumber
              ? s.roomNumber.trim()
              : null;
            if (s.roomId) {
              const validRoom = await validateSectionRoom(
                tx,
                actor.schoolId,
                s.roomId,
              );
              resolvedRoomId = validRoom.id;
              resolvedRoomNumber = validRoom.code;
            }
            return {
              schoolId: actor.schoolId,
              classId: newClass.id,
              name: s.name.trim(),
              capacity: s.capacity ?? 40,
              classTeacherId: s.classTeacherId ? s.classTeacherId : null,
              roomId: resolvedRoomId,
              roomNumber: resolvedRoomNumber,
            };
          }),
        );

        const createdSections = await tx
          .insert(sections)
          .values(resolvedSections)
          .returning({ id: sections.id, classTeacherId: sections.classTeacherId });

        const todayStr = new Date().toISOString().split("T")[0]!;
        for (const s of createdSections) {
          if (s.classTeacherId) {
            await tx.insert(classTeacherAssignments).values({
              schoolId: actor.schoolId,
              academicYearId: activeYear.id,
              sectionId: s.id,
              teacherId: s.classTeacherId,
              isActive: true,
              effectiveFrom: todayStr,
            });
          }
        }
      }

      if (data.subjectIds && data.subjectIds.length > 0) {
        const validSubjectIds = data.subjectIds.filter(
          (id) =>
            typeof id === "string" &&
            !id.startsWith("temp-") &&
            id.trim().length > 0,
        );
        if (validSubjectIds.length > 0) {
          await tx.insert(classSubjects).values(
            validSubjectIds.map((subjectId) => ({
              schoolId: actor.schoolId,
              classId: newClass.id,
              subjectId,
            })),
          );
        }
      }

      return { success: true, classId: newClass.id };
    });
  } catch (err: any) {
    console.error("[createClassSetup] Error:", err);
    return {
      success: false,
      error: err?.message || "Failed to create class setup",
    };
  }
}

export async function getClassWithDetails(schoolId: string, classId: string) {
  return await withTenant(schoolId, async (tx) => {
    const cls = await tx.query.classes.findFirst({
      where: and(
        eq(classes.id, classId),
        eq(classes.schoolId, schoolId),
        eq(classes.isActive, true),
      ),
      with: {
        sections: {
          where: eq(sections.isActive, true),
          with: { classTeacher: { columns: { id: true, email: true } } },
        },
        classSubjects: {
          with: {
            subject: true,
            teacher: { columns: { id: true, email: true } },
          },
        },
      },
    });
    return await enrichWithTeachingStaff(schoolId, cls);
  });
}

export async function getClassHubOverview(schoolId: string, classId: string) {
  return await withTenant(schoolId, async (tx) => {
    const cls = await tx.query.classes.findFirst({
      where: and(eq(classes.id, classId), eq(classes.schoolId, schoolId)),
      with: {
        sections: {
          where: eq(sections.isActive, true),
          with: { classTeacher: { columns: { id: true, email: true } } },
        },
        classSubjects: {
          with: {
            subject: true,
            teacher: { columns: { id: true, email: true } },
          },
        },
      },
    });

    if (!cls) return null;

    const csIds = cls.classSubjects.map((cs: any) => cs.id);
    let pendingLessonPlansCount = 0;
    let pendingAssignmentsCount = 0;

    if (csIds.length > 0) {
      const [lp, asg] = await Promise.all([
        tx
          .select({ c: count() })
          .from(lessonPlans)
          .where(
            and(
              eq(lessonPlans.schoolId, schoolId),
              inArray(lessonPlans.classSubjectId, csIds),
              eq(lessonPlans.status, "PLANNED"),
            ),
          ),
        tx
          .select({ c: count() })
          .from(assignments)
          .where(
            and(
              eq(assignments.schoolId, schoolId),
              inArray(assignments.classSubjectId, csIds),
              eq(assignments.status, "PUBLISHED"),
            ),
          ),
      ]);
      pendingLessonPlansCount = Number(lp[0]?.c ?? 0);
      pendingAssignmentsCount = Number(asg[0]?.c ?? 0);
    }

    const subjectProgress = await Promise.all(
      cls.classSubjects.map(async (cs: any) => {
        const units = await tx.query.syllabusUnits.findMany({
          where: and(
            eq(syllabusUnits.classSubjectId, cs.id),
            eq(syllabusUnits.isActive, true),
            isNull(syllabusUnits.deletedAt),
          ),
          with: {
            chapters: {
              where: and(
                eq(syllabusChapters.isActive, true),
                isNull(syllabusChapters.deletedAt),
              ),
              with: {
                topics: {
                  where: and(
                    eq(syllabusTopics.isActive, true),
                    isNull(syllabusTopics.deletedAt),
                  ),
                  columns: { id: true },
                },
              },
            },
          },
        });

        const topicIds = units.flatMap((u) =>
          u.chapters.flatMap((c) => c.topics.map((t) => t.id)),
        );
        const total = topicIds.length;

        if (total > 0) {
          const completedPlans = await tx
            .select({ c: countDistinct(lessonPlans.syllabusTopicId) })
            .from(lessonPlans)
            .where(
              and(
                eq(lessonPlans.classSubjectId, cs.id),
                eq(lessonPlans.status, "COMPLETED"),
                inArray(lessonPlans.syllabusTopicId, topicIds),
              ),
            );
          const completed = Number(completedPlans[0]?.c ?? 0);
          return {
            classSubjectId: cs.id,
            subjectName: cs.subject.name,
            total,
            completed,
            percentage: calculateSyllabusProgress(total, completed),
          };
        }

        const [allPlans, donePlans] = await Promise.all([
          tx
            .select({ c: count() })
            .from(lessonPlans)
            .where(eq(lessonPlans.classSubjectId, cs.id)),
          tx
            .select({ c: count() })
            .from(lessonPlans)
            .where(
              and(
                eq(lessonPlans.classSubjectId, cs.id),
                eq(lessonPlans.status, "COMPLETED"),
              ),
            ),
        ]);
        const fallbackTotal = Number(allPlans[0]?.c ?? 0);
        const fallbackDone = Number(donePlans[0]?.c ?? 0);
        return {
          classSubjectId: cs.id,
          subjectName: cs.subject.name,
          total: fallbackTotal,
          completed: fallbackDone,
          percentage: calculateSyllabusProgress(fallbackTotal, fallbackDone),
        };
      }),
    );

    const totalTopicsAll = subjectProgress.reduce((sum, s) => sum + s.total, 0);
    const totalCompletedAll = subjectProgress.reduce(
      (sum, s) => sum + s.completed,
      0,
    );
    const overallProgress = calculateSyllabusProgress(
      totalTopicsAll,
      totalCompletedAll,
    );

    const enrichedClass = await enrichWithTeachingStaff(schoolId, cls);

    return {
      class: enrichedClass,
      sectionCount: enrichedClass.sections?.length ?? cls.sections.length,
      subjectCount: enrichedClass.classSubjects?.length ?? cls.classSubjects.length,
      pendingLessonPlansCount,
      pendingAssignmentsCount,
      overallProgress,
      subjectProgress,
    };
  });
}

export async function getClassHubPageData(actor: AcademicsActor, classId: string) {
  const schoolId = actor.schoolId;
  const isAdmin = ALLOCATION_ROLES.has(actor.role);

  let allTeachers: any[] = [];
  let teachersError: string | null = null;
  try {
    allTeachers = await getTeachersList(schoolId);
  } catch (err: any) {
    teachersError = err?.message || "Failed to load teaching staff";
  }

  let diagnostics: any = null;
  if (isAdmin) {
    try {
      const diagRes = await getTeachingStaffDiagnostics(schoolId);
      if (diagRes?.success) {
        diagnostics = diagRes.diagnostics;
      }
    } catch {}
  }

  const [cls, overview, activeYear, allSubjects, schoolRow] = await Promise.all([
    getClassWithDetails(schoolId, classId),
    getClassHubOverview(schoolId, classId).catch(() => null),
    getActiveAcademicYear(schoolId).catch(() => null),
    getSubjects(schoolId).catch(() => []),
    withTenant(schoolId, async (tx) =>
      tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
        columns: { board: true },
      }),
    ),
  ]);

  if (!cls || !overview) {
    return null;
  }

  const secIds = cls.sections.map((s: any) => s.id);
  const csIds = cls.classSubjects.map((cs: any) => cs.id);

  const tenantStream = await withTenant(schoolId, async (tx) => {
    const [timetable, classAssignments, classLessons, classAssessments, roomsList] =
      await Promise.all([
        secIds.length > 0
          ? tx.query.timetablePeriods.findMany({
              where: and(
                eq(timetablePeriods.schoolId, schoolId),
                inArray(timetablePeriods.sectionId, secIds),
                eq(timetablePeriods.isActive, true),
              ),
              with: {
                subject: { columns: { id: true, name: true, code: true } },
                teacher: { columns: { id: true, email: true } },
              },
            })
          : [],
        csIds.length > 0 || secIds.length > 0
          ? tx.query.assignments.findMany({
              where: and(
                eq(assignments.schoolId, schoolId),
                csIds.length > 0 && secIds.length > 0
                  ? or(
                      inArray(assignments.classSubjectId, csIds),
                      inArray(assignments.sectionId, secIds),
                    )
                  : csIds.length > 0
                    ? inArray(assignments.classSubjectId, csIds)
                    : inArray(assignments.sectionId, secIds),
              ),
              with: {
                classSubject: { with: { subject: { columns: { name: true } } } },
                section: { columns: { id: true, name: true } },
              },
              orderBy: [desc(assignments.createdAt), desc(assignments.id)],
              limit: 100,
            })
          : [],
        csIds.length > 0
          ? tx.query.lessonPlans.findMany({
              where: and(
                eq(lessonPlans.schoolId, schoolId),
                inArray(lessonPlans.classSubjectId, csIds),
              ),
              with: {
                classSubject: { with: { subject: { columns: { name: true } } } },
              },
              limit: 30,
            })
          : [],
        csIds.length > 0
          ? tx.query.assessments.findMany({
              where: and(
                eq(assessments.schoolId, schoolId),
                inArray(assessments.classSubjectId, csIds),
              ),
              with: {
                classSubject: { with: { subject: { columns: { name: true } } } },
                section: { columns: { id: true, name: true } },
              },
              limit: 30,
            })
          : [],
        tx.query.rooms.findMany({
          where: and(
            eq(rooms.schoolId, schoolId),
            eq(rooms.isActive, true),
            isNull(rooms.deletedAt),
          ),
          columns: {
            id: true,
            code: true,
            name: true,
            roomType: true,
            capacity: true,
            isExamUsable: true,
          },
          orderBy: [asc(rooms.building), asc(rooms.floor), asc(rooms.code)],
        }),
      ]);

    const rawStudents = await tx.query.students.findMany({
      where: and(
        eq(students.schoolId, schoolId),
        eq(students.currentClassId, classId),
        eq(students.isActive, true),
      ),
      columns: {
        id: true,
        admissionNumber: true,
        rollNumber: true,
        firstNameEncrypted: true,
        lastNameEncrypted: true,
        gender: true,
        currentSectionId: true,
        isActive: true,
      },
      orderBy: [students.rollNumber, students.admissionNumber],
    });

    const studentIds = rawStudents.map((s) => s.id);
    let invoices: Array<{
      studentId: string;
      status: string;
      balanceAmount: string;
      dueDate: Date;
    }> = [];
    let attendanceRecords: Array<{ studentId: string; status: string }> = [];

    if (studentIds.length > 0) {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      const [invRes, attRes] = await Promise.all([
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, schoolId),
            inArray(feeInvoices.studentId, studentIds),
          ),
          columns: {
            studentId: true,
            status: true,
            balanceAmount: true,
            dueDate: true,
          },
        }),
        tx.query.studentAttendance.findMany({
          where: and(
            eq(studentAttendance.schoolId, schoolId),
            inArray(studentAttendance.studentId, studentIds),
            gte(studentAttendance.attendanceDate, thirtyDaysAgo),
          ),
          columns: { studentId: true, status: true },
        }),
      ]);
      invoices = invRes as any;
      attendanceRecords = attRes as any;
    }

    const now = new Date();
    const rosterStudents = rawStudents.map((s) => {
      const firstName = decryptData(s.firstNameEncrypted) || "Student";
      const lastName = decryptData(s.lastNameEncrypted) || "";
      const fullName = `${firstName} ${lastName}`.trim();

      const sInvoices = invoices.filter((inv) => inv.studentId === s.id);
      let feeStatus: "PAID" | "DUE" | "DEFAULTER" | "UNBILLED" =
        sInvoices.length === 0 ? "UNBILLED" : "PAID";
      for (const inv of sInvoices) {
        const bal = parseFloat(inv.balanceAmount || "0");
        if (bal > 0) {
          if (
            inv.status === "OVERDUE" ||
            (inv.dueDate && new Date(inv.dueDate) < now)
          ) {
            feeStatus = "DEFAULTER";
            break;
          } else {
            feeStatus = "DUE";
          }
        }
      }

      const sAtt = attendanceRecords.filter((att) => att.studentId === s.id);
      let attendancePct: number | null = null;
      if (sAtt.length > 0) {
        const presentCount = sAtt.filter(
          (a) => a.status === "PRESENT" || a.status === "LATE",
        ).length;
        attendancePct = Math.round((presentCount / sAtt.length) * 100);
      }

      return {
        id: s.id,
        admissionNumber: s.admissionNumber,
        rollNumber: s.rollNumber || "—",
        fullName,
        gender: s.gender,
        sectionId: s.currentSectionId,
        feeStatus,
        attendancePct,
        lastExamAverage: null as number | null,
      };
    });

    const [rawExams, marksLocks] = await Promise.all([
      tx.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.schoolId, schoolId),
          eq(examSchedules.classId, classId),
        ),
        with: {
          exam: { columns: { id: true, name: true } },
          subject: { columns: { id: true, name: true, code: true } },
        },
        orderBy: [desc(examSchedules.examDate)],
      }),
      tx.query.examMarksLocks.findMany({
        where: and(
          eq(examMarksLocks.schoolId, schoolId),
          eq(examMarksLocks.classId, classId),
        ),
      }),
    ]);

    const classExams = rawExams.map((es) => {
      const lock = marksLocks.find(
        (l) => l.examId === es.examId && l.subjectId === es.subjectId,
      );
      return {
        id: es.id,
        examId: es.examId,
        examName: es.exam?.name || "Exam",
        subjectName: es.subject?.name || "Subject",
        subjectCode: es.subject?.code || "",
        examDate: es.examDate,
        startTime: es.startTime,
        roomNumber: es.roomNumber,
        maxMarks: es.maxMarks,
        passingMarks: es.passingMarks,
        isLocked: lock ? lock.status === "LOCKED" || Boolean(lock.lockedAt) : false,
        classAverage: null as number | null,
      };
    });

    const teacherMap = new Map(
      allTeachers.map((t) => [t.id, t.displayName || t.email]),
    );
    const enrichedTimetable = timetable.map((p: any) => ({
      ...p,
      teacher: p.teacher
        ? {
            ...p.teacher,
            displayName: teacherMap.get(p.teacher.id) || p.teacher.email,
          }
        : null,
    }));

    const enrichedAssignments = classAssignments.map((a: any) => ({
      ...a,
      teacherName: a.teacherId ? teacherMap.get(a.teacherId) || null : null,
      status: a.status || "PUBLISHED",
    }));

    return {
      timetable: enrichedTimetable,
      classAssignments: enrichedAssignments,
      classLessons,
      classAssessments,
      rosterStudents,
      classExams,
      roomsList,
    };
  });

  return {
    cls,
    overview,
    activeYearName: activeYear?.label || "Active Session",
    isFiveDayBoard:
      schoolRow?.board === "IB" || schoolRow?.board === "IGCSE",
    allSubjects,
    allTeachers,
    teachersError,
    diagnostics,
    ...tenantStream,
  };
}

export async function getSubjectWorkspacePageData(
  actor: AcademicsActor,
  classId: string,
  classSubjectId: string,
) {
  const schoolId = actor.schoolId;
  const isAdmin = ALLOCATION_ROLES.has(actor.role);

  if (actor.role === "TEACHER") {
    await verifyTeacherAccessToClassSubject(actor, classSubjectId);
  }

  const cs = await withTenant(schoolId, async (tx) => {
    return tx.query.classSubjects.findFirst({
      where: and(
        eq(classSubjects.id, classSubjectId),
        eq(classSubjects.schoolId, schoolId),
      ),
      with: {
        subject: true,
        class: {
          with: {
            sections: {
              where: eq(sections.isActive, true),
              orderBy: [asc(sections.name)],
            },
          },
        },
        teacher: { columns: { id: true, email: true } },
      },
    });
  });

  if (!cs || cs.classId !== classId) {
    return null;
  }

  let allTeachers: any[] = [];
  let teachersError: string | null = null;
  try {
    allTeachers = await getTeachersList(schoolId);
  } catch (err: any) {
    teachersError = err?.message || "Failed to load teaching staff";
  }

  let diagnostics: any = null;
  if (isAdmin) {
    try {
      const diagRes = await getTeachingStaffDiagnostics(schoolId);
      if (diagRes?.success) {
        diagnostics = diagRes.diagnostics;
      }
    } catch {}
  }

  const [
    units,
    lessons,
    sectionTeachers,
    progressData,
    subjectAssignments,
    subjectAssessments,
  ] = await Promise.all([
    getSyllabusUnits(actor, classSubjectId).catch(() => []),
    withTenant(schoolId, async (tx) =>
      tx.query.lessonPlans.findMany({
        where: and(
          eq(lessonPlans.schoolId, schoolId),
          eq(lessonPlans.classSubjectId, classSubjectId),
        ),
        orderBy: [lessonPlans.plannedDate],
      }),
    ).catch(() => []),
    getSectionSubjectTeachers(schoolId, classSubjectId).catch(() => []),
    getSubjectSyllabusProgress(schoolId, classSubjectId).catch(() => null),
    withTenant(schoolId, async (tx) =>
      tx.query.assignments.findMany({
        where: and(
          eq(assignments.schoolId, schoolId),
          eq(assignments.classSubjectId, classSubjectId),
        ),
        with: { section: { columns: { name: true } } },
        orderBy: [desc(assignments.dueDate)],
      }),
    ),
    withTenant(schoolId, async (tx) =>
      tx.query.assessments.findMany({
        where: and(
          eq(assessments.schoolId, schoolId),
          eq(assessments.classSubjectId, classSubjectId),
        ),
        with: { section: { columns: { name: true } } },
        orderBy: [desc(assessments.date)],
      }),
    ),
  ]);

  const initialProgress = {
    totalTopics: progressData?.totalTopics ?? 0,
    completedTopics: progressData?.completedTopics ?? 0,
    percentage: progressData?.percentage ?? 0,
  };

  const leadFaculty = cs.assignedTeacherId
    ? allTeachers.find((t) => t.id === cs.assignedTeacherId)
    : null;
  const leadTeacherDisplay = leadFaculty?.displayName || cs.teacher?.email || null;

  return {
    cs,
    allTeachers,
    teachersError,
    diagnostics,
    units,
    lessons,
    sectionTeachers,
    initialProgress,
    subjectAssignments,
    subjectAssessments,
    leadTeacherDisplay,
  };
}

export async function getSectionSubjectTeachers(
  schoolId: string,
  classSubjectId: string,
) {
  const records = await withTenant(schoolId, async (tx) => {
    return tx.query.sectionSubjectTeachers.findMany({
      where: and(
        eq(sectionSubjectTeachers.classSubjectId, classSubjectId),
        eq(sectionSubjectTeachers.schoolId, schoolId),
      ),
      with: {
        teacher: { columns: { id: true, email: true } },
        section: { columns: { id: true, name: true } },
      },
      orderBy: [desc(sectionSubjectTeachers.effectiveFrom)],
    });
  });

  try {
    const teachingStaff = await getCanonicalTeachingStaff(schoolId);
    const staffMap = new Map(
      teachingStaff.map((t) => [
        t.id,
        {
          displayName: `${t.name} (${t.employeeCode})`,
          name: t.name,
        },
      ]),
    );
    return records.map((r) => ({
      ...r,
      teacher: r.teacher
        ? {
            ...r.teacher,
            displayName: staffMap.get(r.teacher.id)?.displayName || r.teacher.email,
            name: staffMap.get(r.teacher.id)?.name,
          }
        : null,
    }));
  } catch {
    return records;
  }
}

export async function assignSectionTeacher(
  actor: AcademicsActor,
  data: {
    classSubjectId: string;
    sectionId: string;
    teacherId?: string | null | undefined;
    effectiveFrom?: string | undefined;
    isPrimary?: boolean | undefined;
    periodsPerWeek?: number | undefined;
    overrideReason?: string | null | undefined;
    removeCoTeacherId?: string | null | undefined;
  },
) {
  assertCanAllocateTeachers(actor);
  const schoolId = actor.schoolId;

  const { cs, sec } = await withTenant(schoolId, async (tx) => {
    const [foundCs, foundSec] = await Promise.all([
      tx.query.classSubjects.findFirst({
        where: and(
          eq(classSubjects.id, data.classSubjectId),
          eq(classSubjects.schoolId, schoolId),
        ),
        with: { class: true },
      }),
      tx.query.sections.findFirst({
        where: and(
          eq(sections.id, data.sectionId),
          eq(sections.schoolId, schoolId),
        ),
      }),
    ]);
    return { cs: foundCs, sec: foundSec };
  });

  if (!cs) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Invalid class subject specified",
    });
  }
  if (!sec) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Invalid section specified",
    });
  }

  const academicYearId =
    cs.class?.academicYearId || (await getActiveAcademicYear(schoolId)).id;
  const effectiveFromDate =
    data.effectiveFrom || new Date().toISOString().split("T")[0]!;
  const isPrimaryVal = data.isPrimary ?? true;
  const periodsVal = data.periodsPerWeek ?? 5;
  const reqCtx = getClientRequestContext();

  await withTenant(schoolId, async (tx) => {
    let previousTeacherId: string | null = null;

    if (data.removeCoTeacherId) {
      const existingCo = await tx.query.sectionSubjectTeachers.findFirst({
        where: and(
          eq(sectionSubjectTeachers.schoolId, schoolId),
          eq(sectionSubjectTeachers.classSubjectId, data.classSubjectId),
          eq(sectionSubjectTeachers.sectionId, data.sectionId),
          eq(sectionSubjectTeachers.teacherId, data.removeCoTeacherId),
          eq(sectionSubjectTeachers.isPrimary, false),
          eq(sectionSubjectTeachers.isActive, true),
          isNull(sectionSubjectTeachers.effectiveTo),
        ),
      });
      if (existingCo) {
        previousTeacherId = existingCo.teacherId;
        await tx
          .update(sectionSubjectTeachers)
          .set({
            effectiveTo: effectiveFromDate,
            isActive: false,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(sectionSubjectTeachers.id, existingCo.id),
              eq(sectionSubjectTeachers.schoolId, schoolId),
            ),
          );
      }
    } else if (isPrimaryVal) {
      const currentPrimary = await tx.query.sectionSubjectTeachers.findFirst({
        where: and(
          eq(sectionSubjectTeachers.schoolId, schoolId),
          eq(sectionSubjectTeachers.classSubjectId, data.classSubjectId),
          eq(sectionSubjectTeachers.sectionId, data.sectionId),
          eq(sectionSubjectTeachers.isPrimary, true),
          eq(sectionSubjectTeachers.isActive, true),
          isNull(sectionSubjectTeachers.effectiveTo),
        ),
      });

      if (currentPrimary) {
        previousTeacherId = currentPrimary.teacherId;
        if (!data.teacherId) {
          await tx
            .update(sectionSubjectTeachers)
            .set({
              effectiveTo: effectiveFromDate,
              isActive: false,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(sectionSubjectTeachers.id, currentPrimary.id),
                eq(sectionSubjectTeachers.schoolId, schoolId),
              ),
            );
        } else if (currentPrimary.effectiveFrom === effectiveFromDate) {
          await tx
            .update(sectionSubjectTeachers)
            .set({
              teacherId: data.teacherId,
              academicYearId,
              isPrimary: true,
              periodsPerWeek: periodsVal,
              isActive: true,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(sectionSubjectTeachers.id, currentPrimary.id),
                eq(sectionSubjectTeachers.schoolId, schoolId),
              ),
            );
        } else {
          if (effectiveFromDate < currentPrimary.effectiveFrom) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Invalid assignment date: new effective date (${effectiveFromDate}) cannot be before current active assignment start date (${currentPrimary.effectiveFrom}).`,
            });
          }
          await tx
            .update(sectionSubjectTeachers)
            .set({
              effectiveTo: effectiveFromDate,
              isActive: false,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(sectionSubjectTeachers.id, currentPrimary.id),
                eq(sectionSubjectTeachers.schoolId, schoolId),
              ),
            );
        }
      }

      if (
        data.teacherId &&
        (!currentPrimary || currentPrimary.effectiveFrom !== effectiveFromDate)
      ) {
        const existingMember = await tx.query.sectionSubjectTeachers.findFirst({
          where: and(
            eq(sectionSubjectTeachers.schoolId, schoolId),
            eq(sectionSubjectTeachers.classSubjectId, data.classSubjectId),
            eq(sectionSubjectTeachers.sectionId, data.sectionId),
            eq(sectionSubjectTeachers.teacherId, data.teacherId),
            eq(sectionSubjectTeachers.isActive, true),
            isNull(sectionSubjectTeachers.effectiveTo),
          ),
        });
        if (existingMember && !existingMember.isPrimary) {
          await tx
            .update(sectionSubjectTeachers)
            .set({
              effectiveTo: effectiveFromDate,
              isActive: false,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(sectionSubjectTeachers.id, existingMember.id),
                eq(sectionSubjectTeachers.schoolId, schoolId),
              ),
            );
        }

        await tx.insert(sectionSubjectTeachers).values({
          schoolId,
          academicYearId,
          classSubjectId: data.classSubjectId,
          sectionId: data.sectionId,
          teacherId: data.teacherId,
          isPrimary: true,
          periodsPerWeek: periodsVal,
          effectiveFrom: effectiveFromDate,
          effectiveTo: null,
          isActive: true,
        });
      }
    } else if (data.teacherId) {
      const existingMember = await tx.query.sectionSubjectTeachers.findFirst({
        where: and(
          eq(sectionSubjectTeachers.schoolId, schoolId),
          eq(sectionSubjectTeachers.classSubjectId, data.classSubjectId),
          eq(sectionSubjectTeachers.sectionId, data.sectionId),
          eq(sectionSubjectTeachers.teacherId, data.teacherId),
          eq(sectionSubjectTeachers.isActive, true),
          isNull(sectionSubjectTeachers.effectiveTo),
        ),
      });

      if (existingMember) {
        if (existingMember.isPrimary) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Teacher is already assigned as the primary subject teacher for this section.",
          });
        }
        await tx
          .update(sectionSubjectTeachers)
          .set({ periodsPerWeek: periodsVal, updatedAt: new Date() })
          .where(
            and(
              eq(sectionSubjectTeachers.id, existingMember.id),
              eq(sectionSubjectTeachers.schoolId, schoolId),
            ),
          );
      } else {
        await tx.insert(sectionSubjectTeachers).values({
          schoolId,
          academicYearId,
          classSubjectId: data.classSubjectId,
          sectionId: data.sectionId,
          teacherId: data.teacherId,
          isPrimary: false,
          periodsPerWeek: periodsVal,
          effectiveFrom: effectiveFromDate,
          effectiveTo: null,
          isActive: true,
        });
      }
    }

    await tx.insert(auditLogs).values({
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role as any,
      schoolId,
      action: "WRITE",
      tableName: "section_subject_teachers",
      recordId: `${data.classSubjectId}:${data.sectionId}`,
      purposeId: data.overrideReason?.trim()
        ? "qualification_override"
        : "academic_assignments",
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      metadata: {
        classSubjectId: data.classSubjectId,
        sectionId: data.sectionId,
        teacherId: data.teacherId ?? null,
        removeCoTeacherId: data.removeCoTeacherId ?? null,
        isPrimary: isPrimaryVal,
        periodsPerWeek: periodsVal,
        overrideReason: data.overrideReason?.trim() || null,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: `${data.classSubjectId}:${data.sectionId}`,
      eventType: "TeacherReassignedEvent",
      payload: {
        assignmentType: isPrimaryVal
          ? "SECTION_SUBJECT_PRIMARY"
          : "SECTION_SUBJECT_CO_TEACHER",
        classSubjectId: data.classSubjectId,
        sectionId: data.sectionId,
        previousTeacherId,
        newTeacherId: data.teacherId ?? null,
        removedCoTeacherId: data.removeCoTeacherId ?? null,
        overrideReason: data.overrideReason?.trim() || null,
        reassignedByUserId: actor.userId,
      },
      status: "PENDING",
    });
  });

  clearTeacherScopeCache();
  return { success: true };
}

export async function deleteClass(
  actor: AcademicsActor,
  classId: string,
): Promise<{ success: true; message: string }> {
  assertAdmin(actor);
  const schoolId = actor.schoolId;

  return await withTenant(schoolId, async (tx) => {
    const cls = await tx.query.classes.findFirst({
      where: and(eq(classes.id, classId), eq(classes.schoolId, schoolId)),
      with: { sections: true, classSubjects: true },
    });

    if (!cls) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Class not found or does not belong to your school.",
      });
    }

    const sectionIds = cls.sections.map((s) => s.id);

    const [enrolledInClass] = await tx
      .select({ count: count() })
      .from(students)
      .where(
        and(eq(students.schoolId, schoolId), eq(students.currentClassId, classId)),
      );
    if (enrolledInClass && Number(enrolledInClass.count) > 0) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `Cannot delete "${cls.displayName}": ${enrolledInClass.count} active student(s) are currently enrolled in this class. Please reassign or graduate students first.`,
      });
    }

    if (sectionIds.length > 0) {
      const [enrolledInSections] = await tx
        .select({ count: count() })
        .from(students)
        .where(
          and(
            eq(students.schoolId, schoolId),
            inArray(students.currentSectionId, sectionIds),
          ),
        );
      if (enrolledInSections && Number(enrolledInSections.count) > 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `Cannot delete "${cls.displayName}": ${enrolledInSections.count} active student(s) are currently enrolled in sections of this class. Please reassign students first.`,
        });
      }
    }

    const [linkedFees] = await tx
      .select({ count: count() })
      .from(feeStructures)
      .where(
        and(
          eq(feeStructures.schoolId, schoolId),
          eq(feeStructures.classId, classId),
          eq(feeStructures.isActive, true),
        ),
      );
    if (linkedFees && Number(linkedFees.count) > 0) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `Cannot delete "${cls.displayName}": Active fee structures are associated with this class. Please remove or update fee structures first.`,
      });
    }

    const [linkedExams] = await tx
      .select({ count: count() })
      .from(examSchedules)
      .where(
        and(
          eq(examSchedules.schoolId, schoolId),
          eq(examSchedules.classId, classId),
        ),
      );
    if (linkedExams && Number(linkedExams.count) > 0) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `Cannot delete "${cls.displayName}": Examination schedules are linked to this class. Please delete or reassign exam schedules first.`,
      });
    }

    if (sectionIds.length > 0) {
      const [attendanceCount] = await tx
        .select({ count: count() })
        .from(studentAttendance)
        .where(
          and(
            eq(studentAttendance.schoolId, schoolId),
            inArray(studentAttendance.sectionId, sectionIds),
          ),
        );
      if (attendanceCount && Number(attendanceCount.count) > 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `Cannot delete "${cls.displayName}": Attendance records exist for sections in this class.`,
        });
      }
    }

    const classSubjectIds = cls.classSubjects.map((cs) => cs.id);

    await tx
      .delete(reportCardJobs)
      .where(
        and(eq(reportCardJobs.classId, classId), eq(reportCardJobs.schoolId, schoolId)),
      );

    if (sectionIds.length > 0) {
      await tx
        .delete(studentClassHistory)
        .where(
          and(
            inArray(studentClassHistory.sectionId, sectionIds),
            eq(studentClassHistory.schoolId, schoolId),
          ),
        );
    }
    await tx
      .delete(studentClassHistory)
      .where(
        and(
          eq(studentClassHistory.classId, classId),
          eq(studentClassHistory.schoolId, schoolId),
        ),
      );

    if (sectionIds.length > 0) {
      await tx
        .delete(timetableSubstitutions)
        .where(
          and(
            inArray(timetableSubstitutions.sectionId, sectionIds),
            eq(timetableSubstitutions.schoolId, schoolId),
          ),
        );
      await tx
        .delete(timetablePeriods)
        .where(
          and(
            inArray(timetablePeriods.sectionId, sectionIds),
            eq(timetablePeriods.schoolId, schoolId),
          ),
        );
      await tx
        .delete(sectionSubjectTeachers)
        .where(
          and(
            inArray(sectionSubjectTeachers.sectionId, sectionIds),
            eq(sectionSubjectTeachers.schoolId, schoolId),
          ),
        );
    }

    if (classSubjectIds.length > 0) {
      await tx
        .delete(sectionSubjectTeachers)
        .where(
          and(
            inArray(sectionSubjectTeachers.classSubjectId, classSubjectIds),
            eq(sectionSubjectTeachers.schoolId, schoolId),
          ),
        );
      await tx
        .delete(assessments)
        .where(
          and(
            inArray(assessments.classSubjectId, classSubjectIds),
            eq(assessments.schoolId, schoolId),
          ),
        );

      const classAssignments = await tx.query.assignments.findMany({
        where: and(
          inArray(assignments.classSubjectId, classSubjectIds),
          eq(assignments.schoolId, schoolId),
        ),
        columns: { id: true },
      });
      const assignmentIds = classAssignments.map((a) => a.id);
      if (assignmentIds.length > 0) {
        await tx
          .delete(assignmentSubmissions)
          .where(
            and(
              inArray(assignmentSubmissions.assignmentId, assignmentIds),
              eq(assignmentSubmissions.schoolId, schoolId),
            ),
          );
        await tx
          .delete(assignments)
          .where(
            and(
              inArray(assignments.id, assignmentIds),
              eq(assignments.schoolId, schoolId),
            ),
          );
      }

      await tx
        .delete(lessonPlans)
        .where(
          and(
            inArray(lessonPlans.classSubjectId, classSubjectIds),
            eq(lessonPlans.schoolId, schoolId),
          ),
        );

      const units = await tx.query.syllabusUnits.findMany({
        where: and(
          inArray(syllabusUnits.classSubjectId, classSubjectIds),
          eq(syllabusUnits.schoolId, schoolId),
        ),
        columns: { id: true },
      });
      const unitIds = units.map((u) => u.id);
      if (unitIds.length > 0) {
        const chapters = await tx.query.syllabusChapters.findMany({
          where: and(
            inArray(syllabusChapters.unitId, unitIds),
            eq(syllabusChapters.schoolId, schoolId),
          ),
          columns: { id: true },
        });
        const chapterIds = chapters.map((c) => c.id);
        if (chapterIds.length > 0) {
          await tx
            .delete(syllabusTopics)
            .where(
              and(
                inArray(syllabusTopics.chapterId, chapterIds),
                eq(syllabusTopics.schoolId, schoolId),
              ),
            );
          await tx
            .delete(syllabusChapters)
            .where(
              and(
                inArray(syllabusChapters.id, chapterIds),
                eq(syllabusChapters.schoolId, schoolId),
              ),
            );
        }
        await tx
          .delete(syllabusUnits)
          .where(
            and(
              inArray(syllabusUnits.id, unitIds),
              eq(syllabusUnits.schoolId, schoolId),
            ),
          );
      }

      await tx
        .delete(classSubjects)
        .where(
          and(
            inArray(classSubjects.id, classSubjectIds),
            eq(classSubjects.schoolId, schoolId),
          ),
        );
    }

    if (sectionIds.length > 0) {
      await tx
        .delete(sections)
        .where(
          and(
            inArray(sections.id, sectionIds),
            eq(sections.schoolId, schoolId),
          ),
        );
    }

    await tx
      .delete(classes)
      .where(and(eq(classes.id, classId), eq(classes.schoolId, schoolId)));

    return {
      success: true as const,
      message: `Class "${cls.displayName}" was deleted successfully.`,
    };
  });
}

export async function getClassTeacherAssignments(
  schoolId: string,
  sectionId?: string,
) {
  return withTenant(schoolId, async (tx) => {
    const conditions = [eq(classTeacherAssignments.schoolId, schoolId)];
    if (sectionId) {
      conditions.push(eq(classTeacherAssignments.sectionId, sectionId));
    }
    return tx.query.classTeacherAssignments.findMany({
      where: and(...conditions),
      orderBy: [
        desc(classTeacherAssignments.isActive),
        desc(classTeacherAssignments.effectiveFrom),
      ],
      with: {
        section: { with: { class: true } },
        teacher: { columns: { id: true, email: true } },
      },
    });
  });
}
