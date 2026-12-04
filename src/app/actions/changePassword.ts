"use server";

import bcrypt from "bcryptjs";
import { withAuthContext, withTenant } from "@/db";
import { users } from "@/db/schema";
import { requireAuth } from "@/lib/serverAuth";
import { eq, sql } from "drizzle-orm";
import { getRoleConfig } from "@/lib/roleConfig";
import { revokeAllUserSessions } from "@/lib/auth/refreshToken";
import { initiateTenantTotpSetup, confirmTenantTotpSetup } from "@/lib/auth/totp";
import { insertTenantAuditLogSafely } from "@/lib/auditLogger";

export async function forceChangePassword(newPassword: string, confirmPassword: string) {
  try {
    const ctx = await requireAuth();

    if (!newPassword || newPassword.length < 8) {
      return { success: false, message: "Password must be at least 8 characters long." };
    }

    if (!/[A-Z]/.test(newPassword)) {
      return { success: false, message: "Password must contain at least one uppercase letter." };
    }

    if (!/[0-9]/.test(newPassword)) {
      return { success: false, message: "Password must contain at least one number." };
    }

    if (newPassword !== confirmPassword) {
      return { success: false, message: "Passwords do not match." };
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const runScoped = <T>(cb: (tx: any) => Promise<T>) =>
      ctx.schoolId ? withTenant(ctx.schoolId, cb) : withAuthContext(cb);

    const sameAsCurrent = await runScoped(async (tx) => {
      const [u] = await tx
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, ctx.userId))
        .limit(1);
      if (u?.passwordHash && (await bcrypt.compare(newPassword, u.passwordHash))) {
        return true;
      }
      await tx
        .update(users)
        .set({
          passwordHash,
          mustChangePassword: false,
          passwordChangedAt: new Date(),
          sessionVersion: sql`${users.sessionVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, ctx.userId));
      return false;
    });

    if (sameAsCurrent) {
      return {
        success: false,
        message: "New password cannot be the same as your temporary password.",
      };
    }

    await revokeAllUserSessions(ctx.userId).catch(() => {});
    if (ctx.schoolId) {
      await insertTenantAuditLogSafely({
        schoolId: ctx.schoolId,
        userId: ctx.userId,
        userEmail: ctx.email,
        userRole: ctx.role,
        action: "WRITE",
        tableName: "users",
        recordId: ctx.userId,
        metadata: { event: "FORCE_PASSWORD_CHANGED" },
      });
    }

    const roleConfig = getRoleConfig(ctx.role);
    const requiresTotpPrompt = ["SCHOOL_ADMIN", "PRINCIPAL", "HR_MANAGER", "ACCOUNTANT"].includes(ctx.role);

    return {
      success: true,
      email: ctx.email,
      message: requiresTotpPrompt
        ? "Password updated! Next, protect your leadership seat with an Authenticator app."
        : "Password changed successfully! Redirecting to your workspace...",
      redirectUrl: roleConfig.defaultDashboard,
      requiresTotpPrompt,
    };
  } catch (err: any) {
    console.error("Failed to change password:", err);
    return {
      success: false,
      message: err.message || "An unexpected error occurred while updating your password.",
    };
  }
}

export async function initiateMyTotpAction() {
  const ctx = await requireAuth();
  if (!ctx.schoolId) {
    return { success: false as const, message: "Tenant context required." };
  }
  const setup = await initiateTenantTotpSetup(ctx.userId, ctx.schoolId);
  return { success: true as const, ...setup };
}

export async function confirmMyTotpAction(code: string) {
  const ctx = await requireAuth();
  if (!ctx.schoolId) {
    return { success: false as const, message: "Tenant context required." };
  }
  const ok = await confirmTenantTotpSetup(ctx.userId, ctx.schoolId, code);
  if (!ok) {
    return { success: false as const, message: "Invalid 6-digit verification code. Please try again." };
  }
  await insertTenantAuditLogSafely({
    schoolId: ctx.schoolId,
    userId: ctx.userId,
    userEmail: ctx.email,
    userRole: ctx.role,
    action: "WRITE",
    tableName: "users",
    recordId: ctx.userId,
    metadata: { event: "TENANT_TOTP_ENABLED" },
  });
  return {
    success: true as const,
    redirectUrl: getRoleConfig(ctx.role).defaultDashboard,
  };
}
