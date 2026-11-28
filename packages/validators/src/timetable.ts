import { z } from "zod";

export const TIMETABLE_WEEKDAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
] as const;

export type TimetableWeekday = (typeof TIMETABLE_WEEKDAYS)[number];

export const timetableConstraintsSchema = z.object({
  maxPeriodsPerTeacherDay: z.coerce.number().int().min(1).max(12).default(6),
  maxPeriodsPerTeacherWeek: z.coerce.number().int().min(1).max(60).default(30),
  maxConsecutiveSameSubject: z.coerce.number().int().min(1).max(4).default(2),
  labRequiresLabRoom: z.boolean().default(true),
  matchLabCategory: z.boolean().default(true),
  avoidTeacherGaps: z.boolean().default(true),
  avoidFirstLastForHeavySubjects: z.boolean().default(false),
});

export type TimetableConstraintsInput = z.infer<typeof timetableConstraintsSchema>;

export const DEFAULT_TIMETABLE_CONSTRAINTS: TimetableConstraintsInput = {
  maxPeriodsPerTeacherDay: 6,
  maxPeriodsPerTeacherWeek: 30,
  maxConsecutiveSameSubject: 2,
  labRequiresLabRoom: true,
  matchLabCategory: true,
  avoidTeacherGaps: true,
  avoidFirstLastForHeavySubjects: false,
};

export const saveTimetableConfigSchema = z.object({
  configId: z.string().uuid().optional(),
  academicYearId: z.string().uuid(),
  effectiveFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  weekdays: z
    .array(z.enum(TIMETABLE_WEEKDAYS))
    .min(1, "Select at least one instructional weekday")
    .default(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"]),
  constraints: timetableConstraintsSchema.default(DEFAULT_TIMETABLE_CONSTRAINTS),
});

export type SaveTimetableConfigInput = z.infer<typeof saveTimetableConfigSchema>;

export const startGenerationSchema = z.object({
  configId: z.string().uuid(),
});

export const getRunStatusSchema = z.object({
  runId: z.string().uuid(),
});

export const getDraftGridSchema = z.object({
  runId: z.string().uuid(),
  sectionId: z.string().uuid().optional(),
});

export const publishTimetableRunSchema = z.object({
  runId: z.string().uuid(),
  sectionIds: z.array(z.string().uuid()).optional(),
});

export const getFreeTeachersSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  periodNumber: z.coerce.number().int().min(1).max(20),
});

export const getMyTimetableSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
    .optional(),
});
