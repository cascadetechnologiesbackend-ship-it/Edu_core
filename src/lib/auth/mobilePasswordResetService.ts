import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@schoolmitra/database";
import {
  auditLogs,
  roles,
  schools,
  sessions,
  userRoles,
  users,
} from "@schoolmitra/database/schema";
import {
  mobileForgotRequestOtpSchema,
  mobileForgotResetPasswordSchema,
  mobileForgotVerifyOtpSchema,
  normalizeIndianMobileLast10,
} from "@schoolmitra/validators";
import { getJwtSecret } from "./jwtSecret";
import { decryptData, encryptData } from "../encryption";
import { sendSMS } from "../sms";
import {
  __resetEphemeralStoreForTest,
  ephemeralDelete,
  ephemeralGet,
  ephemeralSet,
} from "../security/ephemeralStore";

export const RESET_OTP_TTL_MS = 5 * 60 * 1000;
export const RESET_TOKEN_TTL_MS = 10 * 60 * 1000;
export const RESET_OTP_COOLDOWN_MS = 45 * 1000;
export const RESET_OTP_MAX_PER_HOUR = 5;
export const RESET_OTP_MAX_ATTEMPTS = 5;

const GENERIC_REQUEST_MESSAGE =
  "If a matching account is registered with that mobile number, a 6-digit verification code has been sent via SMS.";

interface ResetOtpEntry {
  hmacHex: string;
  expiresAt: number;
  attempts: number;
}

interface ResetTokenEntry {
  allowedUserIds: string[];
  expiresAt: number;
}

interface RateEntry {
  lastSentAt: number;
  sentTimestamps: number[];
}

export function __resetMobilePwResetStoresForTest(): void {
  __resetEphemeralStoreForTest();
}

const pwOtpKey = (mobileHash: string) => `pwreset:otp:${mobileHash}`;
const pwTokenKey = (tokenHash: string) => `pwreset:tok:${tokenHash}`;
const pwRateKey = (mobileHash: string) => `pwreset:rate:${mobileHash}`;

/** Keyed HMAC-SHA256 mobile search hash (normalized last 10 digits — never unsalted SHA-256). */
export function computeMobileSearchHash(rawMobile: string): string {
  const last10 = normalizeIndianMobileLast10(rawMobile);
  return crypto
    .createHmac("sha256", getJwtSecret())
    .update(`mobile-lookup:${last10}`)
    .digest("hex");
}

/** Keyed, context-bound OTP HMAC preventing offline inversion or cross-mobile replay. */
export function computeResetOtpHmac(mobileHash: string, otp: string): string {
  return crypto
    .createHmac("sha256", getJwtSecret())
    .update(`pwreset-otp:${mobileHash}:${otp}`)
    .digest("hex");
}

function hashResetToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  return `${local.slice(0, 1)}***@${domain}`;
}

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) ?? "";
  } catch {
    return "";
  }
}

/**
 * Step 1: Strictly non-enumerating SMS OTP request.
 * Always returns the exact same generic message regardless of whether the mobile exists.
 */
export async function requestMobileResetOtp(rawInput: { mobile: string }) {
  const input = mobileForgotRequestOtpSchema.parse(rawInput);
  const last10 = normalizeIndianMobileLast10(input.mobile);
  const mobileHash = computeMobileSearchHash(last10);
  const now = Date.now();

  const rawRate = await ephemeralGet(pwRateKey(mobileHash));
  const rate: RateEntry = rawRate
    ? (JSON.parse(rawRate) as RateEntry)
    : { lastSentAt: 0, sentTimestamps: [] };
  const recent = rate.sentTimestamps.filter((ts) => now - ts < 60 * 60 * 1000);
  if (
    (rate.lastSentAt > 0 && now - rate.lastSentAt < RESET_OTP_COOLDOWN_MS) ||
    recent.length >= RESET_OTP_MAX_PER_HOUR
  ) {
    // Still return generic 200 to prevent timing/rate-limit user enumeration
    return { success: true as const, message: GENERIC_REQUEST_MESSAGE };
  }

  recent.push(now);
  await ephemeralSet(
    pwRateKey(mobileHash),
    JSON.stringify({ lastSentAt: now, sentTimestamps: recent }),
    60 * 60,
  );

  // Indexed O(1) lookup by keyed mobile_search_hash
  const matchedUsers = await db.query.users.findMany({
    where: and(
      eq(users.mobileSearchHash, mobileHash),
      eq(users.isActive, true),
      isNull(users.deletedAt),
    ),
    columns: { id: true, schoolId: true },
  });

  // Restrict SUPER_ADMIN (schoolId === null) from public SMS self-reset
  const eligible = matchedUsers.filter((u) => Boolean(u.schoolId));
  if (eligible.length === 0) {
    return { success: true as const, message: GENERIC_REQUEST_MESSAGE };
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  await ephemeralSet(
    pwOtpKey(mobileHash),
    JSON.stringify({
      hmacHex: computeResetOtpHmac(mobileHash, otp),
      expiresAt: now + RESET_OTP_TTL_MS,
      attempts: 0,
    }),
    Math.ceil(RESET_OTP_TTL_MS / 1000),
  );

  // Never log plaintext OTP
  await sendSMS(
    `+91${last10}`,
    `SchoolMitra password reset code: ${otp}. Valid for 5 minutes. Do not share this code with anyone.`,
  );

  return { success: true as const, message: GENERIC_REQUEST_MESSAGE };
}

/**
 * Step 2: Constant-time OTP verification.
 * Issues a single-use resetToken strictly bound to the verified allowedUserIds[].
 */
export async function verifyMobileResetOtp(rawInput: {
  mobile: string;
  otp: string;
}) {
  const input = mobileForgotVerifyOtpSchema.parse(rawInput);
  const mobileHash = computeMobileSearchHash(input.mobile);
  const rawStored = await ephemeralGet(pwOtpKey(mobileHash));
  const stored = rawStored ? (JSON.parse(rawStored) as ResetOtpEntry) : null;

  if (!stored || stored.expiresAt <= Date.now()) {
    await ephemeralDelete(pwOtpKey(mobileHash));
    throw new Error("BAD_REQUEST: Invalid or expired verification code.");
  }
  if (stored.attempts >= RESET_OTP_MAX_ATTEMPTS) {
    await ephemeralDelete(pwOtpKey(mobileHash));
    throw new Error("BAD_REQUEST: Too many incorrect attempts. Request a new code.");
  }

  const candidateHex = computeResetOtpHmac(mobileHash, input.otp);
  const a = Buffer.from(stored.hmacHex, "hex");
  const b = Buffer.from(candidateHex, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    stored.attempts += 1;
    if (stored.attempts >= RESET_OTP_MAX_ATTEMPTS) {
      await ephemeralDelete(pwOtpKey(mobileHash));
    } else {
      await ephemeralSet(
        pwOtpKey(mobileHash),
        JSON.stringify(stored),
        Math.max(1, Math.ceil((stored.expiresAt - Date.now()) / 1000)),
      );
    }
    throw new Error("BAD_REQUEST: Invalid or expired verification code.");
  }

  // Consume OTP (single-use)
  await ephemeralDelete(pwOtpKey(mobileHash));

  const matchedUsers = await db.query.users.findMany({
    where: and(
      eq(users.mobileSearchHash, mobileHash),
      eq(users.isActive, true),
      isNull(users.deletedAt),
    ),
    columns: { id: true, email: true, schoolId: true },
  });
  const eligible = matchedUsers.filter((u) => Boolean(u.schoolId));
  if (eligible.length === 0) {
    throw new Error("BAD_REQUEST: Invalid or expired verification code.");
  }

  const allowedUserIds = eligible.map((u) => u.id);
  const schoolIds = [...new Set(eligible.map((u) => u.schoolId!))];
  const schoolRows = await db.query.schools.findMany({
    where: inArray(schools.id, schoolIds),
    columns: { id: true, name: true },
  });
  const schoolMap = new Map(schoolRows.map((s) => [s.id, s.name]));

  const roleLinks = await db
    .select({ userId: userRoles.userId, roleName: roles.name })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(inArray(userRoles.userId, allowedUserIds));
  const roleMap = new Map<string, string>();
  for (const rl of roleLinks) {
    if (!roleMap.has(rl.userId)) roleMap.set(rl.userId, rl.roleName);
  }

  const rawResetToken = crypto.randomBytes(32).toString("base64url");
  await ephemeralSet(
    pwTokenKey(hashResetToken(rawResetToken)),
    JSON.stringify({
      allowedUserIds,
      expiresAt: Date.now() + RESET_TOKEN_TTL_MS,
    }),
    Math.ceil(RESET_TOKEN_TTL_MS / 1000),
  );

  // Safe non-enumerating labels shown ONLY after OTP passes
  const accounts = eligible.map((u) => ({
    accountId: u.id,
    schoolName: schoolMap.get(u.schoolId!) || "School",
    role: roleMap.get(u.id) || "STAFF",
    maskedEmail: maskEmail(u.email),
  }));

  return {
    success: true as const,
    resetToken: rawResetToken,
    accounts,
  };
}

/**
 * Step 3: Enforces resetToken -> allowedUserIds[] binding (prevents IDOR),
 * enforces strongPasswordSchema, updates passwordHash (bcrypt 12),
 * bumps sessionVersion, and revokes all active refresh rows in `sessions`.
 */
export async function completeMobilePasswordReset(
  rawInput: { resetToken: string; accountId: string; newPassword: string },
  auditCtx?: { ipAddress?: string; userAgent?: string },
) {
  const input = mobileForgotResetPasswordSchema.parse(rawInput);
  const key = hashResetToken(input.resetToken);
  const rawRecord = await ephemeralGet(pwTokenKey(key));
  const record = rawRecord ? (JSON.parse(rawRecord) as ResetTokenEntry) : null;

  if (!record || record.expiresAt <= Date.now()) {
    await ephemeralDelete(pwTokenKey(key));
    throw new Error("BAD_REQUEST: Reset session expired. Please verify OTP again.");
  }

  // CRITICAL IDOR GUARD: reject any accountId not bound to this verified OTP
  if (!record.allowedUserIds.includes(input.accountId)) {
    throw new Error(
      "FORBIDDEN: You are not authorized to reset the password for this account.",
    );
  }

  const targetUser = await db.query.users.findFirst({
    where: and(
      eq(users.id, input.accountId),
      eq(users.isActive, true),
      isNull(users.deletedAt),
    ),
    columns: { id: true, email: true, schoolId: true },
  });
  if (!targetUser || !targetUser.schoolId) {
    throw new Error("FORBIDDEN: Account is not eligible for SMS password reset.");
  }

  const passwordHash = await bcrypt.hash(input.newPassword, 12);

  // Consume token before commit (single-use)
  await ephemeralDelete(pwTokenKey(key));

  await db
    .update(users)
    .set({
      passwordHash,
      mustChangePassword: false,
      sessionVersion: sql`COALESCE(${users.sessionVersion}, 1) + 1`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, targetUser.id));

  // Immediately revoke all active refresh sessions
  await db.delete(sessions).where(eq(sessions.userId, targetUser.id));

  await db.insert(auditLogs).values({
    schoolId: targetUser.schoolId,
    userId: targetUser.id,
    userEmail: targetUser.email,
    userRole: "SELF_RESET",
    action: "WRITE",
    tableName: "users",
    recordId: targetUser.id,
    ipAddress: auditCtx?.ipAddress || "0.0.0.0",
    userAgent: auditCtx?.userAgent || "MobilePasswordReset",
    metadata: {
      event: "PASSWORD_RESET_VIA_MOBILE_OTP",
      sessionsRevoked: true,
    },
  });

  return {
    success: true as const,
    message: "Your password has been reset successfully. You can now sign in.",
  };
}

/**
 * Idempotent Node.js backfill utility: decrypts mobileEncrypted and writes
 * keyed HMAC mobileSearchHash for any existing user missing it.
 */
export async function backfillUserMobileSearchHashes(): Promise<{
  scanned: number;
  updated: number;
}> {
  const {
    staff: staffTable,
    persons: personsTable,
    studentFamilyMembers: sfmTable,
  } = await import("@schoolmitra/database/schema");
  const rows = await db.query.users.findMany({
    where: isNull(users.mobileSearchHash),
    columns: { id: true, schoolId: true, mobileEncrypted: true },
  });
  let updated = 0;
  for (const row of rows) {
    let mobile = safeDecrypt(row.mobileEncrypted).trim();
    if (!mobile && row.schoolId) {
      const s = await db.query.staff.findFirst({
        where: and(eq(staffTable.schoolId, row.schoolId), eq(staffTable.userId, row.id)),
        columns: { mobileEncrypted: true },
      });
      mobile = safeDecrypt(s?.mobileEncrypted).trim();
    }
    if (!mobile && row.schoolId) {
      const p = await db.query.persons.findFirst({
        where: and(eq(personsTable.schoolId, row.schoolId), eq(personsTable.userId, row.id)),
        columns: { primaryMobileEncrypted: true },
      });
      mobile = safeDecrypt(p?.primaryMobileEncrypted).trim();
    }
    if (!mobile && row.schoolId) {
      const fam = await db.query.studentFamilyMembers.findFirst({
        where: and(
          eq(sfmTable.schoolId, row.schoolId),
          eq(sfmTable.userId, row.id),
        ),
        columns: { mobileEncrypted: true },
      });
      mobile = safeDecrypt(fam?.mobileEncrypted).trim();
    }
    const last10 = normalizeIndianMobileLast10(mobile);
    if (!/^[6-9]\d{9}$/.test(last10)) continue;
    const setPatch: { mobileSearchHash: string; mobileEncrypted?: string } = {
      mobileSearchHash: computeMobileSearchHash(last10),
    };
    // Keep users.mobileEncrypted consistent when resolved from staff/persons/studentFamilyMembers
    if (!row.mobileEncrypted) {
      setPatch.mobileEncrypted = encryptData(last10);
    }
    await db.update(users).set(setPatch).where(eq(users.id, row.id));
    updated++;
  }
  return { scanned: rows.length, updated };
}
