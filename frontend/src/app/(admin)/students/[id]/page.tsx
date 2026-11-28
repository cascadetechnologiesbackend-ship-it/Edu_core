import { db, withTenant } from "@/db";
import {
  students,
  studentFamilyMembers,
  studentDocuments,
  studentClassHistory,
  studentAttendance,
  admissionApplications,
  admissionWorkflowSteps,
  classes,
  sections,
  academicYears,
  classSubjects,
  sectionSubjectTeachers,
  feeStructures,
  feeInvoices,
  feeConcessions,
  users,
  staff,
  markEntries,
  resultSnapshots,
  assignmentSubmissions,
  boardRegistrations,
  studentSdmsFacilities,
  dpCoreTracker,
} from "@/db/schema";
import { eq, and, desc, inArray, sql } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { BUCKET_NAME, getSignedDownloadUrl } from "@/lib/s3";
import { notFound, redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { decryptData } from "@/lib/encryption";
import { Student360Client, Student360Data } from "./Student360Client";

export default async function StudentProfilePage({
  params,
}: {
  params: { id: string };
}) {
  const ctx = await requireAuth();
  const access = assertRouteAccess(ctx.role, `/students/${params.id}`, { id: ctx.userId, email: ctx.email });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);

  const studentId = decodeURIComponent(params.id).trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(studentId);
  const studentWhere = isUuid
    ? and(eq(students.id, studentId), eq(students.schoolId, school.id))
    : and(eq(students.admissionNumber, studentId), eq(students.schoolId, school.id));

  const result: any = await withTenant(school.id, async (tx): Promise<any> => {
    // 1. Fetch Student Record scoped strictly to school
    const student = await tx.query.students.findFirst({
      where: studentWhere,
      with: {
        academicYear: true,
      },
    });

    if (!student) {
      return null;
    }

    // 2. Role-Based Access Control Verification for Teachers
    let isTeacherAssigned = false;
    if (ctx.role === "TEACHER") {
      const [isClassTeacher, isSubjectTeacher, isClassSubjectTeacher] = await Promise.all([
        student.currentSectionId
          ? tx.query.sections.findFirst({
              where: and(
                eq(sections.id, student.currentSectionId),
                eq(sections.classTeacherId, ctx.userId),
              ),
            })
          : Promise.resolve(null),
        student.currentSectionId
          ? tx.query.sectionSubjectTeachers.findFirst({
              where: and(
                eq(sectionSubjectTeachers.sectionId, student.currentSectionId),
                eq(sectionSubjectTeachers.teacherId, ctx.userId),
                eq(sectionSubjectTeachers.isActive, true),
              ),
            })
          : Promise.resolve(null),
        student.currentClassId
          ? tx.query.classSubjects.findFirst({
              where: and(
                eq(classSubjects.classId, student.currentClassId),
                eq(classSubjects.assignedTeacherId, ctx.userId),
              ),
            })
          : Promise.resolve(null),
      ]);

      if (!isClassTeacher && !isSubjectTeacher && !isClassSubjectTeacher) {
        return { accessDenied: true as const };
      }
      isTeacherAssigned = true;
    }

    const canViewFees = [
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "ACCOUNTANT",
      "PARENT",
    ].includes(ctx.role);
    const canMutateFees = [
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "ACCOUNTANT",
    ].includes(ctx.role);

    const canViewExams = ctx.role !== "TEACHER" || isTeacherAssigned;

    // 3. Parallel Execution: Run all independent queries simultaneously in a single Promise.all
    const [
      currentClass,
      currentSection,
      classSubjectsList,
      sectionAllocations,
      attendanceEntries,
      feeStructuresList,
      studentInvoicesList,
      studentConcessionsList,
      familyMembers,
      documents,
      history,
      allClasses,
      allSecs,
      studentMarkEntriesList,
      studentResultSnapshotsList,
      studentSubmissionsList,
      termAttendanceAgg,
    ] = await Promise.all([
      // Current Class
      student.currentClassId
        ? tx.query.classes.findFirst({
            where: eq(classes.id, student.currentClassId),
          })
        : Promise.resolve(null),

      // Current Section with classTeacher relation
      student.currentSectionId
        ? tx.query.sections.findFirst({
            where: eq(sections.id, student.currentSectionId),
            with: { classTeacher: true },
          })
        : Promise.resolve(null),

      // Class Subjects
      student.currentClassId
        ? tx.query.classSubjects.findMany({
            where: eq(classSubjects.classId, student.currentClassId),
            with: {
              subject: true,
              teacher: true,
            },
          })
        : Promise.resolve([]),

      // Section Allocations
      student.currentSectionId
        ? tx.query.sectionSubjectTeachers.findMany({
            where: and(
              eq(sectionSubjectTeachers.sectionId, student.currentSectionId),
              eq(sectionSubjectTeachers.isActive, true),
            ),
            with: {
              teacher: true,
            },
          })
        : Promise.resolve([]),

      // Attendance
      tx.query.studentAttendance.findMany({
        where: and(
          eq(studentAttendance.studentId, student.id),
          eq(studentAttendance.schoolId, school.id),
        ),
        orderBy: [desc(studentAttendance.attendanceDate)],
        limit: 50,
      }),

      // Fee Structures
      canViewFees && student.currentClassId
        ? tx.query.feeStructures.findMany({
            where: and(
              eq(feeStructures.classId, student.currentClassId),
              eq(feeStructures.schoolId, school.id),
            ),
            with: { feeHead: true },
          })
        : Promise.resolve([]),

      // Fee Invoices
      canViewFees
        ? tx.query.feeInvoices.findMany({
            where: and(
              eq(feeInvoices.studentId, student.id),
              eq(feeInvoices.schoolId, school.id),
            ),
            with: {
              feeStructure: {
                with: {
                  feeHead: true,
                },
              },
            },
            orderBy: [desc(feeInvoices.createdAt)],
          })
        : Promise.resolve([]),

      // Fee Concessions
      canViewFees
        ? tx.query.feeConcessions.findMany({
            where: and(
              eq(feeConcessions.studentId, student.id),
              eq(feeConcessions.schoolId, school.id),
            ),
          })
        : Promise.resolve([]),

      // Family Members
      tx.query.studentFamilyMembers.findMany({
        where: and(
          eq(studentFamilyMembers.studentId, student.id),
          eq(studentFamilyMembers.schoolId, school.id),
        ),
      }),

      // Documents
      tx.query.studentDocuments.findMany({
        where: and(
          eq(studentDocuments.studentId, student.id),
          eq(studentDocuments.schoolId, school.id),
        ),
        orderBy: [desc(studentDocuments.createdAt)],
      }),

      // Class History
      tx.query.studentClassHistory.findMany({
        where: and(
          eq(studentClassHistory.studentId, student.id),
          eq(studentClassHistory.schoolId, school.id),
        ),
        with: {
          academicYear: true,
        },
        orderBy: [desc(studentClassHistory.createdAt)],
      }),

      // All Classes (for history resolution)
      tx.query.classes.findMany({
        where: eq(classes.schoolId, school.id),
      }),

      // All Sections (for history resolution)
      tx.query.sections.findMany({
        where: eq(sections.schoolId, school.id),
      }),

      // Mark Entries (Exams)
      canViewExams
        ? tx.query.markEntries.findMany({
            where: and(
              eq(markEntries.studentId, student.id),
              eq(markEntries.schoolId, school.id),
            ),
            with: {
              exam: true,
              subject: true,
              component: true,
            },
            orderBy: [desc(markEntries.enteredAt)],
          })
        : Promise.resolve([]),

      // Result Snapshots (Report cards)
      canViewExams
        ? tx.query.resultSnapshots.findMany({
            where: and(
              eq(resultSnapshots.studentId, student.id),
              eq(resultSnapshots.schoolId, school.id),
              eq(resultSnapshots.isCurrent, true),
            ),
            with: {
              setup: true,
            },
            orderBy: [desc(resultSnapshots.frozenAt)],
          })
        : Promise.resolve([]),

      // Assignment Submissions (Homework)
      tx.query.assignmentSubmissions.findMany({
        where: and(
          eq(assignmentSubmissions.studentId, student.id),
          eq(assignmentSubmissions.schoolId, school.id),
        ),
        with: {
          assignment: {
            with: {
              classSubject: {
                with: {
                  subject: true,
                },
              },
            },
          },
        },
        orderBy: [desc(assignmentSubmissions.submittedAt)],
      }),

      // Term Attendance Aggregation (Truth Fix)
      tx
        .select({
          status: studentAttendance.status,
          count: sql<number>`count(*)::int`,
        })
        .from(studentAttendance)
        .where(
          and(
            eq(studentAttendance.studentId, student.id),
            eq(studentAttendance.schoolId, school.id),
            student.academicYearId
              ? eq(studentAttendance.academicYearId, student.academicYearId)
              : undefined,
          ),
        )
        .groupBy(studentAttendance.status),
    ]);

    // 4. Resolve Subject Teachers & Staff Profiles
    const classTeacherUser = currentSection?.classTeacher;
    const allocationMap = new Map(
      sectionAllocations.map((a) => [a.classSubjectId, a.teacher]),
    );

    const teacherUserIds = Array.from(
      new Set(
        [
          currentSection?.classTeacherId,
          ...sectionAllocations.map((a) => a.teacherId),
          ...classSubjectsList.map((cs) => cs.assignedTeacherId),
        ].filter(Boolean) as string[],
      ),
    );

    const staffProfiles =
      teacherUserIds.length > 0
        ? await tx.query.staff.findMany({
            where: and(
              eq(staff.schoolId, school.id),
              inArray(staff.userId, teacherUserIds),
            ),
          })
        : [];

    const staffNameMap = new Map<string, string>();
    for (const s of staffProfiles) {
      if (s.userId) {
        const fName = decryptData(s.firstNameEncrypted) || "";
        const lName = decryptData(s.lastNameEncrypted) || "";
        const fullName = `${fName} ${lName}`.trim();
        if (fullName) staffNameMap.set(s.userId, fullName);
      }
    }

    const subjects = classSubjectsList.map((cs) => {
      const overrideTeacher = allocationMap.get(cs.id);
      const teacherId = overrideTeacher?.id || cs.teacher?.id;
      const teacherName =
        (teacherId && staffNameMap.get(teacherId)) ||
        overrideTeacher?.email?.split("@")[0] ||
        cs.teacher?.email?.split("@")[0] ||
        "Not Assigned";

      return {
        id: cs.id,
        name: cs.subject?.name || "Subject",
        code: cs.subject?.code || "SUB",
        teacherName,
      };
    });

    // 5. Compute Attendance Percentages (Term-Scope Truth)
    let termTotal = 0;
    let termPresent = 0;
    let termAbsent = 0;
    let termLate = 0;
    if (termAttendanceAgg && termAttendanceAgg.length > 0) {
      for (const row of termAttendanceAgg) {
        const c = Number(row.count || 0);
        termTotal += c;
        if (row.status === "PRESENT") termPresent += c;
        else if (row.status === "ABSENT") termAbsent += c;
        else if (row.status === "LATE") termLate += c;
      }
    } else {
      termTotal = attendanceEntries.length;
      termPresent = attendanceEntries.filter((a) => a.status === "PRESENT").length;
      termAbsent = attendanceEntries.filter((a) => a.status === "ABSENT").length;
      termLate = attendanceEntries.filter((a) => a.status === "LATE").length;
    }
    const attendancePercentage =
      termTotal > 0 ? Math.round((termPresent / termTotal) * 100) : null;

    const applicableFeeStructures = feeStructuresList;
    const studentInvoices = studentInvoicesList;
    const studentConcessions = studentConcessionsList;

    const classMap = new Map(allClasses.map((c) => [c.id, c.displayName]));
    const secMap = new Map(allSecs.map((s) => [s.id, s.name]));

    const mappedHistory = history.map((h) => ({
      id: h.id,
      academicYearLabel: h.academicYear?.label || "Session",
      className: classMap.get(h.classId) || "Class",
      sectionName: secMap.get(h.sectionId) || "A",
      promotionStatus: h.promotionStatus,
      createdAt: h.createdAt ? new Date(h.createdAt).toISOString() : new Date().toISOString(),
    }));

    // 10. Compile Chronological Timeline Events
    const timelineEvents: Student360Data["timelineEvents"] = [];

    // Admission application milestones
    let linkedApplication: any = null;
    if (student.admissionApplicationId) {
      const app = await tx.query.admissionApplications.findFirst({
        where: eq(admissionApplications.id, student.admissionApplicationId),
        with: { workflowSteps: true },
      });
      if (app) {
        linkedApplication = app;
        timelineEvents.push({
          id: `app-${app.id}`,
          date: app.createdAt ? new Date(app.createdAt).toISOString() : new Date().toISOString(),
          title: `Application Submitted (${app.applicationNumber})`,
          description: `Admission application submitted for Grade ${app.gradeAppliedFor}.`,
          type: "ADMISSION",
        });
        if (app.workflowSteps) {
          for (const step of app.workflowSteps) {
            if (step.stepName !== "APPLICATION_SUBMITTED" && step.completedAt) {
              timelineEvents.push({
                id: `step-${step.id}`,
                date: step.completedAt ? new Date(step.completedAt).toISOString() : new Date().toISOString(),
                title: `Workflow: ${step.stepName}`,
                description: step.notes || `Application progressed to ${step.stepName}.`,
                type: "ADMISSION",
              });
            }
          }
        }
      }
    }

    // Enrollment milestone
    timelineEvents.push({
      id: `enroll-${student.id}`,
      date: student.admissionDate ? new Date(student.admissionDate).toISOString() : new Date().toISOString(),
      title: `Enrolled into ${currentClass?.displayName || "Class"} • Section ${currentSection?.name || "A"}`,
      description: `Official institutional admission record established under Admission No ${student.admissionNumber}.`,
      type: "ENROLLMENT",
    });

    // History / promotion events
    for (const h of mappedHistory) {
      if (h.promotionStatus === "PROMOTED") {
        timelineEvents.push({
          id: `history-${h.id}`,
          date: h.createdAt,
          title: `Promoted to ${h.className} • Section ${h.sectionName}`,
          description: `Academic advancement recorded for session ${h.academicYearLabel}.`,
          type: "ACADEMIC",
        });
      }
    }

    // Absorb Fee payments into timeline
    for (const inv of studentInvoicesList) {
      if (parseFloat(inv.paidAmount || "0") > 0) {
        const rawDate = (inv as any).updatedAt || (inv as any).createdAt;
        timelineEvents.push({
          id: `fee-paid-${inv.id}`,
          date: rawDate ? new Date(rawDate).toISOString() : new Date().toISOString(),
          title: `Fee Payment Received (₹${inv.paidAmount})`,
          description: `Payment recorded towards invoice #${inv.invoiceNumber} (${(inv as any).feeStructure?.feeHead?.name || inv.term}).`,
          type: "FEE",
        });
      }
    }

    // Absorb Exam marks into timeline
    for (const entry of studentMarkEntriesList) {
      timelineEvents.push({
        id: `exam-${entry.id}`,
        date: entry.enteredAt ? new Date(entry.enteredAt).toISOString() : new Date().toISOString(),
        title: `Exam Score: ${entry.exam?.name || "Exam"} • ${entry.subject?.name || "Subject"}`,
        description: entry.isAbsent
          ? "Marked absent for this examination."
          : `Recorded ${entry.marksObtained} / ${entry.maxMarks}${entry.grade ? ` (Grade ${entry.grade})` : ""}.`,
        type: "ACADEMIC",
      });
    }

    // Absorb Report cards into timeline
    for (const snap of studentResultSnapshotsList) {
      if (snap.publishedAt) {
        timelineEvents.push({
          id: `report-${snap.id}`,
          date: new Date(snap.publishedAt).toISOString(),
          title: `Report Card Released: ${snap.setup?.name || "Evaluation Report"}`,
          description: "Official consolidated performance report card published for academic record.",
          type: "ACADEMIC",
        });
      }
    }

    // Absorb Homework submissions into timeline
    for (const sub of studentSubmissionsList) {
      timelineEvents.push({
        id: `homework-${sub.id}`,
        date: sub.submittedAt ? new Date(sub.submittedAt).toISOString() : new Date().toISOString(),
        title: `Homework Submitted: ${sub.assignment?.title || "Assignment"}`,
        description: `${sub.assignment?.classSubject?.subject?.name || "Subject"} assignment submitted${sub.isLate ? " (late submission)" : ""}.`,
        type: "ACADEMIC",
      });
    }

    // Sort timeline chronologically descending
    timelineEvents.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );

    // Available classes and academic years for Promotion Modal
    const availableClasses = await tx.query.classes.findMany({
      where: and(
        eq(classes.schoolId, school.id),
        eq(classes.isActive, true),
      ),
      with: {
        sections: {
          where: eq(sections.isActive, true),
        },
      },
      orderBy: [classes.sortOrder, classes.displayName],
    });

    const availableYears = await tx.query.academicYears.findMany({
      where: eq(academicYears.schoolId, school.id),
      orderBy: [desc(academicYears.startDate)],
    });

    return {
      student,
      linkedApplication,
      currentClass,
      currentSection,
      classTeacherUser,
      staffNameMap,
      familyMembers,
      subjects,
      totalAtt: termTotal,
      presentCount: termPresent,
      absentCount: termAbsent,
      lateCount: termLate,
      attendancePercentage,
      attendanceEntries,
      applicableFeeStructures,
      studentInvoices,
      studentConcessions,
      documents,
      mappedHistory,
      timelineEvents,
      canViewFees,
      canMutateFees,
      canViewExams,
      studentMarkEntriesList,
      studentResultSnapshotsList,
      studentSubmissionsList,
      availableClasses,
      availableYears,
    };
  });

  if (!result) {
    notFound();
  }

  if ("accessDenied" in result) {
    return (
      <div className="p-12 max-w-lg mx-auto text-center space-y-4">
        <div className="text-4xl">🔒</div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-white">
          Access Denied
        </h2>
        <p className="text-sm text-gray-500">
          You are not assigned to this student's class or subjects.
        </p>
      </div>
    );
  }

  const {
    student,
    linkedApplication,
    currentClass,
    currentSection,
    classTeacherUser,
    staffNameMap,
    familyMembers,
    subjects,
    totalAtt,
    presentCount,
    absentCount,
    lateCount,
    attendancePercentage,
    attendanceEntries,
    applicableFeeStructures,
    studentInvoices,
    studentConcessions,
    documents,
    mappedHistory,
    timelineEvents,
    canViewFees,
    canMutateFees,
    canViewExams,
    studentMarkEntriesList,
    studentResultSnapshotsList,
    studentSubmissionsList,
    availableClasses,
    availableYears,
  } = result;

  // Photo signed URL + Mid-Year Entry Record signed docs
  const photoUrl = student.photoS3Key
    ? await getSignedDownloadUrl(
        student.photoS3Key,
        process.env.S3_BUCKET_NAME || "schoolmitra",
      )
    : null;

  let entryRecord: Student360Data["entryRecord"] = null;
  if (linkedApplication?.isMidYear) {
    const tcDoc = documents.find((d: any) => d.documentType === "PREVIOUS_TC");
    const rcDoc = documents.find(
      (d: any) => d.documentType === "PREVIOUS_REPORT_CARD",
    );
    let previousTcSignedUrl: string | null = null;
    let previousReportCardSignedUrl: string | null = null;
    try {
      if (tcDoc?.s3Key) {
        previousTcSignedUrl = await getSignedDownloadUrl(
          tcDoc.s3Key,
          BUCKET_NAME,
          900,
          school.id,
        );
      }
    } catch {
      previousTcSignedUrl = null;
    }
    try {
      if (rcDoc?.s3Key) {
        previousReportCardSignedUrl = await getSignedDownloadUrl(
          rcDoc.s3Key,
          BUCKET_NAME,
          900,
          school.id,
        );
      }
    } catch {
      previousReportCardSignedUrl = null;
    }

    entryRecord = {
      isMidYear: true,
      applicationId: linkedApplication.id,
      applicationNumber: linkedApplication.applicationNumber,
      joiningDate: linkedApplication.joiningDate ?? null,
      effectiveFromDate: student.effectiveFromDate
        ? String(student.effectiveFromDate).slice(0, 10)
        : null,
      previousSchoolName:
        linkedApplication.previousSchoolName ?? student.previousSchool ?? null,
      previousSchoolUdiseCode:
        linkedApplication.previousSchoolUdiseCode ?? null,
      previousSchoolTcNumber: linkedApplication.previousSchoolTcNumber ?? null,
      previousSchoolBoard: linkedApplication.previousSchoolBoard ?? null,
      previousSchoolWorkingDays:
        student.previousSchoolWorkingDays ??
        linkedApplication.previousSchoolWorkingDays ??
        0,
      previousSchoolDaysPresent:
        student.previousSchoolDaysPresent ??
        linkedApplication.previousSchoolDaysPresent ??
        0,
      previousMarksPercentage:
        linkedApplication.previousMarksPercentage ?? null,
      previousTcVerificationMethod:
        linkedApplication.previousTcVerificationMethod ?? null,
      tcVerifiedAt: linkedApplication.tcVerifiedAt
        ? new Date(linkedApplication.tcVerifiedAt).toISOString()
        : null,
      previousTcPortalUrl: linkedApplication.previousTcPortalUrl ?? null,
      sdmsDropboxStatus: linkedApplication.sdmsDropboxStatus ?? null,
      previousTcSignedUrl,
      previousReportCardSignedUrl,
    };
  }

  const firstNameDecrypted = decryptData(student.firstNameEncrypted);
  const lastNameDecrypted = decryptData(student.lastNameEncrypted);
  const isNameRecorded = Boolean(firstNameDecrypted && firstNameDecrypted.trim());
  const fullName = isNameRecorded
    ? `${firstNameDecrypted} ${lastNameDecrypted || ""}`.trim()
    : "Name not recorded";

  // Map exam marks
  const examMarks = studentMarkEntriesList.map((entry: any) => {
    const obtained = entry.marksObtained !== null ? parseFloat(entry.marksObtained) : null;
    const max = parseFloat(entry.maxMarks || "100");
    const pct = obtained !== null && max > 0 ? Math.round((obtained / max) * 100) : null;

    return {
      id: entry.id,
      examName: entry.exam?.name || "Exam",
      subjectName: entry.subject?.name || "Subject",
      subjectCode: entry.subject?.code || "",
      componentName: (entry as any).component?.displayName || null,
      marksObtained: obtained,
      maxMarks: max,
      percentage: pct,
      grade: entry.grade,
      isAbsent: entry.isAbsent,
      isMedicalExempt: entry.isMedicalExempt,
      remarks: entry.remarks,
      enteredAt: entry.enteredAt ? new Date(entry.enteredAt).toISOString() : new Date().toISOString(),
    };
  });

  // Map report cards
  const reportCards = studentResultSnapshotsList.map((snap: any) => {
    const p = (snap.payload as any) || {};
    return {
      id: snap.id,
      setupName: snap.setup?.name || "Evaluation Report",
      version: snap.version,
      frozenAt: snap.frozenAt ? new Date(snap.frozenAt).toISOString() : new Date().toISOString(),
      publishedAt: snap.publishedAt ? new Date(snap.publishedAt).toISOString() : null,
      rank: p.rank ?? p.classRank ?? null,
      percentage: p.percentage ?? p.overallPercentage ?? null,
      totalMarks: p.totalMarks ?? p.marksObtained ?? null,
      maxMarks: p.maxMarks ?? p.totalMaxMarks ?? null,
      grade: p.grade ?? p.overallGrade ?? null,
    };
  });

  // Map homework submissions
  const homeworkSubmissions = studentSubmissionsList.map((sub: any) => {
    const asgn = sub.assignment;
    return {
      id: sub.id,
      assignmentTitle: asgn?.title || "Assignment",
      subjectName: asgn?.classSubject?.subject?.name || "Subject",
      subjectCode: asgn?.classSubject?.subject?.code || "",
      dueDate: asgn?.dueDate ? new Date(asgn.dueDate).toISOString() : null,
      submittedAt: sub.submittedAt ? new Date(sub.submittedAt).toISOString() : new Date().toISOString(),
      isLate: sub.isLate,
      marksAwarded: sub.marksAwarded,
      maxMarks: asgn?.maxMarks ?? null,
      plagiarismFlagged: sub.plagiarismFlagged,
      remarks: sub.remarks,
    };
  });

  const canViewRestrictedFacilities = ["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"].includes(
    ctx.role,
  );

  const [boardRegRows, sdmsFacilityRow, dpCoreRows] = await withTenant(
    student.schoolId,
    async (tx) =>
      Promise.all([
        tx
          .select()
          .from(boardRegistrations)
          .where(eq(boardRegistrations.studentId, student.id))
          .orderBy(desc(boardRegistrations.createdAt)),
        canViewRestrictedFacilities
          ? tx.query.studentSdmsFacilities.findFirst({
              where: and(
                eq(studentSdmsFacilities.schoolId, student.schoolId),
                eq(studentSdmsFacilities.studentId, student.id),
              ),
            })
          : Promise.resolve(null),
        tx.query.dpCoreTracker.findMany({
          where: and(
            eq(dpCoreTracker.schoolId, student.schoolId),
            eq(dpCoreTracker.studentId, student.id),
          ),
        }),
      ]),
  );

  const boardHistory: Student360Data["boardHistory"] = [
    ...boardRegRows.map((reg) => ({
      id: `reg-${reg.id}`,
      label: `${reg.board} · ${reg.registrationType.replace(/_/g, " ")}`,
      status: reg.status,
      detail: [
        reg.boardRollNumber ? `Roll: ${reg.boardRollNumber}` : null,
        reg.penNumberSnapshot ? `PEN: ${reg.penNumberSnapshot}` : null,
        reg.apaarReportingStatus !== "REFUSED"
          ? `APAAR: ${reg.apaarReportingStatus}`
          : "APAAR: Optional",
      ]
        .filter(Boolean)
        .join(" · "),
    })),
    ...mappedHistory
      .filter((h: any) => typeof h.notes === "string" && h.notes.includes("[Board Result "))
      .map((h: any) => ({
        id: `hist-${h.id}`,
        label: `${h.academicYearName || "Board"} Result`,
        status: h.status || "RECORDED",
        detail: h.notes,
      })),
  ];

  const student360Data: Student360Data = {
    id: student.id,
    admissionNumber: student.admissionNumber,
    studentIdentifier: student.studentIdentifier ?? null,
    rollNumber: student.rollNumber ?? null,
    rollNumberStatus: student.rollNumberStatus,
    penNumber: student.penNumber ?? null,
    penStatus: student.penStatus,
    stateStudentCode: student.stateStudentCode ?? null,
    udiseEnrolledUnder: student.udiseEnrolledUnder ?? null,
    fullName,
    isNameRecorded,
    dateOfBirth: student.dateOfBirth ? new Date(student.dateOfBirth).toISOString() : null,
    gender: student.gender,
    category: student.category,
    bloodGroup: student.bloodGroup,
    aadhaarLast4: student.aadhaarLast4,
    aadhaarNameMatch: student.aadhaarNameMatch ?? null,
    aadhaarDobMatch: student.aadhaarDobMatch ?? null,
    aadhaarGenderMatch: student.aadhaarGenderMatch ?? null,
    apaarId: student.apaarId,
    apaarIdStatus: student.apaarIdStatus,
    apaarConsentStatus: student.apaarConsentStatus,
    apaarNotes: student.apaarNotes ?? null,
    photoUrl,
    photoS3Key: student.photoS3Key,
    isActive: student.isActive,
    admissionDate: student.admissionDate ? new Date(student.admissionDate).toISOString() : new Date().toISOString(),
    leavingDate: student.leavingDate ? new Date(student.leavingDate).toISOString() : null,
    leavingReason: student.leavingReason,
    classId: student.currentClassId || null,
    className: currentClass?.displayName || "",
    sectionName: currentSection?.name || "",
    academicYearLabel: student.academicYear?.label || "",
    classTeacherName:
      (classTeacherUser?.id && staffNameMap.get(classTeacherUser.id)) ||
      classTeacherUser?.email?.split("@")[0] ||
      null,
    familyMembers: familyMembers.map((fm: any) => ({
      id: fm.id,
      relation: fm.relation,
      name: decryptData(fm.nameEncrypted) || "Guardian",
      mobile: decryptData(fm.mobileEncrypted),
      email: decryptData(fm.emailEncrypted),
      isPrimaryContact: fm.isPrimaryContact,
      isEmergencyContact: fm.isEmergencyContact,
      hasConsentAuthority: fm.hasConsentAuthority,
    })),
    subjects,
    attendanceSummary: {
      total: totalAtt,
      present: presentCount,
      absent: absentCount,
      late: lateCount,
      percentage: attendancePercentage,
      scopeLabel: "this term",
    },
    attendanceLogs: attendanceEntries.map((log: any) => ({
      id: log.id,
      date: log.attendanceDate ? new Date(log.attendanceDate).toISOString() : new Date().toISOString(),
      status: log.status,
      remarks: log.remarks,
    })),
    canViewFees,
    canMutateFees,
    feeStructures: applicableFeeStructures.map((fs: any) => ({
      id: fs.id,
      name: fs.feeHead?.name || "Fee",
      term: fs.term,
      amount: fs.amount,
      dueDate: fs.dueDate ? new Date(fs.dueDate).toISOString() : new Date().toISOString(),
    })),
    invoices: studentInvoices.map((inv: any) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      feeTypeName: inv.feeStructure?.feeHead?.name || "Tuition / General Fee",
      netAmount: inv.netAmount,
      paidAmount: inv.paidAmount,
      balanceAmount: inv.balanceAmount,
      status: inv.status,
      dueDate: inv.dueDate ? new Date(inv.dueDate).toISOString() : new Date().toISOString(),
      term: inv.term,
    })),
    concessions: studentConcessions.map((c: any) => ({
      id: c.id,
      concessionName: c.concessionName,
      concessionType: c.concessionType,
      discountPercentage: c.discountPercentage,
      discountAmount: c.discountAmount,
    })),
    documents: documents.map((doc: any) => ({
      id: doc.id,
      documentType: doc.documentType,
      originalFileName: doc.originalFileName,
      isVerified: doc.isVerified,
      createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    })),
    classHistory: mappedHistory,
    timelineEvents,
    canViewExams,
    examMarks,
    reportCards,
    homeworkSubmissions,
    entryRecord,
    boardHistory,
    sdmsFacility: canViewRestrictedFacilities ? sdmsFacilityRow ?? null : null,
    dpCoreProgress: dpCoreRows.map((d) => ({
      component: d.component,
      status: d.status,
    })),
  };

  return (
    <div className="p-6">
      <Student360Client
        data={student360Data}
        schoolId={school.id}
        userRole={ctx.role}
        availableClasses={availableClasses.map((c: any) => ({
          id: c.id,
          name: c.displayName,
          sections: c.sections?.map((s: any) => ({ id: s.id, name: s.name })),
        }))}
        availableYears={availableYears.map((y: any) => ({
          id: y.id,
          label: y.label,
        }))}
      />
    </div>
  );
}
