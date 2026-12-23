import { z } from "zod";
import {
  createTRPCRouter,
  adminProcedure,
  examCoordinatorProcedure,
  principalProcedure,
  protectedProcedure,
  teacherProcedure,
  withRole,
} from "../trpc";
import {
  getAdmitCardsPageDataForActor,
  getBoardResultImportPageDataForActor,
  getExamIdScheduleDataForActor,
  getExamManageDataForActor,
  getExamScheduleDataForActor,
  getExamSeatingPageDataForActor,
  getExamsAnalyticsPageDataForActor,
  getExamsDashboardDataForActor,
  getExamsUsagePageDataForActor,
  getLocRegistrationPageDataForActor,
  getMarksAdminPageDataForActor,
  getNewExamPageDataForActor,
  getPrintableDatesheetDataForActor,
  getReportCardSetupsPageDataForActor,
  getReportCardsAdminPageDataForActor,
  getResultSettingsPageDataForActor,
  getSeatingGridPageDataForActor,
  getStudentEnrollmentsPageDataForActor,
} from "@/lib/exams/examsPagesService";
import {
  allocateSeatingForActor,
  approveMarksForActor,
  assignStudentElectivesForActor,
  bulkAssignSectionElectiveForActor,
  checkScheduleConflictsForActor,
  commitBoardResultImportForActor,
  configureResultSettingsForActor,
  createBoardTermPlanForActor,
  createCocurricularAreaForActor,
  createExamComponentForActor,
  createExamForActor,
  createExamScheduleForActor,
  createReportCardSetupForActor,
  decideScheduleProposalForActor,
  deleteExamComponentForActor,
  deleteExamForActor,
  deleteExamScheduleForActor,
  evaluateClassEligibilityForActor,
  exportCohortAnalyticsForActor,
  generateDistributionsForActor,
  generateExamScheduleProposalForActor,
  generateMeritListForActor,
  generateRankSheetForActor,
  generateResultSnapshotsForActor,
  getAvailableInvigilatorsForActor,
  getBoardTermPlanPreviewForActor,
  getEnrollmentMatrixForActor,
  getHallTicketZipDownloadUrlForActor,
  getReportCardJobDownloadUrlForActor,
  getSeatingGridActionForActor,
  issueTopperCertificateForActor,
  listHallTicketJobsForActor,
  loadBoardDefaultsForSchoolForActor,
  lockExamForActor,
  lockMarksForActor,
  proposeSeatingForActor,
  publishDatesheetForActor,
  publishResultsForActor,
  publishSeatingForActor,
  recordAttendanceCondonationForActor,
  recoverStuckReportCardJobsForActor,
  releaseAdmitCardHoldForActor,
  retryFailedHallTicketRowsForActor,
  retryFailedReportCardJobForActor,
  returnMarksForRevisionForActor,
  runLocAuditForActor,
  runMandatoryBackfillForActor,
  saveAdmitCardSettingsForActor,
  saveClassSpecificGradeRuleForActor,
  saveCocurricularGradeForActor,
  saveMarkEntriesForActor,
  saveMarkEntriesInputSchema,
  saveSimpleMarkEntriesForActor,
  setMarkDistributionForActor,
  setResultHoldForActor,
  startBulkHallTicketJobForActor,
  submitExamForApprovalForActor,
  toggleAdmitCardHoldForActor,
  unlockExamForActor,
  unlockMarksForActor,
  unpublishDatesheetForActor,
  updateExamForActor,
  uploadBoardResultFileForActor,
  confirmBoardRollForActor,
} from "@/lib/exams/examsOperationsService";

const admitCardStaffProcedure = protectedProcedure.use(
  withRole([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
    "ACCOUNTANT",
  ]),
);

const principalSuperAdminProcedure = protectedProcedure.use(
  withRole(["SUPER_ADMIN", "PRINCIPAL"]),
);

export const examsRouter = createTRPCRouter({
  // ─── Page Loaders ──────────────────────────────────────────────────────────
  getNewExamPageData: principalProcedure.query(() => getNewExamPageDataForActor()),

  getDashboardData: examCoordinatorProcedure.query(() =>
    getExamsDashboardDataForActor(),
  ),

  getManageData: principalProcedure.query(() => getExamManageDataForActor()),

  getScheduleData: examCoordinatorProcedure
    .input(z.object({ examId: z.string().optional() }).optional())
    .query(({ input }) => getExamScheduleDataForActor(input?.examId)),

  getPrintableDatesheetData: examCoordinatorProcedure
    .input(z.object({ examId: z.string().uuid() }))
    .query(({ input }) => getPrintableDatesheetDataForActor(input.examId)),

  getIdScheduleData: examCoordinatorProcedure
    .input(z.object({ examId: z.string().uuid() }))
    .query(({ input }) => getExamIdScheduleDataForActor(input.examId)),

  getSeatingPageData: examCoordinatorProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        scheduleId: z.string().uuid().optional(),
      }),
    )
    .query(({ input }) =>
      getExamSeatingPageDataForActor(input.examId, input.scheduleId),
    ),

  getSeatingGridPageData: examCoordinatorProcedure
    .input(
      z.object({
        scheduleId: z.string().uuid(),
        mode: z.enum(["INVIGILATOR", "NOTICE_BOARD"]).default("INVIGILATOR"),
      }),
    )
    .query(({ input }) =>
      getSeatingGridPageDataForActor(input.scheduleId, input.mode),
    ),

  getAdmitCardsPageData: admitCardStaffProcedure
    .input(z.object({ examId: z.string().optional() }).optional())
    .query(({ input }) => getAdmitCardsPageDataForActor(input?.examId)),

  getMarksAdminPageData: principalProcedure
    .input(
      z
        .object({
          examId: z.string().optional(),
          classId: z.string().optional(),
          subjectId: z.string().optional(),
        })
        .optional(),
    )
    .query(({ input }) => getMarksAdminPageDataForActor(input ?? {})),

  getReportCardsPageData: principalProcedure
    .input(
      z
        .object({
          setupId: z.string().optional(),
          classId: z.string().optional(),
        })
        .optional(),
    )
    .query(({ input }) => getReportCardsAdminPageDataForActor(input ?? {})),

  getResultSettingsPageData: principalProcedure
    .input(z.object({ setupId: z.string().optional() }).optional())
    .query(({ input }) => getResultSettingsPageDataForActor(input?.setupId)),

  getReportCardSetupsPageData: principalProcedure.query(() =>
    getReportCardSetupsPageDataForActor(),
  ),

  getAnalyticsPageData: principalProcedure
    .input(
      z
        .object({
          setupId: z.string().optional(),
          classId: z.string().optional(),
        })
        .optional(),
    )
    .query(({ input }) => getExamsAnalyticsPageDataForActor(input ?? {})),

  getEnrollmentsPageData: adminProcedure.query(() =>
    getStudentEnrollmentsPageDataForActor(),
  ),

  getUsagePageData: principalProcedure.query(() => getExamsUsagePageDataForActor()),

  getLocRegistrationPageData: examCoordinatorProcedure.query(() =>
    getLocRegistrationPageDataForActor(),
  ),

  getBoardResultImportPageData: examCoordinatorProcedure.query(() =>
    getBoardResultImportPageDataForActor(),
  ),

  // ─── Exam Locks & Setup Mutations ─────────────────────────────────────────
  lockExam: principalProcedure
    .input(z.object({ examId: z.string().uuid() }))
    .mutation(({ input }) => lockExamForActor(input.examId)),

  unlockExam: principalProcedure
    .input(z.object({ examId: z.string().uuid() }))
    .mutation(({ input }) => unlockExamForActor(input.examId)),

  createExam: principalProcedure
    .input(
      z.object({
        name: z.string().min(2),
        examTypeId: z.string().uuid(),
        startDate: z.string().min(1),
        endDate: z.string().min(1),
        classIds: z.array(z.string().uuid()).optional(),
      }),
    )
    .mutation(({ input }) => createExamForActor(input)),

  updateExam: principalProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        name: z.string().optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        classIds: z.array(z.string().uuid()).optional(),
      }),
    )
    .mutation(({ input }) =>
      updateExamForActor(input.examId, {
        name: input.name,
        startDate: input.startDate,
        endDate: input.endDate,
        classIds: input.classIds,
      }),
    ),

  deleteExam: principalProcedure
    .input(z.object({ examId: z.string().uuid() }))
    .mutation(({ input }) => deleteExamForActor(input.examId)),

  createExamComponent: principalProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        examTypeId: z.string().uuid(),
        name: z.string().min(1),
        sortOrder: z.number().int().optional(),
        weightagePercent: z.number().optional(),
        showOnReportCard: z.boolean().optional(),
      }),
    )
    .mutation(({ input }) => createExamComponentForActor(input)),

  deleteExamComponent: principalProcedure
    .input(z.object({ componentId: z.string().uuid() }))
    .mutation(({ input }) => deleteExamComponentForActor(input.componentId)),

  createCocurricularArea: principalProcedure
    .input(z.object({ name: z.string().min(1), description: z.string().optional() }))
    .mutation(({ input }) => createCocurricularAreaForActor(input)),

  saveCocurricularGrade: principalProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        studentId: z.string().uuid(),
        areaId: z.string().uuid(),
        grade: z.string().min(1),
        remark: z.string().optional(),
      }),
    )
    .mutation(({ input }) => saveCocurricularGradeForActor(input)),

  saveClassSpecificGradeRule: principalProcedure
    .input(
      z.object({
        classId: z.string().uuid().nullable().optional(),
        classGroup: z.enum([
          "NURSERY_UKG",
          "CLASS_1_5",
          "CLASS_6_8",
          "CLASS_9_10",
          "CLASS_11_12",
        ]),
        minPercent: z.number(),
        maxPercent: z.number(),
        grade: z.string().min(1),
        gradePoint: z.number(),
        description: z.string().optional(),
      }),
    )
    .mutation(({ input }) => saveClassSpecificGradeRuleForActor(input)),

  loadBoardDefaults: principalProcedure
    .input(
      z
        .object({
          gradingScaleOverride: z
            .enum(["CBSE_9_POINT", "PERCENTAGE", "GPA"])
            .optional(),
        })
        .optional(),
    )
    .mutation(({ input }) => loadBoardDefaultsForSchoolForActor(input)),

  getBoardTermPlanPreview: principalProcedure.query(() =>
    getBoardTermPlanPreviewForActor(),
  ),

  createBoardTermPlan: principalProcedure.mutation(() =>
    createBoardTermPlanForActor(),
  ),

  // ─── Distributions & Enrollments ──────────────────────────────────────────
  generateDistributions: principalProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classIds: z.array(z.string().uuid()).optional(),
        previewOnly: z.boolean().optional(),
      }),
    )
    .mutation(({ input }) => generateDistributionsForActor(input)),

  previewDistributions: principalProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classIds: z.array(z.string().uuid()).optional(),
      }),
    )
    .mutation(({ input }) =>
      generateDistributionsForActor({ ...input, previewOnly: true }),
    ),

  getEnrollmentMatrix: principalProcedure
    .input(z.object({ classId: z.string().uuid() }))
    .query(({ input }) => getEnrollmentMatrixForActor(input.classId)),

  assignStudentElectives: adminProcedure
    .input(
      z.object({
        studentId: z.string().uuid(),
        assignments: z.array(
          z.object({
            classSubjectId: z.string().uuid(),
            isElectiveTaken: z.boolean(),
          }),
        ),
      }),
    )
    .mutation(({ input }) =>
      assignStudentElectivesForActor(input.studentId, input.assignments),
    ),

  bulkAssignSectionElective: adminProcedure
    .input(
      z.object({
        sectionId: z.string().uuid(),
        classSubjectId: z.string().uuid(),
        studentIdsToEnroll: z.array(z.string().uuid()),
      }),
    )
    .mutation(({ input }) =>
      bulkAssignSectionElectiveForActor(
        input.sectionId,
        input.classSubjectId,
        input.studentIdsToEnroll,
      ),
    ),

  runMandatoryBackfill: adminProcedure.mutation(() =>
    runMandatoryBackfillForActor(),
  ),

  // ─── Schedules & Proposals ────────────────────────────────────────────────
  createSchedule: examCoordinatorProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classId: z.string().uuid(),
        subjectId: z.string().uuid(),
        examDate: z.string().min(1),
        startTime: z.string().min(1),
        durationMinutes: z.number().positive().optional(),
        maxMarks: z.number().positive(),
        passingMarks: z.number().positive(),
        roomId: z.string().uuid().nullable().optional(),
        roomNumber: z.string().optional(),
        invigilatorId: z.string().uuid().nullable().optional(),
        overrideConflicts: z.boolean().optional(),
      }),
    )
    .mutation(({ input }) => createExamScheduleForActor(input)),

  deleteSchedule: examCoordinatorProcedure
    .input(
      z.object({
        scheduleId: z.string().uuid(),
        examId: z.string().uuid().optional(),
      }),
    )
    .mutation(({ input }) =>
      deleteExamScheduleForActor(input.scheduleId, input.examId),
    ),

  publishDatesheet: examCoordinatorProcedure
    .input(z.object({ scheduleIds: z.array(z.string().uuid()) }))
    .mutation(({ input }) => publishDatesheetForActor(input.scheduleIds)),

  unpublishDatesheet: examCoordinatorProcedure
    .input(z.object({ scheduleIds: z.array(z.string().uuid()) }))
    .mutation(({ input }) => unpublishDatesheetForActor(input.scheduleIds)),

  setMarkDistribution: examCoordinatorProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classId: z.string().uuid(),
        subjectId: z.string().uuid(),
        componentId: z.string().uuid().nullable().optional(),
        maxMarks: z.number(),
        passingMarks: z.number().optional(),
        sortOrder: z.number().int().optional(),
      }),
    )
    .mutation(({ input }) => setMarkDistributionForActor(input)),

  checkScheduleConflicts: examCoordinatorProcedure
    .input(
      z.object({
        scheduleId: z.string().uuid().optional(),
        examId: z.string().uuid(),
        classId: z.string().uuid(),
        subjectId: z.string().uuid(),
        examDate: z.string(),
        startTime: z.string(),
        durationMinutes: z.number(),
        roomId: z.string().uuid().nullable().optional(),
        roomNumber: z.string().nullable().optional(),
        invigilatorId: z.string().uuid().nullable().optional(),
      }),
    )
    .mutation(({ input }) => checkScheduleConflictsForActor(input)),

  getAvailableInvigilators: examCoordinatorProcedure
    .input(
      z.object({
        examDate: z.string(),
        startTime: z.string(),
        durationMinutes: z.number(),
      }),
    )
    .query(({ input }) => getAvailableInvigilatorsForActor(input)),

  generateScheduleProposal: examCoordinatorProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        minGapDays: z.number().int().min(0),
        defaultStartTime: z.string(),
        defaultDurationMinutes: z.number().int().positive(),
        requiredInvigilatorsPerRoom: z.number().int().min(1),
        cwsnTurnaroundBufferMinutes: z.number().int().min(0),
      }),
    )
    .mutation(({ input }) => generateExamScheduleProposalForActor(input)),

  decideProposal: examCoordinatorProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        proposalId: z.string().uuid(),
        decision: z.enum(["ACCEPTED", "REJECTED"]),
      }),
    )
    .mutation(({ input }) =>
      decideScheduleProposalForActor(
        input.examId,
        input.proposalId,
        input.decision,
      ),
    ),

  submitForApproval: examCoordinatorProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        lockOnPublish: z.boolean(),
      }),
    )
    .mutation(({ input }) =>
      submitExamForApprovalForActor(input.examId, input.lockOnPublish),
    ),

  // ─── Seating & Admit Cards ────────────────────────────────────────────────
  proposeSeating: examCoordinatorProcedure
    .input(z.object({ examId: z.string().uuid(), scheduleId: z.string().uuid() }))
    .mutation(({ input }) => proposeSeatingForActor(input)),

  allocateSeating: examCoordinatorProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        scheduleId: z.string().uuid(),
        roomAssignments: z.array(
          z.object({
            roomId: z.string().uuid(),
            capacityOverride: z.number().int().nullable().optional(),
            invigilators: z
              .array(
                z.object({
                  userId: z.string().uuid(),
                  role: z.enum(["CHIEF", "ASSISTANT", "SCRIBE_SUPERVISOR"]),
                }),
              )
              .optional(),
            invigilatorIds: z.array(z.string().uuid()).optional(),
          }),
        ),
        strategy: z
          .object({
            interleaveSections: z.boolean().optional(),
            cwsnGroundFloorFirst: z.boolean().optional(),
            separateRoomForScribe: z.boolean().optional(),
            colsPerRow: z.number().int().optional(),
            sortBy: z
              .enum(["ROLL_NUMBER", "ADMISSION_NUMBER", "NAME"])
              .optional(),
          })
          .optional(),
        excludeHeldStudents: z.boolean().optional(),
        confirmRegenerate: z.boolean().optional(),
      }),
    )
    .mutation(({ input }) => allocateSeatingForActor(input)),

  publishSeating: examCoordinatorProcedure
    .input(z.object({ examId: z.string().uuid(), scheduleId: z.string().uuid() }))
    .mutation(({ input }) => publishSeatingForActor(input)),

  getSeatingGrid: examCoordinatorProcedure
    .input(
      z.object({
        scheduleId: z.string().uuid(),
        roomId: z.string().uuid().optional(),
        mode: z.enum(["INVIGILATOR", "NOTICE_BOARD"]).optional(),
      }),
    )
    .query(({ input }) => getSeatingGridActionForActor(input)),

  evaluateClassEligibility: admitCardStaffProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classId: z.string().uuid(),
        persistHolds: z.boolean().optional(),
        asOfDate: z.string().optional(),
      }),
    )
    .mutation(({ input }) => evaluateClassEligibilityForActor(input)),

  recordAttendanceCondonation: principalSuperAdminProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        studentId: z.string().uuid(),
        condonationStatus: z.enum([
          "SCHOOL_INTERNAL_APPROVED",
          "BOARD_CONDONATION_REF_LOGGED",
        ]),
        condonationRef: z.string().nullable().optional(),
        condonationReason: z.string().min(1),
      }),
    )
    .mutation(({ input }) => recordAttendanceCondonationForActor(input)),

  startBulkHallTicketJob: admitCardStaffProcedure
    .input(z.object({ examId: z.string().uuid(), classId: z.string().uuid() }))
    .mutation(({ input }) => startBulkHallTicketJobForActor(input)),

  listHallTicketJobs: admitCardStaffProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classId: z.string().uuid().optional(),
      }),
    )
    .query(({ input }) => listHallTicketJobsForActor(input)),

  retryFailedHallTicketRows: admitCardStaffProcedure
    .input(z.object({ jobId: z.string().uuid() }))
    .mutation(({ input }) => retryFailedHallTicketRowsForActor(input)),

  getHallTicketZipDownloadUrl: admitCardStaffProcedure
    .input(z.object({ jobId: z.string().uuid() }))
    .query(({ input }) => getHallTicketZipDownloadUrlForActor(input)),

  saveAdmitCardSettings: admitCardStaffProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        downloadStartDate: z.string(),
        downloadEndDate: z.string(),
        feeLockMode: z.enum([
          "OFF",
          "SOFT",
          "HARD",
          "SOFT_WARNING",
          "HARD_LOCK",
        ]),
        feeThresholdAmount: z.number(),
        attendanceLockMode: z.enum(["OFF", "SOFT", "HARD"]).optional(),
        minAttendancePct: z.number().optional(),
        excludeHeldFromSeating: z.boolean().optional(),
        instructions: z.string().optional(),
        examCentre: z.string().optional(),
        reportingTime: z.string().optional(),
      }),
    )
    .mutation(({ input }) => saveAdmitCardSettingsForActor(input)),

  toggleAdmitCardHold: admitCardStaffProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        studentId: z.string().uuid(),
        isHeld: z.boolean(),
        holdCategory: z
          .enum(["FEE_DUES", "ATTENDANCE_BELOW_75", "OTHER"])
          .optional(),
        holdReason: z.string().optional(),
      }),
    )
    .mutation(({ input }) => toggleAdmitCardHoldForActor(input)),

  releaseAdmitCardHold: admitCardStaffProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        studentId: z.string().uuid(),
        holdCategory: z
          .enum(["FEE_DUES", "ATTENDANCE_BELOW_75", "OTHER"])
          .optional(),
      }),
    )
    .mutation(({ input }) => releaseAdmitCardHoldForActor(input)),

  // ─── Marks & Oversight Locks ──────────────────────────────────────────────
  saveMarkEntries: teacherProcedure
    .input(saveMarkEntriesInputSchema)
    .mutation(({ input }) => saveMarkEntriesForActor(input)),

  saveSimpleMarkEntries: teacherProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        entries: z.array(
          z.object({
            studentId: z.string().uuid(),
            subjectId: z.string().uuid(),
            marksObtained: z.number().nullable(),
            maxMarks: z.number().positive(),
            isAbsent: z.boolean(),
            isMedicalExempt: z.boolean(),
          }),
        ),
      }),
    )
    .mutation(({ input }) => saveSimpleMarkEntriesForActor(input)),

  approveMarks: principalProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classId: z.string().uuid(),
        sectionId: z.string().uuid().nullable().optional(),
        subjectId: z.string().uuid(),
        reason: z.string(),
      }),
    )
    .mutation(({ input }) => approveMarksForActor(input)),

  lockMarks: principalProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classId: z.string().uuid(),
        sectionId: z.string().uuid().nullable().optional(),
        subjectId: z.string().uuid(),
        reason: z.string(),
      }),
    )
    .mutation(({ input }) => lockMarksForActor(input)),

  unlockMarks: principalProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classId: z.string().uuid(),
        sectionId: z.string().uuid().nullable().optional(),
        subjectId: z.string().uuid(),
        reason: z.string(),
      }),
    )
    .mutation(({ input }) => unlockMarksForActor(input)),

  returnMarksForRevision: principalProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classId: z.string().uuid(),
        sectionId: z.string().uuid().nullable().optional(),
        subjectId: z.string().uuid(),
        reason: z.string(),
      }),
    )
    .mutation(({ input }) => returnMarksForRevisionForActor(input)),

  // ─── Report Cards, Snapshots, Analytics & Board Ops ───────────────────────
  createReportCardSetup: principalProcedure
    .input(
      z.object({
        academicYearId: z.string().uuid(),
        name: z.string().min(1),
        examWeightages: z.array(
          z.object({ examId: z.string().uuid(), weightPercent: z.number() }),
        ),
        layout: z.record(z.unknown()).optional(),
      }),
    )
    .mutation(({ input }) => createReportCardSetupForActor(input)),

  publishResults: principalProcedure
    .input(z.object({ setupId: z.string().uuid() }))
    .mutation(({ input }) => publishResultsForActor(input.setupId)),

  configureResultSettings: principalProcedure
    .input(
      z.object({
        setupId: z.string().uuid(),
        withholdAll: z.boolean().optional(),
        releaseAt: z.string().nullable().optional(),
        feeLockMode: z.enum([
          "OFF",
          "SOFT",
          "HARD",
          "SOFT_WARNING",
          "HARD_LOCK",
        ]),
        feeLockThresholdAmount: z.number(),
        publicLookupEnabled: z.boolean().optional(),
        publicToppersEnabled: z.boolean().optional(),
        smsNotificationsEnabled: z.boolean().optional(),
      }),
    )
    .mutation(({ input }) => configureResultSettingsForActor(input)),

  setResultHold: principalProcedure
    .input(
      z.object({
        setupId: z.string().uuid(),
        studentId: z.string().uuid(),
        isHeld: z.boolean(),
        reason: z.string().optional(),
      }),
    )
    .mutation(({ input }) => setResultHoldForActor(input)),

  generateResultSnapshots: principalProcedure
    .input(z.object({ setupId: z.string().uuid(), classId: z.string().uuid() }))
    .mutation(({ input }) =>
      generateResultSnapshotsForActor(input.setupId, input.classId),
    ),

  issueTopperCertificate: principalProcedure
    .input(
      z.object({
        studentId: z.string().uuid(),
        examId: z.string().uuid(),
        rank: z.number().int().min(1),
        title: z.string().optional(),
      }),
    )
    .mutation(({ input }) =>
      issueTopperCertificateForActor(
        input.studentId,
        input.examId,
        input.rank,
        input.title,
      ),
    ),

  generateMeritList: principalProcedure
    .input(z.object({ examId: z.string().uuid(), classId: z.string().uuid() }))
    .mutation(({ input }) =>
      generateMeritListForActor(input.examId, input.classId),
    ),

  generateRankSheet: principalProcedure
    .input(
      z.object({
        examId: z.string().uuid(),
        classId: z.string().uuid().optional(),
      }),
    )
    .query(({ input }) =>
      generateRankSheetForActor(input.examId, input.classId),
    ),

  exportCohortAnalytics: principalProcedure
    .input(
      z.object({
        setupId: z.string().uuid(),
        classId: z.string().uuid().optional(),
      }),
    )
    .query(({ input }) =>
      exportCohortAnalyticsForActor(input.setupId, input.classId),
    ),

  retryFailedReportCardJob: principalProcedure
    .input(z.object({ jobId: z.string().uuid() }))
    .mutation(({ input }) => retryFailedReportCardJobForActor(input.jobId)),

  getReportCardJobDownloadUrl: principalProcedure
    .input(z.object({ jobId: z.string().uuid() }))
    .query(({ input }) => getReportCardJobDownloadUrlForActor(input.jobId)),

  recoverStuckReportCardJobs: principalProcedure.mutation(() =>
    recoverStuckReportCardJobsForActor(),
  ),

  runLocAudit: examCoordinatorProcedure
    .input(
      z.object({
        academicYearId: z.string().uuid(),
        classId: z.string().uuid(),
        registrationType: z.enum([
          "CLASS_9_11_REG",
          "CLASS_10_LOC",
          "CLASS_12_LOC",
          "CLASS_X_SECOND_BOARD",
          "CLASS_XII_SUPPLEMENTARY",
          "CHECKPOINT",
          "DP",
        ]),
      }),
    )
    .mutation(({ input }) => runLocAuditForActor(input)),

  confirmBoardRoll: examCoordinatorProcedure
    .input(
      z.object({
        registrationId: z.string().uuid(),
        boardRollNumber: z.string().min(1),
        overrideReason: z.string().optional(),
      }),
    )
    .mutation(({ input }) => confirmBoardRollForActor(input)),

  uploadBoardResultFile: examCoordinatorProcedure
    .input(
      z.object({
        academicYearId: z.string().uuid(),
        classId: z.string().uuid(),
        fileName: z.string().min(1),
        fileBase64: z.string().min(1),
      }),
    )
    .mutation(({ input }) => uploadBoardResultFileForActor(input)),

  commitBoardResultImport: principalSuperAdminProcedure
    .input(
      z.object({
        importId: z.string().uuid(),
        board: z.enum(["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"]),
        gradeNumber: z.number().int().min(1).max(12),
      }),
    )
    .mutation(({ input }) => commitBoardResultImportForActor(input)),
});
