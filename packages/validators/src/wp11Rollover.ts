import { z } from "zod";
import { UDISE_PROGRESSION_CODES } from "./boardRegistration";

export const ROLLOVER_RUN_STATUSES = [
  "NOT_STARTED",
  "READY_CHECK",
  "DRAFT_CONFIGURED",
  "DRY_RUN_DONE",
  "APPROVED",
  "EXECUTING",
  "STEP_FAILED",
  "COMPLETED",
  "ROLLED_BACK",
  "CANCELLED",
] as const;

export const UDISE_PROGRESSION_STATUSES = [
  "PROMOTED_BY_EXAM",
  "NOT_PROMOTED_REPEATER",
  "PROMOTED_WITHOUT_EXAM",
  "NOT_PROMOTED_ABSENCE",
  "NOT_PROMOTED_COMPARTMENT",
  "PROMOTED_PROVISIONALLY_COMPARTMENT",
  "DISCONTINUED_BEFORE_EXAM",
  "REPEATER_BY_CHOICE",
  "LEFT_WITH_TC",
] as const;

export type UdiseProgressionStatus =
  (typeof UDISE_PROGRESSION_STATUSES)[number];

export const rolloverConfigSchema = z.object({
  toYearLabel: z
    .string()
    .regex(/^\d{4}-\d{2}$/, "Academic year label must match YYYY-YY (e.g. 2027-28)"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  feeUpliftPercent: z.number().min(0).max(100).default(0),
  successiveSchoolUdiseCode: z
    .string()
    .regex(/^\d{11}$/)
    .nullable()
    .optional(),
});

export const overrideRolloverDecisionSchema = z.object({
  runId: z.string().uuid(),
  studentId: z.string().uuid(),
  udiseProgressionCode: z.enum(UDISE_PROGRESSION_CODES),
  udiseProgressionStatus: z.enum(UDISE_PROGRESSION_STATUSES),
  targetClassId: z.string().uuid().nullable().optional(),
  targetSectionId: z.string().uuid().nullable().optional(),
  targetStreamId: z.string().uuid().nullable().optional(),
  attendanceDaysInSession: z.number().int().min(0).max(300).nullable().optional(),
  finalMarksPercentage: z.number().min(0).max(100).nullable().optional(),
  isGraduating: z.boolean().default(false),
  overrideReason: z
    .string()
    .trim()
    .min(5, "Audit reason of at least 5 characters is required."),
});

export const rollbackRolloverSchema = z.object({
  runId: z.string().uuid(),
  confirmNewYearLabel: z.string().min(1),
});
