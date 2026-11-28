import { z } from "zod";

export const UDISE_PROGRESSION_CODES = [
  "PROMOTED",
  "NOT_PASSED",
  "PROMOTED_WITHOUT_EXAM",
  "DISCONTINUED_BEFORE_EXAM",
  "REPEAT_SAME_CLASS",
] as const;

export type UdiseProgressionCode = (typeof UDISE_PROGRESSION_CODES)[number];

export const reportCardTemplateKeySchema = z.enum([
  "CBSE_9PT_COSCHOLASTIC",
  "ICSE_PERCENTAGE_PROJECT",
  "STATE_MARKS_DIVISION",
  "IGCSE_GRADES_COURSEWORK",
  "IB_CRITERION_DP",
  "PARAKH_HPC",
  "CUSTOM",
]);

export const boardRegistrationTypeSchema = z.enum([
  "CLASS_9_11_REG",
  "CLASS_10_LOC",
  "CLASS_12_LOC",
  "CLASS_X_SECOND_BOARD",
  "CLASS_XII_SUPPLEMENTARY",
  "CHECKPOINT",
  "DP",
]);

export const upsertReportCardTemplateSchema = z.object({
  board: z.enum(["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"]),
  classCategory: z.string().trim().min(2).max(50),
  templateKey: reportCardTemplateKeySchema,
  layoutJson: z.record(z.unknown()).default({}),
  isDefault: z.boolean().default(true),
});

export const confirmBoardRegistrationSchema = z.object({
  registrationId: z.string().uuid(),
  boardRollNumber: z.string().trim().min(3).max(40),
  overrideReason: z.string().trim().max(300).optional(),
});
