import { z } from "zod";
import { apaarIdSchema, penNumberSchema } from "./studentIdentity";
import { strongPasswordSchema } from "./passwordPolicy";

// ─── Common primitives ────────────────────────────────────────────────────────

export const uuidSchema = z.string().uuid();

export const paginationSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  cursor: z.string().optional(),
});

export const dateSchema = z.string().date(); // YYYY-MM-DD
export const dateTimeSchema = z.string().datetime({ offset: true });

export const indianMobileSchema = z
  .string()
  .regex(
    /^[6-9]\d{9}$/,
    "Invalid Indian mobile number (must be 10 digits starting with 6-9)",
  );

export const aadhaarLast4Schema = z
  .string()
  .regex(/^\d{4}$/, "Must be exactly 4 digits");

export const panSchema = z
  .string()
  .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "Invalid PAN format");

export const pincodeSchema = z
  .string()
  .regex(/^\d{6}$/, "Invalid Indian pincode");

// ─── Response envelope ────────────────────────────────────────────────────────

export const apiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

export function apiResponseSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.discriminatedUnion("success", [
    z.object({
      success: z.literal(true),
      data: dataSchema,
      meta: z
        .object({
          page: z.number().optional(),
          pageSize: z.number().optional(),
          total: z.number().optional(),
          cursor: z.string().nullable().optional(),
        })
        .optional(),
    }),
    z.object({
      success: z.literal(false),
      error: apiErrorSchema,
    }),
  ]);
}

// ─── Auth / Users ─────────────────────────────────────────────────────────────

export const ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
  "HR_MANAGER",
  "TEACHER",
  "ACCOUNTANT",
  "LIBRARIAN",
  "TRANSPORT_MANAGER",
  "PARENT",
  "STUDENT",
  "DRIVER",
] as const;

export type Role = (typeof ROLES)[number];

export const roleSchema = z.enum(ROLES);

export const loginSchema = z.object({
  email: z.string().email(),
  // Keep login non-restrictive so legacy passwords and first-time temp passwords can authenticate
  password: z.string().min(1, "Password is required"),
});

export const otpLoginSchema = z.object({
  mobile: indianMobileSchema,
  otp: z.string().length(6),
});

export const totpVerifySchema = z.object({
  token: z.string().length(6),
});

// ─── School ───────────────────────────────────────────────────────────────────

export const BOARDS = ["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"] as const;
export type Board = (typeof BOARDS)[number];

export const LAB_CATEGORIES = [
  "NONE",
  "PHYSICS",
  "CHEMISTRY",
  "BIOLOGY",
  "COMPUTER",
  "COMPOSITE",
  "VOCATIONAL",
  "LANGUAGE",
] as const;
export type LabCategoryValue = (typeof LAB_CATEGORIES)[number];

export const SCHOOL_UDISE_CODE_REGEX = /^\d{11}$/;
export const schoolUdiseCodeSchema = z
  .string()
  .trim()
  .regex(
    SCHOOL_UDISE_CODE_REGEX,
    "UDISE code must be exactly 11 numeric digits",
  );

const optionalSchoolUdiseCodeSchema = z
  .union([schoolUdiseCodeSchema, z.literal("")])
  .transform((val) => (val === "" ? null : val))
  .nullable()
  .optional();

export const createSchoolSchema = z.object({
  name: z.string().min(3).max(200),
  board: z.enum(BOARDS),
  udiseCode: optionalSchoolUdiseCodeSchema,
  address: z.string().min(10).max(500),
  city: z.string().min(2).max(100),
  state: z.string().min(2).max(100),
  pincode: pincodeSchema,
  phone: indianMobileSchema,
  email: z.string().email(),
  principalName: z.string().min(2).max(200),
  establishedYear: z.number().int().min(1800).max(new Date().getFullYear()),
});

export const updateSchoolSchema = createSchoolSchema.partial();

export const schoolProfileUpdateSchema = z.object({
  name: z.string().min(3).max(200).optional(),
  board: z.enum(BOARDS).optional(),
  udiseCode: optionalSchoolUdiseCodeSchema,
  address: z.string().min(10).max(500).optional(),
  city: z.string().min(2).max(100).optional(),
  state: z.string().min(2).max(100).optional(),
  pincode: pincodeSchema.optional(),
  phone: indianMobileSchema.optional(),
  email: z.string().email().optional(),
  principalName: z.string().min(2).max(200).optional(),
  establishedYear: z.number().int().min(1800).max(new Date().getFullYear()).optional(),
  website: z.string().url().or(z.literal("")).nullable().optional(),
  motto: z.string().max(250).nullable().optional(),
  about: z.string().max(2000).nullable().optional(),
  socialHandles: z.record(z.string()).nullable().optional(),
  themeColors: z
    .object({
      light: z.string().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "Invalid hex color").optional(),
      dark: z.string().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "Invalid hex color").optional(),
    })
    .nullable()
    .optional(),
});
export type SchoolProfileUpdateInput = z.infer<typeof schoolProfileUpdateSchema>;

export const createSchoolWithAdminSchema = createSchoolSchema.extend({
  adminFirstName: z.string().min(1).max(100),
  adminLastName: z.string().min(1).max(100),
  adminEmail: z.string().email(),
  adminPassword: strongPasswordSchema,
  adminMobile: indianMobileSchema.optional(),
  adminGender: z.enum(["MALE", "FEMALE", "OTHER"]).default("OTHER"),
});

export const createStaffInputSchema = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]),
  dateOfBirth: z.string().optional(),
  email: z.string().email(),
  mobile: indianMobileSchema,
  employeeCode: z.string().min(1).max(50),
  departmentId: uuidSchema,
  designationId: uuidSchema,
  contractType: z.enum(["PERMANENT", "CONTRACT", "PROBATION", "VISITING"]),
  joiningDate: z.string(),
  address: z.string().optional(),
  emergencyContact: indianMobileSchema.optional(),
  aadhaarLast4: aadhaarLast4Schema.optional(),
  pan: panSchema.optional(),
  qualification: z.string().optional(),
  experience: z.string().optional(),
});

export const createDriverInputSchema = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  mobile: indianMobileSchema,
  licenceNumber: z.string().min(5).max(30),
  vehicleId: uuidSchema.optional(),
});

export const BLOOD_GROUP_LABELS = [
  "A+",
  "A-",
  "B+",
  "B-",
  "AB+",
  "AB-",
  "O+",
  "O-",
] as const;

export const bloodGroupInputSchema = z.enum([
  "A_POSITIVE",
  "A_NEGATIVE",
  "B_POSITIVE",
  "B_NEGATIVE",
  "AB_POSITIVE",
  "AB_NEGATIVE",
  "O_POSITIVE",
  "O_NEGATIVE",
  "A+",
  "A-",
  "B+",
  "B-",
  "AB+",
  "AB-",
  "O+",
  "O-",
]);

export function normalizeBloodGroupToEnum(
  value: string | null | undefined,
):
  | "A_POSITIVE"
  | "A_NEGATIVE"
  | "B_POSITIVE"
  | "B_NEGATIVE"
  | "AB_POSITIVE"
  | "AB_NEGATIVE"
  | "O_POSITIVE"
  | "O_NEGATIVE"
  | null {
  if (!value) return null;
  const map: Record<string, any> = {
    "A+": "A_POSITIVE",
    "A-": "A_NEGATIVE",
    "B+": "B_POSITIVE",
    "B-": "B_NEGATIVE",
    "AB+": "AB_POSITIVE",
    "AB-": "AB_NEGATIVE",
    "O+": "O_POSITIVE",
    "O-": "O_NEGATIVE",
    A_POSITIVE: "A_POSITIVE",
    A_NEGATIVE: "A_NEGATIVE",
    B_POSITIVE: "B_POSITIVE",
    B_NEGATIVE: "B_NEGATIVE",
    AB_POSITIVE: "AB_POSITIVE",
    AB_NEGATIVE: "AB_NEGATIVE",
    O_POSITIVE: "O_POSITIVE",
    O_NEGATIVE: "O_NEGATIVE",
  };
  return map[value] ?? null;
}

export const selfProfileUpdateSchema = z.object({
  firstName: z.string().min(1).max(100).optional(),
  middleName: z.string().max(100).nullable().optional(),
  lastName: z.string().min(1).max(100).optional(),
  preferredLanguage: z.enum(["en", "hi"]).optional(),
  themePreference: z.enum(["light", "dark", "system"]).optional(),
  mobile: indianMobileSchema.optional(),
  email: z.string().email().optional(),
  address: z.string().max(500).nullable().optional(),
  emergencyContact: indianMobileSchema.nullable().optional(),
  bloodGroup: bloodGroupInputSchema.nullable().optional(),
  occupation: z.string().max(120).nullable().optional(),
  hasGivenDpdpConsent: z.boolean().optional(),
});
export type SelfProfileUpdateInput = z.infer<typeof selfProfileUpdateSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: strongPasswordSchema,
    confirmPassword: z.string().min(1, "Please confirm your new password"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const updateNotificationPreferencesSchema = z.object({
  tierOptOuts: z.array(z.string().max(64)).max(32).optional(),
  quietHoursStart: z
    .string()
    .regex(/^\d{2}:\d{2}$/, "Use HH:MM format")
    .nullable()
    .optional(),
  quietHoursEnd: z
    .string()
    .regex(/^\d{2}:\d{2}$/, "Use HH:MM format")
    .nullable()
    .optional(),
});
export type UpdateNotificationPreferencesInput = z.infer<
  typeof updateNotificationPreferencesSchema
>;

export function getRoleProfileHref(role?: string | null): string {
  switch (role) {
    case "SUPER_ADMIN":
      return "/super-admin/profile";
    case "TEACHER":
      return "/teacher/profile";
    case "PARENT":
      return "/parent/profile?view=guardian";
    case "STUDENT":
      return "/student/profile";
    case "DRIVER":
      return "/driver/profile";
    default:
      return "/profile";
  }
}

// ─── Academic Year ────────────────────────────────────────────────────────────

export const createAcademicYearSchema = z.object({
  schoolId: uuidSchema,
  label: z.string().regex(/^\d{4}-\d{2}$/, 'Format: YYYY-YY e.g. "2025-26"'),
  startDate: dateSchema,
  endDate: dateSchema,
  isActive: z.boolean().default(false),
});

// ─── Admissions ───────────────────────────────────────────────────────────────

export const GRADE_LEVELS = [
  "NURSERY",
  "LKG",
  "UKG",
  "CLASS_1",
  "CLASS_2",
  "CLASS_3",
  "CLASS_4",
  "CLASS_5",
  "CLASS_6",
  "CLASS_7",
  "CLASS_8",
  "CLASS_9",
  "CLASS_10",
  "CLASS_11",
  "CLASS_12",
] as const;

export type GradeLevel = (typeof GRADE_LEVELS)[number];

export const gradeLevelSchema = z.enum(GRADE_LEVELS);

export const GENDERS = ["MALE", "FEMALE", "OTHER"] as const;
export type Gender = (typeof GENDERS)[number];

export const CATEGORIES = ["GENERAL", "SC", "ST", "OBC", "EWS"] as const;
export type Category = (typeof CATEGORIES)[number];

export const STREAMS = [
  "SCIENCE",
  "COMMERCE",
  "ARTS",
  "HUMANITIES",
  "VOCATIONAL",
] as const;
export type Stream = (typeof STREAMS)[number];
export const streamSchema = z.enum(STREAMS);

export const BLOOD_GROUPS = [
  "A_POSITIVE",
  "A_NEGATIVE",
  "B_POSITIVE",
  "B_NEGATIVE",
  "AB_POSITIVE",
  "AB_NEGATIVE",
  "O_POSITIVE",
  "O_NEGATIVE",
] as const;

export const updateStudentProfileSchema = z.object({
  studentId: uuidSchema,
  firstName: z.string().trim().min(1, "First name is required").max(100),
  middleName: z.string().trim().max(100).optional().nullable(),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  dateOfBirth: dateSchema,
  gender: z.enum(GENDERS),
  category: z.enum(CATEGORIES),
  bloodGroup: z.enum(BLOOD_GROUPS).optional().nullable(),
  state: z.string().trim().max(100).optional().nullable(),
  district: z.string().trim().max(100).optional().nullable(),
  pincode: z
    .union([pincodeSchema, z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional()
    .nullable(),
  aadhaarLast4: z
    .union([aadhaarLast4Schema, z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional()
    .nullable(),
  penNumber: z
    .union([penNumberSchema, z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional()
    .nullable(),
  stateStudentCode: z.string().trim().max(40).optional().nullable(),
  apaarId: z
    .union([apaarIdSchema, z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional()
    .nullable(),
  guardianName: z.string().trim().max(160).optional().nullable(),
  guardianMobile: z
    .union([indianMobileSchema, z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional()
    .nullable(),
  guardianEmail: z
    .union([z.string().trim().email("Invalid guardian email"), z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional()
    .nullable(),
  editReason: z.string().trim().max(300).optional().nullable(),
});
export type UpdateStudentProfileInput = z.infer<
  typeof updateStudentProfileSchema
>;

export const createAdmissionApplicationSchema = z.object({
  schoolId: uuidSchema.optional(),
  academicYearId: uuidSchema,
  applicantName: z.string().min(2).max(200),
  dateOfBirth: dateSchema,
  gender: z.enum(GENDERS),
  bloodGroup: z.enum(BLOOD_GROUPS).optional(),
  category: z.enum(CATEGORIES),
  gradeAppliedFor: gradeLevelSchema,
  previousSchool: z.string().max(200).optional(),
  fatherName: z.string().min(2).max(200),
  motherName: z.string().min(2).max(200),
  guardianName: z.string().max(200).optional(),
  primaryContactMobile: indianMobileSchema,
  primaryContactEmail: z.string().email(),
  address: z.string().min(10).max(500),
  pincode: pincodeSchema,
  state: z.string().max(100).optional(),
  district: z.string().max(100).optional(),
  religion: z.string().max(100).optional(),
  motherTongue: z.string().max(100).optional(),
  subCaste: z.string().max(100).optional(),
  isRteApplicant: z.boolean().default(false),
  optInTransport: z.boolean().default(false),
  optInHostel: z.boolean().default(false),
  hasSiblingInSchool: z.boolean().default(false),
  siblingStudentId: uuidSchema.optional(),
  isTransferStudent: z.boolean().optional().default(false),
  preferredClassId: uuidSchema.optional(),
  preferredSectionId: uuidSchema.optional(),
  entranceScore: z.coerce.number().min(0).max(1000).optional(),
  interviewScore: z.coerce.number().min(0).max(1000).optional(),
  knownPenNumber: penNumberSchema.optional(),
  knownApaarId: apaarIdSchema.optional(),
  initialApaarConsentChoice: z
    .enum(["UNDECIDED", "OPTION_A_CONSENT", "OPTION_B_REFUSED"])
    .default("UNDECIDED"),
  udiseSocialCategory: z.string().trim().max(40).optional(),
  isCwsn: z.boolean().default(false),
  cwsnImpairmentCode: z.string().trim().max(32).optional(),
});

export const INITIAL_APAAR_CONSENT_CHOICES = [
  "UNDECIDED",
  "OPTION_A_CONSENT",
  "OPTION_B_REFUSED",
] as const;
export type InitialApaarConsentChoiceValue =
  (typeof INITIAL_APAAR_CONSENT_CHOICES)[number];

export const CWSN_IMPAIRMENT_CODES = [
  "BLINDNESS",
  "LOW_VISION",
  "HEARING_IMPAIRMENT",
  "SPEECH_LANGUAGE",
  "LOCOMOTOR",
  "INTELLECTUAL",
  "SPECIFIC_LEARNING",
  "AUTISM_SPECTRUM",
  "MULTIPLE_DISABILITIES",
  "OTHER",
] as const;

export const checkApplicantPenDuplicateSchema = z.object({
  penNumber: penNumberSchema.optional(),
  applicantName: z.string().trim().min(1).max(200),
  dateOfBirth: dateSchema,
});

export const PREVIOUS_TC_VERIFICATION_METHODS = [
  "UNVERIFIED",
  "SCHOOL_WEBSITE_PORTAL",
  "QR_VERIFIED",
  "BOARD_COUNTERSIGNED",
  "MANUAL_OVERRIDE",
] as const;
export type PreviousTcVerificationMethodValue =
  (typeof PREVIOUS_TC_VERIFICATION_METHODS)[number];

export const SDMS_DROPBOX_STATUSES = [
  "NOT_REQUIRED",
  "PENDING_PREVIOUS_SCHOOL_RELEASE",
  "READY_TO_IMPORT",
  "IMPORTED",
  "BLOCK_MIS_ESCALATED",
] as const;
export type SdmsDropboxStatusValue = (typeof SDMS_DROPBOX_STATUSES)[number];

export const PRORATION_MODES = [
  "NONE",
  "MONTHLY",
  "TERMWISE",
  "FULL_YEAR",
] as const;
export type ProrationModeValue = (typeof PRORATION_MODES)[number];

export function getPreviousGradeLevel(
  grade: GradeLevel,
): GradeLevel | null {
  const idx = GRADE_LEVELS.indexOf(grade);
  if (idx <= 0) return null;
  return GRADE_LEVELS[idx - 1] ?? null;
}

const optionalPortalUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const u = new URL(val);
        return u.protocol === "https:" || u.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "Portal URL must be a valid http(s):// link" },
  );

export const createMidYearApplicationSchema = createAdmissionApplicationSchema
  .extend({
    isMidYear: z.literal(true).default(true),
    joiningDate: dateSchema,
    lastClassCompleted: gradeLevelSchema.nullable().optional(),
    previousSchoolName: z.string().trim().min(2).max(200),
    previousSchoolUdiseCode: schoolUdiseCodeSchema.nullable().optional(),
    previousSchoolTcNumber: z.string().trim().min(1).max(100),
    previousSchoolBoard: z.string().trim().min(1).max(60).optional(),
    previousTcPortalUrl: optionalPortalUrlSchema.optional(),
    previousTcVerificationMethod: z
      .enum(PREVIOUS_TC_VERIFICATION_METHODS)
      .default("UNVERIFIED"),
    previousSchoolWorkingDays: z.coerce.number().int().min(0).max(366).default(0),
    previousSchoolDaysPresent: z.coerce.number().int().min(0).max(366).default(0),
    previousMarksPercentage: z.coerce.number().min(0).max(100).nullable().optional(),
    pendingDuesAtPreviousSchool: z.coerce
      .number()
      .min(0)
      .max(99999999)
      .nullable()
      .optional(),
    sdmsDropboxStatus: z
      .enum(SDMS_DROPBOX_STATUSES)
      .default("PENDING_PREVIOUS_SCHOOL_RELEASE"),
    consentPreferences: z.record(z.unknown()).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.previousSchoolDaysPresent > data.previousSchoolWorkingDays) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["previousSchoolDaysPresent"],
        message: "Previous days present cannot exceed working days on TC",
      });
    }
  });

export type CreateMidYearApplicationInput = z.infer<
  typeof createMidYearApplicationSchema
>;

export const verifyTransferCertificateSchema = z
  .object({
    applicationId: uuidSchema,
    action: z.enum(["VERIFY", "REQUEST_CORRECTION", "UPDATE_DROPBOX"]),
    previousTcVerificationMethod: z
      .enum(PREVIOUS_TC_VERIFICATION_METHODS)
      .optional(),
    previousTcPortalUrl: optionalPortalUrlSchema.nullable().optional(),
    sdmsDropboxStatus: z.enum(SDMS_DROPBOX_STATUSES).optional(),
    reason: z.string().trim().max(500).optional(),
    allowPrincipalOverride: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === "REQUEST_CORRECTION" && !(data.reason && data.reason.trim().length >= 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "Audit reason (at least 5 characters) is required when requesting TC correction/reversal",
      });
    }
  });

export type VerifyTransferCertificateInput = z.infer<
  typeof verifyTransferCertificateSchema
>;

export const addToWaitlistSchema = z.object({
  applicationId: uuidSchema,
});

export const waitlistEntryActionSchema = z.object({
  waitlistId: uuidSchema,
});

export const confirmParentNotificationSchema = z.object({
  applicationId: uuidSchema,
  forceResend: z.boolean().optional().default(false),
});

// ─── Students ─────────────────────────────────────────────────────────────────

export const createStudentSchema = z.object({
  schoolId: uuidSchema,
  academicYearId: uuidSchema,
  admissionApplicationId: uuidSchema.optional(),
  firstName: z.string().min(1).max(100),
  middleName: z.string().max(100).optional(),
  lastName: z.string().min(1).max(100),
  dateOfBirth: dateSchema,
  gender: z.enum(GENDERS),
  bloodGroup: z.enum(BLOOD_GROUPS).optional(),
  category: z.enum(CATEGORIES),
  motherTongue: z.string().max(50).optional(),
  religion: z.string().max(50).optional(),
  nationality: z.string().max(50).default("Indian"),
  aadhaarLast4: aadhaarLast4Schema.optional(),
  penNumber: penNumberSchema.optional(),
  apaarId: z.string().max(50).optional(),
  classId: uuidSchema,
  sectionId: uuidSchema,
  rollNumber: z.string().max(20).optional(),
  admissionNumber: z.string().max(50),
  admissionDate: dateSchema,
  previousSchool: z.string().max(200).optional(),
  rteApplicant: z.boolean().default(false),
  optInTransport: z.boolean().default(false),
  optInHostel: z.boolean().default(false),
});

// ─── DPDP / Consent ───────────────────────────────────────────────────────────

export const CONSENT_PURPOSE_IDS = [
  "admission_data",
  "academic_records",
  "attendance",
  "health_records",
  "photos_videos",
  "transport",
  "communication",
  "biometric",
  "third_party_apps",
  "cctv",
  "published_results",
  "alumni_data",
  "apaar_identity",
] as const;

export type ConsentPurposeId = (typeof CONSENT_PURPOSE_IDS)[number];

export const consentPurposeIdSchema = z.enum(CONSENT_PURPOSE_IDS);

export const recordConsentSchema = z.object({
  studentId: uuidSchema,
  parentUserId: uuidSchema,
  purposeIds: z.array(consentPurposeIdSchema).min(1),
  privacyNoticeVersion: z.string(),
  method: z.enum(["web_form", "app", "physical_scan"]),
  ipAddress: z.string().ip().optional(),
  userAgent: z.string().max(500).optional(),
  otpVerified: z.boolean(),
});

export const withdrawConsentSchema = z.object({
  studentId: uuidSchema,
  parentUserId: uuidSchema,
  purposeIds: z.array(consentPurposeIdSchema).min(1),
  reason: z.string().max(1000).optional(),
});

// ─── Rights Requests (DPDP Sections 11–14) ───────────────────────────────────

export const RIGHTS_REQUEST_TYPES = [
  "ACCESS",
  "CORRECTION",
  "ERASURE",
  "GRIEVANCE",
  "NOMINATION",
] as const;

export const createRightsRequestSchema = z.object({
  schoolId: uuidSchema,
  studentId: uuidSchema,
  requestType: z.enum(RIGHTS_REQUEST_TYPES),
  description: z.string().min(10).max(2000),
  nomineeDetails: z
    .object({
      name: z.string().min(2).max(200),
      email: z.string().email(),
      mobile: indianMobileSchema,
      relationship: z.string().max(100),
    })
    .optional(),
});

// ─── Fee ─────────────────────────────────────────────────────────────────────

export const FEE_TERMS = [
  "MONTHLY",
  "QUARTERLY",
  "HALF_YEARLY",
  "ANNUAL",
  "ONE_TIME",
] as const;

export const FEE_HEAD_TYPES = [
  "TUITION",
  "TRANSPORT",
  "LIBRARY",
  "LAB",
  "SPORTS",
  "HOSTEL",
  "ACTIVITY",
  "ADMISSION",
  "EXAM",
  "MISCELLANEOUS",
] as const;

export type FeeHeadType = (typeof FEE_HEAD_TYPES)[number];
export const feeHeadTypeSchema = z.enum(FEE_HEAD_TYPES);

export const createFeeStructureSchema = z.object({
  schoolId: uuidSchema,
  academicYearId: uuidSchema,
  classId: uuidSchema,
  term: z.enum(FEE_TERMS),
  dueDate: dateSchema,
  feeHeads: z
    .array(
      z.object({
        feeHeadId: uuidSchema,
        amount: z.number().positive(),
        isTaxable: z.boolean().default(false),
        taxPercentage: z.number().min(0).max(28).default(0),
      }),
    )
    .min(1),
});

export const collectFeeSchema = z.object({
  schoolId: uuidSchema,
  studentId: uuidSchema,
  feeInvoiceId: uuidSchema,
  amountPaid: z.number().positive(),
  paymentMethod: z.enum(["CASH", "CHEQUE", "ONLINE", "DD", "NEFT", "RTGS", "UPI"]),
  transactionReference: z.string().max(200).optional(),
  paymentDate: dateSchema,
  remarks: z.string().max(500).optional(),
});

// ─── Attendance ───────────────────────────────────────────────────────────────

export const ATTENDANCE_STATUS = [
  "PRESENT",
  "ABSENT",
  "LATE",
  "HALF_DAY",
  "LEAVE",
  "HOLIDAY",
] as const;

export const markAttendanceSchema = z.object({
  schoolId: uuidSchema,
  sectionId: uuidSchema,
  date: dateSchema,
  periodId: uuidSchema.optional(),
  records: z
    .array(
      z.object({
        studentId: uuidSchema,
        status: z.enum(ATTENDANCE_STATUS),
        remarks: z.string().max(200).optional(),
      }),
    )
    .min(1),
});

// ─── Examinations ─────────────────────────────────────────────────────────────

export const EXAM_TYPES = [
  "UNIT_TEST",
  "HALF_YEARLY",
  "ANNUAL",
  "PRACTICAL",
  "INTERNAL_ASSESSMENT",
  "PRE_BOARD",
  "ACTIVITY",
] as const;

export const markEntrySchema = z.object({
  schoolId: uuidSchema,
  examId: uuidSchema,
  subjectId: uuidSchema,
  entries: z
    .array(
      z.object({
        studentId: uuidSchema,
        marksObtained: z.number().min(0),
        isAbsent: z.boolean().default(false),
        remarks: z.string().max(200).optional(),
      }),
    )
    .min(1),
});

// ─── HR / Staff ────────────────────────────────────────────────────────────────

export const CONTRACT_TYPES = [
  "PERMANENT",
  "PROBATION",
  "CONTRACTUAL",
  "PART_TIME",
  "GUEST_FACULTY",
] as const;

export const LEAVE_TYPES = [
  "CL",
  "EL",
  "ML",
  "SL",
  "LWP",
  "MATERNITY",
  "PATERNITY",
] as const;

export const createStaffSchema = z.object({
  schoolId: uuidSchema,
  employeeCode: z.string().min(2).max(50),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  dateOfBirth: dateSchema,
  gender: z.enum(GENDERS),
  email: z.string().email(),
  mobile: indianMobileSchema,
  departmentId: uuidSchema,
  designationId: uuidSchema,
  contractType: z.enum(CONTRACT_TYPES),
  joiningDate: dateSchema,
  qualification: z.string().max(500),
  aadhaarLast4: aadhaarLast4Schema.optional(),
  // PAN is server-side only, encrypted — not exposed in shared schema
});

export const designationSchema = z.object({
  id: uuidSchema.optional(),
  name: z.string().min(2).max(100),
  departmentId: uuidSchema.optional(),
  mappedRole: roleSchema.nullable().optional(),
  isTeaching: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export const leaveRequestSchema = z.object({
  staffId: uuidSchema,
  leaveType: z.enum(LEAVE_TYPES),
  startDate: dateSchema,
  endDate: dateSchema,
  reason: z.string().min(10).max(1000),
  attachmentKey: z.string().max(500).optional(),
});

// ─── Communication ────────────────────────────────────────────────────────────

export const NOTICE_AUDIENCES = [
  "ALL",
  "PARENTS",
  "TEACHERS",
  "STUDENTS",
  "STAFF",
  "CLASS",
  "SECTION",
] as const;

export const createNoticeSchema = z.object({
  schoolId: uuidSchema,
  title: z.string().min(3).max(300),
  content: z.string().min(10).max(10000),
  audienceType: z.enum(NOTICE_AUDIENCES),
  audienceFilter: z
    .object({
      classIds: z.array(uuidSchema).optional(),
      sectionIds: z.array(uuidSchema).optional(),
      roles: z.array(roleSchema).optional(),
    })
    .optional(),
  publishAt: dateTimeSchema.optional(),
  expiresAt: dateTimeSchema.optional(),
  sendSms: z.boolean().default(false),
  sendEmail: z.boolean().default(false),
  sendPush: z.boolean().default(false),
});

// ─── File Upload ─────────────────────────────────────────────────────────────

export const ALLOWED_DOCUMENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

export const fileUploadRequestSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.enum(ALLOWED_DOCUMENT_TYPES),
  fileSizeBytes: z
    .number()
    .int()
    .positive()
    .max(10 * 1024 * 1024), // 10MB
  purpose: z.string().max(100),
});

// ─── Phase A3: StudentFeeCard Field Projection Contract (GT-06) ─────────────

export const FeeCardInvoiceSummarySchema = z.object({
  id: z.string().optional(),
  invoiceNumber: z.string(),
  feeHeadName: z.string().optional(),
  term: z.string().optional(),
  grossAmount: z.number(),
  discountAmount: z.number().default(0),
  lateFeeAmount: z.number().default(0),
  taxAmount: z.number().default(0),
  netAmount: z.number(),
  paidAmount: z.number().default(0),
  balanceAmount: z.number(),
  dueDate: z.string(),
  status: z.string(),
});

export const FeeCardPaymentSummarySchema = z.object({
  receiptNumber: z.string(),
  receiptGroupId: z.string().nullable().optional(),
  amountPaid: z.number(),
  paymentMode: z.string(),
  paymentDate: z.string(),
});

export const FeeCardConcessionSummarySchema = z.object({
  policy: z.string(),
  status: z.string(),
  approvedBy: z.string().nullable().optional(),
});

export const FeeCardReminderSummarySchema = z.object({
  d7SentAt: z.union([z.string(), z.boolean()]).nullable().optional(),
  d15SentAt: z.union([z.string(), z.boolean()]).nullable().optional(),
  d30SentAt: z.union([z.string(), z.boolean()]).nullable().optional(),
});

export const StudentFeeCardSchema = z.object({
  id: z.string(),
  admissionNumber: z.string(),
  fullName: z.string(),
  name: z.string().default(""),
  className: z.string(),
  sectionName: z.string().nullable().optional(),
  academicYearId: z.string().optional(),
  enrollmentStatus: z.string().optional(),
  creditBalance: z.number().default(0),
  advanceBalance: z.number().default(0),
  totalDue: z.number().optional(),
  pendingInvoiceCount: z.number().optional(),
  invoices: z.array(FeeCardInvoiceSummarySchema).optional().default([]),
  payments: z.array(FeeCardPaymentSummarySchema).optional().default([]),
  concessions: z.array(FeeCardConcessionSummarySchema).optional().default([]),
  reminders: z.array(FeeCardReminderSummarySchema).optional().default([]),
});

export const PROHIBITED_STUDENT_FEE_CARD_KEYS = [
  "parentMobile",
  "parentEmail",
  "parentOccupation",
  "dateOfBirth",
  "dob",
  "gender",
  "bloodGroup",
  "healthData",
  "aadhaar",
  "pan",
  "examMarks",
  "attendanceRecords",
  "transportStop",
  "firstNameEncrypted",
  "lastNameEncrypted",
  "parentMobileEncrypted",
  "parentEmailEncrypted",
] as const;

export type StudentFeeCard = z.infer<typeof StudentFeeCardSchema>;
export type FeeCardInvoiceSummary = z.infer<typeof FeeCardInvoiceSummarySchema>;
export type FeeCardPaymentSummary = z.infer<typeof FeeCardPaymentSummarySchema>;
export type FeeCardConcessionSummary = z.infer<typeof FeeCardConcessionSummarySchema>;
export type FeeCardReminderSummary = z.infer<typeof FeeCardReminderSummarySchema>;

// ─── Phase B1 AZ-07: ParentStudentFeeLedger Field Projection Contract ─────────

export const ParentInvoiceSummarySchema = z.object({
  invoiceId: z.string(),
  invoiceNumber: z.string(),
  term: z.string().optional(),
  feeHeadName: z.string().optional(),
  dueDate: z.string(),
  grossAmount: z.number(),
  discountAmount: z.number().default(0),
  lateFeeAmount: z.number().default(0),
  paidAmount: z.number().default(0),
  balanceAmount: z.number(),
  status: z.string(),
  isAvailableForPayment: z.boolean(),
});

export const ParentPaymentSummarySchema = z.object({
  paymentId: z.string(),
  receiptNumber: z.string(),
  amountPaid: z.number(),
  paymentDate: z.string(),
  paymentMethod: z.string(),
  receiptUrl: z.string(),
  receiptAvailable: z.boolean().default(true),
});

export const ParentStudentFeeLedgerSchema = z.object({
  studentId: z.string(),
  studentName: z.string(),
  admissionNumber: z.string(),
  className: z.string().optional(),
  sectionName: z.string().nullable().optional(),
  totalOutstanding: z.number(),
  creditBalance: z.number().default(0),
  invoices: z.array(ParentInvoiceSummarySchema).default([]),
  payments: z.array(ParentPaymentSummarySchema).default([]),
});

export const PROHIBITED_PARENT_LEDGER_KEYS = [
  ...PROHIBITED_STUDENT_FEE_CARD_KEYS,
  "internalRemarks",
  "accountantNotes",
  "staffRemarks",
  "auditMetadata",
] as const;

export type ParentStudentFeeLedger = z.infer<typeof ParentStudentFeeLedgerSchema>;
export type ParentInvoiceSummary = z.infer<typeof ParentInvoiceSummarySchema>;
export type ParentPaymentSummary = z.infer<typeof ParentPaymentSummarySchema>;

// ─── Re-exports ───────────────────────────────────────────────────────────────

export type { z };
export * from "./csv";
export * from "./roleConfig";
export * from "./routeAccess";
export * from "./studentIdentity";
export * from "./attendanceAndGeofence";

// ─── Web Push Notification Schemas (Spec 3.5) ─────────────────────────────────

export const webPushSubscriptionSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
  expirationTime: z.number().nullable().optional(),
});

export const pushNotificationPayloadSchema = z.object({
  title: z.string().min(1).max(100),
  body: z.string().min(1).max(300),
  icon: z.string().optional().default("/icon.svg"),
  badge: z.string().optional().default("/icon.svg"),
  url: z.string().optional().default("/dashboard"),
  tag: z.string().optional(),
  data: z.record(z.unknown()).optional(),
});

export type WebPushSubscription = z.infer<typeof webPushSubscriptionSchema>;
export type PushNotificationPayload = z.infer<typeof pushNotificationPayloadSchema>;

export * from "./admissionsStateMachine";
export * from "./seating";
export * from "./timetable";
export * from "./examSchedule";
export * from "./feeHardening";

/**
 * Normalizes a Date or date-string to pure UTC YYYY-MM-DD for inclusive effective-date checks.
 */
export function normalizeEffectiveDateOnly(
  value: string | Date | null | undefined,
): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : value.toISOString().slice(0, 10);
  }
  const str = String(value).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime())
    ? null
    : parsed.toISOString().slice(0, 10);
}

/**
 * Returns true if student is effective on targetDate (inclusive).
 * Students with null effectiveFromDate are effective for all dates; mid-year joiners
 * with effectiveFromDate > targetDate are excluded before their joining date.
 */
export function isStudentEffectiveOnDate(
  effectiveFromDate: string | Date | null | undefined,
  targetDate: string | Date | null | undefined,
): boolean {
  const effectiveIso = normalizeEffectiveDateOnly(effectiveFromDate);
  if (!effectiveIso) return true;
  const targetIso = normalizeEffectiveDateOnly(targetDate);
  if (!targetIso) return true;
  return effectiveIso <= targetIso;
}

export * from "./voucherPosting";
export * from "./boardProfile";
export * from "./boardRegistration";
export * from "./wp12cCurriculum";
export * from "./wp13Admissions";
export * from "./wp11Rollover";
export * from "./hrDepartmentPresets";
export * from "./passwordPolicy";
