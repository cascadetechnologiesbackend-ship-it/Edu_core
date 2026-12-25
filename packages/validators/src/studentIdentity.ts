import { z } from "zod";

/**
 * Official APAAR ID (Academic Bank of Credits / DigiLocker):
 * 12 numeric digits (configurable school prefix regex checked separately).
 */
export const APAAR_ID_REGEX = /^\d{12}$/;

/**
 * Official UDISE+ Permanent Education Number (PEN):
 * 11 numeric digits (unique per school in multi-tenant isolation).
 */
export const PEN_NUMBER_REGEX = /^\d{11}$/;

export const APAAR_PREFIX_REGEX_MAX_LENGTH = 64;

/**
 * Validates that an admin-configured apaarPrefixRegex is valid and ReDoS-safe:
 * - <= 64 chars
 * - compiles with new RegExp()
 * - rejects backreferences, lookbehinds, chained quantifiers, and nested quantifiers
 *   using linear-time parenthesis-depth analysis.
 */
export function isSafeApaarPrefixRegex(pattern: string): {
  safe: boolean;
  reason?: string;
} {
  const trimmed = pattern.trim();
  if (!trimmed) {
    return { safe: false, reason: "APAAR prefix pattern cannot be empty" };
  }
  if (trimmed.length > APAAR_PREFIX_REGEX_MAX_LENGTH) {
    return {
      safe: false,
      reason: `APAAR prefix pattern exceeds ${APAAR_PREFIX_REGEX_MAX_LENGTH} characters`,
    };
  }
  if (/\\[1-9]|\\k</.test(trimmed) || /\(\?<[=!]/.test(trimmed)) {
    return {
      safe: false,
      reason: "Backreferences and lookbehinds are not allowed",
    };
  }

  // Linear stack scan to catch any group containing a quantifier or alternation when that group itself is quantified.
  const groupStack: Array<{ hasRiskInner: boolean }> = [];
  let inCharClass = false;
  let i = 0;

  const readQuantifierAt = (idx: number): number => {
    if (idx >= trimmed.length) return 0;
    const ch = trimmed[idx];
    if (ch === "+" || ch === "*") return 1;
    if (ch === "?") return 1;
    if (ch === "{") {
      const m = trimmed.slice(idx).match(/^\{\d+(?:,\d*)?\}/);
      return m ? m[0].length : 0;
    }
    return 0;
  };

  while (i < trimmed.length) {
    const ch = trimmed[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[" && !inCharClass) {
      inCharClass = true;
      i += 1;
      continue;
    }
    if (ch === "]" && inCharClass) {
      inCharClass = false;
      i += 1;
      continue;
    }
    if (inCharClass) {
      i += 1;
      continue;
    }

    if (ch === "(") {
      groupStack.push({ hasRiskInner: false });
      i += 1;
      continue;
    }
    if (ch === ")") {
      const top = groupStack.pop();
      let j = i + 1;
      while (j < trimmed.length && trimmed[j] === " ") j++;
      const qLen = readQuantifierAt(j);
      const qChar = qLen > 0 ? trimmed[j] : "";
      if (qLen > 0) {
        // Optional single '?' on a literal group like (foo)? has no inner quantifier ambiguity unless inner has quantifiers/alternation repetition
        const isGroupQuantifierStrict = qChar !== "?" || Boolean(top?.hasRiskInner);
        if (top?.hasRiskInner && isGroupQuantifierStrict) {
          return {
            safe: false,
            reason:
              "Nested quantifiers or quantified alternations are prohibited to prevent ReDoS",
          };
        }
        // Any parent enclosing this quantified group now contains a quantifier
        for (const parent of groupStack) {
          parent.hasRiskInner = true;
        }
        i = j + qLen;
        continue;
      }
      if (top?.hasRiskInner) {
        for (const parent of groupStack) {
          parent.hasRiskInner = true;
        }
      }
      i += 1;
      continue;
    }

    if (ch === "|") {
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1]!.hasRiskInner = true;
      }
      i += 1;
      continue;
    }

    const qLen = readQuantifierAt(i);
    if (qLen > 0) {
      for (const frame of groupStack) {
        frame.hasRiskInner = true;
      }
      // Check immediately chained quantifiers like ++, **, +*, *+, {2}+
      const firstQ = trimmed[i];
      let j = i + qLen;
      while (j < trimmed.length && trimmed[j] === " ") j++;
      const nextQ = readQuantifierAt(j);
      if (nextQ > 0) {
        const secondCh = trimmed[j];
        // Allow standard lazy quantifier only (`*?`, `+?`, `??`, `{m,n}?`), reject possessive/double quantifiers
        if (secondCh !== "?" || firstQ === "?") {
          return {
            safe: false,
            reason: "Chained quantifiers are prohibited to prevent ReDoS",
          };
        }
      }
      i += qLen;
      continue;
    }

    i += 1;
  }

  try {
    new RegExp(trimmed);
  } catch {
    return { safe: false, reason: "Invalid regular expression syntax" };
  }
  return { safe: true };
}

export function validateApaarFormat(
  apaarId: string,
  apaarPrefixRegex?: string | null,
): { valid: true; normalized: string } | { valid: false; error: string } {
  const normalized = apaarId.trim();
  if (!APAAR_ID_REGEX.test(normalized)) {
    return {
      valid: false,
      error: "APAAR ID must be exactly 12 numeric digits",
    };
  }
  if (apaarPrefixRegex && apaarPrefixRegex.trim().length > 0) {
    const trimmedRegex = apaarPrefixRegex.trim();
    const safety = isSafeApaarPrefixRegex(trimmedRegex);
    if (!safety.safe) {
      return {
        valid: false,
        error: `Configured APAAR prefix regex is invalid: ${safety.reason}`,
      };
    }
    const re = new RegExp(trimmedRegex);
    if (!re.test(normalized)) {
      return {
        valid: false,
        error: `APAAR ID does not match school prefix pattern (${trimmedRegex})`,
      };
    }
  }
  return { valid: true, normalized };
}

export const apaarIdSchema = z
  .string()
  .trim()
  .regex(APAAR_ID_REGEX, "APAAR ID must be exactly 12 numeric digits");

export const penNumberSchema = z
  .string()
  .trim()
  .regex(PEN_NUMBER_REGEX, "UDISE+ PEN must be exactly 11 numeric digits");

export const apaarPrefixRegexSchema = z
  .string()
  .trim()
  .max(
    APAAR_PREFIX_REGEX_MAX_LENGTH,
    `APAAR prefix regex must be at most ${APAAR_PREFIX_REGEX_MAX_LENGTH} characters`,
  )
  .refine((val) => isSafeApaarPrefixRegex(val).safe, {
    message:
      "APAAR prefix regex is invalid or contains unsafe nested quantifiers",
  });

export const LATE_ADMISSION_ROLL_POLICIES = ["APPEND", "RENUMBER"] as const;
export type LateAdmissionRollPolicy =
  (typeof LATE_ADMISSION_ROLL_POLICIES)[number];

export const ROLL_BATCH_POLICIES = [
  "ALPHABETICAL_APPEND",
  "ALPHABETICAL_RENUMBER",
] as const;
export type RollBatchPolicy = (typeof ROLL_BATCH_POLICIES)[number];

export const ROLL_NUMBER_STATUSES = ["PROVISIONAL", "FINAL"] as const;
export type RollNumberStatusValue = (typeof ROLL_NUMBER_STATUSES)[number];

export const PEN_STATUSES = [
  "MISSING",
  "PENDING_SDMS_IMPORT",
  "VERIFIED",
  "DUPLICATE_FLAGGED",
] as const;
export type PenStatusValue = (typeof PEN_STATUSES)[number];

export const APAAR_MODES = ["MANUAL_SDMS", "API"] as const;
export type ApaarMode = (typeof APAAR_MODES)[number];

export function normalizeApaarMode(mode: unknown): ApaarMode {
  if (mode === "API") return "API";
  return "MANUAL_SDMS";
}

export const APAAR_STATUSES = [
  "NOT_REQUESTED",
  "PENDING",
  "CONSENT_PENDING",
  "CONSENT_REFUSED",
  "DEMOGRAPHIC_MISMATCH",
  "PENDING_UDISE",
  "GENERATED",
  "MANUAL_OVERRIDE",
  "NOGEN",
  "WITHDRAWN",
  "FAILED",
] as const;
export type ApaarStatusValue = (typeof APAAR_STATUSES)[number];

export const APAAR_CONSENT_STATUSES = [
  "NOT_COLLECTED",
  "GRANTED",
  "OPTED_OUT",
] as const;
export type ApaarConsentStatusValue = (typeof APAAR_CONSENT_STATUSES)[number];

export const APAAR_CONSENT_CHOICES = [
  "OPTION_A_CONSENT",
  "OPTION_B_REFUSED",
  "WITHDRAWN",
] as const;
export type ApaarConsentChoiceValue = (typeof APAAR_CONSENT_CHOICES)[number];

export const GUARDIAN_RELATIONSHIPS = [
  "FATHER",
  "MOTHER",
  "LEGAL_GUARDIAN",
  "SELF",
] as const;
export type GuardianRelationshipValue = (typeof GUARDIAN_RELATIONSHIPS)[number];

export const GUARDIAN_ID_TYPES = [
  "AADHAAR_MASKED",
  "PAN",
  "VOTER_ID",
  "DRIVING_LICENCE",
  "PASSPORT",
  "OTHER",
] as const;
export type GuardianIdTypeValue = (typeof GUARDIAN_ID_TYPES)[number];

export const UDISE_ENROLLED_UNDER_OPTIONS = [
  "GENERAL",
  "RTE",
  "EWS",
  "CWSN",
  "MINORITY",
  "OTHER",
] as const;
export type UdiseEnrolledUnderValue =
  (typeof UDISE_ENROLLED_UNDER_OPTIONS)[number];

export const APAAR_FAILURE_REASONS = [
  "NAME_MISMATCH",
  "DOB_MISMATCH",
  "GENDER_MISMATCH",
  "PEN_MISSING",
  "AADHAAR_MISMATCH",
  "NOGEN_AADHAAR_PENDING",
  "OTHER",
] as const;
export type ApaarFailureReason = (typeof APAAR_FAILURE_REASONS)[number];

export const DEFAULT_STUDENT_ID_PATTERN = "STU-{YEAR}-{SEQ}";

export const studentIdPatternSchema = z
  .string()
  .trim()
  .min(5)
  .max(64)
  .regex(
    /^[A-Za-z0-9{}_-]+$/,
    "Student ID pattern may only include letters, digits, hyphens, underscores, and {YEAR}/{GRADE}/{SEQ} tokens",
  )
  .refine(
    (val) => val.includes("{SEQ}"),
    "Student ID pattern must contain the {SEQ} sequence token",
  );

export const TC_DUES_POLICIES = [
  "STATUTORY_NON_BLOCKING",
  "HARD_BLOCK",
] as const;
export type TcDuesPolicyValue = (typeof TC_DUES_POLICIES)[number];

export const EXIT_TYPES = [
  "TRANSFER",
  "GRADUATION",
  "DROPOUT",
  "DECEASED",
  "EXPULSION",
] as const;
export type ExitTypeValue = (typeof EXIT_TYPES)[number];

export const TC_PROMOTION_STATUSES = [
  "PROMOTED",
  "DETAINED",
  "COMPLETING",
] as const;
export type TcPromotionStatusValue = (typeof TC_PROMOTION_STATUSES)[number];

export const TC_CONDUCT_GRADES = ["A", "B", "C", "D"] as const;
export type TcConductGradeValue = (typeof TC_CONDUCT_GRADES)[number];

export const schoolIdentitySettingsSchema = z.object({
  lateAdmissionRollPolicy: z
    .enum(LATE_ADMISSION_ROLL_POLICIES)
    .default("APPEND"),
  studentIdPattern: studentIdPatternSchema.default(DEFAULT_STUDENT_ID_PATTERN),
  apaarMode: z
    .preprocess(
      (val) => (val === "MANUAL" ? "MANUAL_SDMS" : val),
      z.enum(APAAR_MODES),
    )
    .default("MANUAL_SDMS"),
  apaarPrefixRegex: apaarPrefixRegexSchema.nullable().optional().default(null),
  dpoContactEmail: z
    .preprocess(
      (val) =>
        typeof val === "string" && val.trim() === "" ? null : val,
      z.string().trim().email("Invalid DPO contact email").nullable().optional(),
    )
    .default(null),
  waitlistOfferExpiryDays: z.coerce
    .number()
    .int()
    .min(1)
    .max(30)
    .default(7),
  midYearRequiresTcVerification: z.boolean().default(true),
  tcDuesPolicy: z
    .enum(TC_DUES_POLICIES)
    .default("STATUTORY_NON_BLOCKING"),
});

export type SchoolIdentitySettings = z.infer<
  typeof schoolIdentitySettingsSchema
>;

export const DEFAULT_SCHOOL_IDENTITY_SETTINGS: SchoolIdentitySettings = {
  lateAdmissionRollPolicy: "APPEND",
  studentIdPattern: DEFAULT_STUDENT_ID_PATTERN,
  apaarMode: "MANUAL_SDMS",
  apaarPrefixRegex: null,
  dpoContactEmail: null,
  waitlistOfferExpiryDays: 7,
  midYearRequiresTcVerification: true,
  tcDuesPolicy: "STATUTORY_NON_BLOCKING",
};

/**
 * Keys that must never appear in student identity service responses or exports (DPDP).
 */
export const PROHIBITED_STUDENT_IDENTITY_KEYS = [
  "aadhaarEncrypted",
  "aadhaarNumberEncrypted",
  "aadhaarNumber",
  "fullAadhaar",
  "firstNameEncrypted",
  "middleNameEncrypted",
  "lastNameEncrypted",
] as const;

export const previewRollNumbersInputSchema = z.object({
  academicYearId: z.string().uuid(),
  classId: z.string().uuid(),
  sectionId: z.string().uuid(),
  cutoffDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  policy: z.enum(ROLL_BATCH_POLICIES).default("ALPHABETICAL_RENUMBER"),
});

export const batchIdInputSchema = z.object({
  batchId: z.string().uuid(),
});

export const generateStudentIdInputSchema = z.object({
  studentId: z.string().uuid(),
  forceRegenerate: z.boolean().optional(),
});

export const recordPenInputSchema = z.object({
  studentId: z.string().uuid(),
  penNumber: penNumberSchema,
  stateStudentCode: z.string().trim().max(64).optional(),
  udiseEnrolledUnder: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const overridePenInputSchema = z.object({
  studentId: z.string().uuid(),
  penNumber: penNumberSchema,
  reason: z
    .string()
    .trim()
    .min(5, "Principal override reason is required for audit trail")
    .max(500),
});

export const recordApaarConsentInputSchema = z.object({
  studentId: z.string().uuid(),
  consentChoice: z.enum(["OPTION_A_CONSENT", "OPTION_B_REFUSED"]),
  thirdPartyServicesOptIn: z.boolean().default(false),
  isSelfConsent: z.boolean().default(false),
  consentingGuardianName: z
    .string()
    .trim()
    .min(2, "Consenting guardian/student full name is required")
    .max(150),
  guardianRelationship: z.enum(GUARDIAN_RELATIONSHIPS),
  guardianIdType: z.enum(GUARDIAN_ID_TYPES),
  guardianIdLast4: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{4}$/, "Last 4 characters of ID required")
    .optional(),
  bilingualLanguageCode: z.string().trim().min(2).max(10).default("hi"),
  signedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
    .optional(),
  signedPlace: z.string().trim().max(120).optional(),
  signedDocumentS3Key: z.string().trim().max(300).optional(),
});

export const withdrawApaarConsentInputSchema = z.object({
  studentId: z.string().uuid(),
  withdrawalReason: z
    .string()
    .trim()
    .min(5, "Withdrawal reason is required for DPDP / Principal sign-off")
    .max(500),
});

export const updateDemographicMatchInputSchema = z.object({
  studentId: z.string().uuid(),
  aadhaarNameMatch: z.boolean(),
  aadhaarDobMatch: z.boolean(),
  aadhaarGenderMatch: z.boolean(),
  aadhaarLast4: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Must be exactly 4 digits")
    .optional(),
  udiseEnrolledUnder: z.string().trim().max(40).optional(),
  stateStudentCode: z.string().trim().max(64).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const requestApaarInputSchema = z.object({
  studentId: z.string().uuid(),
});

export const recordApaarInputSchema = z.discriminatedUnion("outcome", [
  z.object({
    studentId: z.string().uuid(),
    outcome: z.literal("GENERATED"),
    apaarId: apaarIdSchema,
    penNumber: penNumberSchema.optional(),
    notes: z.string().max(500).optional(),
  }),
  z.object({
    studentId: z.string().uuid(),
    outcome: z.literal("NOGEN"),
    notes: z.string().max(500).optional(),
  }),
  z.object({
    studentId: z.string().uuid(),
    outcome: z.literal("FAILED"),
    mismatchReason: z.enum(APAAR_FAILURE_REASONS),
    notes: z.string().max(500).optional(),
  }),
]);

export const overrideApaarInputSchema = z.object({
  studentId: z.string().uuid(),
  apaarId: apaarIdSchema,
  notes: z
    .string()
    .trim()
    .min(3, "Override reason is required for audit trail")
    .max(500),
});

export const importSdmsReconciliationInputSchema = z.object({
  fileContentBase64: z.string().optional(),
  csvText: z.string().optional(),
  fileType: z.enum(["XLSX", "CSV"]).default("CSV"),
  allowOverrideGenerated: z.boolean().optional(),
});

export function resolveGradeToken(
  gradeLevel: string | null | undefined,
): string {
  if (!gradeLevel) return "GEN";
  const upper = gradeLevel.trim().toUpperCase();
  if (upper === "NURSERY") return "NUR";
  if (upper === "LKG") return "LKG";
  if (upper === "UKG") return "UKG";
  const classMatch = upper.match(/^CLASS_(\d+)$/);
  if (classMatch?.[1]) return classMatch[1];
  return upper.slice(0, 6);
}

// ─── WP6 Student Exit & Transfer Certificate Schemas ──────────────────────────

export const createExitRequestSchema = z.object({
  studentId: z.string().uuid(),
  exitType: z.enum(EXIT_TYPES),
  effectiveLeavingDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  reason: z.string().trim().min(3, "Reason is required").max(500),
  libraryNoc: z.boolean().default(false),
  transportNoc: z.boolean().default(false),
  hostelNoc: z.boolean().default(false),
});
export type CreateExitRequestInput = z.infer<typeof createExitRequestSchema>;

export const checkExitRequestSchema = z.object({
  exitRequestId: z.string().uuid(),
});
export type CheckExitRequestInput = z.infer<typeof checkExitRequestSchema>;

export const issueTcSchema = z.object({
  exitRequestId: z.string().uuid(),
  tcDuesPolicyOverride: z.enum(TC_DUES_POLICIES).optional(),
  conductGrade: z.enum(TC_CONDUCT_GRADES).default("A"),
  promotionStatus: z.enum(TC_PROMOTION_STATUSES).default("PROMOTED"),
  feesPaidUpToDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
    .optional(),
  remarks: z.string().trim().max(500).optional(),
  conductRemarks: z.string().trim().max(300).optional(),
});
export type IssueTcInput = z.infer<typeof issueTcSchema>;

export const issueDuplicateTcSchema = z.object({
  originalTcId: z.string().uuid(),
  reason: z.string().trim().min(5, "Duplicate reason is required").max(500),
});
export type IssueDuplicateTcInput = z.infer<typeof issueDuplicateTcSchema>;

export const revokeTcSchema = z.object({
  tcId: z.string().uuid(),
  reason: z
    .string()
    .trim()
    .min(5, "Revocation reason is required for audit trail")
    .max(500),
});
export type RevokeTcInput = z.infer<typeof revokeTcSchema>;

export const verifyTcLookupSchema = z
  .object({
    verificationHash: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{32}$/i, "Invalid verification hash")
      .optional(),
    tcNumber: z.string().trim().min(3).max(40).optional(),
    admissionNumber: z.string().trim().min(3).max(40).optional(),
  })
  .superRefine((data, ctx) => {
    const hasHash = Boolean(data.verificationHash);
    const hasDual = Boolean(data.tcNumber && data.admissionNumber);
    if (!hasHash && !hasDual) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Provide either verificationHash OR both tcNumber and admissionNumber",
      });
    }
  });
export type VerifyTcLookupInput = z.infer<typeof verifyTcLookupSchema>;

// ─── UDISE+ (SDMS), Aadhaar N/D/G Parity & Transfer Dropbox Validators ────────

export const UDISE_SCHOOL_CODE_REGEX = /^\d{11}$/;
export const UDISE_NO_AADHAAR_SENTINEL = "999999999999";

/**
 * Allows real Indian & South Indian Aadhaar names containing initials with
 * periods, hyphens, and apostrophes (e.g. "B. G. Vaibhava", "K. S. Rao", "D'Souza").
 */
export const AADHAAR_NAME_REGEX = /^[A-Za-z][A-Za-z .'-]{0,119}$/;

export const STUDENT_ADMISSION_TYPES = ["FRESH", "TRANSFER"] as const;
export type StudentAdmissionTypeValue = (typeof STUDENT_ADMISSION_TYPES)[number];

export const UDISE_TRANSFER_STATUSES = [
  "NOT_APPLICABLE",
  "WAITING_PREVIOUS_SCHOOL_DROPBOX",
  "READY_FOR_IMPORT",
  "IMPORTED_IN_UDISE",
] as const;
export type UdiseTransferStatusValue = (typeof UDISE_TRANSFER_STATUSES)[number];

export const penVerificationExtendedSchema = z.object({
  studentId: z.string().uuid(),
  penNumber: z.string().trim().regex(PEN_NUMBER_REGEX, "PEN must be exactly 11 digits"),
  admissionType: z.enum(STUDENT_ADMISSION_TYPES).optional(),
  udiseTransferStatus: z.enum(UDISE_TRANSFER_STATUSES).optional(),
});
export type PenVerificationExtendedInput = z.infer<typeof penVerificationExtendedSchema>;

export const aadhaarParitySyncSchema = z.object({
  studentId: z.string().uuid(),
  nameAsPerAadhaar: z
    .string()
    .trim()
    .regex(
      AADHAAR_NAME_REGEX,
      "Name must start with a letter and contain only letters, spaces, periods, hyphens, or apostrophes",
    ),
  dobAsPerAadhaar: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  genderAsPerAadhaar: z.enum(["MALE", "FEMALE", "OTHER"]),
  /** When true, updates the student's school record using explicit firstName/lastName split. */
  syncSchoolRecord: z.boolean().default(false),
  confirmedFirstName: z.string().trim().min(1).max(80).optional(),
  confirmedLastName: z.string().trim().min(1).max(80).optional(),
});
export type AadhaarParitySyncInput = z.infer<typeof aadhaarParitySyncSchema>;

export const udiseDropboxReleaseSchema = z.object({
  tcId: z.string().uuid(),
  released: z.boolean(),
});
export type UdiseDropboxReleaseInput = z.infer<typeof udiseDropboxReleaseSchema>;

// ─── Parent PWA Digital Annexure-1 APAAR Consent Validators ──────────────────

export const parentApaarConsentIntentSchema = z.enum([
  "GRANT",
  "OPT_OUT",
  "WITHDRAW",
]);
export type ParentApaarConsentIntent = z.infer<
  typeof parentApaarConsentIntentSchema
>;

export const parentRequestApaarOtpSchema = z.object({
  studentId: z.string().uuid(),
  intent: parentApaarConsentIntentSchema,
});
export type ParentRequestApaarOtpInput = z.infer<
  typeof parentRequestApaarOtpSchema
>;

export const parentSubmitDigitalApaarConsentSchema = z.object({
  studentId: z.string().uuid(),
  choice: z.enum(["GRANTED", "OPTED_OUT", "WITHDRAWN"]),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be 6 digits"),
  detailsMatchConfirmed: z.boolean(),
  mismatchNote: z.string().trim().max(300).optional(),
  locale: z.enum(["en", "kn"]).optional(),
});
export type ParentSubmitDigitalApaarConsentInput = z.infer<
  typeof parentSubmitDigitalApaarConsentSchema
>;

