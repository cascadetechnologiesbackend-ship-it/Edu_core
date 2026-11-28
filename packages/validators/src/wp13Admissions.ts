import { z } from "zod";

/**
 * Shared Indian phone normalizer used identically by both Admin and Public intake forms
 * before computing HMAC `guardian_mobile_hash`.
 */
export function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return digits.slice(1);
  }
  return digits.slice(-10);
}

export const createEntranceAssessmentSchema = z.object({
  academicYearId: z.string().uuid(),
  gradeLevel: z.string().min(1),
  title: z.string().trim().min(2).max(160),
  assessmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  maxScore: z.number().positive().max(1000).default(100),
  passingScore: z.number().min(0).max(1000).default(35),
  entranceWeightPct: z.number().int().min(0).max(100).default(70),
  interviewWeightPct: z.number().int().min(0).max(100).default(30),
});

export const recordEntranceScoreSchema = z.object({
  assessmentId: z.string().uuid(),
  applicationId: z.string().uuid(),
  rawScore: z.number().min(0).max(1000),
  interviewScore: z.number().min(0).max(1000).default(0),
  remarks: z.string().trim().max(400).nullable().optional(),
});

export const duplicateOverrideSchema = z.object({
  applicationId: z.string().uuid(),
  reason: z.string().trim().min(5, "Audit reason must be at least 5 characters."),
});

export const rteVerificationSchema = z.object({
  applicationId: z.string().uuid(),
  rteCategory: z.string().trim().max(64).nullable().optional(),
  rteDocumentVerified: z.boolean(),
  rteVerificationStatus: z.enum(["PENDING", "VERIFIED", "REJECTED"]),
});

export const PUBLIC_UPLOAD_ALLOWED_MIMES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
] as const;

export const PUBLIC_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const PUBLIC_UPLOAD_MAX_FILES = 5;

export function validateMagicBytes(
  mimeType: string,
  headerBytes: Uint8Array,
): boolean {
  if (headerBytes.length < 4) return false;
  if (mimeType === "application/pdf") {
    // %PDF
    return (
      headerBytes[0] === 0x25 &&
      headerBytes[1] === 0x50 &&
      headerBytes[2] === 0x44 &&
      headerBytes[3] === 0x46
    );
  }
  if (mimeType === "image/jpeg") {
    // FF D8 FF
    return (
      headerBytes[0] === 0xff &&
      headerBytes[1] === 0xd8 &&
      headerBytes[2] === 0xff
    );
  }
  if (mimeType === "image/png") {
    // 89 50 4E 47
    return (
      headerBytes[0] === 0x89 &&
      headerBytes[1] === 0x50 &&
      headerBytes[2] === 0x4e &&
      headerBytes[3] === 0x47
    );
  }
  return false;
}

export const publicApplicationSchema = z.object({
  applicantName: z.string().trim().min(2).max(120),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]),
  category: z.enum(["GENERAL", "OBC", "SC", "ST", "EWS"]).default("GENERAL"),
  gradeAppliedFor: z.string().min(1),
  fatherName: z.string().trim().min(2).max(120),
  motherName: z.string().trim().min(2).max(120),
  guardianMobile: z.string().trim().min(10).max(15),
  guardianEmail: z.string().email(),
  address: z.string().trim().min(4).max(400),
  pincode: z.string().regex(/^\d{6}$/),
  isRteApplicant: z.boolean().default(false),
  knownPenNumber: z.string().trim().max(11).optional(),
  knownApaarId: z.string().trim().max(12).optional(),
  initialApaarConsentChoice: z
    .enum(["UNDECIDED", "OPTION_A_CONSENT", "OPTION_B_REFUSED"])
    .default("UNDECIDED"),
  dpdpConsentAccepted: z.literal(true, {
    errorMap: () => ({
      message: "DPDP Section 9(1) guardian consent is required.",
    }),
  }),
  dpdpConsentVersion: z.string().trim().min(1).default("v1.0"),
});
