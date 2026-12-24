import { db } from "@schoolmitra/database";
import { superAdminUsers, users } from "@schoolmitra/database/schema";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/lib/tenant";
import { authenticator } from "otplib";
import { encryptData, decryptData } from "@/lib/encryption";
import QRCode from "qrcode";

export interface TotpSetupResult {
  secret: string;
  qrCodeDataUrl: string;
  otpauthUrl: string;
}

/**
 * Initiates TOTP setup for a SUPER_ADMIN user.
 * Generates an authenticator secret, encrypts it, stores it in DB (with totpEnabled=false),
 * and returns the QR code data URL for scanning in an authenticator app.
 */
export async function initiateTotpSetup(
  superAdminId: string,
  issuer = "SchoolMitra ERP",
): Promise<TotpSetupResult> {
  const [admin] = await db
    .select({
      id: superAdminUsers.id,
      email: superAdminUsers.email,
    })
    .from(superAdminUsers)
    .where(eq(superAdminUsers.id, superAdminId))
    .limit(1);

  if (!admin) {
    throw new Error("Super Admin user not found");
  }

  const secret = authenticator.generateSecret();
  const encryptedSecret = encryptData(secret);
  const otpauthUrl = authenticator.keyuri(admin.email, issuer, secret);
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl);

  await db
    .update(superAdminUsers)
    .set({
      totpSecret: encryptedSecret,
      totpEnabled: false, // Remains disabled until verified with valid code
      updatedAt: new Date(),
    })
    .where(eq(superAdminUsers.id, superAdminId));

  return {
    secret,
    qrCodeDataUrl,
    otpauthUrl,
  };
}

/**
 * Confirms and enables TOTP after verifying a code from the user.
 */
export async function confirmTotpSetup(
  superAdminId: string,
  totpCode: string,
): Promise<boolean> {
  const [admin] = await db
    .select({
      id: superAdminUsers.id,
      totpSecret: superAdminUsers.totpSecret,
    })
    .from(superAdminUsers)
    .where(eq(superAdminUsers.id, superAdminId))
    .limit(1);

  if (!admin || !admin.totpSecret) {
    throw new Error("No pending TOTP setup found for user");
  }

  let secret = admin.totpSecret;
  if (secret.includes(":")) {
    const decrypted = decryptData(secret);
    if (decrypted) secret = decrypted;
  }

  const isValid = authenticator.check(totpCode.trim(), secret);
  if (!isValid) {
    return false;
  }

  await db
    .update(superAdminUsers)
    .set({
      totpEnabled: true,
      updatedAt: new Date(),
    })
    .where(eq(superAdminUsers.id, superAdminId));

  return true;
}

/**
 * Initiates TOTP setup for a tenant user (SCHOOL_ADMIN, PRINCIPAL, HR_MANAGER, etc.)
 * strictly inside withTenant() RLS context.
 */
export async function initiateTenantTotpSetup(
  userId: string,
  schoolId: string,
  issuer = "SchoolMitra ERP",
): Promise<TotpSetupResult> {
  const secret = authenticator.generateSecret();
  const encryptedSecret = encryptData(secret);

  const userRow = await withTenant(schoolId, async (tx) => {
    const [u] = await tx
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.schoolId, schoolId)))
      .limit(1);

    if (!u) {
      throw new Error("Tenant user not found");
    }

    await tx
      .update(users)
      .set({
        totpSecret: encryptedSecret,
        totpEnabled: false,
        updatedAt: new Date(),
      })
      .where(and(eq(users.id, userId), eq(users.schoolId, schoolId)));

    return u;
  });

  const otpauthUrl = authenticator.keyuri(userRow.email, issuer, secret);
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl);

  return { secret, qrCodeDataUrl, otpauthUrl };
}

/**
 * Confirms and enables TOTP for a tenant user inside withTenant() RLS context.
 */
export async function confirmTenantTotpSetup(
  userId: string,
  schoolId: string,
  totpCode: string,
): Promise<boolean> {
  return await withTenant(schoolId, async (tx) => {
    const [u] = await tx
      .select({ id: users.id, totpSecret: users.totpSecret })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.schoolId, schoolId)))
      .limit(1);

    if (!u || !u.totpSecret) {
      throw new Error("No pending TOTP setup found for user");
    }

    let secret = u.totpSecret;
    if (secret.includes(":")) {
      const decrypted = decryptData(secret);
      if (decrypted) secret = decrypted;
    }

    authenticator.options = { ...authenticator.options, window: 1 };
    if (!authenticator.check(totpCode.trim(), secret)) {
      return false;
    }

    await tx
      .update(users)
      .set({
        totpEnabled: true,
        updatedAt: new Date(),
      })
      .where(and(eq(users.id, userId), eq(users.schoolId, schoolId)));

    return true;
  });
}
