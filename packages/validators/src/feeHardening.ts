import { z } from "zod";

export const lateFeePolicySchema = z.object({
  graceDays: z.coerce.number().int().min(0).max(90).default(7),
  mode: z.enum(["FLAT", "PERCENT"]).default("FLAT"),
  value: z.coerce.number().min(0).max(100000).default(0),
  cap: z.coerce.number().min(0).max(100000).default(500),
  appliesToHeadIds: z.array(z.string().uuid()).default([]),
});
export type LateFeePolicyInput = z.infer<typeof lateFeePolicySchema>;

export const DEFAULT_LATE_FEE_POLICY: LateFeePolicyInput = {
  graceDays: 7,
  mode: "FLAT",
  value: 0,
  cap: 500,
  appliesToHeadIds: [],
};

export const createInstallmentPlanSchema = z.object({
  studentId: z.string().uuid(),
  invoiceId: z.string().uuid(),
  totalInstallments: z.coerce.number().int().min(2).max(12),
  dueDates: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"))
    .min(2)
    .max(12),
});
export type CreateInstallmentPlanInput = z.infer<
  typeof createInstallmentPlanSchema
>;

export const decideInstallmentPlanSchema = z.object({
  planId: z.string().uuid(),
  decision: z.enum(["APPROVE", "REJECT"]),
});

export const createConcessionRequestSchema = z
  .object({
    studentId: z.string().uuid(),
    academicYearId: z.string().uuid(),
    concessionCategory: z
      .enum(["GENERAL", "RTE_STATUTORY", "SIBLING", "STAFF_WARD", "SCHOLARSHIP"])
      .default("GENERAL"),
    concessionType: z.enum([
      "STAFF_WARD",
      "SIBLING",
      "RTE_FREE",
      "MERIT_SCHOLARSHIP",
      "CUSTOM",
      "MANAGEMENT_QUOTA",
    ]),
    concessionName: z.string().trim().min(2).max(120),
    appliesTo: z.string().trim().min(1).default("ALL"),
    discountPercentage: z.coerce.number().min(0).max(100).nullable().optional(),
    discountAmount: z.coerce.number().min(0).max(1000000).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      (data.discountPercentage === null || data.discountPercentage === undefined) &&
      (data.discountAmount === null || data.discountAmount === undefined)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either discountPercentage or discountAmount",
      });
    }
  });
export type CreateConcessionRequestInput = z.infer<
  typeof createConcessionRequestSchema
>;

export const decideConcessionSchema = z.object({
  concessionId: z.string().uuid(),
  decision: z.enum(["APPROVED", "REJECTED"]),
  decisionNotes: z.string().trim().max(500).optional(),
});

export const classTransferFeeSchema = z.object({
  studentId: z.string().uuid(),
  newClassId: z.string().uuid(),
  newSectionId: z.string().uuid().optional(),
  streamId: z.string().uuid().nullable().optional(),
  reason: z.string().trim().max(300).optional(),
});
