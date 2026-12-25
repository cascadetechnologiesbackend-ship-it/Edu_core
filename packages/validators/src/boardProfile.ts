import { z } from "zod";
import { strongPasswordSchema } from "./passwordPolicy";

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

export const onboardingClassItemSchema = z.object({
  gradeLevel: z.string(),
  displayName: z.string(),
  sections: z.array(z.string()),
  subjectCodes: z.array(z.string()).optional(),
});

export const onboardingSubjectItemSchema = z.object({
  name: z.string(),
  code: z.string(),
  subjectType: z.enum([
    "THEORY",
    "PRACTICAL",
    "CO_SCHOLASTIC",
    "LANGUAGE",
    "ACTIVITY",
  ]),
  applicableClassGroups: z.array(z.string()).optional(),
});

export const onboardingFeeHeadItemSchema = z.object({
  name: z.string(),
  code: z.string(),
  category: z.enum(["RECURRING", "ONE_TIME", "OPTIONAL"]),
  headType: z.enum([
    "TUITION",
    "ADMISSION",
    "TRANSPORT",
    "HOSTEL",
    "LAB",
    "LIBRARY",
    "EXAM",
    "EXAMINATION",
    "MISCELLANEOUS",
  ]),
  isRefundable: z.boolean().optional(),
});

export const comprehensiveOnboardSchema = z.object({
  academicYearLabel: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  schoolName: z.string(),
  board: schoolBoardSchema,
  stateCode: z.string().trim().max(10).optional(),
  selectedStreams: z.array(z.string().trim().max(32)).optional(),
  attendanceModesByWing: z
    .record(
      z.enum(["NURSERY_UKG", "CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"]),
      z.enum(["ONCE_DAILY", "EVERY_PERIOD"]),
    )
    .optional(),
  udiseCode: z.string(),
  address: z.string(),
  city: z.string(),
  state: z.string(),
  pincode: z.string(),
  phone: z.string(),
  email: z.string(),
  principalName: z.string().optional(),
  currencySymbol: z.string().optional(),
  classesSetup: z.array(onboardingClassItemSchema),
  subjectsSetup: z.array(onboardingSubjectItemSchema),
  feeHeadsSetup: z.array(onboardingFeeHeadItemSchema),
  gradingScale: z.enum(["CBSE_9_POINT", "PERCENTAGE", "GPA"]).optional(),
  loadExamDefaults: z.boolean().optional(),
  adminName: z.string(),
  adminEmail: z.string(),
  adminPassword: strongPasswordSchema,
});

export type ComprehensiveOnboardInput = z.infer<
  typeof comprehensiveOnboardSchema
>;
