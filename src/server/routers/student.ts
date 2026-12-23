import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "../trpc";
import {
  acknowledgeStudentNoticeForActor,
  getStudentAttendanceForActor,
  getStudentDashboardDataForActor,
  getStudentFeesForActor,
  getStudentHomeworkForActor,
  getStudentLayoutScopeForActor,
  getStudentMarksForActor,
  getStudentNoticesForActor,
  getStudentSyllabusForActor,
  getStudentTimetableForActor,
  submitHomeworkForActor,
} from "@/lib/student/studentService";

export const studentRouter = createTRPCRouter({
  getDashboardData: publicProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentDashboardDataForActor(input?.studentId);
    }),

  getAttendance: publicProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentAttendanceForActor(input?.studentId);
    }),

  getFees: publicProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentFeesForActor(input?.studentId);
    }),

  getHomework: publicProcedure
    .input(z.object({ previewStudentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentHomeworkForActor(input?.previewStudentId);
    }),

  submitHomework: publicProcedure
    .input(
      z.object({
        assignmentId: z.string().min(1),
        studentContent: z.string().optional(),
        attachmentS3Key: z.string().optional(),
        previewStudentId: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await submitHomeworkForActor(input);
    }),

  getMarks: publicProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentMarksForActor(input?.studentId);
    }),

  getNotices: publicProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentNoticesForActor(input?.studentId);
    }),

  acknowledgeNotice: publicProcedure
    .input(z.object({ noticeId: z.string().min(1), studentId: z.string().optional() }))
    .mutation(async ({ input }) => {
      return await acknowledgeStudentNoticeForActor(input.noticeId, input.studentId);
    }),

  getSyllabus: publicProcedure
    .input(
      z
        .object({
          selectedSubjectId: z.string().nullable().optional(),
          studentId: z.string().nullable().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      return await getStudentSyllabusForActor(
        input?.selectedSubjectId,
        input?.studentId,
      );
    }),

  getTimetable: publicProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentTimetableForActor(input?.studentId);
    }),

  getLayoutScope: publicProcedure.query(async () => {
    return await getStudentLayoutScopeForActor();
  }),
});
