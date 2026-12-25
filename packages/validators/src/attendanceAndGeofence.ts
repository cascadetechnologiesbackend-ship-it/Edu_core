import { z } from "zod";
import { strongPasswordSchema } from "./passwordPolicy";

export const ATTENDANCE_MODES = ["ONCE_DAILY", "EVERY_PERIOD"] as const;
export type AttendanceMode = (typeof ATTENDANCE_MODES)[number];

export const ATTENDANCE_WING_KEYS = [
  "NURSERY_UKG",
  "CLASS_1_5",
  "CLASS_6_8",
  "CLASS_9_10",
  "CLASS_11_12",
] as const;
export type AttendanceWingKey = (typeof ATTENDANCE_WING_KEYS)[number];

export const DEFAULT_WING_ATTENDANCE_MODES: Record<
  AttendanceWingKey,
  AttendanceMode
> = {
  NURSERY_UKG: "ONCE_DAILY",
  CLASS_1_5: "ONCE_DAILY",
  CLASS_6_8: "ONCE_DAILY",
  CLASS_9_10: "EVERY_PERIOD",
  CLASS_11_12: "EVERY_PERIOD",
};

export const attendancePolicySchema = z.object({
  byWing: z.object({
    NURSERY_UKG: z.enum(ATTENDANCE_MODES).default("ONCE_DAILY"),
    CLASS_1_5: z.enum(ATTENDANCE_MODES).default("ONCE_DAILY"),
    CLASS_6_8: z.enum(ATTENDANCE_MODES).default("ONCE_DAILY"),
    CLASS_9_10: z.enum(ATTENDANCE_MODES).default("EVERY_PERIOD"),
    CLASS_11_12: z.enum(ATTENDANCE_MODES).default("EVERY_PERIOD"),
  }),
  classOverrides: z.record(z.string().uuid(), z.enum(ATTENDANCE_MODES)).optional(),
});
export type AttendancePolicy = z.infer<typeof attendancePolicySchema>;

export const staffGeofenceConfigSchema = z.object({
  enabled: z.boolean().default(false),
  latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
  radiusMeters: z.number().int().min(50).max(5000).default(200),
  maxAccuracyMeters: z.number().int().min(10).max(500).default(150),
  allowOutsideOverride: z.boolean().default(true),
});
export type StaffGeofenceConfig = z.infer<typeof staffGeofenceConfigSchema>;

export const staffGeoPunchSchema = z.object({
  action: z.enum(["CLOCK_IN", "CLOCK_OUT"]),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).max(5000),
  outsideReason: z.string().trim().max(300).optional(),
});
export type StaffGeoPunchInput = z.infer<typeof staffGeoPunchSchema>;

export const reviewPunchOverrideSchema = z.object({
  attendanceId: z.string().uuid(),
  decision: z.enum(["APPROVED", "REJECTED"]),
  note: z.string().trim().max(300).optional(),
});
export type ReviewPunchOverrideInput = z.infer<typeof reviewPunchOverrideSchema>;

export function normalizeIndianMobileLast10(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export const mobileForgotRequestOtpSchema = z.object({
  mobile: z
    .string()
    .trim()
    .refine(
      (v) => /^[6-9]\d{9}$/.test(normalizeIndianMobileLast10(v)),
      "Enter a valid 10-digit Indian mobile number",
    ),
});

export const mobileForgotVerifyOtpSchema = z.object({
  mobile: z
    .string()
    .trim()
    .refine(
      (v) => /^[6-9]\d{9}$/.test(normalizeIndianMobileLast10(v)),
      "Enter a valid 10-digit Indian mobile number",
    ),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be 6 digits"),
});

export const mobileForgotResetPasswordSchema = z.object({
  resetToken: z.string().trim().min(16, "Invalid reset token"),
  accountId: z.string().uuid("Invalid account selection"),
  newPassword: strongPasswordSchema,
});
