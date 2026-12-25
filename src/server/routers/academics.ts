import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, protectedProcedure, withRole } from "../trpc";
import { db } from "@schoolmitra/database";
import { withTenant } from "@schoolmitra/database/tenant";
import { schools, sections } from "@schoolmitra/database/schema";
import { and, eq } from "drizzle-orm";
import {
  rolloverConfigSchema,
  saveClassSubjectLanguageSchema,
  upsertCurriculumMappingSchema,
  upsertStreamSchema,
} from "@schoolmitra/validators";
import {
  upsertClassTeacherAssignmentCore,
  checkClassTeacherConflictCore,
  setClassSubjectLead,
} from "@/lib/hr/teacherAllocationCore";
import {
  getAcademicsHubPageData,
  getMappingPageData,
  getSubjectsCatalogPageData,
  getEligibleTeachers,
  getClassrooms,
  getTeachersList,
  saveClassroom,
  saveSection,
  getSubjects,
  saveSubject,
  getClassSubjects,
  saveClassSubject,
  batchUpdateClassSubjectMappings,
  getAssignments,
  saveAssignment,
  getAssignmentSubmissions,
  gradeSubmission,
  submitAssignment,
  getLessonPlans,
  saveLessonPlan,
} from "@/lib/academics/academicsCoreService";
import {
  createClassSetup,
  getClassWithDetails,
  getClassHubOverview,
  getClassHubPageData,
  getSubjectWorkspacePageData,
  getSectionSubjectTeachers,
  assignSectionTeacher,
  deleteClass,
  getClassTeacherAssignments,
} from "@/lib/academics/classSetupService";
import {
  getCalendarPageData,
  getAcademicYears,
  saveAcademicYear,
  activateAcademicYear,
  getAcademicTerms,
  saveAcademicTerm,
  deleteAcademicTerm,
  getCalendarEvents,
  saveCalendarEvent,
  archiveCalendarEvent,
  previewHolidayImport,
  bulkSaveCalendarEvents,
  exportCalendarIcs,
} from "@/lib/academics/calendarService";
import {
  getSyllabusUnits,
  saveSyllabusUnit,
  archiveSyllabusUnit,
  restoreSyllabusUnit,
  getSyllabusChapters,
  saveSyllabusChapter,
  archiveSyllabusChapter,
  restoreSyllabusChapter,
  getSyllabusTopics,
  saveSyllabusTopic,
  archiveSyllabusTopic,
  restoreSyllabusTopic,
} from "@/lib/academics/syllabusService";
import {
  getAssessments,
  saveAssessment,
  archiveAssessment,
} from "@/lib/academics/assessmentService";
import {
  getAcademicReportsPageData,
  getClassSyllabusProgress,
  getSubjectSyllabusProgress,
  getTeacherWorkloadReport,
  getAssignmentCompletionReport,
  getAcademicActivityReport,
  getClassSyllabusProgressReport,
} from "@/lib/academics/reportsService";
import {
  getCurriculumPageData,
  upsertCurriculumMappingAction,
  saveClassSubjectLanguageAction,
  getStreamsPageData,
  upsertStreamAction,
  getRolloverPageData,
  runReadyCheck,
  runRolloverDryRunForActor,
  executeRolloverForActor,
  downloadUdiseProgressionXlsxForActor,
  createPreRolloverSnapshotForActor,
} from "@/lib/academics/governanceService";

async function resolveSchoolId(ctx: any): Promise<string> {
  const schoolId = ctx.session?.user?.schoolId;
  if (schoolId) return schoolId;
  if (ctx.session?.user?.role === "SUPER_ADMIN") {
    const active = await db.query.schools.findFirst({
      where: eq(schools.isActive, true),
      columns: { id: true },
    });
    if (active?.id) return active.id;
  }
  throw new TRPCError({
    code: "FORBIDDEN",
    message: "No school context. Please select or impersonate a school instance.",
  });
}

function toActor(ctx: any, schoolId: string) {
  return {
    userId: ctx.session.user.id as string,
    schoolId,
    role: ctx.session.user.role as string,
    email: (ctx.session.user.email as string) || "admin@schoolmitra.internal",
  };
}

const teacherAllocationProcedure = protectedProcedure.use(
  withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "HR_MANAGER"]),
);

export const academicsRouter = createTRPCRouter({
  // ─── Page Data Assemblers ───────────────────────────────────────────────────
  getHubPageData: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolId(ctx);
    return await getAcademicsHubPageData(toActor(ctx, schoolId));
  }),

  getMappingPageData: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolId(ctx);
    return await getMappingPageData(schoolId);
  }),

  getSubjectsCatalogPageData: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolId(ctx);
    return await getSubjectsCatalogPageData(schoolId);
  }),

  getEligibleTeachers: protectedProcedure
    .input(
      z
        .object({
          classBlock: z.string().optional(),
          subjectId: z.string().nullable().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getEligibleTeachers(schoolId, input || {});
    }),

  // ─── Classrooms, Sections, Subjects, Mappings ───────────────────────────────
  getClassrooms: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolId(ctx);
    return await getClassrooms(schoolId);
  }),

  getTeachersList: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolId(ctx);
    return await getTeachersList(schoolId);
  }),

  saveClassroom: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        gradeLevel: z.string(),
        displayName: z.string().min(1),
        sortOrder: z.number().int(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await saveClassroom(toActor(ctx, schoolId), input);
    }),

  saveSection: teacherAllocationProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        classId: z.string().uuid(),
        name: z.string().min(1),
        capacity: z.number().int().optional(),
        classTeacherId: z.string().uuid().nullable().optional(),
        roomId: z.string().uuid().nullable().optional(),
        roomNumber: z.string().nullable().optional(),
        forceTransfer: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      if (ctx.session?.user?.role === "HR_MANAGER") {
        if (!input.id) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "HR Managers can only assign or change class teachers on existing sections.",
          });
        }
        const existingSection = await withTenant(schoolId, async (tx) =>
          tx.query.sections.findFirst({
            where: and(eq(sections.id, input.id!), eq(sections.schoolId, schoolId)),
          }),
        );
        if (!existingSection) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Section not found." });
        }
        const nameChanged = input.name.trim() !== existingSection.name.trim();
        const capChanged =
          input.capacity !== undefined && input.capacity !== existingSection.capacity;
        const roomIdChanged =
          input.roomId !== undefined && (input.roomId ?? null) !== (existingSection.roomId ?? null);
        const roomNumChanged =
          input.roomNumber !== undefined &&
          (input.roomNumber ?? null) !== (existingSection.roomNumber ?? null);
        if (nameChanged || capChanged || roomIdChanged || roomNumChanged) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "HR Managers cannot modify structural section fields (name, capacity, or room).",
          });
        }
        return await upsertClassTeacherAssignmentCore(toActor(ctx, schoolId), {
          sectionId: input.id,
          teacherId: input.classTeacherId ?? null,
          role: "PRIMARY",
          forceTransfer: input.forceTransfer,
          source: "hr_class_hub",
        });
      }
      return await saveSection(toActor(ctx, schoolId), input);
    }),

  getSubjects: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolId(ctx);
    return await getSubjects(schoolId);
  }),

  saveSubject: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        name: z.string().min(1),
        code: z.string().min(1),
        type: z
          .enum(["THEORY", "PRACTICAL", "CO_SCHOLASTIC", "LANGUAGE", "ACTIVITY"])
          .optional(),
        subjectType: z
          .enum(["THEORY", "PRACTICAL", "CO_SCHOLASTIC", "LANGUAGE", "ACTIVITY"])
          .optional(),
        nameHindi: z.string().nullable().optional(),
        maxMarks: z.number().optional(),
        passingMarks: z.number().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await saveSubject(toActor(ctx, schoolId), input);
    }),

  getClassSubjects: protectedProcedure
    .input(z.object({ classId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getClassSubjects(schoolId, input.classId);
    }),

  saveClassSubject: teacherAllocationProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        classId: z.string().uuid(),
        subjectId: z.string().uuid(),
        assignedTeacherId: z.string().uuid().nullable().optional(),
        periodsPerWeek: z.number().int().optional(),
        isElective: z.boolean().optional(),
        overrideReason: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      if (ctx.session?.user?.role === "HR_MANAGER") {
        if (!input.id) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "HR Managers can only assign or change teachers on existing class subjects.",
          });
        }
        return await setClassSubjectLead({
          classSubjectId: input.id,
          teacherId: input.assignedTeacherId ?? null,
          ...(input.overrideReason !== undefined
            ? { overrideReason: input.overrideReason }
            : {}),
          recordAudit: true,
          schoolId,
          actor: toActor(ctx, schoolId),
        });
      }
      return await saveClassSubject(toActor(ctx, schoolId), input);
    }),

  batchUpdateClassSubjectMappings: protectedProcedure
    .input(
      z.object({
        toAdd: z.array(
          z.object({
            classId: z.string().uuid(),
            subjectId: z.string().uuid(),
            isElective: z.boolean().optional(),
            periodsPerWeek: z.number().int().optional(),
            assignedTeacherId: z.string().uuid().nullable().optional(),
            overrideReason: z.string().nullable().optional(),
          }),
        ),
        toRemove: z.array(
          z.object({
            classId: z.string().uuid(),
            subjectId: z.string().uuid(),
          }),
        ),
        toUpdate: z
          .array(
            z.object({
              id: z.string().uuid(),
              isElective: z.boolean().optional(),
              periodsPerWeek: z.number().int().optional(),
              assignedTeacherId: z.string().uuid().nullable().optional(),
              overrideReason: z.string().nullable().optional(),
            }),
          )
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await batchUpdateClassSubjectMappings(
        toActor(ctx, schoolId),
        input,
      );
    }),

  // ─── Assignments & Lesson Plans ─────────────────────────────────────────────
  getAssignments: protectedProcedure
    .input(
      z.object({
        sectionId: z.string().uuid(),
        classSubjectId: z.string().uuid(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getAssignments(
        toActor(ctx, schoolId),
        input.sectionId,
        input.classSubjectId,
      );
    }),

  saveAssignment: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        classSubjectId: z.string().uuid(),
        sectionId: z.string().uuid(),
        title: z.string().min(1),
        description: z.string(),
        maxMarks: z.number().optional(),
        dueDate: z.string(),
        attachmentS3Key: z.string().nullable().optional(),
        status: z.enum(["DRAFT", "PUBLISHED", "CLOSED", "GRADED"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await saveAssignment(toActor(ctx, schoolId), input);
    }),

  getAssignmentSubmissions: protectedProcedure
    .input(z.object({ assignmentId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getAssignmentSubmissions(
        toActor(ctx, schoolId),
        input.assignmentId,
      );
    }),

  gradeSubmission: protectedProcedure
    .input(
      z.object({
        submissionId: z.string().uuid(),
        marksAwarded: z.number().optional(),
        marksObtained: z.number().optional(),
        remarks: z.string().nullable().optional(),
        feedback: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await gradeSubmission(toActor(ctx, schoolId), input, ctx);
    }),

  submitAssignment: protectedProcedure
    .input(
      z.object({
        assignmentId: z.string().uuid(),
        studentId: z.string().uuid(),
        attachmentS3Key: z.string().nullable().optional(),
        remarks: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await submitAssignment(toActor(ctx, schoolId), input);
    }),

  getLessonPlans: protectedProcedure
    .input(z.object({ classSubjectId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getLessonPlans(toActor(ctx, schoolId), input.classSubjectId);
    }),

  saveLessonPlan: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        classSubjectId: z.string().uuid(),
        syllabusTopicId: z.string().uuid().nullable().optional(),
        title: z.string().min(1),
        chapterName: z.string(),
        ncertReference: z.string().nullable().optional(),
        objectives: z.string().nullable().optional(),
        plannedDate: z.string().nullable().optional(),
        completedDate: z.string().nullable().optional(),
        status: z.enum(["PLANNED", "IN_PROGRESS", "COMPLETED"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await saveLessonPlan(toActor(ctx, schoolId), input);
    }),

  // ─── Class Setup & Class Hub ────────────────────────────────────────────────
  classSetup: createTRPCRouter({
    create: protectedProcedure
      .input(
        z.object({
          gradeLevel: z.string(),
          displayName: z.string().min(1),
          sortOrder: z.number().int(),
          sections: z.array(
            z.object({
              name: z.string().min(1),
              capacity: z.number().int(),
              classTeacherId: z.string().uuid().nullable().optional(),
              roomId: z.string().uuid().nullable().optional(),
              roomNumber: z.string().nullable().optional(),
            }),
          ),
          subjectIds: z.array(z.string()),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await createClassSetup(toActor(ctx, schoolId), input);
      }),

    getWithDetails: protectedProcedure
      .input(z.object({ classId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getClassWithDetails(schoolId, input.classId);
      }),

    getHubOverview: protectedProcedure
      .input(z.object({ classId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getClassHubOverview(schoolId, input.classId);
      }),

    getClassHubPageData: protectedProcedure
      .input(z.object({ classId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getClassHubPageData(toActor(ctx, schoolId), input.classId);
      }),

    getSubjectWorkspacePageData: protectedProcedure
      .input(
        z.object({
          classId: z.string().uuid(),
          classSubjectId: z.string().uuid(),
        }),
      )
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getSubjectWorkspacePageData(
          toActor(ctx, schoolId),
          input.classId,
          input.classSubjectId,
        );
      }),

    getSectionSubjectTeachers: protectedProcedure
      .input(z.object({ classSubjectId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getSectionSubjectTeachers(schoolId, input.classSubjectId);
      }),

    assignSectionTeacher: teacherAllocationProcedure
      .input(
        z.object({
          classSubjectId: z.string().uuid(),
          sectionId: z.string().uuid(),
          teacherId: z.string().uuid().nullable().optional(),
          effectiveFrom: z.string().optional(),
          isPrimary: z.boolean().optional(),
          periodsPerWeek: z.number().int().optional(),
          overrideReason: z.string().nullable().optional(),
          removeCoTeacherId: z.string().uuid().nullable().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await assignSectionTeacher(toActor(ctx, schoolId), input);
      }),

    deleteClass: protectedProcedure
      .input(z.object({ classId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await deleteClass(toActor(ctx, schoolId), input.classId);
      }),
  }),

  // ─── Teacher Assignments (Class Teacher + Subject Lead) ─────────────────────
  teacherAssignment: createTRPCRouter({
    getClassTeacherAssignments: protectedProcedure
      .input(z.object({ sectionId: z.string().uuid().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        if (
          ![
            "SUPER_ADMIN",
            "SCHOOL_ADMIN",
            "PRINCIPAL",
            "HR_MANAGER",
            "TEACHER",
          ].includes(ctx.session.user.role)
        ) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
        }
        return await getClassTeacherAssignments(schoolId, input?.sectionId);
      }),

    checkConflict: teacherAllocationProcedure
      .input(
        z.object({
          teacherId: z.string().uuid(),
          sectionId: z.string().uuid(),
          role: z.enum(["PRIMARY", "DEPUTY"]).optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await checkClassTeacherConflictCore(
          schoolId,
          input.teacherId,
          input.sectionId,
          input.role ?? "PRIMARY",
        );
      }),

    upsert: teacherAllocationProcedure
      .input(
        z.object({
          sectionId: z.string().uuid(),
          teacherId: z.string().uuid().nullable().optional(),
          role: z.enum(["PRIMARY", "DEPUTY"]).optional(),
          effectiveFrom: z.string().optional(),
          notes: z.string().optional(),
          forceTransfer: z.boolean().optional(),
          checkSectionConflict: z.boolean().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await upsertClassTeacherAssignmentCore(
          toActor(ctx, schoolId),
          input,
        );
      }),

    setLead: teacherAllocationProcedure
      .input(
        z.object({
          classSubjectId: z.string().uuid(),
          teacherId: z.string().uuid().nullable(),
          periodsPerWeek: z.number().int().optional(),
          isElective: z.boolean().optional(),
          overrideReason: z.string().nullable().optional(),
          recordAudit: z.boolean().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await setClassSubjectLead({
          classSubjectId: input.classSubjectId,
          teacherId: input.teacherId,
          ...(input.periodsPerWeek !== undefined
            ? { periodsPerWeek: input.periodsPerWeek }
            : {}),
          ...(input.isElective !== undefined
            ? { isElective: input.isElective }
            : {}),
          ...(input.overrideReason !== undefined
            ? { overrideReason: input.overrideReason }
            : {}),
          ...(input.recordAudit !== undefined
            ? { recordAudit: input.recordAudit }
            : {}),
          schoolId,
          actor: toActor(ctx, schoolId),
        });
      }),
  }),

  // ─── Calendar & Academic Years/Terms ────────────────────────────────────────
  calendar: createTRPCRouter({
    getPageData: protectedProcedure.query(async ({ ctx }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getCalendarPageData(schoolId);
    }),

    getYears: protectedProcedure.query(async ({ ctx }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getAcademicYears(schoolId);
    }),

    saveYear: protectedProcedure
      .input(
        z.object({
          id: z.string().uuid().optional(),
          label: z.string().min(1),
          startDate: z.string(),
          endDate: z.string(),
          isActive: z.boolean().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await saveAcademicYear(toActor(ctx, schoolId), input);
      }),

    activateYear: protectedProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await activateAcademicYear(toActor(ctx, schoolId), input.id);
      }),

    getTerms: protectedProcedure
      .input(z.object({ academicYearId: z.string().uuid().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getAcademicTerms(schoolId, input?.academicYearId);
      }),

    saveTerm: protectedProcedure
      .input(
        z.object({
          id: z.string().uuid().optional(),
          name: z.string().min(1),
          startDate: z.string(),
          endDate: z.string(),
          sortOrder: z.number().int().optional(),
          academicYearId: z.string().uuid().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await saveAcademicTerm(toActor(ctx, schoolId), input);
      }),

    deleteTerm: protectedProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await deleteAcademicTerm(toActor(ctx, schoolId), input.id);
      }),

    getEvents: protectedProcedure
      .input(z.object({ academicYearId: z.string().uuid().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getCalendarEvents(schoolId, input?.academicYearId);
      }),

    saveEvent: protectedProcedure
      .input(
        z.object({
          id: z.string().uuid().optional(),
          title: z.string().min(1),
          eventType: z.enum([
            "HOLIDAY",
            "EVENT",
            "EXAM",
            "PTM",
            "SPORTS",
            "CULTURAL",
            "WORKING_SATURDAY",
            "VACATION",
          ]),
          startDate: z.string(),
          endDate: z.string(),
          description: z.string().nullable().optional(),
          isWorkingDay: z.boolean().optional(),
          termId: z.string().uuid().nullable().optional(),
          academicYearId: z.string().uuid().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await saveCalendarEvent(toActor(ctx, schoolId), input);
      }),

    archiveEvent: protectedProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await archiveCalendarEvent(toActor(ctx, schoolId), input.id);
      }),

    previewHolidayImport: protectedProcedure
      .input(
        z.object({
          source: z.enum(["PRESET", "GOOGLE_INDIA", "CUSTOM_ICS"]),
          customUrl: z.string().max(1000).optional(),
          stateCode: z.string().max(40).nullable().optional(),
          academicYearId: z.string().uuid().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await previewHolidayImport(toActor(ctx, schoolId), input);
      }),

    bulkSaveEvents: protectedProcedure
      .input(
        z.object({
          academicYearId: z.string().uuid().optional(),
          sourceLabel: z.string().max(100).optional(),
          events: z
            .array(
              z.object({
                title: z.string().min(1).max(160),
                eventType: z.enum([
                  "HOLIDAY",
                  "EVENT",
                  "EXAM",
                  "PTM",
                  "SPORTS",
                  "CULTURAL",
                  "WORKING_SATURDAY",
                  "VACATION",
                ]),
                startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
                endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
                description: z.string().max(600).nullable().optional(),
                isWorkingDay: z.boolean().optional(),
                termId: z.string().uuid().nullable().optional(),
              }),
            )
            .min(1)
            .max(200),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await bulkSaveCalendarEvents(toActor(ctx, schoolId), input);
      }),

    exportIcs: protectedProcedure
      .input(z.object({ academicYearId: z.string().uuid().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await exportCalendarIcs(schoolId, input?.academicYearId);
      }),
  }),

  // ─── Syllabus Hierarchy ─────────────────────────────────────────────────────
  syllabus: createTRPCRouter({
    getUnits: protectedProcedure
      .input(z.object({ classSubjectId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getSyllabusUnits(
          toActor(ctx, schoolId),
          input.classSubjectId,
        );
      }),

    saveUnit: protectedProcedure
      .input(
        z.object({
          id: z.string().uuid().optional(),
          classSubjectId: z.string().uuid(),
          academicTermId: z.string().uuid().nullable().optional(),
          name: z.string().min(1),
          description: z.string().nullable().optional(),
          sortOrder: z.number().int().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await saveSyllabusUnit(toActor(ctx, schoolId), input);
      }),

    archiveUnit: protectedProcedure
      .input(
        z.object({ id: z.string().uuid(), force: z.boolean().optional() }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await archiveSyllabusUnit(
          toActor(ctx, schoolId),
          input.id,
          input.force ?? false,
        );
      }),

    restoreUnit: protectedProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await restoreSyllabusUnit(toActor(ctx, schoolId), input.id);
      }),

    getChapters: protectedProcedure
      .input(z.object({ unitId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getSyllabusChapters(schoolId, input.unitId);
      }),

    saveChapter: protectedProcedure
      .input(
        z.object({
          id: z.string().uuid().optional(),
          unitId: z.string().uuid(),
          name: z.string().min(1),
          ncertReference: z.string().nullable().optional(),
          sortOrder: z.number().int().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await saveSyllabusChapter(toActor(ctx, schoolId), input);
      }),

    archiveChapter: protectedProcedure
      .input(
        z.object({ id: z.string().uuid(), force: z.boolean().optional() }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await archiveSyllabusChapter(
          toActor(ctx, schoolId),
          input.id,
          input.force ?? false,
        );
      }),

    restoreChapter: protectedProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await restoreSyllabusChapter(toActor(ctx, schoolId), input.id);
      }),

    getTopics: protectedProcedure
      .input(z.object({ chapterId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getSyllabusTopics(schoolId, input.chapterId);
      }),

    saveTopic: protectedProcedure
      .input(
        z.object({
          id: z.string().uuid().optional(),
          chapterId: z.string().uuid(),
          name: z.string().min(1),
          description: z.string().nullable().optional(),
          sortOrder: z.number().int().optional(),
          estimatedPeriods: z.number().int().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await saveSyllabusTopic(toActor(ctx, schoolId), input);
      }),

    archiveTopic: protectedProcedure
      .input(
        z.object({ id: z.string().uuid(), force: z.boolean().optional() }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await archiveSyllabusTopic(
          toActor(ctx, schoolId),
          input.id,
          input.force ?? false,
        );
      }),

    restoreTopic: protectedProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await restoreSyllabusTopic(toActor(ctx, schoolId), input.id);
      }),
  }),

  // ─── Assessments ────────────────────────────────────────────────────────────
  assessments: createTRPCRouter({
    list: protectedProcedure
      .input(
        z.object({
          classSubjectId: z.string().uuid(),
          sectionId: z.string().uuid().optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getAssessments(
          toActor(ctx, schoolId),
          input.classSubjectId,
          input.sectionId,
        );
      }),

    save: protectedProcedure
      .input(
        z.object({
          id: z.string().uuid().optional(),
          classSubjectId: z.string().uuid(),
          sectionId: z.string().uuid().nullable().optional(),
          termId: z.string().uuid().nullable().optional(),
          title: z.string().min(1),
          assessmentType: z.enum([
            "UNIT_TEST",
            "MIDTERM",
            "FINAL",
            "QUIZ",
            "PRACTICAL",
            "PROJECT",
            "FA",
            "SA",
          ]),
          date: z.string().nullable().optional(),
          maxMarks: z.number().optional(),
          syllabusCoverage: z.string().nullable().optional(),
          status: z.enum([
            "DRAFT",
            "SCHEDULED",
            "ONGOING",
            "COMPLETED",
            "CANCELLED",
          ]),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await saveAssessment(toActor(ctx, schoolId), input);
      }),

    archive: protectedProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await archiveAssessment(toActor(ctx, schoolId), input.id);
      }),
  }),

  // ─── Reports ────────────────────────────────────────────────────────────────
  reports: createTRPCRouter({
    getPageData: protectedProcedure.query(async ({ ctx }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getAcademicReportsPageData(toActor(ctx, schoolId));
    }),

    getClassSyllabusProgress: protectedProcedure
      .input(z.object({ classId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getClassSyllabusProgress(schoolId, input.classId);
      }),

    getSubjectSyllabusProgress: protectedProcedure
      .input(z.object({ classSubjectId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getSubjectSyllabusProgress(schoolId, input.classSubjectId);
      }),

    getTeacherWorkloadReport: protectedProcedure.query(async ({ ctx }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getTeacherWorkloadReport(toActor(ctx, schoolId));
    }),

    getAssignmentCompletionReport: protectedProcedure
      .input(z.object({ sectionId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getAssignmentCompletionReport(schoolId, input.sectionId);
      }),

    getAcademicActivityReport: protectedProcedure
      .input(z.object({ classId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await getAcademicActivityReport(schoolId, input.classId);
      }),

    getClassSyllabusProgressReport: protectedProcedure.query(async ({ ctx }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getClassSyllabusProgressReport(schoolId);
    }),
  }),

  // ─── Curriculum, Streams & Academic Rollover ────────────────────────────────
  curriculum: createTRPCRouter({
    getPageData: protectedProcedure.query(async ({ ctx }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getCurriculumPageData(toActor(ctx, schoolId));
    }),

    upsertMapping: protectedProcedure
      .input(upsertCurriculumMappingSchema)
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await upsertCurriculumMappingAction(toActor(ctx, schoolId), input);
      }),

    saveSubjectLanguage: protectedProcedure
      .input(saveClassSubjectLanguageSchema)
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await saveClassSubjectLanguageAction(
          toActor(ctx, schoolId),
          input,
        );
      }),
  }),

  streams: createTRPCRouter({
    getPageData: protectedProcedure.query(async ({ ctx }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getStreamsPageData(toActor(ctx, schoolId));
    }),

    upsert: protectedProcedure
      .input(upsertStreamSchema)
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await upsertStreamAction(toActor(ctx, schoolId), input);
      }),
  }),

  rollover: createTRPCRouter({
    getPageData: protectedProcedure.query(async ({ ctx }) => {
      const schoolId = await resolveSchoolId(ctx);
      return await getRolloverPageData(toActor(ctx, schoolId));
    }),

    runReadyCheck: protectedProcedure
      .input(z.object({ fromYearId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await runReadyCheck(toActor(ctx, schoolId), input.fromYearId);
      }),

    runDryRun: protectedProcedure
      .input(
        z.object({
          fromYearId: z.string().uuid(),
          config: rolloverConfigSchema,
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await runRolloverDryRunForActor(
          toActor(ctx, schoolId),
          input.fromYearId,
          input.config,
        );
      }),

    execute: protectedProcedure
      .input(z.object({ runId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await executeRolloverForActor(toActor(ctx, schoolId), input.runId);
      }),

    downloadUdiseXlsx: protectedProcedure
      .input(z.object({ runId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await downloadUdiseProgressionXlsxForActor(
          toActor(ctx, schoolId),
          input.runId,
        );
      }),

    createPreRolloverSnapshot: protectedProcedure
      .input(z.object({ runId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = await resolveSchoolId(ctx);
        return await createPreRolloverSnapshotForActor(
          toActor(ctx, schoolId),
          input.runId,
        );
      }),
  }),
});
