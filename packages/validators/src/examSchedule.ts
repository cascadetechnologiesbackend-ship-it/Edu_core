import { z } from "zod";

export const EXAM_SERIES_TYPES = [
  "REGULAR_MAIN",
  "CLASS_X_SECOND_BOARD",
  "SUPPLEMENTARY_COMPARTMENT",
  "UNIT_TEST",
] as const;
export type ExamSeriesTypeValue = (typeof EXAM_SERIES_TYPES)[number];

export const EXAM_APPROVAL_STATUSES = [
  "DRAFT",
  "SUBMITTED_FOR_APPROVAL",
  "APPROVED",
  "PUBLISHED",
  "REJECTED",
] as const;
export type ExamApprovalStatusValue = (typeof EXAM_APPROVAL_STATUSES)[number];

export const EXAM_PROPOSAL_STATUSES = [
  "PROPOSED",
  "ACCEPTED",
  "REJECTED",
] as const;
export type ExamProposalStatusValue = (typeof EXAM_PROPOSAL_STATUSES)[number];

export const boardScheduleConstraintsSchema = z
  .object({
    noClashDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
    practicalWindow: z
      .object({
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        requirePracticalBeforeTheory: z.boolean().default(true),
      })
      .optional(),
  })
  .optional();

export const generateExamScheduleSchema = z.object({
  examId: z.string().uuid(),
  classIds: z.array(z.string().uuid()).optional(),
  minGapDays: z.coerce.number().int().min(0).max(14).default(1),
  defaultStartTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/, "Use HH:MM format")
    .default("09:00"),
  defaultDurationMinutes: z.coerce.number().int().min(30).max(360).default(180),
  requiredInvigilatorsPerRoom: z.coerce.number().int().min(1).max(4).default(1),
  cwsnTurnaroundBufferMinutes: z.coerce.number().int().min(0).max(60).default(15),
  boardConstraints: boardScheduleConstraintsSchema,
});
export type GenerateExamScheduleInput = z.infer<typeof generateExamScheduleSchema>;

export const decideProposalSchema = z.object({
  proposalId: z.string().uuid(),
  decision: z.enum(["ACCEPTED", "REJECTED"]),
});

export const submitExamForApprovalSchema = z.object({
  examId: z.string().uuid(),
  lockOnPublish: z.boolean().default(false),
});

export const principalExamDecisionSchema = z.discriminatedUnion("action", [
  z.object({
    examId: z.string().uuid(),
    action: z.literal("APPROVE_NOW"),
    lockOnPublish: z.boolean().optional(),
  }),
  z.object({
    examId: z.string().uuid(),
    action: z.literal("SCHEDULE"),
    scheduledApprovalAt: z.string().datetime({ offset: true }),
    lockOnPublish: z.boolean().optional(),
  }),
  z.object({
    examId: z.string().uuid(),
    action: z.literal("REJECT"),
    rejectionReason: z
      .string()
      .trim()
      .min(5, "Rejection reason (min 5 characters) is required")
      .max(500),
  }),
]);
export type PrincipalExamDecisionInput = z.infer<typeof principalExamDecisionSchema>;
