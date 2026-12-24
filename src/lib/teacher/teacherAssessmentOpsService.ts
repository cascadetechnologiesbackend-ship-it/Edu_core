import {
  isStudentEffectiveOnDate,
  normalizeEffectiveDateOnly,
} from "@schoolmitra/validators";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import {
  assignments,
  assignmentSubmissions,
  auditLogs,
  classes,
  classSubjects,
  domainEvents,
  examMarksLocks,
  exams,
  examSchedules,
  markEntries,
  questionBank,
  questionPaperBlueprints,
  questionPaperItems,
  questionPapers,
  sections,
  sectionSubjectTeachers,
  students,
  studentSubjectEnrollments,
  subjects,
  syllabusChapters,
  syllabusUnits,
} from "@schoolmitra/database/schema";
import { decryptData } from "@/lib/encryption";
import { calculateGrade } from "@/lib/gradeEngine";
import { gradeToClassGroup, resolveGradeRules } from "@/lib/gradeRuleResolver";
import { scanContentForPII } from "@/lib/pii/scanEnforcement";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  assertStudentRosterMembership,
  assertSubjectTeacherPermission,
  TeacherScopeError,
} from "@/lib/teacherAuthGuards";
import {
  assertTeacherCanGradeAssignment,
  resolveTeacherScope,
} from "@/lib/teacherEventEngine/scopeResolver";
import { withTenant } from "@/lib/tenant";
import { formatFullName } from "@/lib/utils";

const TEACHER_ALLOWED_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "TEACHER",
] as const;

const ADMIN_MODERATION_ROLES = new Set([
  "SCHOOL_ADMIN",
  "SUPER_ADMIN",
  "PRINCIPAL",
]);

function safeDecrypt(val: string | null | undefined, fallback = ""): string {
  if (!val) return fallback;
  try {
    return decryptData(val) || fallback;
  } catch {
    return fallback;
  }
}

async function resolveTeacherClassSubjectScope(
  tx: any,
  userId: string,
  schoolId: string,
) {
  const scope = await resolveTeacherScope(userId, { tx, schoolId });
  const classSubjectIds = Array.from(
    new Set(
      scope.teachingSections
        .map((ts) => ts.classSubjectId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  if (classSubjectIds.length === 0) {
    return {
      authorizedPairs: [] as Array<{ classId: string; subjectId: string }>,
      authorizedPairKeys: new Set<string>(),
      authorizedClassIds: [] as string[],
      authorizedSubjectIds: [] as string[],
      authorizedClassSubjectIds: [] as string[],
    };
  }

  const csRows: Array<{ id: string; classId: string; subjectId: string }> =
    await tx
      .select({
        id: classSubjects.id,
        classId: classSubjects.classId,
        subjectId: classSubjects.subjectId,
      })
      .from(classSubjects)
      .where(
        and(
          eq(classSubjects.schoolId, schoolId),
          inArray(classSubjects.id, classSubjectIds),
        ),
      );

  const authorizedPairKeys = new Set<string>();
  const authorizedPairs: Array<{ classId: string; subjectId: string }> = [];
  const classIdsSet = new Set<string>();
  const subjectIdsSet = new Set<string>();
  const csIdsSet = new Set<string>();

  for (const row of csRows) {
    const key = `${row.classId}:${row.subjectId}`;
    if (!authorizedPairKeys.has(key)) {
      authorizedPairKeys.add(key);
      authorizedPairs.push({ classId: row.classId, subjectId: row.subjectId });
    }
    classIdsSet.add(row.classId);
    subjectIdsSet.add(row.subjectId);
    csIdsSet.add(row.id);
  }

  return {
    authorizedPairs,
    authorizedPairKeys,
    authorizedClassIds: Array.from(classIdsSet),
    authorizedSubjectIds: Array.from(subjectIdsSet),
    authorizedClassSubjectIds: Array.from(csIdsSet),
  };
}

async function writeQuestionAuditLog(
  tx: any,
  params: {
    userId: string;
    userEmail?: string | null;
    userRole: string;
    schoolId: string;
    tableName: string;
    recordId: string | null;
    purposeId: string;
    metadata: Record<string, unknown>;
  },
) {
  await tx.insert(auditLogs).values({
    userId: params.userId,
    userEmail: params.userEmail || "[audit-system]",
    userRole: params.userRole as any,
    schoolId: params.schoolId,
    action: "WRITE",
    tableName: params.tableName,
    recordId: params.recordId,
    purposeId: params.purposeId,
    ipAddress: "0.0.0.0",
    userAgent: "BackendRPC",
    metadata: params.metadata,
  });
}

export async function getTeacherGradingAssignmentsForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const scope = await resolveTeacherScope(ctx.userId, { tx, schoolId: school.id });
    const rows = await tx.query.assignments.findMany({
      where: and(
        eq(assignments.schoolId, school.id),
        isNull(assignments.deletedAt),
        sql`(${assignments.createdByTeacherId} = ${ctx.userId} OR ${assignments.sectionId} IN (${
          scope.allSectionIds.length > 0
            ? sql.join(scope.allSectionIds.map((id) => sql`${id}`), sql`, `)
            : sql`'00000000-0000-0000-0000-000000000000'`
        }))`,
      ),
      orderBy: [desc(assignments.dueDate)],
      with: {
        section: { with: { class: true } },
        classSubject: { with: { subject: true } },
        submissions: true,
      },
    });

    return rows.map((a) => {
      const submissions = a.submissions || [];
      let gradedCount = 0;
      let lateCount = 0;
      let plagiarismCount = 0;
      for (const s of submissions) {
        if (s.marksAwarded !== null && s.marksAwarded !== undefined) gradedCount++;
        if (s.isLate) lateCount++;
        if (s.plagiarismFlagged) plagiarismCount++;
      }
      return {
        id: a.id,
        title: a.title,
        description: a.description || "",
        className: a.section?.class?.displayName || a.section?.class?.gradeLevel || "Class",
        sectionName: a.section?.name || "Section",
        subjectName: a.classSubject?.subject?.name || "Subject",
        maxMarks: a.maxMarks || 100,
        dueDate: a.dueDate ? new Date(a.dueDate).toISOString() : new Date().toISOString(),
        status: a.status,
        plagiarismCheckEnabled: a.plagiarismCheckEnabled,
        totalSubmissions: submissions.length,
        gradedCount,
        ungradedCount: Math.max(0, submissions.length - gradedCount),
        lateCount,
        plagiarismCount,
      };
    });
  });
}

export async function getAssignmentSubmissionsForGradingForActor(assignmentId: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const { assignment } = await assertTeacherCanGradeAssignment(
      ctx.userId,
      assignmentId,
      { tx, schoolId: school.id },
    );

    const [sectionRow, classSubjectRow, subs] = await Promise.all([
      tx.query.sections.findFirst({
        where: eq(sections.id, assignment.sectionId),
        with: { class: true },
      }),
      tx.query.classSubjects.findFirst({
        where: eq(classSubjects.id, assignment.classSubjectId),
        with: { subject: true },
      }),
      tx.query.assignmentSubmissions.findMany({
        where: and(
          eq(assignmentSubmissions.schoolId, school.id),
          eq(assignmentSubmissions.assignmentId, assignmentId),
        ),
        orderBy: [assignmentSubmissions.submittedAt],
      }),
    ]);

    const studentIds = subs.map((s) => s.studentId);
    const enrolledStudents =
      studentIds.length > 0
        ? await tx.query.students.findMany({
            where: and(eq(students.schoolId, school.id), inArray(students.id, studentIds)),
          })
        : await tx.query.students.findMany({
            where: and(
              eq(students.schoolId, school.id),
              eq(students.currentSectionId, assignment.sectionId),
              eq(students.isActive, true),
            ),
            orderBy: [students.admissionNumber],
          });

    const studentMap = new Map(enrolledStudents.map((st) => [st.id, st]));
    const submissionItems: any[] = [];

    if (subs.length > 0) {
      for (const s of subs) {
        const st = studentMap.get(s.studentId);
        const firstName = st ? safeDecrypt(st.firstNameEncrypted, "Student") : "Student";
        const lastName = st ? safeDecrypt(st.lastNameEncrypted) : "";
        submissionItems.push({
          submissionId: s.id,
          studentId: s.studentId,
          studentName: `${firstName} ${lastName}`.trim(),
          admissionNumber: st?.admissionNumber || "",
          rollNumber: st?.rollNumber || null,
          marksAwarded: s.marksAwarded,
          remarks: s.remarks,
          isLate: s.isLate,
          plagiarismFlagged: s.plagiarismFlagged,
          submittedAt: s.submittedAt ? s.submittedAt.toISOString() : new Date().toISOString(),
          maxMarks: assignment.maxMarks || 100,
        });
      }
    } else {
      for (const st of enrolledStudents) {
        submissionItems.push({
          submissionId: `temp-${st.id}`,
          studentId: st.id,
          studentName: formatFullName(
            safeDecrypt(st.firstNameEncrypted),
            safeDecrypt(st.lastNameEncrypted),
            "Student",
          ),
          admissionNumber: st.admissionNumber,
          rollNumber: st.rollNumber,
          marksAwarded: null,
          remarks: null,
          isLate: false,
          plagiarismFlagged: false,
          submittedAt: new Date().toISOString(),
          maxMarks: assignment.maxMarks || 100,
        });
      }
    }

    const gradedCount = submissionItems.filter((s) => s.marksAwarded !== null).length;
    return {
      assignment: {
        id: assignment.id,
        title: assignment.title,
        description: assignment.description || "",
        className: sectionRow?.class?.displayName || "Class",
        sectionName: sectionRow?.name || "Section",
        subjectName: classSubjectRow?.subject?.name || "Subject",
        maxMarks: assignment.maxMarks || 100,
        dueDate: assignment.dueDate
          ? new Date(assignment.dueDate).toISOString()
          : new Date().toISOString(),
        status: assignment.status,
        plagiarismCheckEnabled: assignment.plagiarismCheckEnabled,
        totalSubmissions: submissionItems.length,
        gradedCount,
        ungradedCount: Math.max(0, submissionItems.length - gradedCount),
        lateCount: submissionItems.filter((s) => s.isLate).length,
        plagiarismCount: submissionItems.filter((s) => s.plagiarismFlagged).length,
      },
      submissions: submissionItems,
    };
  });
}

export async function saveAssignmentGradesForActor(
  assignmentId: string,
  grades: Array<{
    submissionId: string;
    studentId: string;
    marksAwarded: number | null;
    remarks?: string | undefined;
  }>,
) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const { assignment } = await assertTeacherCanGradeAssignment(
      ctx.userId,
      assignmentId,
      { tx, schoolId: school.id },
    );

    if (assignment.sectionId && grades.length > 0) {
      await assertStudentRosterMembership(
        grades.map((g) => g.studentId),
        assignment.sectionId,
        school.id,
        tx,
      );
    }

    const maxMarks = assignment.maxMarks || 100;
    let savedCount = 0;

    for (const g of grades) {
      if (g.marksAwarded !== null && g.marksAwarded !== undefined) {
        if (g.marksAwarded < 0 || g.marksAwarded > maxMarks) {
          throw new Error(
            `Mark ${g.marksAwarded} exceeds maximum allowed marks of ${maxMarks}`,
          );
        }
      }

      const existingSub = await tx.query.assignmentSubmissions.findFirst({
        where: and(
          eq(assignmentSubmissions.schoolId, school.id),
          eq(assignmentSubmissions.assignmentId, assignmentId),
          eq(assignmentSubmissions.studentId, g.studentId),
        ),
      });

      if (existingSub) {
        await tx
          .update(assignmentSubmissions)
          .set({
            marksAwarded: g.marksAwarded,
            remarks: g.remarks ?? existingSub.remarks,
            gradedByTeacherId: ctx.userId,
            gradedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(assignmentSubmissions.id, existingSub.id));
      } else {
        await tx.insert(assignmentSubmissions).values({
          schoolId: school.id,
          assignmentId,
          studentId: g.studentId,
          marksAwarded: g.marksAwarded,
          remarks: g.remarks ?? null,
          gradedByTeacherId: ctx.userId,
          gradedAt: new Date(),
          submittedAt: new Date(),
        });
      }
      savedCount++;
    }

    const allSubs = await tx.query.assignmentSubmissions.findMany({
      where: and(
        eq(assignmentSubmissions.schoolId, school.id),
        eq(assignmentSubmissions.assignmentId, assignmentId),
      ),
    });

    const allGraded =
      allSubs.length > 0 &&
      allSubs.every((s) => s.marksAwarded !== null && s.marksAwarded !== undefined);
    if (allGraded && assignment.status !== "GRADED") {
      await tx
        .update(assignments)
        .set({ status: "GRADED", updatedAt: new Date() })
        .where(eq(assignments.id, assignmentId));
    }

    await tx.insert(domainEvents).values({
      schoolId: school.id,
      aggregateId: assignmentId,
      eventType: "HomeworkGradedEvent",
      payload: {
        assignmentId,
        assignmentTitle: assignment.title,
        gradedByTeacherId: ctx.userId,
        gradedCount: savedCount,
        allGraded,
        studentGrades: grades.map((g) => ({
          studentId: g.studentId,
          marksAwarded: g.marksAwarded,
        })),
        gradedAt: new Date().toISOString(),
      },
      status: "PENDING",
    });

    return {
      success: true,
      savedCount,
      message: `${savedCount} submission(s) graded successfully.`,
    };
  });
}

export async function getTeacherExamsAndAllocationsForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [examRows, assignedClassSubjects, sectionSubjectAllocations, allLocks] =
      await Promise.all([
        tx.query.exams.findMany({
          where: and(eq(exams.schoolId, school.id), isNull(exams.deletedAt)),
          orderBy: [desc(exams.startDate)],
        }),
        tx.query.classSubjects.findMany({
          where: and(
            eq(classSubjects.schoolId, school.id),
            eq(classSubjects.assignedTeacherId, ctx.userId),
          ),
          with: { class: true, subject: true },
        }),
        tx.query.sectionSubjectTeachers.findMany({
          where: and(
            eq(sectionSubjectTeachers.schoolId, school.id),
            eq(sectionSubjectTeachers.teacherId, ctx.userId),
            eq(sectionSubjectTeachers.isActive, true),
          ),
          with: {
            section: { with: { class: true } },
            classSubject: { with: { subject: true } },
          },
        }),
        tx.query.examMarksLocks.findMany({
          where: and(
            eq(examMarksLocks.schoolId, school.id),
            eq(examMarksLocks.status, "LOCKED"),
          ),
        }),
      ]);

    const allocations: any[] = [];
    for (const cs of assignedClassSubjects) {
      if (cs.class && cs.subject) {
        allocations.push({
          classId: cs.class.id,
          className: cs.class.displayName || cs.class.gradeLevel,
          subjectId: cs.subject.id,
          subjectName: cs.subject.name,
          maxMarks: cs.subject.maxMarks || 100,
        });
      }
    }
    for (const ssa of sectionSubjectAllocations) {
      if (ssa.section?.class && ssa.classSubject?.subject) {
        allocations.push({
          classId: ssa.section.class.id,
          className: `${ssa.section.class.displayName || ssa.section.class.gradeLevel} (${ssa.section.name})`,
          sectionId: ssa.section.id,
          sectionName: ssa.section.name,
          subjectId: ssa.classSubject.subject.id,
          subjectName: ssa.classSubject.subject.name,
          maxMarks: ssa.classSubject.subject.maxMarks || 100,
        });
      }
    }

    const locksMap: Record<string, boolean> = {};
    for (const l of allLocks) locksMap[`${l.examId}-${l.classId}-${l.subjectId}`] = true;

    return {
      exams: examRows.map((e) => ({
        id: e.id,
        name: e.name,
        startDate: e.startDate ? new Date(e.startDate).toISOString() : "",
        endDate: e.endDate ? new Date(e.endDate).toISOString() : "",
        isLocked: e.isLocked,
      })),
      allocations,
      locksMap,
    };
  });
}

export async function getExamMarksRosterForActor(
  examId: string,
  classId: string,
  subjectId: string,
  sectionId?: string,
) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    if (sectionId) {
      const scope = await resolveTeacherScope(ctx.userId, { schoolId: school.id, tx });
      const isClassTeacher = scope.classTeacherSections.includes(sectionId);
      const isAllocatedSubjectTeacher = scope.teachingSections.some(
        (ts) => ts.sectionId === sectionId && ts.subjectId === subjectId,
      );
      if (!ADMIN_MODERATION_ROLES.has(ctx.role) && !isClassTeacher && !isAllocatedSubjectTeacher) {
        throw new TeacherScopeError(
          `Teacher is not authorized to view marks roster for section ${sectionId} subject ${subjectId}`,
          403,
          "SUBJECT_TEACHER_FORBIDDEN",
        );
      }
    } else if (!ADMIN_MODERATION_ROLES.has(ctx.role)) {
      const scope = await resolveTeacherScope(ctx.userId, { schoolId: school.id, tx });
      const teachesSubject = scope.teachingSections.some((ts) => ts.subjectId === subjectId);
      if (!teachesSubject) {
        throw new TeacherScopeError(
          `Teacher is not authorized to view marks roster for subject ${subjectId}`,
          403,
          "SUBJECT_TEACHER_FORBIDDEN",
        );
      }
    }

    const [lock, exam, subj] = await Promise.all([
      tx.query.examMarksLocks.findFirst({
        where: and(
          eq(examMarksLocks.schoolId, school.id),
          eq(examMarksLocks.examId, examId),
          eq(examMarksLocks.classId, classId),
          eq(examMarksLocks.subjectId, subjectId),
          eq(examMarksLocks.status, "LOCKED"),
        ),
      }),
      tx.query.exams.findFirst({
        where: and(eq(exams.schoolId, school.id), eq(exams.id, examId)),
      }),
      tx.query.subjects.findFirst({
        where: and(eq(subjects.schoolId, school.id), eq(subjects.id, subjectId)),
      }),
    ]);

    const isLocked = !!lock || Boolean(exam?.isLocked);
    const lockReason =
      lock?.unlockReason ||
      (lock ? "Marks locked after submission." : undefined) ||
      (exam?.isLocked ? "Exam lifecycle finalized by Administration." : undefined);
    const maxMarks = subj?.maxMarks || 100;

    const studentFilter = [
      eq(students.schoolId, school.id),
      eq(students.currentClassId, classId),
      eq(students.isActive, true),
    ];
    if (sectionId) studentFilter.push(eq(students.currentSectionId, sectionId));

    const [enrolledStudents, classSubj, scheduleRow, existingMarks] = await Promise.all([
      tx.query.students.findMany({
        where: and(...studentFilter),
        orderBy: [students.admissionNumber],
      }),
      tx.query.classSubjects.findFirst({
        where: and(
          eq(classSubjects.schoolId, school.id),
          eq(classSubjects.classId, classId),
          eq(classSubjects.subjectId, subjectId),
        ),
      }),
      tx.query.examSchedules.findFirst({
        where: and(
          eq(examSchedules.schoolId, school.id),
          eq(examSchedules.examId, examId),
          eq(examSchedules.classId, classId),
          eq(examSchedules.subjectId, subjectId),
        ),
        columns: { examDate: true },
      }),
      tx.query.markEntries.findMany({
        where: and(
          eq(markEntries.schoolId, school.id),
          eq(markEntries.examId, examId),
          eq(markEntries.subjectId, subjectId),
        ),
      }),
    ]);

    const targetExamDateIso =
      scheduleRow?.examDate ?? normalizeEffectiveDateOnly(exam?.startDate);

    let scopedStudents = enrolledStudents.filter((st) =>
      isStudentEffectiveOnDate(st.effectiveFromDate, targetExamDateIso),
    );
    if (classSubj?.isElective && scopedStudents.length > 0) {
      const electiveEnrollments = await tx.query.studentSubjectEnrollments.findMany({
        where: and(
          eq(studentSubjectEnrollments.schoolId, school.id),
          eq(studentSubjectEnrollments.classSubjectId, classSubj.id),
          inArray(
            studentSubjectEnrollments.studentId,
            scopedStudents.map((s) => s.id),
          ),
          eq(studentSubjectEnrollments.enrollmentStatus, "ACTIVE"),
          eq(studentSubjectEnrollments.isElectiveTaken, true),
        ),
      });
      const enrolledSet = new Set(electiveEnrollments.map((e) => e.studentId));
      scopedStudents = scopedStudents.filter((s) => enrolledSet.has(s.id));
    }

    const marksLookup = new Map(existingMarks.map((m) => [m.studentId, m]));
    const roster = scopedStudents.map((st) => {
      const entry = marksLookup.get(st.id);
      const marksVal =
        entry?.marksObtained !== null && entry?.marksObtained !== undefined
          ? Number(entry.marksObtained)
          : null;
      return {
        studentId: st.id,
        name: formatFullName(
          safeDecrypt(st.firstNameEncrypted),
          safeDecrypt(st.lastNameEncrypted),
          "Student",
        ),
        admissionNumber: st.admissionNumber,
        rollNumber: st.rollNumber,
        marksObtained: marksVal,
        isAbsent: entry?.isAbsent || false,
        isMedicalExempt: entry?.isMedicalExempt || false,
        grade: entry?.grade || null,
        gradePoint: entry?.gradePoint || null,
        status: entry?.status || "DRAFT",
        remarks: entry?.remarks || null,
      };
    });

    return { students: roster, isLocked, lockReason, maxMarks };
  });
}

export async function saveExamMarksForActor(payload: {
  examId: string;
  classId: string;
  subjectId: string;
  sectionId?: string | undefined;
  submitMode?: "DRAFT" | "SUBMITTED" | undefined;
  entries: Array<{
    studentId: string;
    marksObtained: number | null;
    isAbsent: boolean;
    isMedicalExempt?: boolean | undefined;
    remarks?: string | undefined;
  }>;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  if (!payload.sectionId) {
    throw new Error("Section ID is required to record exam marks.");
  }

  const submitMode: "DRAFT" | "SUBMITTED" =
    payload.submitMode === "SUBMITTED" ? "SUBMITTED" : "DRAFT";

  await assertSubjectTeacherPermission(ctx.userId, payload.sectionId, payload.subjectId, {
    schoolId: school.id,
    role: ctx.role,
  });

  return await withTenant(school.id, async (tx) => {
    await assertStudentRosterMembership(
      payload.entries.map((e) => e.studentId),
      payload.sectionId!,
      school.id,
      tx,
    );

    const classSubj = await tx.query.classSubjects.findFirst({
      where: and(
        eq(classSubjects.schoolId, school.id),
        eq(classSubjects.classId, payload.classId),
        eq(classSubjects.subjectId, payload.subjectId),
      ),
    });
    if (classSubj?.isElective && payload.entries.length > 0) {
      const entryStudentIds = payload.entries.map((e) => e.studentId);
      const enrollments = await tx.query.studentSubjectEnrollments.findMany({
        where: and(
          eq(studentSubjectEnrollments.schoolId, school.id),
          eq(studentSubjectEnrollments.classSubjectId, classSubj.id),
          inArray(studentSubjectEnrollments.studentId, entryStudentIds),
          eq(studentSubjectEnrollments.enrollmentStatus, "ACTIVE"),
          eq(studentSubjectEnrollments.isElectiveTaken, true),
        ),
        columns: { studentId: true },
      });
      const enrolledSet = new Set(enrollments.map((e) => e.studentId));
      const unenrolled = entryStudentIds.filter((sid) => !enrolledSet.has(sid));
      if (unenrolled.length > 0) {
        throw new Error(
          `One or more students (${unenrolled.length}) are not actively enrolled in this elective subject.`,
        );
      }
    }

    const [existingLock, exam, subj, cls] = await Promise.all([
      tx.query.examMarksLocks.findFirst({
        where: and(
          eq(examMarksLocks.schoolId, school.id),
          eq(examMarksLocks.examId, payload.examId),
          eq(examMarksLocks.classId, payload.classId),
          eq(examMarksLocks.subjectId, payload.subjectId),
        ),
      }),
      tx.query.exams.findFirst({
        where: and(eq(exams.schoolId, school.id), eq(exams.id, payload.examId)),
      }),
      tx.query.subjects.findFirst({
        where: and(eq(subjects.schoolId, school.id), eq(subjects.id, payload.subjectId)),
      }),
      tx.query.classes.findFirst({
        where: and(eq(classes.schoolId, school.id), eq(classes.id, payload.classId)),
      }),
    ]);

    if (existingLock?.status === "LOCKED") {
      throw new TeacherScopeError(
        `Cannot save marks: This examination window was locked on ${existingLock.lockedAt?.toLocaleDateString()}.`,
        423,
        "MARKS_WINDOW_LOCKED",
      );
    }
    if (exam?.isLocked) {
      throw new TeacherScopeError(
        "Cannot save marks: Examination cycle has been finalized by Administration.",
        423,
        "MARKS_WINDOW_LOCKED",
      );
    }

    if (payload.entries.length > 0) {
      const saveSchedule = await tx.query.examSchedules.findFirst({
        where: and(
          eq(examSchedules.schoolId, school.id),
          eq(examSchedules.examId, payload.examId),
          eq(examSchedules.classId, payload.classId),
          eq(examSchedules.subjectId, payload.subjectId),
        ),
        columns: { examDate: true },
      });
      const targetSaveExamDate =
        saveSchedule?.examDate ?? normalizeEffectiveDateOnly(exam?.startDate);
      if (targetSaveExamDate) {
        const entryStudents = await tx.query.students.findMany({
          where: and(
            eq(students.schoolId, school.id),
            inArray(
              students.id,
              payload.entries.map((e) => e.studentId),
            ),
          ),
          columns: { id: true, effectiveFromDate: true },
        });
        const preJoin = entryStudents.find(
          (st) => !isStudentEffectiveOnDate(st.effectiveFromDate, targetSaveExamDate),
        );
        if (preJoin) {
          throw new Error(
            `STUDENT_NOT_EFFECTIVE_ON_EXAM_DATE: Student '${preJoin.id}' joined after exam date (${targetSaveExamDate}).`,
          );
        }
      }
    }

    const maxMarks = subj?.maxMarks || 100;
    const passingMarks = subj?.passingMarks ?? maxMarks * 0.33;
    const rules = await resolveGradeRules(
      school.id,
      payload.classId,
      cls ? gradeToClassGroup(cls.gradeLevel) : undefined,
      tx,
    );

    for (const entry of payload.entries) {
      if (
        !entry.isMedicalExempt &&
        !entry.isAbsent &&
        entry.marksObtained !== null &&
        entry.marksObtained !== undefined
      ) {
        if (entry.marksObtained < 0 || entry.marksObtained > maxMarks) {
          throw new Error(
            `Mark ${entry.marksObtained} exceeds max allowable marks of ${maxMarks}`,
          );
        }
      }
    }

    for (const entry of payload.entries) {
      const isExempt = Boolean(entry.isMedicalExempt);
      const isAbs = !isExempt && Boolean(entry.isAbsent);
      const obtainedVal = isExempt || isAbs ? null : entry.marksObtained;

      const gradeRes = calculateGrade(
        {
          marksObtained: obtainedVal,
          maxMarks,
          passingMarks,
          isAbsent: isAbs,
          isMedicalExempt: isExempt,
        },
        rules,
      );

      const existing = await tx.query.markEntries.findFirst({
        where: and(
          eq(markEntries.schoolId, school.id),
          eq(markEntries.examId, payload.examId),
          eq(markEntries.subjectId, payload.subjectId),
          eq(markEntries.studentId, entry.studentId),
        ),
      });

      const marksNumeric =
        obtainedVal === null || obtainedVal === undefined ? null : obtainedVal.toFixed(2);

      if (existing) {
        await tx
          .update(markEntries)
          .set({
            marksObtained: marksNumeric,
            maxMarks: maxMarks.toFixed(2),
            isAbsent: isAbs,
            isMedicalExempt: isExempt,
            grade: gradeRes.grade,
            gradePoint: gradeRes.gradePoint.toFixed(2),
            status: submitMode,
            remarks: entry.remarks ?? existing.remarks,
            enteredById: ctx.userId,
            updatedAt: new Date(),
          })
          .where(eq(markEntries.id, existing.id));
      } else {
        await tx.insert(markEntries).values({
          schoolId: school.id,
          examId: payload.examId,
          subjectId: payload.subjectId,
          studentId: entry.studentId,
          marksObtained: marksNumeric,
          maxMarks: maxMarks.toFixed(2),
          isAbsent: isAbs,
          isMedicalExempt: isExempt,
          grade: gradeRes.grade,
          gradePoint: gradeRes.gradePoint.toFixed(2),
          status: submitMode,
          remarks: entry.remarks || null,
          enteredById: ctx.userId,
        });
      }
    }

    if (submitMode === "SUBMITTED") {
      if (existingLock) {
        await tx
          .update(examMarksLocks)
          .set({
            status: "SUBMITTED",
            submittedById: ctx.userId,
            submittedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(examMarksLocks.id, existingLock.id));
      } else {
        await tx.insert(examMarksLocks).values({
          schoolId: school.id,
          examId: payload.examId,
          classId: payload.classId,
          subjectId: payload.subjectId,
          status: "SUBMITTED",
          submittedById: ctx.userId,
          submittedAt: new Date(),
        });
      }
    }

    await Promise.all([
      tx.insert(domainEvents).values({
        schoolId: school.id,
        aggregateId: `${payload.examId}:${payload.subjectId}`,
        eventType: "ExamMarksRecordedEvent",
        payload: {
          examId: payload.examId,
          subjectId: payload.subjectId,
          classId: payload.classId,
          sectionId: payload.sectionId,
          enteredByUserId: ctx.userId,
          entriesCount: payload.entries.length,
          submitMode,
          recordedAt: new Date().toISOString(),
        },
        status: "PENDING",
      }),
      tx.insert(auditLogs).values({
        userId: ctx.userId,
        userEmail: ctx.email || "[audit-system]",
        userRole: ctx.role as any,
        schoolId: school.id,
        action: "WRITE",
        tableName: "mark_entries",
        recordId: `${payload.examId}:${payload.classId}:${payload.subjectId}`,
        purposeId: "exam_marks_entry",
        ipAddress: "0.0.0.0",
        userAgent: "BackendRPC",
        metadata: {
          examId: payload.examId,
          classId: payload.classId,
          subjectId: payload.subjectId,
          sectionId: payload.sectionId,
          entriesCount: payload.entries.length,
          submitMode,
        },
      }),
    ]);

    return {
      success: true,
      count: payload.entries.length,
      submitMode,
      message:
        submitMode === "SUBMITTED"
          ? `Marks submitted for approval (${payload.entries.length} students).`
          : `Draft marks saved for ${payload.entries.length} students.`,
    };
  });
}

export async function getTeacherHomeworkDataForActor(filters?: {
  sectionId?: string | undefined;
  classSubjectId?: string | undefined;
}) {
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
        with: {
          classSubject: { with: { subject: true, class: true } },
          section: { with: { class: true } },
        },
      }),
      tx.query.classSubjects.findMany({
        where: and(
          eq(classSubjects.schoolId, school.id),
          ctx.role === "TEACHER"
            ? eq(classSubjects.assignedTeacherId, ctx.userId)
            : undefined,
        ),
        with: {
          subject: true,
          class: { with: { sections: true } },
        },
      }),
    ]);

    const allocationsMap = new Map<string, any>();
    for (const sst of sstRows) {
      if (!sst.classSubject || !sst.section) continue;
      allocationsMap.set(`${sst.classSubjectId}_${sst.sectionId}`, {
        classSubjectId: sst.classSubjectId,
        sectionId: sst.sectionId,
        className: sst.section.class?.displayName || "Class",
        sectionName: sst.section.name,
        subjectName: sst.classSubject.subject?.name || "Subject",
        subjectId: sst.classSubject.subjectId,
      });
    }
    for (const cs of csRows) {
      for (const sec of cs.class?.sections || []) {
        const key = `${cs.id}_${sec.id}`;
        if (!allocationsMap.has(key)) {
          allocationsMap.set(key, {
            classSubjectId: cs.id,
            sectionId: sec.id,
            className: cs.class.displayName,
            sectionName: sec.name,
            subjectName: cs.subject?.name || "Subject",
            subjectId: cs.subjectId,
          });
        }
      }
    }

    const allocations = Array.from(allocationsMap.values());
    const allocatedSectionIds = allocations.map((a) => a.sectionId);
    if (allocatedSectionIds.length === 0 && ctx.role === "TEACHER") {
      return { allocations: [], homeworkList: [], syllabusTopics: [] };
    }

    const [assignmentRows, studentRows] = await Promise.all([
      tx.query.assignments.findMany({
        where: and(
          eq(assignments.schoolId, school.id),
          ctx.role === "TEACHER"
            ? inArray(assignments.sectionId, allocatedSectionIds)
            : undefined,
          filters?.sectionId ? eq(assignments.sectionId, filters.sectionId) : undefined,
          filters?.classSubjectId
            ? eq(assignments.classSubjectId, filters.classSubjectId)
            : undefined,
          isNull(assignments.deletedAt),
        ),
        with: {
          classSubject: { with: { subject: true } },
          section: { with: { class: true } },
          submissions: true,
        },
        orderBy: [desc(assignments.dueDate)],
      }),
      allocatedSectionIds.length > 0
        ? tx.query.students.findMany({
            where: and(
              eq(students.schoolId, school.id),
              eq(students.isActive, true),
              inArray(students.currentSectionId, allocatedSectionIds),
            ),
          })
        : Promise.resolve([]),
    ]);

    const sectionCounts = new Map<string, number>();
    for (const st of studentRows) {
      if (st.currentSectionId) {
        sectionCounts.set(st.currentSectionId, (sectionCounts.get(st.currentSectionId) || 0) + 1);
      }
    }

    const homeworkList = assignmentRows.map((a) => {
      const submissions = a.submissions || [];
      const graded = submissions.filter(
        (s) => s.marksAwarded !== null || s.gradedAt !== null,
      ).length;
      return {
        id: a.id,
        classSubjectId: a.classSubjectId,
        sectionId: a.sectionId,
        className: a.section?.class?.displayName || "Class",
        sectionName: a.section?.name || "Section",
        subjectName: a.classSubject?.subject?.name || "Subject",
        title: a.title,
        description: a.description,
        dueDate: a.dueDate ? new Date(a.dueDate).toISOString() : new Date().toISOString(),
        maxMarks: a.maxMarks,
        status: a.status as "DRAFT" | "PUBLISHED" | "CLOSED" | "GRADED",
        attachmentS3Key: a.attachmentS3Key,
        totalSubmissions: submissions.length,
        gradedSubmissions: graded,
        totalStudents: sectionCounts.get(a.sectionId) || 0,
      };
    });

    const classSubjectIds = Array.from(new Set(allocations.map((a) => a.classSubjectId)));
    const syllabusTopicsList: any[] = [];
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
          for (const top of ch.topics || []) {
            syllabusTopicsList.push({
              id: top.id,
              title: top.name,
              chapterTitle: ch.name,
              unitTitle: u.name,
            });
          }
        }
      }
    }

    return { allocations, homeworkList, syllabusTopics: syllabusTopicsList };
  });
}

export async function createHomeworkForActor(input: {
  classSubjectId: string;
  sectionId?: string | undefined;
  targetSectionIds?: string[] | undefined;
  title: string;
  description: string;
  dueDate: string | Date;
  maxMarks?: number | undefined;
  attachmentS3Key?: string | undefined;
  syllabusTopicId?: string | undefined;
  status?: "DRAFT" | "PUBLISHED" | undefined;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  const createScanText = `${input.title || ""}\n${input.description || ""}`.trim();
  if (createScanText) {
    const piiScan = await scanContentForPII({
      schoolId: school.id,
      actorUserId: ctx.userId,
      surface: "teacher.homework.create",
      sourceTable: "assignments",
      text: createScanText,
    });
    const hasBlockedType = piiScan.detectedTypes.some((t) =>
      ["INDIAN_PHONE", "EMAIL", "AADHAAR", "PAN", "BANK_ACCOUNT"].includes(t),
    );
    if (
      piiScan.hasPII &&
      (hasBlockedType ||
        piiScan.decision === "BLOCKED" ||
        piiScan.riskLevel === "CRITICAL" ||
        piiScan.riskLevel === "HIGH")
    ) {
      throw new Error(
        `DPDP Privacy Guard: Remove sensitive personal data (${piiScan.detectedTypes.join(", ")}) from homework title or instructions before publishing.`,
      );
    }
  }

  return await withTenant(school.id, async (tx) => {
    const targetSections =
      input.targetSectionIds && input.targetSectionIds.length > 0
        ? input.targetSectionIds
        : input.sectionId
          ? [input.sectionId]
          : [];
    if (targetSections.length === 0) {
      throw new Error("At least one section must be targeted for homework creation.");
    }

    const createdAssignments: any[] = [];
    const initialStatus = input.status || "DRAFT";

    for (const secId of targetSections) {
      if (ctx.role === "TEACHER") {
        const [isAllocated, isClassTeacher] = await Promise.all([
          tx.query.sectionSubjectTeachers.findFirst({
            where: and(
              eq(sectionSubjectTeachers.schoolId, school.id),
              eq(sectionSubjectTeachers.teacherId, ctx.userId),
              eq(sectionSubjectTeachers.sectionId, secId),
              eq(sectionSubjectTeachers.classSubjectId, input.classSubjectId),
            ),
          }),
          tx.query.classSubjects.findFirst({
            where: and(
              eq(classSubjects.schoolId, school.id),
              eq(classSubjects.id, input.classSubjectId),
              eq(classSubjects.assignedTeacherId, ctx.userId),
            ),
          }),
        ]);
        if (!isAllocated && !isClassTeacher) {
          throw new Error(
            "Unauthorized: Teacher is not allocated to this class-subject or section.",
          );
        }
      }

      const [newAssignment] = await tx
        .insert(assignments)
        .values({
          schoolId: school.id,
          classSubjectId: input.classSubjectId,
          sectionId: secId,
          createdByTeacherId: ctx.userId,
          title: input.title,
          description: input.description,
          dueDate: new Date(input.dueDate),
          maxMarks: input.maxMarks || 50,
          attachmentS3Key: input.attachmentS3Key || null,
          status: initialStatus,
        })
        .returning();

      if (newAssignment) {
        createdAssignments.push(newAssignment);
        if (initialStatus === "PUBLISHED") {
          await tx.insert(domainEvents).values({
            schoolId: school.id,
            aggregateId: newAssignment.id,
            eventType: "AssignmentPublishedEvent",
            payload: {
              assignmentId: newAssignment.id,
              sectionId: secId,
              classSubjectId: input.classSubjectId,
              schoolId: school.id,
              teacherUserId: ctx.userId,
              title: input.title,
              dueDate: new Date(input.dueDate).toISOString(),
              syllabusTopicId: input.syllabusTopicId || undefined,
            },
            status: "PENDING",
          });
        }
      }
    }

    return {
      success: true,
      assignmentId: createdAssignments[0]?.id,
      assignmentIds: createdAssignments.map((a) => a.id),
      createdCount: createdAssignments.length,
    };
  });
}

export async function updateHomeworkForActor(input: {
  id: string;
  title?: string | undefined;
  description?: string | undefined;
  dueDate?: string | Date | undefined;
  maxMarks?: number | undefined;
  attachmentS3Key?: string | undefined;
  status?: "DRAFT" | "PUBLISHED" | "CLOSED" | undefined;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  const updateScanText = `${input.title || ""}\n${input.description || ""}`.trim();
  if (updateScanText) {
    const piiScan = await scanContentForPII({
      schoolId: school.id,
      actorUserId: ctx.userId,
      surface: "teacher.homework.update",
      sourceTable: "assignments",
      sourceId: input.id,
      text: updateScanText,
    });
    const hasBlockedType = piiScan.detectedTypes.some((t) =>
      ["INDIAN_PHONE", "EMAIL", "AADHAAR", "PAN", "BANK_ACCOUNT"].includes(t),
    );
    if (
      piiScan.hasPII &&
      (hasBlockedType ||
        piiScan.decision === "BLOCKED" ||
        piiScan.riskLevel === "CRITICAL" ||
        piiScan.riskLevel === "HIGH")
    ) {
      throw new Error(
        `DPDP Privacy Guard: Remove sensitive personal data (${piiScan.detectedTypes.join(", ")}) from homework title or instructions before updating.`,
      );
    }
  }

  return await withTenant(school.id, async (tx) => {
    const existing = await tx.query.assignments.findFirst({
      where: and(eq(assignments.id, input.id), eq(assignments.schoolId, school.id)),
    });
    if (!existing) throw new Error("Assignment not found.");
    if (ctx.role === "TEACHER" && existing.createdByTeacherId !== ctx.userId) {
      throw new Error("Unauthorized: You may only edit homework created by your account.");
    }

    const updates: Record<string, any> = { updatedAt: new Date() };
    if (existing.status === "PUBLISHED" && ctx.role === "TEACHER") {
      if (input.description !== undefined) updates.description = input.description;
      if (input.attachmentS3Key !== undefined) updates.attachmentS3Key = input.attachmentS3Key;
      if (input.status === "CLOSED") updates.status = "CLOSED";
    } else {
      if (input.title) updates.title = input.title;
      if (input.description !== undefined) updates.description = input.description;
      if (input.dueDate) updates.dueDate = new Date(input.dueDate);
      if (input.maxMarks !== undefined) updates.maxMarks = input.maxMarks;
      if (input.attachmentS3Key !== undefined) updates.attachmentS3Key = input.attachmentS3Key;
      if (input.status) updates.status = input.status;
    }

    await tx
      .update(assignments)
      .set(updates)
      .where(and(eq(assignments.id, input.id), eq(assignments.schoolId, school.id)));

    if (existing.status !== "PUBLISHED" && input.status === "PUBLISHED") {
      await tx.insert(domainEvents).values({
        schoolId: school.id,
        aggregateId: input.id,
        eventType: "AssignmentPublishedEvent",
        payload: {
          assignmentId: input.id,
          sectionId: existing.sectionId,
          classSubjectId: existing.classSubjectId,
          schoolId: school.id,
          teacherUserId: ctx.userId,
          title: updates.title || existing.title,
          dueDate: updates.dueDate
            ? new Date(updates.dueDate).toISOString()
            : new Date(existing.dueDate).toISOString(),
        },
        status: "PENDING",
      });
    }

    return { success: true };
  });
}

export async function getHomeworkSubmissionsRosterForActor(assignmentId: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const assignment = await tx.query.assignments.findFirst({
      where: and(eq(assignments.id, assignmentId), eq(assignments.schoolId, school.id)),
      with: {
        section: { with: { class: true } },
        classSubject: { with: { subject: true } },
      },
    });
    if (!assignment) throw new Error("Assignment not found.");

    const [studentRows, submissionRows] = await Promise.all([
      tx.query.students.findMany({
        where: and(
          eq(students.schoolId, school.id),
          eq(students.currentSectionId, assignment.sectionId),
          eq(students.isActive, true),
        ),
        orderBy: [students.rollNumber, students.admissionNumber],
      }),
      tx.query.assignmentSubmissions.findMany({
        where: and(
          eq(assignmentSubmissions.schoolId, school.id),
          eq(assignmentSubmissions.assignmentId, assignmentId),
        ),
      }),
    ]);

    const subMap = new Map(submissionRows.map((s) => [s.studentId, s]));
    const roster = studentRows.map((st) => {
      const sub = subMap.get(st.id);
      return {
        studentId: st.id,
        studentName: formatFullName(
          safeDecrypt(st.firstNameEncrypted),
          safeDecrypt(st.lastNameEncrypted),
          "Student",
        ),
        admissionNumber: st.admissionNumber,
        rollNumber: st.rollNumber,
        submissionId: sub?.id || null,
        isSubmitted: Boolean(sub),
        submittedAt: sub?.submittedAt ? new Date(sub.submittedAt).toISOString() : null,
        marksAwarded: sub?.marksAwarded ?? null,
        remarks: sub?.remarks ?? null,
        isLate: Boolean(sub?.isLate),
      };
    });

    return {
      assignment: {
        id: assignment.id,
        title: assignment.title,
        subjectName: assignment.classSubject?.subject?.name || "Subject",
        className: assignment.section?.class?.displayName || "Class",
        sectionName: assignment.section?.name || "Section",
        dueDate: assignment.dueDate
          ? new Date(assignment.dueDate).toISOString()
          : new Date().toISOString(),
        maxMarks: assignment.maxMarks || 50,
        status: assignment.status,
      },
      roster,
    };
  });
}

export async function updateSubmissionGradeForActor(input: {
  assignmentId: string;
  studentId: string;
  marksAwarded?: number | null | undefined;
  remarks?: string | null | undefined;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const assignment = await tx.query.assignments.findFirst({
      where: and(
        eq(assignments.id, input.assignmentId),
        eq(assignments.schoolId, school.id),
      ),
    });
    if (!assignment) throw new Error("Assignment not found");

    if (ctx.role === "TEACHER") {
      const allocation = await tx.query.sectionSubjectTeachers.findFirst({
        where: and(
          eq(sectionSubjectTeachers.schoolId, school.id),
          eq(sectionSubjectTeachers.teacherId, ctx.userId),
          eq(sectionSubjectTeachers.classSubjectId, assignment.classSubjectId),
          eq(sectionSubjectTeachers.sectionId, assignment.sectionId),
        ),
      });
      if (!allocation && assignment.createdByTeacherId !== ctx.userId) {
        throw new Error("Forbidden: You are not assigned to grade this homework");
      }
    }

    const existingSub = await tx.query.assignmentSubmissions.findFirst({
      where: and(
        eq(assignmentSubmissions.schoolId, school.id),
        eq(assignmentSubmissions.assignmentId, input.assignmentId),
        eq(assignmentSubmissions.studentId, input.studentId),
      ),
    });

    const now = new Date();
    if (existingSub) {
      await tx
        .update(assignmentSubmissions)
        .set({
          marksAwarded:
            input.marksAwarded !== undefined ? input.marksAwarded : existingSub.marksAwarded,
          remarks: input.remarks !== undefined ? input.remarks : existingSub.remarks,
          gradedAt: now,
          gradedByTeacherId: ctx.userId,
          updatedAt: now,
        })
        .where(
          and(
            eq(assignmentSubmissions.id, existingSub.id),
            eq(assignmentSubmissions.schoolId, school.id),
          ),
        );
    } else {
      await tx.insert(assignmentSubmissions).values({
        schoolId: school.id,
        assignmentId: input.assignmentId,
        studentId: input.studentId,
        submittedAt: now,
        marksAwarded: input.marksAwarded ?? null,
        remarks: input.remarks ?? null,
        gradedAt: now,
        gradedByTeacherId: ctx.userId,
      });
    }

    return { success: true };
  });
}

export async function getQuestionBankDataForActor(filters: {
  subjectId?: string | undefined;
  chapterId?: string | undefined;
  questionType?: string | undefined;
  difficulty?: string | undefined;
  competencyTag?: string | undefined;
  reviewStatus?: string | undefined;
  search?: string | undefined;
} = {}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const conditions: any[] = [eq(questionBank.schoolId, school.id)];
    let teacherScope: Awaited<ReturnType<typeof resolveTeacherClassSubjectScope>> | null =
      null;

    if (ctx.role === "TEACHER") {
      teacherScope = await resolveTeacherClassSubjectScope(tx, ctx.userId, school.id);
      if (teacherScope.authorizedPairs.length === 0) {
        return { questions: [], classes: [], subjects: [], chapters: [] };
      }
      conditions.push(
        or(
          ...teacherScope.authorizedPairs.map((pair) =>
            and(
              eq(questionBank.classId, pair.classId),
              eq(questionBank.subjectId, pair.subjectId),
            )!,
          ),
        )!,
      );
      conditions.push(
        or(
          eq(questionBank.createdById, ctx.userId),
          eq(questionBank.reviewStatus, "APPROVED"),
        )!,
      );
    }

    if (filters.subjectId) conditions.push(eq(questionBank.subjectId, filters.subjectId));
    if (filters.chapterId) conditions.push(eq(questionBank.syllabusChapterId, filters.chapterId));
    if (filters.questionType) {
      conditions.push(eq(questionBank.questionType, filters.questionType as any));
    }
    if (filters.difficulty) {
      conditions.push(eq(questionBank.difficulty, filters.difficulty as any));
    }
    if (filters.competencyTag) {
      conditions.push(ilike(questionBank.competencyTag, `%${filters.competencyTag}%`));
    }
    if (filters.reviewStatus) {
      conditions.push(eq(questionBank.reviewStatus, filters.reviewStatus as any));
    }
    if (filters.search?.trim()) {
      const q = `%${filters.search.trim()}%`;
      conditions.push(
        or(ilike(questionBank.questionText, q), ilike(questionBank.learningOutcome, q))!,
      );
    }

    const classWhere = teacherScope
      ? and(
          eq(classes.schoolId, school.id),
          inArray(classes.id, teacherScope.authorizedClassIds),
        )
      : eq(classes.schoolId, school.id);

    const subjectWhere = teacherScope
      ? and(
          eq(subjects.schoolId, school.id),
          inArray(subjects.id, teacherScope.authorizedSubjectIds),
        )
      : eq(subjects.schoolId, school.id);

    const chapterQuery = teacherScope
      ? tx
          .select({ id: syllabusChapters.id, title: syllabusChapters.name })
          .from(syllabusChapters)
          .innerJoin(syllabusUnits, eq(syllabusChapters.unitId, syllabusUnits.id))
          .where(
            and(
              eq(syllabusChapters.schoolId, school.id),
              eq(syllabusUnits.schoolId, school.id),
              inArray(
                syllabusUnits.classSubjectId,
                teacherScope.authorizedClassSubjectIds,
              ),
            ),
          )
          .orderBy(asc(syllabusChapters.sortOrder))
      : tx
          .select({ id: syllabusChapters.id, title: syllabusChapters.name })
          .from(syllabusChapters)
          .where(eq(syllabusChapters.schoolId, school.id))
          .orderBy(asc(syllabusChapters.sortOrder));

    const [questions, classList, subjectList, chapterList] = await Promise.all([
      tx
        .select()
        .from(questionBank)
        .where(and(...conditions))
        .orderBy(desc(questionBank.updatedAt))
        .limit(100),
      tx
        .select({ id: classes.id, name: classes.displayName })
        .from(classes)
        .where(classWhere)
        .orderBy(asc(classes.sortOrder)),
      tx
        .select({ id: subjects.id, name: subjects.name })
        .from(subjects)
        .where(subjectWhere)
        .orderBy(asc(subjects.name)),
      chapterQuery,
    ]);

    return {
      questions,
      classes: classList,
      subjects: subjectList,
      chapters: chapterList,
    };
  });
}

export async function saveQuestionBankItemForActor(input: {
  id?: string | undefined;
  board?: string | undefined;
  classId: string;
  subjectId: string;
  syllabusChapterId?: string | null | undefined;
  learningOutcome?: string | undefined;
  questionType: any;
  questionText: string;
  optionsJson?: string[] | undefined;
  correctAnswer?: string | undefined;
  markingScheme?: string | undefined;
  explanation?: string | undefined;
  maxMarks: number;
  difficulty: any;
  cognitiveLevel: any;
  competencyTag?: string | undefined;
  language?: string | undefined;
  reviewStatus?: any | undefined;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  if (!input.classId || !input.subjectId || !input.questionText.trim()) {
    return { success: false, error: "Class, Subject, and Question Text are required." };
  }
  if (!Number.isFinite(input.maxMarks) || input.maxMarks <= 0) {
    return { success: false, error: "Max marks must be greater than 0." };
  }
  if (
    ctx.role === "TEACHER" &&
    (input.reviewStatus === "APPROVED" || input.reviewStatus === "REJECTED")
  ) {
    return {
      success: false,
      error:
        "Forbidden: Only School Admin, Principal, or Super Admin can approve or reject questions.",
    };
  }

  const payload = {
    schoolId: school.id,
    board: input.board?.trim() || null,
    classId: input.classId,
    subjectId: input.subjectId,
    syllabusChapterId: input.syllabusChapterId || null,
    learningOutcome: input.learningOutcome?.trim() || null,
    questionType: input.questionType,
    questionText: input.questionText.trim(),
    optionsJson:
      input.optionsJson && input.optionsJson.length > 0
        ? input.optionsJson.filter((o) => o.trim().length > 0)
        : null,
    correctAnswer: input.correctAnswer?.trim() || null,
    markingScheme: input.markingScheme?.trim() || null,
    explanation: input.explanation?.trim() || null,
    maxMarks: String(input.maxMarks),
    difficulty: input.difficulty,
    cognitiveLevel: input.cognitiveLevel,
    competencyTag: input.competencyTag?.trim() || null,
    language: input.language?.trim() || "en",
    reviewStatus: input.reviewStatus ?? "DRAFT",
    updatedAt: new Date(),
  };

  return await withTenant(school.id, async (tx) => {
    if (ctx.role === "TEACHER") {
      const teacherScope = await resolveTeacherClassSubjectScope(tx, ctx.userId, school.id);
      if (!teacherScope.authorizedPairKeys.has(`${input.classId}:${input.subjectId}`)) {
        return {
          success: false as const,
          error: "Forbidden: You are not assigned to teach this class and subject.",
        };
      }
    }

    if (input.id) {
      const [existing] = await tx
        .select({
          id: questionBank.id,
          createdById: questionBank.createdById,
          reviewStatus: questionBank.reviewStatus,
        })
        .from(questionBank)
        .where(
          and(eq(questionBank.id, input.id), eq(questionBank.schoolId, school.id)),
        )
        .limit(1);

      if (!existing) return { success: false as const, error: "Question not found." };
      if (ctx.role === "TEACHER") {
        if (existing.createdById !== ctx.userId) {
          return {
            success: false as const,
            error: "Forbidden: You can only edit your own questions.",
          };
        }
        if (existing.reviewStatus === "APPROVED") {
          return {
            success: false as const,
            error: "Forbidden: Approved questions cannot be edited.",
          };
        }
      }

      await tx
        .update(questionBank)
        .set(payload)
        .where(
          and(eq(questionBank.id, input.id), eq(questionBank.schoolId, school.id)),
        );

      await writeQuestionAuditLog(tx, {
        userId: ctx.userId,
        userEmail: ctx.email,
        userRole: ctx.role,
        schoolId: school.id,
        tableName: "question_bank",
        recordId: input.id,
        purposeId: "question_bank_update",
        metadata: {
          operation: "UPDATE",
          classId: input.classId,
          subjectId: input.subjectId,
          reviewStatus: payload.reviewStatus,
        },
      });
      return { success: true as const };
    }

    const [inserted] = await tx
      .insert(questionBank)
      .values({ ...payload, createdById: ctx.userId })
      .returning({ id: questionBank.id });

    await writeQuestionAuditLog(tx, {
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      schoolId: school.id,
      tableName: "question_bank",
      recordId: inserted?.id ?? null,
      purposeId: "question_bank_create",
      metadata: {
        operation: "CREATE",
        classId: input.classId,
        subjectId: input.subjectId,
        reviewStatus: payload.reviewStatus,
      },
    });
    return { success: true as const };
  });
}

export async function updateQuestionReviewStatusForActor(
  id: string,
  reviewStatus: "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED",
) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  if (
    (reviewStatus === "APPROVED" || reviewStatus === "REJECTED") &&
    !ADMIN_MODERATION_ROLES.has(ctx.role)
  ) {
    return {
      success: false,
      error:
        "Forbidden: Only School Admin, Principal, or Super Admin can approve or reject questions.",
    };
  }

  return await withTenant(school.id, async (tx) => {
    const [existing] = await tx
      .select({
        id: questionBank.id,
        createdById: questionBank.createdById,
        reviewStatus: questionBank.reviewStatus,
        classId: questionBank.classId,
        subjectId: questionBank.subjectId,
      })
      .from(questionBank)
      .where(and(eq(questionBank.id, id), eq(questionBank.schoolId, school.id)))
      .limit(1);
    if (!existing) return { success: false as const, error: "Question not found." };

    if (ctx.role === "TEACHER") {
      const teacherScope = await resolveTeacherClassSubjectScope(tx, ctx.userId, school.id);
      if (
        !teacherScope.authorizedPairKeys.has(
          `${existing.classId}:${existing.subjectId}`,
        )
      ) {
        return {
          success: false as const,
          error: "Forbidden: You are not assigned to teach this class and subject.",
        };
      }
      if (existing.createdById !== ctx.userId) {
        return {
          success: false as const,
          error: "Forbidden: You can only update status on your own questions.",
        };
      }
      if (existing.reviewStatus === "APPROVED") {
        return {
          success: false as const,
          error: "Forbidden: Approved questions cannot be modified.",
        };
      }
    }

    await tx
      .update(questionBank)
      .set({ reviewStatus, updatedAt: new Date() })
      .where(and(eq(questionBank.id, id), eq(questionBank.schoolId, school.id)));

    await writeQuestionAuditLog(tx, {
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      schoolId: school.id,
      tableName: "question_bank",
      recordId: id,
      purposeId: "question_bank_review_status",
      metadata: {
        previousStatus: existing.reviewStatus,
        newStatus: reviewStatus,
      },
    });
    return { success: true as const };
  });
}

export async function getQuestionPapersWorkspaceDataForActor() {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    let teacherScope: Awaited<ReturnType<typeof resolveTeacherClassSubjectScope>> | null =
      null;
    if (ctx.role === "TEACHER") {
      teacherScope = await resolveTeacherClassSubjectScope(tx, ctx.userId, school.id);
      if (teacherScope.authorizedPairs.length === 0) {
        return {
          blueprints: [],
          papers: [],
          bankQuestions: [],
          classes: [],
          subjects: [],
          exams: [],
        };
      }
    }

    const blueprintWhere = teacherScope
      ? and(
          eq(questionPaperBlueprints.schoolId, school.id),
          or(
            ...teacherScope.authorizedPairs.map((pair) =>
              and(
                eq(questionPaperBlueprints.classId, pair.classId),
                eq(questionPaperBlueprints.subjectId, pair.subjectId),
              )!,
            ),
          )!,
        )
      : eq(questionPaperBlueprints.schoolId, school.id);

    const paperWhere = teacherScope
      ? and(
          eq(questionPapers.schoolId, school.id),
          or(
            ...teacherScope.authorizedPairs.map((pair) =>
              and(
                eq(questionPapers.classId, pair.classId),
                eq(questionPapers.subjectId, pair.subjectId),
              )!,
            ),
          )!,
        )
      : eq(questionPapers.schoolId, school.id);

    const bankWhere = teacherScope
      ? and(
          eq(questionBank.schoolId, school.id),
          or(
            ...teacherScope.authorizedPairs.map((pair) =>
              and(
                eq(questionBank.classId, pair.classId),
                eq(questionBank.subjectId, pair.subjectId),
              )!,
            ),
          )!,
          or(
            eq(questionBank.createdById, ctx.userId),
            eq(questionBank.reviewStatus, "APPROVED"),
          )!,
        )
      : eq(questionBank.schoolId, school.id);

    const classWhere = teacherScope
      ? and(
          eq(classes.schoolId, school.id),
          inArray(classes.id, teacherScope.authorizedClassIds),
        )
      : eq(classes.schoolId, school.id);

    const subjectWhere = teacherScope
      ? and(
          eq(subjects.schoolId, school.id),
          inArray(subjects.id, teacherScope.authorizedSubjectIds),
        )
      : eq(subjects.schoolId, school.id);

    const [blueprints, papers, bankQuestions, classList, subjectList, examList] =
      await Promise.all([
        tx
          .select()
          .from(questionPaperBlueprints)
          .where(blueprintWhere)
          .orderBy(desc(questionPaperBlueprints.createdAt)),
        tx
          .select()
          .from(questionPapers)
          .where(paperWhere)
          .orderBy(desc(questionPapers.updatedAt)),
        tx
          .select()
          .from(questionBank)
          .where(bankWhere)
          .orderBy(desc(questionBank.updatedAt))
          .limit(150),
        tx
          .select({ id: classes.id, name: classes.displayName })
          .from(classes)
          .where(classWhere)
          .orderBy(asc(classes.sortOrder)),
        tx
          .select({ id: subjects.id, name: subjects.name })
          .from(subjects)
          .where(subjectWhere)
          .orderBy(asc(subjects.name)),
        tx
          .select({ id: exams.id, name: exams.name })
          .from(exams)
          .where(eq(exams.schoolId, school.id))
          .orderBy(desc(exams.createdAt)),
      ]);

    return {
      blueprints,
      papers,
      bankQuestions,
      classes: classList,
      subjects: subjectList,
      exams: examList,
    };
  });
}

export async function saveBlueprintForActor(input: {
  name: string;
  examId?: string | null | undefined;
  classId: string;
  subjectId: string;
  totalMarks: number;
  durationMinutes: number;
  sections: Array<{ label: string; questionCount: number; marksPerQuestion: number }>;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  if (!input.name.trim() || !input.classId || !input.subjectId) {
    return { success: false, error: "Blueprint name, class, and subject are required." };
  }
  if (!Number.isFinite(input.totalMarks) || input.totalMarks <= 0) {
    return { success: false, error: "Total marks must be greater than 0." };
  }

  return await withTenant(school.id, async (tx) => {
    if (ctx.role === "TEACHER") {
      const teacherScope = await resolveTeacherClassSubjectScope(tx, ctx.userId, school.id);
      if (!teacherScope.authorizedPairKeys.has(`${input.classId}:${input.subjectId}`)) {
        return {
          success: false as const,
          error: "Forbidden: You are not assigned to teach this class and subject.",
        };
      }
    }

    const [created] = await tx
      .insert(questionPaperBlueprints)
      .values({
        schoolId: school.id,
        examId: input.examId || null,
        classId: input.classId,
        subjectId: input.subjectId,
        name: input.name.trim(),
        totalMarks: input.totalMarks,
        durationMinutes: input.durationMinutes || 180,
        sectionsJson: input.sections,
        createdById: ctx.userId,
      })
      .returning();

    await writeQuestionAuditLog(tx, {
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      schoolId: school.id,
      tableName: "question_paper_blueprints",
      recordId: created?.id ?? null,
      purposeId: "question_paper_blueprint_create",
      metadata: {
        classId: input.classId,
        subjectId: input.subjectId,
        totalMarks: input.totalMarks,
      },
    });
    return { success: true as const, blueprint: created };
  });
}

export async function saveQuestionPaperForActor(input: {
  title: string;
  blueprintId?: string | null | undefined;
  examId?: string | null | undefined;
  classId: string;
  subjectId: string;
  setCode: "A" | "B" | "C";
  totalMarks: number;
  durationMinutes: number;
  items: Array<{
    questionId: string;
    sectionLabel: string;
    orderIndex: number;
    marks: number;
    isOptional?: boolean | undefined;
  }>;
}) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  if (!input.title.trim() || !input.classId || !input.subjectId) {
    return { success: false, error: "Paper title, class, and subject are required." };
  }
  if (!input.items.length) {
    return { success: false, error: "Add at least one question to assemble the paper." };
  }

  const seen = new Set<string>();
  for (const item of input.items) {
    if (seen.has(item.questionId)) {
      return {
        success: false,
        error: "Duplicate question detected. Each question can appear only once.",
      };
    }
    seen.add(item.questionId);
  }

  const assembledMarks = input.items
    .filter((i) => !i.isOptional)
    .reduce((sum, i) => sum + Number(i.marks), 0);
  if (Math.abs(assembledMarks - input.totalMarks) > 0.01) {
    return {
      success: false,
      error: `Total marks mismatch: selected non-optional questions sum to ${assembledMarks}, expected ${input.totalMarks}.`,
    };
  }

  return await withTenant(school.id, async (tx) => {
    if (ctx.role === "TEACHER") {
      const teacherScope = await resolveTeacherClassSubjectScope(tx, ctx.userId, school.id);
      if (!teacherScope.authorizedPairKeys.has(`${input.classId}:${input.subjectId}`)) {
        return {
          success: false as const,
          error: "Forbidden: You are not assigned to teach this class and subject.",
        };
      }
    }

    if (input.blueprintId) {
      const [blueprint] = await tx
        .select({
          id: questionPaperBlueprints.id,
          classId: questionPaperBlueprints.classId,
          subjectId: questionPaperBlueprints.subjectId,
          totalMarks: questionPaperBlueprints.totalMarks,
        })
        .from(questionPaperBlueprints)
        .where(
          and(
            eq(questionPaperBlueprints.id, input.blueprintId),
            eq(questionPaperBlueprints.schoolId, school.id),
          ),
        )
        .limit(1);
      if (!blueprint) return { success: false as const, error: "Selected blueprint not found." };
      if (blueprint.classId !== input.classId || blueprint.subjectId !== input.subjectId) {
        return {
          success: false as const,
          error: "Paper class and subject must match the selected blueprint.",
        };
      }
      if (
        Math.abs(assembledMarks - blueprint.totalMarks) > 0.01 ||
        Math.abs(input.totalMarks - blueprint.totalMarks) > 0.01
      ) {
        return {
          success: false as const,
          error: `Total marks mismatch against blueprint: expected ${blueprint.totalMarks}, got ${assembledMarks}.`,
        };
      }
    }

    const questionIds = Array.from(seen);
    const validQuestions = await tx
      .select({ id: questionBank.id })
      .from(questionBank)
      .where(
        and(eq(questionBank.schoolId, school.id), inArray(questionBank.id, questionIds)),
      );
    if (validQuestions.length !== questionIds.length) {
      return {
        success: false as const,
        error: "One or more selected questions were not found in this school.",
      };
    }

    const [insertedPaper] = await tx
      .insert(questionPapers)
      .values({
        schoolId: school.id,
        examId: input.examId || null,
        blueprintId: input.blueprintId || null,
        classId: input.classId,
        subjectId: input.subjectId,
        title: input.title.trim(),
        setCode: input.setCode,
        totalMarks: input.totalMarks,
        durationMinutes: input.durationMinutes || 180,
        status: "DRAFT",
        createdById: ctx.userId,
      })
      .returning();
    if (!insertedPaper) throw new Error("Failed to create question paper.");

    await tx.insert(questionPaperItems).values(
      input.items.map((item, idx) => ({
        schoolId: school.id,
        questionPaperId: insertedPaper.id,
        questionId: item.questionId,
        sectionLabel: item.sectionLabel || "Section A",
        orderIndex: item.orderIndex ?? idx + 1,
        marks: String(item.marks),
        isOptional: Boolean(item.isOptional),
      })),
    );

    await writeQuestionAuditLog(tx, {
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      schoolId: school.id,
      tableName: "question_papers",
      recordId: insertedPaper.id,
      purposeId: "question_paper_create",
      metadata: {
        classId: input.classId,
        subjectId: input.subjectId,
        blueprintId: input.blueprintId ?? null,
        totalMarks: input.totalMarks,
        itemCount: input.items.length,
      },
    });
    return { success: true as const, paper: insertedPaper };
  });
}

export async function getAnswerKeyPreviewForActor(questionPaperId: string) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [paper] = await tx
      .select({
        id: questionPapers.id,
        classId: questionPapers.classId,
        subjectId: questionPapers.subjectId,
      })
      .from(questionPapers)
      .where(
        and(
          eq(questionPapers.id, questionPaperId),
          eq(questionPapers.schoolId, school.id),
        ),
      )
      .limit(1);
    if (!paper) return [];

    if (ctx.role === "TEACHER") {
      const teacherScope = await resolveTeacherClassSubjectScope(tx, ctx.userId, school.id);
      if (!teacherScope.authorizedPairKeys.has(`${paper.classId}:${paper.subjectId}`)) {
        throw new TeacherScopeError(
          "Forbidden: You are not assigned to teach this class and subject.",
          403,
        );
      }
    }

    return await tx
      .select({
        id: questionPaperItems.id,
        sectionLabel: questionPaperItems.sectionLabel,
        orderIndex: questionPaperItems.orderIndex,
        marks: questionPaperItems.marks,
        isOptional: questionPaperItems.isOptional,
        questionText: questionBank.questionText,
        questionType: questionBank.questionType,
        correctAnswer: questionBank.correctAnswer,
        markingScheme: questionBank.markingScheme,
      })
      .from(questionPaperItems)
      .innerJoin(questionBank, eq(questionPaperItems.questionId, questionBank.id))
      .where(
        and(
          eq(questionPaperItems.questionPaperId, questionPaperId),
          eq(questionPaperItems.schoolId, school.id),
        ),
      )
      .orderBy(asc(questionPaperItems.orderIndex));
  });
}

export async function submitQuestionPaperForModerationForActor(
  questionPaperId: string,
  targetStatus: "MODERATED" | "APPROVED" | "LOCKED" = "MODERATED",
) {
  const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  if (
    (targetStatus === "APPROVED" || targetStatus === "LOCKED") &&
    !ADMIN_MODERATION_ROLES.has(ctx.role)
  ) {
    return {
      success: false,
      error:
        "Forbidden: Only School Admin, Principal, or Super Admin can approve or lock question papers.",
    };
  }

  return await withTenant(school.id, async (tx) => {
    const [paper] = await tx
      .select({
        id: questionPapers.id,
        classId: questionPapers.classId,
        subjectId: questionPapers.subjectId,
        status: questionPapers.status,
      })
      .from(questionPapers)
      .where(
        and(
          eq(questionPapers.id, questionPaperId),
          eq(questionPapers.schoolId, school.id),
        ),
      )
      .limit(1);
    if (!paper) return { success: false as const, error: "Question paper not found." };

    if (ctx.role === "TEACHER") {
      const teacherScope = await resolveTeacherClassSubjectScope(tx, ctx.userId, school.id);
      if (!teacherScope.authorizedPairKeys.has(`${paper.classId}:${paper.subjectId}`)) {
        return {
          success: false as const,
          error: "Forbidden: You are not assigned to teach this class and subject.",
        };
      }
      if (paper.status === "APPROVED" || paper.status === "LOCKED") {
        return {
          success: false as const,
          error:
            "Forbidden: Approved or locked question papers cannot be modified by teachers.",
        };
      }
    }

    const updateValues: any = { status: targetStatus, updatedAt: new Date() };
    if (targetStatus === "APPROVED") {
      updateValues.approvedById = ctx.userId;
      updateValues.approvedAt = new Date();
    }

    await tx
      .update(questionPapers)
      .set(updateValues)
      .where(
        and(
          eq(questionPapers.id, questionPaperId),
          eq(questionPapers.schoolId, school.id),
        ),
      );

    await writeQuestionAuditLog(tx, {
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      schoolId: school.id,
      tableName: "question_papers",
      recordId: questionPaperId,
      purposeId: "question_paper_moderation",
      metadata: {
        previousStatus: paper.status,
        newStatus: targetStatus,
      },
    });
    return { success: true as const };
  });
}
