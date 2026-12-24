import { z } from "zod";

export const PASSWORD_MIN_LENGTH = 10;

export interface PasswordStrengthChecks {
  minLength: boolean;
  uppercase: boolean;
  lowercase: boolean;
  digit: boolean;
  special: boolean;
}

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: "Weak" | "Fair" | "Good" | "Strong";
  checks: PasswordStrengthChecks;
  isValid: boolean;
}

/**
 * Unified strong password policy enforced across ALL password creation,
 * onboarding, claim, force-change, and Super Admin provisioning flows.
 *
 * NOTE: Never apply this to `loginSchema` so legacy accounts and first-time
 * temporary-password users (`Role@last4`) can still sign in and rotate their password.
 */
export const strongPasswordSchema = z
  .string()
  .min(
    PASSWORD_MIN_LENGTH,
    `Password must be at least ${PASSWORD_MIN_LENGTH} characters long`,
  )
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter (A-Z)")
  .regex(/[a-z]/, "Password must contain at least one lowercase letter (a-z)")
  .regex(/\d/, "Password must contain at least one number (0-9)")
  .regex(
    /[^A-Za-z0-9]/,
    "Password must contain at least one special character (!@#$%^&*...)",
  );

export function evaluatePasswordStrength(
  password: string,
): PasswordStrengthResult {
  const value = password || "";
  const checks: PasswordStrengthChecks = {
    minLength: value.length >= PASSWORD_MIN_LENGTH,
    uppercase: /[A-Z]/.test(value),
    lowercase: /[a-z]/.test(value),
    digit: /\d/.test(value),
    special: /[^A-Za-z0-9]/.test(value),
  };

  const passedCount = Object.values(checks).filter(Boolean).length;
  const isValid = passedCount === 5;

  let score: 0 | 1 | 2 | 3 | 4 = 0;
  let label: PasswordStrengthResult["label"] = "Weak";

  if (value.length === 0) {
    score = 0;
    label = "Weak";
  } else if (passedCount <= 2) {
    score = 1;
    label = "Weak";
  } else if (passedCount === 3) {
    score = 2;
    label = "Fair";
  } else if (passedCount === 4) {
    score = 3;
    label = "Good";
  } else {
    score = 4;
    label = "Strong";
  }

  return { score, label, checks, isValid };
}

export function validateStrongPassword(password: string): {
  valid: boolean;
  message?: string;
} {
  const res = strongPasswordSchema.safeParse(password);
  if (res.success) return { valid: true };
  return {
    valid: false,
    message:
      res.error.issues[0]?.message ||
      "Password does not meet security requirements.",
  };
}
