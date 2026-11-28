import { z } from "zod";

export const schoolBoardSchema = z.enum([
  "CBSE",
  "ICSE",
  "STATE_BOARD",
  "IGCSE",
  "IB",
]);

export const udise11OptionalSchema = z
  .string()
  .trim()
  .optional()
  .nullable()
  .refine((val) => !val || /^\d{11}$/.test(val), {
    message: "UDISE code must be exactly 11 digits.",
  });

export const boardProfileInputSchema = z.object({
  board: schoolBoardSchema,
  udiseCode: udise11OptionalSchema,
  affiliationNumber: z.string().trim().max(80).optional().nullable(),
  boardSchoolCode: z.string().trim().max(80).optional().nullable(),
  examCenterCode: z.string().trim().max(80).optional().nullable(),
  indexNumber: z.string().trim().max(80).optional().nullable(),
  statePortalCode: z.string().trim().max(80).optional().nullable(),
  cwsnPortalEnabled: z.boolean().default(false),
  settings: z.record(z.unknown()).default({}),
});

export type BoardProfileInput = z.infer<typeof boardProfileInputSchema>;

export const classBoardInputSchema = z.object({
  classId: z.string().uuid(),
  board: schoolBoardSchema,
});

export const boardSwitchInputSchema = z.object({
  targetAcademicYearId: z.string().uuid(),
  targetBoard: schoolBoardSchema,
});
