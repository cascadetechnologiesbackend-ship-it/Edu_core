import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "../trpc";
import {
  approveAndCommitRolloverForPrincipal,
  approvePendingMarksForPrincipal,
  decideExamApprovalForPrincipal,
  decideStaffLeaveForPrincipal,
  decideStudentLeaveForPrincipal,
  getPrincipalDashboardMetricsForActor,
  listExamApprovalsForPrincipal,
  listRolloverRunsForPrincipal,
  returnPendingMarksForPrincipal,
  rollbackRolloverForPrincipal,
} from "@/lib/principal/principalService";

export const principalRouter = createTRPCRouter({
  getDashboardMetrics: publicProcedure.query(async () => {
    return await getPrincipalDashboardMetricsForActor();
  }),

  approvePendingMarks: publicProcedure
    .input(
      z.object({
        examId: z.string(),
        classId: z.string(),
        subjectId: z.string(),
        reason: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await approvePendingMarksForPrincipal(input);
    }),

  returnPendingMarks: publicProcedure
    .input(
      z.object({
        examId: z.string(),
        classId: z.string(),
        subjectId: z.string(),
        reason: z.string().min(1),
      }),
    )
    .mutation(async ({ input }) => {
      return await returnPendingMarksForPrincipal(input);
    }),

  decideStaffLeave: publicProcedure
    .input(
      z.object({
        leaveRequestId: z.string(),
        decision: z.enum(["APPROVE", "REJECT"]),
        reason: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await decideStaffLeaveForPrincipal(input);
    }),

  decideStudentLeave: publicProcedure
    .input(
      z.object({
        leaveRequestId: z.string(),
        decision: z.enum(["APPROVE", "REJECT"]),
        note: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await decideStudentLeaveForPrincipal(input);
    }),

  listExamApprovals: publicProcedure.query(async () => {
    return await listExamApprovalsForPrincipal();
  }),

  decideExamApproval: publicProcedure
    .input(
      z.object({
        examId: z.string(),
        action: z.enum(["APPROVE_NOW", "SCHEDULE", "REJECT"]),
        scheduledApprovalAt: z.string().optional(),
        rejectionReason: z.string().optional(),
        lockOnPublish: z.boolean().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await decideExamApprovalForPrincipal(input);
    }),

  listRolloverRuns: publicProcedure.query(async () => {
    return await listRolloverRunsForPrincipal();
  }),

  approveAndCommitRollover: publicProcedure
    .input(z.object({ runId: z.string() }))
    .mutation(async ({ input }) => {
      return await approveAndCommitRolloverForPrincipal(input.runId);
    }),

  rollbackRollover: publicProcedure
    .input(z.object({ runId: z.string(), confirmNewYearLabel: z.string() }))
    .mutation(async ({ input }) => {
      return await rollbackRolloverForPrincipal(input);
    }),
});
