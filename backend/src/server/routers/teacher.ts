import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "../trpc";
import {
  dismissTeacherFeedCardForActor,
  getTeacherDashboardDataForActor,
  getTeacherExamSeatingForActor,
  getTeacherFeedForActor,
  getTeacherPayrollForActor,
  getTeacherPtmPageForActor,
  getTeacherWeeklyTimetableForActor,
  getTeacherWorkStatsForActor,
} from "@/lib/teacher/teacherPagesService";
import {
  acceptSubstitutionForActor,
  cancelAbsenceRequestForActor,
  completeLessonPlanForActor,
  decideLeaveRequestForTeacher,
  declineSubstitutionForActor,
  getCompiledReportCardMatrixForActor,
  getTeacherAssignedSectionsForActor,
  getTeacherAttendanceRosterForActor,
  getTeacherMyDayTimelineForActor,
  getTeacherPTMSlotsForActor,
  getTeacherPendingLeaveRequestsForActor,
  getTeacherSectionRostersForActor,
  getTeacherStudent360DrawerForActor,
  getTeacherSubstitutionsForActor,
  getTeacherSyllabusDataForActor,
  getTeacherTimetablePeriodsForDateForActor,
  getTeacherWorkspaceScopeForActor,
  markPTMSlotHeldForActor,
  markTopicTaughtForActor,
  publishPTMSlotsForActor,
  requestAbsenceCoverageForActor,
  saveHomeroomRemarksForActor,
  saveIbUnitPlannerForTeacher,
  saveTeacherAttendanceRosterForActor,
} from "@/lib/teacher/teacherClassOpsService";
import {
  createHomeworkForActor,
  getAnswerKeyPreviewForActor,
  getAssignmentSubmissionsForGradingForActor,
  getExamMarksRosterForActor,
  getHomeworkSubmissionsRosterForActor,
  getQuestionBankDataForActor,
  getQuestionPapersWorkspaceDataForActor,
  getTeacherExamsAndAllocationsForActor,
  getTeacherGradingAssignmentsForActor,
  getTeacherHomeworkDataForActor,
  saveAssignmentGradesForActor,
  saveBlueprintForActor,
  saveExamMarksForActor,
  saveQuestionBankItemForActor,
  saveQuestionPaperForActor,
  submitQuestionPaperForModerationForActor,
  updateHomeworkForActor,
  updateQuestionReviewStatusForActor,
  updateSubmissionGradeForActor,
} from "@/lib/teacher/teacherAssessmentOpsService";

export const teacherRouter = createTRPCRouter({
  // ─── Pages & Feed ───────────────────────────────────────────────────────────
  getDashboardData: publicProcedure
    .input(
      z
        .object({
          locale: z.string().optional(),
          previewTeacherId: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      return await getTeacherDashboardDataForActor(input);
    }),

  getFeed: publicProcedure
    .input(z.object({ previewTeacherId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getTeacherFeedForActor(input?.previewTeacherId);
    }),

  dismissFeedCard: publicProcedure
    .input(
      z.object({
        cardId: z.string().optional(),
        cardType: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await dismissTeacherFeedCardForActor(input);
    }),

  getExamSeating: publicProcedure
    .input(z.object({ scheduleId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getTeacherExamSeatingForActor(input?.scheduleId);
    }),

  getPayroll: publicProcedure.query(async () => {
    return await getTeacherPayrollForActor();
  }),

  getPtmPage: publicProcedure.query(async () => {
    return await getTeacherPtmPageForActor();
  }),

  getWeeklyTimetable: publicProcedure.query(async () => {
    return await getTeacherWeeklyTimetableForActor();
  }),

  getWorkStats: publicProcedure.query(async () => {
    return await getTeacherWorkStatsForActor();
  }),

  // ─── Attendance & Leave ─────────────────────────────────────────────────────
  getAssignedSections: publicProcedure.query(async () => {
    return await getTeacherAssignedSectionsForActor();
  }),

  getAttendanceRoster: publicProcedure
    .input(z.object({ sectionId: z.string().min(1), dateStr: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getTeacherAttendanceRosterForActor(input.sectionId, input.dateStr);
    }),

  saveAttendanceRoster: publicProcedure
    .input(
      z.object({
        sectionId: z.string().min(1),
        dateStr: z.string().min(1),
        periodId: z.string().nullable().optional(),
        reason: z.string().optional(),
        records: z.array(
          z.object({
            studentId: z.string().min(1),
            status: z.enum(["PRESENT", "ABSENT", "LATE", "HALF_DAY", "LEAVE", "HOLIDAY"]),
            remarks: z.string().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ input }) => {
      return await saveTeacherAttendanceRosterForActor(input);
    }),

  getPendingLeaveRequests: publicProcedure.query(async () => {
    return await getTeacherPendingLeaveRequestsForActor();
  }),

  decideLeaveRequest: publicProcedure
    .input(
      z.object({
        leaveRequestId: z.string().min(1),
        decision: z.enum(["APPROVED", "REJECTED"]),
        note: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await decideLeaveRequestForTeacher(
        input.leaveRequestId,
        input.decision,
        input.note,
      );
    }),

  // ─── Classes, Lesson Plans, Student 360 & Homeroom ──────────────────────────
  getMyDayTimeline: publicProcedure
    .input(z.object({ dateStr: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getTeacherMyDayTimelineForActor(input?.dateStr);
    }),

  completeLessonPlan: publicProcedure
    .input(
      z.object({
        lessonPlanId: z.string().optional(),
        title: z.string().optional(),
        chapterName: z.string().optional(),
        classSubjectId: z.string().optional(),
        sectionId: z.string().optional(),
        syllabusTopicId: z.string().optional(),
        objectives: z.string().optional(),
        teachingMethods: z.string().optional(),
        resources: z.string().optional(),
        homework: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await completeLessonPlanForActor(input);
    }),

  getSectionRosters: publicProcedure
    .input(z.object({ sectionId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getTeacherSectionRostersForActor(input?.sectionId);
    }),

  getStudent360Drawer: publicProcedure
    .input(z.object({ studentId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getTeacherStudent360DrawerForActor(input.studentId);
    }),

  getWorkspaceScope: publicProcedure.query(async () => {
    return await getTeacherWorkspaceScopeForActor();
  }),

  getCompiledReportCardMatrix: publicProcedure
    .input(z.object({ sectionId: z.string().min(1), termId: z.string().optional() }))
    .query(async ({ input }) => {
      return await getCompiledReportCardMatrixForActor(input.sectionId, input.termId);
    }),

  saveHomeroomRemarks: publicProcedure
    .input(
      z.object({
        studentId: z.string().min(1),
        academicTermId: z.string().min(1),
        remarks: z.string().min(1),
        conductGrade: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await saveHomeroomRemarksForActor(input);
    }),

  // ─── Substitutions ──────────────────────────────────────────────────────────
  getSubstitutions: publicProcedure.query(async () => {
    return await getTeacherSubstitutionsForActor();
  }),

  getTimetablePeriodsForDate: publicProcedure
    .input(z.object({ dateStr: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getTeacherTimetablePeriodsForDateForActor(input.dateStr);
    }),

  requestAbsenceCoverage: publicProcedure
    .input(
      z.object({
        date: z.string().min(1),
        timetablePeriodIds: z.array(z.string().min(1)),
        reason: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await requestAbsenceCoverageForActor(input);
    }),

  acceptSubstitution: publicProcedure
    .input(z.object({ substitutionId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await acceptSubstitutionForActor(input.substitutionId);
    }),

  declineSubstitution: publicProcedure
    .input(z.object({ substitutionId: z.string().min(1), reason: z.string().optional() }))
    .mutation(async ({ input }) => {
      return await declineSubstitutionForActor(input.substitutionId, input.reason);
    }),

  cancelAbsenceRequest: publicProcedure
    .input(z.object({ substitutionId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await cancelAbsenceRequestForActor(input.substitutionId);
    }),

  // ─── PTM & Syllabus ─────────────────────────────────────────────────────────
  publishPTMSlots: publicProcedure
    .input(
      z.object({
        eventId: z.string().min(1),
        classId: z.string().optional(),
        teacherUserId: z.string().optional(),
        venue: z.string().optional(),
        bookingOpensAt: z.string().min(1),
        bookingClosesAt: z.string().min(1),
        slotMinutes: z.number().optional(),
        slots: z.array(z.object({ startAt: z.string(), endAt: z.string() })),
      }),
    )
    .mutation(async ({ input }) => {
      return await publishPTMSlotsForActor(input);
    }),

  getPTMSlots: publicProcedure
    .input(z.object({ ptmEventId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getTeacherPTMSlotsForActor(input.ptmEventId);
    }),

  markPTMSlotHeld: publicProcedure
    .input(z.object({ bookingId: z.string().min(1), teacherNote: z.string().optional() }))
    .mutation(async ({ input }) => {
      return await markPTMSlotHeldForActor(input.bookingId, input.teacherNote);
    }),

  saveIbUnitPlanner: publicProcedure
    .input(
      z.object({
        id: z.string().optional(),
        classId: z.string().min(1),
        subjectId: z.string().min(1),
        statementOfInquiry: z.string().min(1),
        keyConcepts: z.array(z.string()),
        relatedConcepts: z.string().nullable().optional(),
        globalContext: z.string().nullable().optional(),
        atlSkills: z.array(z.string()),
        learningOutcomes: z.string().nullable().optional(),
        resources: z.string().nullable().optional(),
        status: z.enum(["DRAFT", "COLLABORATED", "REFLECTED"]),
      }),
    )
    .mutation(async ({ input }) => {
      return await saveIbUnitPlannerForTeacher(input);
    }),

  getSyllabusData: publicProcedure
    .input(z.object({ selectedClassSubjectId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getTeacherSyllabusDataForActor(input?.selectedClassSubjectId);
    }),

  markTopicTaught: publicProcedure
    .input(
      z.object({
        topicId: z.string().min(1),
        isTaught: z.boolean(),
        taughtDate: z.union([z.string(), z.date()]).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await markTopicTaughtForActor(input);
    }),

  // ─── Grading, Exams, Homework, Question Bank & Papers ──────────────────────
  getGradingAssignments: publicProcedure.query(async () => {
    return await getTeacherGradingAssignmentsForActor();
  }),

  getAssignmentSubmissionsForGrading: publicProcedure
    .input(z.object({ assignmentId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getAssignmentSubmissionsForGradingForActor(input.assignmentId);
    }),

  saveAssignmentGrades: publicProcedure
    .input(
      z.object({
        assignmentId: z.string().min(1),
        grades: z.array(
          z.object({
            submissionId: z.string().min(1),
            studentId: z.string().min(1),
            marksAwarded: z.number().nullable(),
            remarks: z.string().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ input }) => {
      return await saveAssignmentGradesForActor(input.assignmentId, input.grades);
    }),

  getExamsAndAllocations: publicProcedure.query(async () => {
    return await getTeacherExamsAndAllocationsForActor();
  }),

  getExamMarksRoster: publicProcedure
    .input(
      z.object({
        examId: z.string().min(1),
        classId: z.string().min(1),
        subjectId: z.string().min(1),
        sectionId: z.string().optional(),
      }),
    )
    .query(async ({ input }) => {
      return await getExamMarksRosterForActor(
        input.examId,
        input.classId,
        input.subjectId,
        input.sectionId,
      );
    }),

  saveExamMarks: publicProcedure
    .input(
      z.object({
        examId: z.string().min(1),
        classId: z.string().min(1),
        subjectId: z.string().min(1),
        sectionId: z.string().optional(),
        submitMode: z.enum(["DRAFT", "SUBMITTED"]).optional(),
        entries: z.array(
          z.object({
            studentId: z.string().min(1),
            marksObtained: z.number().nullable(),
            isAbsent: z.boolean(),
            isMedicalExempt: z.boolean().optional(),
            remarks: z.string().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ input }) => {
      return await saveExamMarksForActor(input);
    }),

  getHomeworkData: publicProcedure
    .input(
      z
        .object({
          sectionId: z.string().optional(),
          classSubjectId: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      return await getTeacherHomeworkDataForActor(input);
    }),

  createHomework: publicProcedure
    .input(
      z.object({
        classSubjectId: z.string().min(1),
        sectionId: z.string().optional(),
        targetSectionIds: z.array(z.string()).optional(),
        title: z.string().min(1),
        description: z.string(),
        dueDate: z.union([z.string(), z.date()]),
        maxMarks: z.number().optional(),
        attachmentS3Key: z.string().optional(),
        syllabusTopicId: z.string().optional(),
        status: z.enum(["DRAFT", "PUBLISHED"]).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await createHomeworkForActor(input);
    }),

  updateHomework: publicProcedure
    .input(
      z.object({
        id: z.string().min(1),
        title: z.string().optional(),
        description: z.string().optional(),
        dueDate: z.union([z.string(), z.date()]).optional(),
        maxMarks: z.number().optional(),
        attachmentS3Key: z.string().optional(),
        status: z.enum(["DRAFT", "PUBLISHED", "CLOSED"]).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await updateHomeworkForActor(input);
    }),

  getHomeworkSubmissionsRoster: publicProcedure
    .input(z.object({ assignmentId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getHomeworkSubmissionsRosterForActor(input.assignmentId);
    }),

  updateSubmissionGrade: publicProcedure
    .input(
      z.object({
        assignmentId: z.string().min(1),
        studentId: z.string().min(1),
        marksAwarded: z.number().nullable().optional(),
        remarks: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await updateSubmissionGradeForActor(input);
    }),

  getQuestionBankData: publicProcedure
    .input(
      z
        .object({
          subjectId: z.string().optional(),
          chapterId: z.string().optional(),
          questionType: z.string().optional(),
          difficulty: z.string().optional(),
          competencyTag: z.string().optional(),
          reviewStatus: z.string().optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      return await getQuestionBankDataForActor(input ?? {});
    }),

  saveQuestionBankItem: publicProcedure
    .input(
      z.object({
        id: z.string().optional(),
        board: z.string().optional(),
        classId: z.string().min(1),
        subjectId: z.string().min(1),
        syllabusChapterId: z.string().nullable().optional(),
        learningOutcome: z.string().optional(),
        questionType: z.string(),
        questionText: z.string().min(1),
        optionsJson: z.array(z.string()).optional(),
        correctAnswer: z.string().optional(),
        markingScheme: z.string().optional(),
        explanation: z.string().optional(),
        maxMarks: z.number(),
        difficulty: z.string(),
        cognitiveLevel: z.string(),
        competencyTag: z.string().optional(),
        language: z.string().optional(),
        reviewStatus: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await saveQuestionBankItemForActor(input);
    }),

  updateQuestionReviewStatus: publicProcedure
    .input(
      z.object({
        id: z.string().min(1),
        reviewStatus: z.enum(["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"]),
      }),
    )
    .mutation(async ({ input }) => {
      return await updateQuestionReviewStatusForActor(input.id, input.reviewStatus);
    }),

  getQuestionPapersWorkspaceData: publicProcedure.query(async () => {
    return await getQuestionPapersWorkspaceDataForActor();
  }),

  saveBlueprint: publicProcedure
    .input(
      z.object({
        name: z.string().min(1),
        examId: z.string().nullable().optional(),
        classId: z.string().min(1),
        subjectId: z.string().min(1),
        totalMarks: z.number(),
        durationMinutes: z.number(),
        sections: z.array(
          z.object({
            label: z.string(),
            questionCount: z.number(),
            marksPerQuestion: z.number(),
          }),
        ),
      }),
    )
    .mutation(async ({ input }) => {
      return await saveBlueprintForActor(input);
    }),

  saveQuestionPaper: publicProcedure
    .input(
      z.object({
        title: z.string().min(1),
        blueprintId: z.string().nullable().optional(),
        examId: z.string().nullable().optional(),
        classId: z.string().min(1),
        subjectId: z.string().min(1),
        setCode: z.enum(["A", "B", "C"]),
        totalMarks: z.number(),
        durationMinutes: z.number(),
        items: z.array(
          z.object({
            questionId: z.string().min(1),
            sectionLabel: z.string(),
            orderIndex: z.number(),
            marks: z.number(),
            isOptional: z.boolean().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ input }) => {
      return await saveQuestionPaperForActor(input);
    }),

  getAnswerKeyPreview: publicProcedure
    .input(z.object({ questionPaperId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getAnswerKeyPreviewForActor(input.questionPaperId);
    }),

  submitQuestionPaperForModeration: publicProcedure
    .input(
      z.object({
        questionPaperId: z.string().min(1),
        targetStatus: z.enum(["MODERATED", "APPROVED", "LOCKED"]).default("MODERATED"),
      }),
    )
    .mutation(async ({ input }) => {
      return await submitQuestionPaperForModerationForActor(
        input.questionPaperId,
        input.targetStatus,
      );
    }),
});
