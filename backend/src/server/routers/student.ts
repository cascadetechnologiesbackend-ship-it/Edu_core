import { z } from "zod";
import {
  createTRPCRouter,
  studentOrParentWardProcedure,
  studentProcedure,
} from "../trpc";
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
  getDashboardData: studentProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentDashboardDataForActor(input?.studentId);
    }),

  getAttendance: studentOrParentWardProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentAttendanceForActor(input?.studentId);
    }),

  getFees: studentOrParentWardProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentFeesForActor(input?.studentId);
    }),

  getHomework: studentOrParentWardProcedure
    .input(z.object({ previewStudentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentHomeworkForActor(input?.previewStudentId);
    }),

  submitHomework: studentProcedure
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

  getMarks: studentOrParentWardProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentMarksForActor(input?.studentId);
    }),

  getNotices: studentOrParentWardProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentNoticesForActor(input?.studentId);
    }),

  acknowledgeNotice: studentProcedure
    .input(z.object({ noticeId: z.string().min(1), studentId: z.string().optional() }))
    .mutation(async ({ input }) => {
      return await acknowledgeStudentNoticeForActor(input.noticeId, input.studentId);
    }),

  getSyllabus: studentOrParentWardProcedure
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

  getTimetable: studentOrParentWardProcedure
    .input(z.object({ studentId: z.string().nullable().optional() }).optional())
    .query(async ({ input }) => {
      return await getStudentTimetableForActor(input?.studentId);
    }),

  getLayoutScope: studentOrParentWardProcedure.query(async () => {
    return await getStudentLayoutScopeForActor();
  }),
});
