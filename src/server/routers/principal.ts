import { z } from "zod";
import { createTRPCRouter, principalProcedure } from "../trpc";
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
  getDashboardMetrics: principalProcedure.query(async () => {
    return await getPrincipalDashboardMetricsForActor();
  }),

  approvePendingMarks: principalProcedure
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

  returnPendingMarks: principalProcedure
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

  decideStaffLeave: principalProcedure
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

  decideStudentLeave: principalProcedure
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

  listExamApprovals: principalProcedure.query(async () => {
    return await listExamApprovalsForPrincipal();
  }),

  decideExamApproval: principalProcedure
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

  listRolloverRuns: principalProcedure.query(async () => {
    return await listRolloverRunsForPrincipal();
  }),

  approveAndCommitRollover: principalProcedure
    .input(z.object({ runId: z.string() }))
    .mutation(async ({ input }) => {
      return await approveAndCommitRolloverForPrincipal(input.runId);
    }),

  rollbackRollover: principalProcedure
    .input(z.object({ runId: z.string(), confirmNewYearLabel: z.string() }))
    .mutation(async ({ input }) => {
      return await rollbackRolloverForPrincipal(input);
    }),
});
