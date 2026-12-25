import bcrypt from "bcryptjs";
import { computeMobileSearchHash } from "../auth/mobilePasswordResetService";
import { and, desc, eq, gt, gte, isNull, ne, sql } from "drizzle-orm";
import {
  withAuthContext,
  withPlatformContext,
  withTenant,
  type TenantTransaction,
} from "@schoolmitra/database/tenant";
import { db } from "@schoolmitra/database";
import {
  academicYears,
  auditLogs,
  bellSchedule,
  boardProfiles,
  classSubjects,
  classTeacherAssignments,
  classes,
  consentPurposes,
  consentRecords,
  departments,
  designations,
  drivers,
  feeHeads,
  feeInvoices,
  leaveBalances,
  parentNotificationPreferences,
  persons,
  platformAuditLogs,
  publicResultLookups,
  reportCardSetups,
  resultHolds,
  resultSettings,
  resultSnapshots,
  roles,
  routes,
  routeStops,
  salaryTemplates,
  schoolStewardships,
  schools,
  sections,
  sessions,
  staff,
  staffDocuments,
  studentBusPasses,
  studentDocuments,
  studentFamilyMembers,
  students,
  subjects,
  superAdminUsers,
  userRoles,
  users,
} from "@schoolmitra/database/schema";
import { getCachedSession, requireAuth } from "../serverAuth";
import { getClientRequestContext } from "../requestContext";
import { getRoleConfig } from "../roleConfig";
import { revokeAllUserSessions } from "../auth/refreshToken";
import { confirmTenantTotpSetup, initiateTenantTotpSetup } from "../auth/totp";
import { insertTenantAuditLogSafely } from "../auditLogger";
import { verifyAndClaimParentAccount } from "../parentLinkage";
import { verifyAndClaimStudentAccount } from "../studentAccess";
import { getCanonicalSortOrder } from "../academicOrdering";
import { computeSearchHash, decryptData, encryptData } from "../encryption";
import { seedExamBoardDefaults } from "../examSeeding";
import {
  buildDefaultBellScheduleRows,
  deriveClassGroupsFromClasses,
  type GradingScale,
  type SchoolBoard,
} from "../examBoardBlueprints";
import { normalizeProfessionalTaxState } from "../reference/indiaReferenceData";
import { validateStrongPassword } from "@schoolmitra/validators/passwordPolicy";
import { recordJourneyCompletion } from "../northStarTelemetry";
import { checkRateLimit } from "../rateLimiter";
import { generateEmployeeCode } from "../sequenceGenerator";
import { deleteStorageObject, getPresignedDownloadUrl, uploadBufferToS3 } from "../storage";
import { invalidateTeachingStaffCache } from "../hr/teachingStaffService";
import {
  calculateUserProfileCompleteness,
  type CompletenessResult,
} from "../profileCompleteness";
import {
  normalizeBloodGroupToEnum,
  selfProfileUpdateSchema,
  updateNotificationPreferencesSchema,
  validateMagicBytes,
  type SelfProfileUpdateInput,
  type UpdateNotificationPreferencesInput,
} from "@schoolmitra/validators";

// ─── Force Password Change & Self TOTP ────────────────────────────────────────

export async function forceChangePasswordForActor(
  newPassword: string,
  confirmPassword: string,
) {
  try {
    const ctx = await requireAuth();

    const pwCheck = validateStrongPassword(newPassword);
    if (!pwCheck.valid) {
      return { success: false, message: pwCheck.message || "Password does not meet security requirements." };
    }
    if (newPassword !== confirmPassword) {
      return { success: false, message: "Passwords do not match." };
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const runScoped = <T>(cb: (tx: any) => Promise<T>) =>
      ctx.schoolId ? withTenant(ctx.schoolId, cb) : withAuthContext(cb);

    const checkResult = await runScoped(async (tx) => {
      const [u] = await tx
        .select({
          passwordHash: users.passwordHash,
          mustChangePassword: users.mustChangePassword,
        })
        .from(users)
        .where(eq(users.id, ctx.userId))
        .limit(1);
      if (!u) {
        return "not_found" as const;
      }
      if (!u.mustChangePassword) {
        return "not_required" as const;
      }
      if (u.passwordHash && (await bcrypt.compare(newPassword, u.passwordHash))) {
        return "same_as_current" as const;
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
      return "ok" as const;
    });

    if (checkResult === "not_found") {
      return { success: false, code: "NOT_FOUND" as const, message: "Account not found." };
    }
    if (checkResult === "not_required") {
      return {
        success: false,
        code: "FORBIDDEN" as const,
        message: "Use the Change Password form in your Profile Security tab to update your password.",
      };
    }
    if (checkResult === "same_as_current") {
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
    const requiresTotpPrompt = [
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "HR_MANAGER",
      "ACCOUNTANT",
    ].includes(ctx.role);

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
      message: err?.message || "An unexpected error occurred while updating your password.",
    };
  }
}

export async function initiateMyTotpForActor() {
  const ctx = await requireAuth();
  if (!ctx.schoolId) {
    return { success: false as const, message: "Tenant context required." };
  }
  const setup = await initiateTenantTotpSetup(ctx.userId, ctx.schoolId);
  return { success: true as const, ...setup };
}

export async function changePasswordForActor(input: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
  currentSessionTokenHash?: string | null;
}) {
  try {
    const ctx = await requireAuth();

    const pwCheck = validateStrongPassword(input.newPassword);
    if (!pwCheck.valid) {
      return {
        success: false as const,
        code: "BAD_REQUEST" as const,
        message: pwCheck.message || "Password does not meet security requirements.",
      };
    }
    if (input.newPassword !== input.confirmPassword) {
      return {
        success: false as const,
        code: "BAD_REQUEST" as const,
        message: "Passwords do not match.",
      };
    }
    if (input.newPassword === input.currentPassword) {
      return {
        success: false as const,
        code: "BAD_REQUEST" as const,
        message: "New password must be different from your current password.",
      };
    }

    const isSuperAdmin = ctx.role === "SUPER_ADMIN" && !ctx.schoolId;
    let nextSessionVersion = 1;

    if (isSuperAdmin) {
      const outcome = await withPlatformContext(async (tx) => {
        const [admin] = await tx
          .select({ id: superAdminUsers.id, passwordHash: superAdminUsers.passwordHash })
          .from(superAdminUsers)
          .where(eq(superAdminUsers.id, ctx.userId))
          .limit(1);
        if (!admin?.passwordHash) return "not_found" as const;
        const ok = await bcrypt.compare(input.currentPassword, admin.passwordHash);
        if (!ok) return "wrong_password" as const;

        const passwordHash = await bcrypt.hash(input.newPassword, 12);
        await tx
          .update(superAdminUsers)
          .set({ passwordHash, updatedAt: new Date() })
          .where(eq(superAdminUsers.id, ctx.userId));
        return "ok" as const;
      });
      if (outcome !== "ok") {
        return {
          success: false as const,
          code: outcome === "wrong_password" ? ("FORBIDDEN" as const) : ("NOT_FOUND" as const),
          message:
            outcome === "wrong_password"
              ? "Current password is incorrect."
              : "Account not found.",
        };
      }
      const reqCtx = getClientRequestContext();
      await withPlatformContext((tx) =>
        tx.insert(platformAuditLogs).values({
          superAdminId: ctx.userId,
          superAdminEmail: ctx.email,
          action: "SUPER_ADMIN_PASSWORD_CHANGED",
          ipAddress: reqCtx.ipAddress,
          afterSnapshot: { userId: ctx.userId },
        }),
      ).catch(() => {});
    } else {
      const runScoped = <T>(cb: (tx: any) => Promise<T>) =>
        ctx.schoolId ? withTenant(ctx.schoolId, cb) : withAuthContext(cb);

      const outcome = await runScoped(async (tx) => {
        const [u] = await tx
          .select({
            id: users.id,
            passwordHash: users.passwordHash,
            sessionVersion: users.sessionVersion,
          })
          .from(users)
          .where(eq(users.id, ctx.userId))
          .limit(1);
        if (!u?.passwordHash) return { status: "not_found" as const };
        const ok = await bcrypt.compare(input.currentPassword, u.passwordHash);
        if (!ok) return { status: "wrong_password" as const };

        const passwordHash = await bcrypt.hash(input.newPassword, 12);
        const [updated] = await tx
          .update(users)
          .set({
            passwordHash,
            mustChangePassword: false,
            passwordChangedAt: new Date(),
            sessionVersion: sql`${users.sessionVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(users.id, ctx.userId))
          .returning({ sessionVersion: users.sessionVersion });

        if (input.currentSessionTokenHash) {
          await tx
            .update(sessions)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(sessions.userId, ctx.userId),
                isNull(sessions.revokedAt),
                ne(sessions.sessionToken, input.currentSessionTokenHash),
              ),
            );
        }

        return {
          status: "ok" as const,
          sessionVersion: updated?.sessionVersion ?? (u.sessionVersion || 0) + 1,
        };
      });

      if (outcome.status !== "ok") {
        return {
          success: false as const,
          code: outcome.status === "wrong_password" ? ("FORBIDDEN" as const) : ("NOT_FOUND" as const),
          message:
            outcome.status === "wrong_password"
              ? "Current password is incorrect."
              : "Account not found.",
        };
      }
      nextSessionVersion = outcome.sessionVersion;

      if (ctx.schoolId) {
        await insertTenantAuditLogSafely({
          schoolId: ctx.schoolId,
          userId: ctx.userId,
          userEmail: "[audit-redacted]",
          userRole: ctx.role,
          action: "WRITE",
          tableName: "users",
          recordId: ctx.userId,
          purposeId: "self_password_change",
          metadata: { event: "PASSWORD_CHANGED", revokedOtherSessions: true },
        });
      }
    }

    return {
      success: true as const,
      sessionVersion: nextSessionVersion,
      message: "Password updated successfully. All other devices have been signed out.",
    };
  } catch (err: any) {
    return {
      success: false as const,
      code: "INTERNAL_SERVER_ERROR" as const,
      message: err?.message || "Failed to update password.",
    };
  }
}

export async function listMySessionsForActor(currentTokenHash?: string | null) {
  const ctx = await requireAuth();
  const now = new Date();
  const rows = await db
    .select({
      id: sessions.id,
      ipAddress: sessions.ipAddress,
      userAgent: sessions.userAgent,
      createdAt: sessions.createdAt,
      expiresAt: sessions.expiresAt,
      sessionToken: sessions.sessionToken,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, ctx.userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
      ),
    )
    .orderBy(desc(sessions.createdAt))
    .limit(20);

  return rows.map((r) => ({
    id: r.id,
    ipAddress: r.ipAddress || "Unknown",
    userAgent: r.userAgent || "Unknown device",
    createdAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    isCurrentSession: Boolean(currentTokenHash && r.sessionToken === currentTokenHash),
  }));
}

export async function revokeMySessionForActor(
  sessionId: string,
  currentTokenHash?: string | null,
) {
  const ctx = await requireAuth();
  const [target] = await db
    .select({ id: sessions.id, sessionToken: sessions.sessionToken })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, ctx.userId), isNull(sessions.revokedAt)))
    .limit(1);

  if (!target) {
    return { success: false as const, error: "Session not found." };
  }
  if (currentTokenHash && target.sessionToken === currentTokenHash) {
    return {
      success: false as const,
      error: "Cannot revoke your current active session. Use Sign Out instead.",
    };
  }
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, ctx.userId)));

  return { success: true as const };
}

export async function revokeAllOtherSessionsForActor(currentTokenHash?: string | null) {
  const ctx = await requireAuth();
  if (currentTokenHash) {
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.userId, ctx.userId),
          isNull(sessions.revokedAt),
          ne(sessions.sessionToken, currentTokenHash),
        ),
      );
  } else {
    await revokeAllUserSessions(ctx.userId);
  }
  return { success: true as const };
}

export async function getMySecurityEventsForActor() {
  const ctx = await requireAuth();
  if (ctx.role === "SUPER_ADMIN" && !ctx.schoolId) {
    const rows = await withPlatformContext((tx) =>
      tx
        .select({
          id: platformAuditLogs.id,
          action: platformAuditLogs.action,
          ipAddress: platformAuditLogs.ipAddress,
          createdAt: platformAuditLogs.createdAt,
        })
        .from(platformAuditLogs)
        .where(eq(platformAuditLogs.superAdminId, ctx.userId))
        .orderBy(desc(platformAuditLogs.createdAt))
        .limit(15),
    );
    return rows.map((r) => ({
      id: r.id,
      action: r.action,
      ipAddress: r.ipAddress || "—",
      createdAt: r.createdAt.toISOString(),
    }));
  }
  if (!ctx.schoolId) return [];
  const rows = await withTenant(ctx.schoolId, (tx) =>
    tx
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        tableName: auditLogs.tableName,
        purposeId: auditLogs.purposeId,
        ipAddress: auditLogs.ipAddress,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(and(eq(auditLogs.schoolId, ctx.schoolId!), eq(auditLogs.userId, ctx.userId)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(15),
  );
  return rows.map((r) => ({
    id: r.id,
    action: r.purposeId || `${r.action} (${r.tableName})`,
    ipAddress: r.ipAddress || "—",
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function updateMyNotificationPreferencesForActor(
  input: UpdateNotificationPreferencesInput,
) {
  const ctx = await requireAuth();
  if (ctx.role !== "PARENT" || !ctx.schoolId) {
    return { success: false as const, error: "Notification preferences are available for Parent accounts." };
  }
  const validated = updateNotificationPreferencesSchema.parse(input);
  await withTenant(ctx.schoolId, async (tx) => {
    const existing = await tx.query.parentNotificationPreferences.findFirst({
      where: and(
        eq(parentNotificationPreferences.schoolId, ctx.schoolId!),
        eq(parentNotificationPreferences.parentUserId, ctx.userId),
      ),
    });
    if (existing) {
      await tx
        .update(parentNotificationPreferences)
        .set({
          tierOptOuts: validated.tierOptOuts ?? existing.tierOptOuts,
          quietHoursStart:
            validated.quietHoursStart !== undefined && validated.quietHoursStart !== null
              ? validated.quietHoursStart
              : existing.quietHoursStart,
          quietHoursEnd:
            validated.quietHoursEnd !== undefined && validated.quietHoursEnd !== null
              ? validated.quietHoursEnd
              : existing.quietHoursEnd,
          updatedAt: new Date(),
        })
        .where(eq(parentNotificationPreferences.id, existing.id));
    } else {
      await tx.insert(parentNotificationPreferences).values({
        schoolId: ctx.schoolId!,
        parentUserId: ctx.userId,
        tierOptOuts: validated.tierOptOuts ?? [],
        quietHoursStart: validated.quietHoursStart ?? "21:00",
        quietHoursEnd: validated.quietHoursEnd ?? "07:00",
      });
    }
  });
  return { success: true as const };
}

export async function confirmMyTotpForActor(code: string) {
  const ctx = await requireAuth();
  if (!ctx.schoolId) {
    return { success: false as const, message: "Tenant context required." };
  }
  const ok = await confirmTenantTotpSetup(ctx.userId, ctx.schoolId, code);
  if (!ok) {
    return {
      success: false as const,
      message: "Invalid 6-digit verification code. Please try again.",
    };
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

const TOTP_RESET_ALLOWED_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "HR_MANAGER",
]);

export async function adminResetTotpForActor(input: {
  targetUserId: string;
  targetSchoolId?: string | undefined;
  reason: string;
}) {
  const ctx = await requireAuth();
  if (!TOTP_RESET_ALLOWED_ROLES.has(ctx.role)) {
    return {
      success: false as const,
      code: "FORBIDDEN" as const,
      message: "You do not have permission to reset 2FA for another user.",
    };
  }

  const cleanReason = input.reason.trim();
  if (cleanReason.length < 5) {
    return {
      success: false as const,
      code: "BAD_REQUEST" as const,
      message: "Please provide a short reason (at least 5 characters) for resetting 2FA.",
    };
  }

  // Prevent self-reset via admin endpoint (must go through another authorized admin)
  if (input.targetUserId === ctx.userId) {
    return {
      success: false as const,
      code: "FORBIDDEN" as const,
      message: "You cannot reset your own 2FA using the admin reset procedure.",
    };
  }

  let effectiveSchoolId: string | null = null;
  if (ctx.role === "SUPER_ADMIN") {
    if (input.targetSchoolId) {
      effectiveSchoolId = input.targetSchoolId;
    } else {
      const [found] = await withAuthContext(async (tx) => {
        return await tx
          .select({ schoolId: users.schoolId })
          .from(users)
          .where(eq(users.id, input.targetUserId))
          .limit(1);
      });
      effectiveSchoolId = found?.schoolId ?? null;
    }
  } else {
    // Tenant-scoped admins are strictly locked to their own verified schoolId
    if (!ctx.schoolId) {
      return {
        success: false as const,
        code: "FORBIDDEN" as const,
        message: "Tenant context required.",
      };
    }
    if (input.targetSchoolId && input.targetSchoolId !== ctx.schoolId) {
      return {
        success: false as const,
        code: "FORBIDDEN" as const,
        message: "Cross-tenant 2FA reset is not permitted.",
      };
    }
    effectiveSchoolId = ctx.schoolId;
  }

  if (!effectiveSchoolId) {
    return {
      success: false as const,
      code: "NOT_FOUND" as const,
      message: "Target tenant user not found.",
    };
  }

  const updated = await withTenant(effectiveSchoolId, async (tx) => {
    const [row] = await tx
      .update(users)
      .set({
        totpEnabled: false,
        totpSecret: null,
        sessionVersion: sql`${users.sessionVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(users.id, input.targetUserId),
          eq(users.schoolId, effectiveSchoolId!),
        ),
      )
      .returning({
        id: users.id,
        email: users.email,
        sessionVersion: users.sessionVersion,
      });
    return row ?? null;
  });

  if (!updated) {
    return {
      success: false as const,
      code: "NOT_FOUND" as const,
      message: "User not found in the target school.",
    };
  }

  try {
    await revokeAllUserSessions(updated.id);
  } catch (err) {
    console.error("[adminResetTotp] Failed to revoke refresh sessions:", err);
  }

  await insertTenantAuditLogSafely({
    schoolId: effectiveSchoolId,
    userId: ctx.userId,
    userEmail: ctx.email,
    userRole: ctx.role,
    action: "WRITE",
    tableName: "users",
    recordId: updated.id,
    metadata: {
      event: "TENANT_TOTP_RESET_BY_ADMIN",
      targetUserEmail: updated.email,
      reason: cleanReason.slice(0, 200),
      sessionVersion: updated.sessionVersion,
    },
  });

  return {
    success: true as const,
    userId: updated.id,
    message: "Two-factor authentication has been reset and active sessions were revoked.",
  };
}

// ─── Public Account Claim ─────────────────────────────────────────────────────

export async function claimParentAccountPublic(data: {
  token: string;
  newPassword: string;
  confirmPassword: string;
}) {
  try {
    const { token, newPassword, confirmPassword } = data;
    if (!token || !token.trim()) {
      return { success: false, message: "Claim token is missing. Please use the valid claim link." };
    }
    const pwCheck = validateStrongPassword(newPassword);
    if (!pwCheck.valid) {
      return { success: false, message: pwCheck.message || "Password does not meet security requirements." };
    }
    if (newPassword !== confirmPassword) {
      return { success: false, message: "Passwords do not match." };
    }

    const reqCtx = getClientRequestContext();
    const result = await verifyAndClaimParentAccount({
      token: token.trim(),
      newPassword,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
    });

    return {
      success: true,
      email: result.email,
      userId: result.userId,
      message: result.message,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to verify and claim parent account.",
    };
  }
}

export async function claimStudentAccountPublic(data: {
  admissionNumber: string;
  dateOfBirth: string;
  token: string;
  newPassword: string;
  confirmPassword: string;
}) {
  try {
    const { admissionNumber, dateOfBirth, token, newPassword, confirmPassword } = data;
    if (!token || !token.trim()) {
      return { success: false, message: "Claim token is missing. Please use the valid claim link." };
    }
    if (!admissionNumber || !admissionNumber.trim()) {
      return { success: false, message: "Admission number is required." };
    }
    if (!dateOfBirth) {
      return { success: false, message: "Date of birth is required for verification." };
    }
    const pwCheck = validateStrongPassword(newPassword);
    if (!pwCheck.valid) {
      return { success: false, message: pwCheck.message || "Password does not meet security requirements." };
    }
    if (newPassword !== confirmPassword) {
      return { success: false, message: "Passwords do not match." };
    }

    const reqCtx = getClientRequestContext();
    const result = await verifyAndClaimStudentAccount({
      admissionNumber: admissionNumber.trim(),
      dateOfBirth,
      claimToken: token.trim(),
      newPassword,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
    });

    return {
      success: true,
      userId: result.userId,
      email: result.email,
      message: result.message,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to verify and claim student account.",
    };
  }
}

// ─── Public School Onboarding ──────────────────────────────────────────────────

export interface ClassSetupItem {
  gradeLevel: string;
  displayName: string;
  sections: string[];
  subjectCodes?: string[] | undefined;
}

export interface SubjectSetupItem {
  name: string;
  code: string;
  subjectType: "THEORY" | "PRACTICAL" | "CO_SCHOLASTIC" | "LANGUAGE" | "ACTIVITY";
  applicableClassGroups?: string[] | undefined;
}

export interface FeeHeadSetupItem {
  name: string;
  code: string;
  category: "RECURRING" | "ONE_TIME" | "OPTIONAL";
  headType:
    | "TUITION"
    | "ADMISSION"
    | "TRANSPORT"
    | "HOSTEL"
    | "LAB"
    | "LIBRARY"
    | "EXAM"
    | "EXAMINATION"
    | "MISCELLANEOUS";
  isRefundable?: boolean | undefined;
}

export interface ComprehensiveOnboardPayload {
  academicYearLabel: string;
  startDate: string;
  endDate: string;
  schoolName: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  stateCode?: string | undefined;
  selectedStreams?: string[] | undefined;
  attendanceModesByWing?:
    | Partial<
        Record<
          "NURSERY_UKG" | "CLASS_1_5" | "CLASS_6_8" | "CLASS_9_10" | "CLASS_11_12",
          "ONCE_DAILY" | "EVERY_PERIOD"
        >
      >
    | undefined;
  udiseCode: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
  principalName?: string | undefined;
  currencySymbol?: string | undefined;
  classesSetup: ClassSetupItem[];
  subjectsSetup: SubjectSetupItem[];
  feeHeadsSetup: FeeHeadSetupItem[];
  gradingScale?: "CBSE_9_POINT" | "PERCENTAGE" | "GPA" | undefined;
  loadExamDefaults?: boolean | undefined;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
}

export async function registerSchoolTenantPublic(payload: ComprehensiveOnboardPayload) {
  try {
    let clientIp = "test-or-cli";
    try {
      clientIp = getClientRequestContext().ipAddress || "unknown";
    } catch {
      // Ignore outside request context
    }
    if (clientIp !== "test-or-cli" && clientIp !== "unknown") {
      const allowed = await checkRateLimit(`rate:onboard:${clientIp}`, 10, 60_000);
      if (!allowed) {
        return {
          success: false,
          message: "Too many school registration attempts. Please wait a minute and try again.",
        };
      }
    }

    const {
      academicYearLabel = "2026-27",
      startDate = "2026-04-01",
      endDate = "2027-03-31",
      schoolName,
      board = "CBSE",
      stateCode,
      selectedStreams,
      udiseCode,
      address,
      city,
      state,
      pincode,
      phone,
      email,
      principalName,
      classesSetup = [],
      subjectsSetup = [],
      feeHeadsSetup = [],
      gradingScale,
      loadExamDefaults = true,
      adminName,
      adminEmail,
      adminPassword,
    } = payload;

    const validBoards: readonly SchoolBoard[] = ["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"];
    const resolvedBoard: SchoolBoard = validBoards.includes(board) ? board : "CBSE";
    const validScales: readonly GradingScale[] = ["CBSE_9_POINT", "PERCENTAGE", "GPA"];
    const resolvedScale: GradingScale | undefined =
      gradingScale && validScales.includes(gradingScale) ? gradingScale : undefined;

    if (!schoolName || !udiseCode || !adminEmail || !adminPassword) {
      return { success: false, message: "Required fields missing." };
    }
    const adminPwCheck = validateStrongPassword(adminPassword);
    if (!adminPwCheck.valid) {
      return { success: false, message: adminPwCheck.message || "Admin password does not meet security requirements." };
    }

    const existingSchool = await withPlatformContext(async (tx) => {
      return await tx.query.schools.findFirst({
        where: eq(schools.udiseCode, udiseCode),
      });
    });
    if (existingSchool) {
      return {
        success: false,
        message: `School with UDISE code '${udiseCode}' is already registered.`,
      };
    }

    return await db.transaction(async (tx) => {
      const [newSchool] = await tx
        .insert(schools)
        .values({
          name: schoolName,
          board: board as any,
          udiseCode,
          address,
          city,
          state,
          pincode,
          phone,
          email,
          principalName: principalName || adminName,
          establishedYear: new Date().getFullYear(),
          isActive: true,
          featureFlags: {
            attendancePolicy: {
              byWing: {
                NURSERY_UKG: "ONCE_DAILY",
                CLASS_1_5: "ONCE_DAILY",
                CLASS_6_8: "ONCE_DAILY",
                CLASS_9_10: "EVERY_PERIOD",
                CLASS_11_12: "EVERY_PERIOD",
                ...(payload.attendanceModesByWing || {}),
              },
            },
          },
        })
        .returning();

      if (!newSchool) throw new Error("Failed to provision school record.");

      await tx.execute(sql`SELECT set_config('app.current_school_id', ${newSchool.id}, true)`);

      const [newYear] = await tx
        .insert(academicYears)
        .values({
          schoolId: newSchool.id,
          label: academicYearLabel,
          startDate: new Date(startDate),
          endDate: new Date(endDate),
          isActive: true,
        })
        .returning();

      if (!newYear) throw new Error("Failed to provision academic year.");

      const normalizedUdise = /^\d{11}$/.test(udiseCode) ? udiseCode : null;
      await tx
        .insert(boardProfiles)
        .values({
          schoolId: newSchool.id,
          board: resolvedBoard,
          udiseCode: normalizedUdise,
          statePortalCode: stateCode || null,
          isActive: true,
          settings: {
            stateCode: stateCode || null,
            selectedStreams: selectedStreams || [],
            seededFromOnboarding: true,
          },
        })
        .onConflictDoNothing();

      const rawClasses: ClassSetupItem[] =
        classesSetup.length > 0
          ? classesSetup
          : [
              { gradeLevel: "NURSERY", displayName: "Nursery", sections: ["A"] },
              { gradeLevel: "LKG", displayName: "LKG", sections: ["A"] },
              { gradeLevel: "UKG", displayName: "UKG", sections: ["A"] },
              { gradeLevel: "CLASS_1", displayName: "Class 1", sections: ["A"] },
              { gradeLevel: "CLASS_2", displayName: "Class 2", sections: ["A"] },
              { gradeLevel: "CLASS_3", displayName: "Class 3", sections: ["A"] },
              { gradeLevel: "CLASS_4", displayName: "Class 4", sections: ["A"] },
              { gradeLevel: "CLASS_5", displayName: "Class 5", sections: ["A"] },
              { gradeLevel: "CLASS_6", displayName: "Class 6", sections: ["A"] },
              { gradeLevel: "CLASS_7", displayName: "Class 7", sections: ["A"] },
              { gradeLevel: "CLASS_8", displayName: "Class 8", sections: ["A"] },
              { gradeLevel: "CLASS_9", displayName: "Class 9", sections: ["A"] },
              { gradeLevel: "CLASS_10", displayName: "Class 10", sections: ["A"] },
            ];

      const sortedClasses = [...rawClasses].sort((a, b) => {
        const orderA = getCanonicalSortOrder(a.gradeLevel, a.displayName);
        const orderB = getCanonicalSortOrder(b.gradeLevel, b.displayName);
        return orderA - orderB;
      });

      const validGradeLevels = new Set([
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
      ]);

      for (let i = 0; i < sortedClasses.length; i++) {
        const clsItem = sortedClasses[i]!;
        let resolvedGradeLevel = clsItem.gradeLevel.toUpperCase().trim();
        if (!validGradeLevels.has(resolvedGradeLevel)) {
          const numMatch = resolvedGradeLevel.match(/\d+/);
          if (numMatch && validGradeLevels.has(`CLASS_${numMatch[0]}`)) {
            resolvedGradeLevel = `CLASS_${numMatch[0]}`;
          } else if (resolvedGradeLevel.includes("NURS")) {
            resolvedGradeLevel = "NURSERY";
          } else if (resolvedGradeLevel.includes("LKG")) {
            resolvedGradeLevel = "LKG";
          } else if (resolvedGradeLevel.includes("UKG")) {
            resolvedGradeLevel = "UKG";
          } else {
            resolvedGradeLevel = "CLASS_1";
          }
        }

        const [cls] = await tx
          .insert(classes)
          .values({
            schoolId: newSchool.id,
            academicYearId: newYear.id,
            gradeLevel: resolvedGradeLevel as any,
            displayName: clsItem.displayName,
            sortOrder: i + 1,
            isActive: true,
          })
          .returning();

        if (cls) {
          const secList = clsItem.sections.length > 0 ? clsItem.sections : ["A"];
          for (const secName of secList) {
            await tx.insert(sections).values({
              schoolId: newSchool.id,
              classId: cls.id,
              name: secName,
              capacity: 40,
              isActive: true,
            });
          }
        }
      }

      let examSeedResult = {
        insertedExamTypes: 0,
        insertedGradeRules: 0,
        insertedCocurricular: 0,
        skipped: 0,
      };
      if (loadExamDefaults !== false) {
        const activeClassGroups = deriveClassGroupsFromClasses(sortedClasses);
        examSeedResult = await seedExamBoardDefaults(
          newSchool.id,
          resolvedBoard,
          resolvedScale,
          tx,
          { activeClassGroups },
        );
      }

      const defaultSubjects: SubjectSetupItem[] =
        subjectsSetup.length > 0
          ? subjectsSetup
          : [
              { name: "English Language & Literature", code: "ENG", subjectType: "LANGUAGE" },
              { name: "Hindi Course A", code: "HIN", subjectType: "LANGUAGE" },
              { name: "Mathematics", code: "MATH", subjectType: "THEORY" },
              { name: "General Science", code: "SCI", subjectType: "THEORY" },
              { name: "Social Science", code: "SST", subjectType: "THEORY" },
              { name: "Computer Science & IT", code: "CS", subjectType: "PRACTICAL" },
              { name: "Environmental Studies", code: "EVS", subjectType: "THEORY" },
              { name: "Physical Education", code: "PED", subjectType: "ACTIVITY" },
            ];

      for (const sub of defaultSubjects) {
        await tx
          .insert(subjects)
          .values({
            schoolId: newSchool.id,
            name: sub.name,
            code: sub.code || sub.name.substring(0, 4).toUpperCase(),
            subjectType: sub.subjectType || "THEORY",
            maxMarks: 100,
            passingMarks: 33,
            isActive: true,
          })
          .onConflictDoNothing();
      }

      const createdClassesList = await tx
        .select({ id: classes.id, displayName: classes.displayName, gradeLevel: classes.gradeLevel })
        .from(classes)
        .where(eq(classes.schoolId, newSchool.id));

      const bellRows = buildDefaultBellScheduleRows(
        newSchool.id,
        resolvedBoard,
        null,
        createdClassesList,
      );
      if (bellRows.length > 0) {
        await tx.insert(bellSchedule).values(bellRows).onConflictDoNothing();
      }

      const createdSubjectsList = await tx
        .select({ id: subjects.id, code: subjects.code })
        .from(subjects)
        .where(eq(subjects.schoolId, newSchool.id));

      if (createdClassesList.length > 0 && createdSubjectsList.length > 0) {
        const subjectCodeToId = new Map(createdSubjectsList.map((s) => [s.code, s.id]));
        const mappingsToInsert: Array<{
          schoolId: string;
          classId: string;
          subjectId: string;
          periodsPerWeek: number;
          isElective: boolean;
        }> = [];

        for (const cls of createdClassesList) {
          const matchingSetup = sortedClasses.find(
            (sc) => sc.displayName === cls.displayName || sc.gradeLevel === cls.gradeLevel,
          );

          if (matchingSetup?.subjectCodes && matchingSetup.subjectCodes.length > 0) {
            for (const code of matchingSetup.subjectCodes) {
              const subId = subjectCodeToId.get(code);
              if (subId) {
                mappingsToInsert.push({
                  schoolId: newSchool.id,
                  classId: cls.id,
                  subjectId: subId,
                  periodsPerWeek: 5,
                  isElective: false,
                });
              }
            }
          } else {
            for (const sub of createdSubjectsList) {
              mappingsToInsert.push({
                schoolId: newSchool.id,
                classId: cls.id,
                subjectId: sub.id,
                periodsPerWeek: 5,
                isElective: false,
              });
            }
          }
        }

        if (mappingsToInsert.length > 0) {
          await tx.insert(classSubjects).values(mappingsToInsert).onConflictDoNothing();
        }
      }

      const defaultFeeHeads: FeeHeadSetupItem[] =
        feeHeadsSetup.length > 0
          ? feeHeadsSetup
          : [
              { name: "Tuition Fee", code: "TUT", category: "RECURRING", headType: "TUITION" },
              { name: "Science & Computer Lab Fee", code: "LAB", category: "RECURRING", headType: "LAB" },
              { name: "Library & Resource Hub", code: "LIB", category: "RECURRING", headType: "LIBRARY" },
              { name: "Transport Fee (Opt-In)", code: "TRN", category: "OPTIONAL", headType: "TRANSPORT" },
              { name: "Admission Fee", code: "ADM", category: "ONE_TIME", headType: "ADMISSION" },
              {
                name: "Refundable Caution Deposit",
                code: "CAU",
                category: "ONE_TIME",
                headType: "MISCELLANEOUS",
                isRefundable: true,
              },
            ];

      for (let i = 0; i < defaultFeeHeads.length; i++) {
        const head = defaultFeeHeads[i]!;
        await tx.insert(feeHeads).values({
          schoolId: newSchool.id,
          name: head.name,
          code: head.code || `FH_${i + 1}`,
          priority: i + 1,
          category: head.category as any,
          headType: (head.headType === "EXAMINATION" ? "EXAM" : head.headType) as any,
          discountEligible: head.headType === "TUITION" || head.headType === "LAB",
          isRefundable: head.isRefundable || false,
          isActive: true,
        });
      }

      const standardDepartments = [
        { name: "School-Wide Administration", key: "ADMIN" },
        { name: "Pre-Primary Academic Department", key: "PRE_PRI" },
        { name: "Primary Academic Department", key: "PRI" },
        { name: "Middle School Academic Department", key: "MID" },
        { name: "High School Academic Department", key: "HIGH" },
        { name: "Finance & Accounts", key: "FIN" },
        { name: "Human Resources", key: "HR" },
        { name: "Library & Information Hub", key: "LIB" },
        { name: "Transport & Fleet Logistics", key: "TRN" },
        { name: "IT & Educational Technology", key: "IT" },
        { name: "Sports & Physical Education", key: "SPORTS" },
        { name: "Facilities & Campus Operations", key: "OPS" },
      ];

      const createdDepts = await tx
        .insert(departments)
        .values(
          standardDepartments.map((d) => ({
            schoolId: newSchool.id,
            name: d.name,
            isActive: true,
          })),
        )
        .returning();

      const deptMap: Record<string, string> = {};
      for (let i = 0; i < standardDepartments.length; i++) {
        const item = standardDepartments[i]!;
        const created = createdDepts[i];
        if (created) {
          deptMap[item.key] = created.id;
        }
      }

      const standardDesignations = [
        { name: "Principal", deptKey: "ADMIN", isTeaching: false, mappedRole: "PRINCIPAL" },
        { name: "Vice Principal", deptKey: "ADMIN", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Academic Coordinator", deptKey: "ADMIN", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Head of Department (HoD)", deptKey: "ADMIN", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Pre-Primary Teacher (PRT)", deptKey: "PRE_PRI", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Primary Teacher (PRT)", deptKey: "PRI", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Trained Graduate Teacher (TGT) - Science", deptKey: "MID", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Trained Graduate Teacher (TGT) - Mathematics", deptKey: "MID", isTeaching: true, mappedRole: "TEACHER" },
        { name: "High School Teacher (TGT) - Physics", deptKey: "HIGH", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Chief Accountant / Bursar", deptKey: "FIN", isTeaching: false, mappedRole: "ACCOUNTANT" },
        { name: "HR Manager / Executive", deptKey: "HR", isTeaching: false, mappedRole: "HR_MANAGER" },
        { name: "Head Librarian", deptKey: "LIB", isTeaching: false, mappedRole: "LIBRARIAN" },
        { name: "Transport Operations Manager", deptKey: "TRN", isTeaching: false, mappedRole: "TRANSPORT_MANAGER" },
        { name: "System Administrator / IT Support", deptKey: "IT", isTeaching: false, mappedRole: "SCHOOL_ADMIN" },
      ];

      let adminDesigId: string | undefined;
      for (const des of standardDesignations) {
        const deptId = deptMap[des.deptKey] || createdDepts[0]?.id;
        if (deptId) {
          const [insertedDesig] = await tx
            .insert(designations)
            .values({
              schoolId: newSchool.id,
              departmentId: deptId,
              name: des.name,
              mappedRole: des.mappedRole,
              isTeaching: des.isTeaching,
              isActive: true,
            })
            .onConflictDoNothing()
            .returning({ id: designations.id });
          if (des.mappedRole === "SCHOOL_ADMIN" && insertedDesig) {
            adminDesigId = insertedDesig.id;
          }
        }
      }

      const defaultTaxState = (state && normalizeProfessionalTaxState(state)) || "DL";
      const defaultTemplates = [
        { name: "Standard Teaching Faculty", basicPercent: "50.00", daPercent: "10.00", hraPercent: "20.00", pfEmployeePercent: "12.00", pfEmployerPercent: "12.00", esiApplicable: false, professionalTaxState: defaultTaxState },
        { name: "Admin Cadre", basicPercent: "45.00", daPercent: "10.00", hraPercent: "25.00", pfEmployeePercent: "12.00", pfEmployerPercent: "12.00", esiApplicable: false, professionalTaxState: defaultTaxState },
        { name: "Support Staff", basicPercent: "60.00", daPercent: "15.00", hraPercent: "15.00", pfEmployeePercent: "12.00", pfEmployerPercent: "12.00", esiApplicable: true, professionalTaxState: defaultTaxState },
        { name: "Fixed Contract Staff", basicPercent: "100.00", daPercent: "0.00", hraPercent: "0.00", pfEmployeePercent: "0.00", pfEmployerPercent: "0.00", esiApplicable: false, professionalTaxState: defaultTaxState },
      ];

      for (const tpl of defaultTemplates) {
        await tx
          .insert(salaryTemplates)
          .values({
            schoolId: newSchool.id,
            name: tpl.name,
            basicPercent: tpl.basicPercent,
            daPercent: tpl.daPercent,
            hraPercent: tpl.hraPercent,
            pfEmployeePercent: tpl.pfEmployeePercent,
            pfEmployerPercent: tpl.pfEmployerPercent,
            esiApplicable: tpl.esiApplicable,
            professionalTaxState: tpl.professionalTaxState,
            isActive: true,
          })
          .onConflictDoNothing();
      }

      const systemRoles = [
        { name: "SCHOOL_ADMIN", displayName: "School Administrator", isSystemRole: true },
        { name: "PRINCIPAL", displayName: "Principal", isSystemRole: true },
        { name: "HR_MANAGER", displayName: "HR & Payroll Manager", isSystemRole: true },
        { name: "TEACHER", displayName: "Educator / Teacher", isSystemRole: true },
        { name: "ACCOUNTANT", displayName: "Accountant", isSystemRole: true },
        { name: "LIBRARIAN", displayName: "Librarian", isSystemRole: true },
        { name: "TRANSPORT_MANAGER", displayName: "Transport Operations Manager", isSystemRole: true },
        { name: "PARENT", displayName: "Parent / Guardian", isSystemRole: true },
        { name: "STUDENT", displayName: "Student", isSystemRole: true },
        { name: "DRIVER", displayName: "Bus Driver", isSystemRole: true },
      ];

      const createdRoles = await tx
        .insert(roles)
        .values(
          systemRoles.map((r) => ({
            schoolId: newSchool.id,
            name: r.name as any,
            displayName: r.displayName,
            isSystemRole: r.isSystemRole,
          })),
        )
        .returning();

      const schoolAdminRole = createdRoles.find((r) => r.name === "SCHOOL_ADMIN");

      const passwordHash = await bcrypt.hash(adminPassword, 12);
      const [adminUser] = await tx
        .insert(users)
        .values({
          schoolId: newSchool.id,
          email: adminEmail.toLowerCase().trim(),
          passwordHash,
          isActive: true,
          isEmailVerified: true,
        })
        .returning();

      if (adminUser) {
        const nameParts = adminName.trim().split(/\s+/);
        const adminFirstName = nameParts[0] || "School";
        const adminLastName = nameParts.slice(1).join(" ") || "Admin";

        await tx.insert(persons).values({
          schoolId: newSchool.id,
          userId: adminUser.id,
          primaryType: "STAFF",
          firstNameEncrypted: encryptData(adminFirstName),
          lastNameEncrypted: encryptData(adminLastName),
          firstNameSearchHash: computeSearchHash(adminFirstName),
          lastNameSearchHash: computeSearchHash(adminLastName),
          gender: "OTHER",
          primaryEmailEncrypted: encryptData(adminEmail.toLowerCase().trim()),
          primaryMobileEncrypted: phone ? encryptData(phone) : null,
          isActive: true,
        });

        if (schoolAdminRole) {
          await tx.insert(userRoles).values({
            userId: adminUser.id,
            roleId: schoolAdminRole.id,
            schoolId: newSchool.id,
          });
        }

        const adminDeptId = deptMap["ADMIN"] || deptMap["IT"] || createdDepts[0]?.id;
        if (adminDeptId && adminDesigId) {
          const adminEmpCode = await generateEmployeeCode(
            newSchool.id,
            "SCHOOL_ADMIN",
            {},
            tx,
          );
          await tx.insert(staff).values({
            schoolId: newSchool.id,
            userId: adminUser.id,
            employeeCode: adminEmpCode,
            departmentId: adminDeptId,
            designationId: adminDesigId,
            contractType: "PERMANENT",
            joiningDate: new Date(),
            firstNameEncrypted: encryptData(adminFirstName),
            lastNameEncrypted: encryptData(adminLastName),
            dateOfBirthEncrypted: encryptData("1985-01-01"),
            genderEncrypted: encryptData("OTHER"),
            mobileEncrypted: encryptData(phone || "0000000000"),
            emailEncrypted: encryptData(adminEmail.toLowerCase().trim()),
            isActive: true,
            legalHold: false,
          });
        }

        await recordJourneyCompletion(
          {
            schoolId: newSchool.id,
            userId: adminUser.id,
            role: "SUPER_ADMIN",
            journeyId: "J10_school_onboarding",
            durationMs: 0,
            completed: false,
          },
          tx,
        );
      }

      const examMsg =
        loadExamDefaults !== false
          ? `, and ${examSeedResult.insertedExamTypes} exam types (${examSeedResult.insertedGradeRules} grade rules)`
          : "";

      return {
        success: true,
        message: `School '${schoolName}' onboarded successfully! ${sortedClasses.length} classes, ${defaultSubjects.length} subjects, ${defaultFeeHeads.length} fee heads, ${standardDepartments.length} departments, 4 salary templates${examMsg} provisioned under tenant ${udiseCode}.`,
        schoolId: newSchool.id,
        adminEmail,
        examSeedResult,
      };
    });
  } catch (err: any) {
    console.error("Failed to onboard school tenant:", err);
    return { success: false, message: err?.message || "Onboarding failed." };
  }
}

// ─── Self Profile & Staff Onboarding Documents ───────────────────────────────

export interface DecryptedSelfProfile {
  id: string;
  personId: string;
  role: string;
  email: string;
  schoolId: string | null;
  firstName: string;
  middleName?: string | null | undefined;
  lastName: string;
  mobile: string;
  gender: string;
  dateOfBirth?: string | null | undefined;
  aadhaarLast4?: string | null | undefined;
  photoS3Key?: string | null | undefined;
  avatarUrl?: string | null | undefined;
  address?: string | null | undefined;
  emergencyContact?: string | null | undefined;
  bloodGroup?: string | null | undefined;
  preferredLanguage: string;
  prefersDarkMode: boolean;
  mustChangePassword: boolean;
  isEmailVerified: boolean;
  isMobileVerified: boolean;
}

export interface SecurityProfileSummary {
  totpEnabled: boolean;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  createdAt: string | null;
  activeSessionCount: number;
}

export interface SchoolProfileSummary {
  id: string;
  name: string;
  slug: string;
  board: string;
  city?: string | undefined;
  state?: string | undefined;
  logoUrl?: string | null | undefined;
}

export interface ReadOnlyProfileDetails {
  designationName?: string | undefined;
  departmentName?: string | undefined;
  employeeCode?: string | undefined;
  joiningDate?: string | undefined;
  confirmationDate?: string | undefined;
  contractType?: string | undefined;
  qualification?: string | undefined;
  experience?: string | undefined;
  isTeaching?: boolean | undefined;
  isHod?: boolean | undefined;
  state?: string | undefined;
  district?: string | undefined;
  pincode?: string | undefined;
  panMasked?: string | undefined;
  bankNameMasked?: string | undefined;
  bankIfscMasked?: string | undefined;
  bankAccountLast4?: string | undefined;
  hasStaffRecord?: boolean | undefined;
  leaveBalances?: Array<{
    leaveType: string;
    allocated: number;
    used: number;
    carriedForward: number;
  }> | undefined;
  stewardships?: Array<{
    role: string;
    isActing: boolean;
    status: string;
  }> | undefined;
  admissionNumber?: string | undefined;
  studentIdentifier?: string | undefined;
  className?: string | undefined;
  sectionName?: string | undefined;
  rollNumber?: string | undefined;
  rollNumberStatus?: string | undefined;
  admissionDate?: string | undefined;
  previousSchool?: string | undefined;
  category?: string | undefined;
  motherTongue?: string | undefined;
  religion?: string | undefined;
  nationality?: string | undefined;
  penNumber?: string | undefined;
  penStatus?: string | undefined;
  apaarMasked?: string | undefined;
  apaarStatus?: string | undefined;
  boardRollNumber?: string | undefined;
  optInTransport?: boolean | undefined;
  optInHostel?: boolean | undefined;
  rteApplicant?: boolean | undefined;
  isCwsn?: boolean | undefined;
  busPass?: {
    passNumber?: string | undefined;
    routeName?: string | undefined;
    stopName?: string | undefined;
  } | null | undefined;
  guardians?: Array<{
    name: string;
    relation: string;
    mobile?: string | undefined;
    isPrimary: boolean;
    isEmergency: boolean;
  }> | undefined;
  licenceNumber?: string | undefined;
  driverIsActive?: boolean | undefined;
  driverStaffLinked?: boolean | undefined;
  assignedVehicle?: string | undefined;
  vehicleDetails?: {
    busNumber: string;
    registrationNumber: string;
    make?: string | undefined;
    model?: string | undefined;
    yearOfManufacture?: number | undefined;
    capacity?: number | undefined;
    fitnessCertExpiryDate?: string | undefined;
    insuranceExpiryDate?: string | undefined;
    conductorName?: string | undefined;
    conductorMobile?: string | undefined;
  } | null | undefined;
  assignedRoute?: {
    routeName: string;
    routeCode?: string | undefined;
    stopCount: number;
  } | null | undefined;
  relation?: string | undefined;
  occupation?: string | undefined;
  isPrimaryContact?: boolean | undefined;
  isEmergencyContact?: boolean | undefined;
  hasConsentAuthority?: boolean | undefined;
  linkedWards?: Array<{
    id: string;
    fullName: string;
    admissionNumber: string;
    className?: string | undefined;
    sectionName?: string | undefined;
    rollNumber?: string | undefined;
  }> | undefined;
  notificationPreferences?: {
    tierOptOuts: string[];
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
  } | undefined;
  activeConsents?: Array<{
    purpose: string;
    grantedAt: string;
  }> | undefined;
  classTeacherName?: string | undefined;
  classTeacherDesignation?: string | undefined;
}

export interface SelfProfileResult {
  success: boolean;
  profile?: DecryptedSelfProfile | undefined;
  completeness?: CompletenessResult | undefined;
  readOnlyDetails?: ReadOnlyProfileDetails | undefined;
  security?: SecurityProfileSummary | undefined;
  schoolSummary?: SchoolProfileSummary | null | undefined;
  error?: string | undefined;
}

function maskLast4(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= 4) return `••••${trimmed}`;
  return `•••• ${trimmed.slice(-4)}`;
}

function safeDecryptStr(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    return decryptData(raw) || undefined;
  } catch {
    return undefined;
  }
}

export async function getSelfProfileForActor(): Promise<SelfProfileResult> {
  try {
    const ctx = await requireAuth();
    const session = await getCachedSession();
    const userId = ctx.userId;
    const schoolId = ctx.schoolId;

    const runScoped = <T>(cb: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
      schoolId ? withTenant(schoolId, cb) : withPlatformContext(cb);

    let user = await runScoped((tx) =>
      tx.query.users.findFirst({ where: eq(users.id, userId) }),
    );

    if (!user && ctx.role === "SUPER_ADMIN") {
      const superAdminUser = await withPlatformContext((tx) =>
        tx.query.superAdminUsers.findFirst({
          where: eq(superAdminUsers.id, userId),
        }),
      );
      if (superAdminUser) {
        user = {
          id: superAdminUser.id,
          email: superAdminUser.email,
          schoolId: null,
          isActive: superAdminUser.isActive,
          isEmailVerified: true,
          isMobileVerified: true,
          mustChangePassword: false,
          prefersDarkMode: false,
          languagePreference: "en",
          mobileEncrypted: null,
          createdAt: superAdminUser.createdAt,
          updatedAt: superAdminUser.updatedAt,
          deletedAt: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: superAdminUser.lastLoginAt,
          passwordChangedAt: null,
          passwordHash: superAdminUser.passwordHash,
          totpEnabled: superAdminUser.totpEnabled,
          totpSecret: superAdminUser.totpSecret,
        } as any;
      }
    }

    if (!user) {
      return { success: false, error: "User account not found" };
    }

    const person = await runScoped((tx) =>
      tx.query.persons.findFirst({
        where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
      }),
    );

    const sessionNameParts = (session?.user?.name || "User").trim().split(/\s+/);
    const fallbackFirstName = sessionNameParts[0] || "User";
    const fallbackLastName = sessionNameParts.slice(1).join(" ") || "";

    const decryptedFirstName = person ? decryptData(person.firstNameEncrypted) || "" : fallbackFirstName;
    const decryptedMiddleName = person?.middleNameEncrypted
      ? decryptData(person.middleNameEncrypted)
      : null;
    const decryptedLastName = person ? decryptData(person.lastNameEncrypted) || "" : fallbackLastName;
    const decryptedMobile =
      (person?.primaryMobileEncrypted && decryptData(person.primaryMobileEncrypted)) ||
      (user.mobileEncrypted && decryptData(user.mobileEncrypted)) ||
      "";

    let decryptedAddress: string | null = null;
    let decryptedEmergencyContact: string | null = null;
    let bloodGroup: string | null = null;
    const readOnlyDetails: ReadOnlyProfileDetails = {};
    let schoolSummary: SchoolProfileSummary | null = null;

    if (schoolId) {
      const schoolRow = await withPlatformContext((tx) =>
        tx.query.schools.findFirst({
          where: eq(schools.id, schoolId),
          columns: {
            id: true,
            name: true,
            slug: true,
            board: true,
            city: true,
            state: true,
            logoS3Key: true,
          },
        }),
      );
      if (schoolRow) {
        let logoUrl: string | null = null;
        if (schoolRow.logoS3Key) {
          try {
            logoUrl = await getPresignedDownloadUrl(schoolRow.logoS3Key, 900);
          } catch {}
        }
        schoolSummary = {
          id: schoolRow.id,
          name: schoolRow.name,
          slug: schoolRow.slug ?? "",
          board: schoolRow.board ?? "CBSE",
          city: schoolRow.city || undefined,
          state: schoolRow.state || undefined,
          logoUrl,
        };
      }
    }

    const isStaffRole = [
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "HR_MANAGER",
      "EXAM_COORDINATOR",
      "TEACHER",
      "ACCOUNTANT",
      "LIBRARIAN",
      "TRANSPORT_MANAGER",
    ].includes(ctx.role);

    let staffRecord: any = null;
    let studentRecord: any = null;
    let driverRecord: any = null;

    if (isStaffRole && schoolId) {
      staffRecord = await withTenant(schoolId, (tx) =>
        tx.query.staff.findFirst({
          where: and(eq(staff.userId, userId), isNull(staff.deletedAt)),
          with: { department: true, designation: true },
        }),
      );

      if (staffRecord) {
        readOnlyDetails.hasStaffRecord = true;
        decryptedAddress = staffRecord.addressEncrypted
          ? decryptData(staffRecord.addressEncrypted)
          : null;
        decryptedEmergencyContact = staffRecord.emergencyContactEncrypted
          ? decryptData(staffRecord.emergencyContactEncrypted)
          : null;

        readOnlyDetails.departmentName = staffRecord.department?.name || undefined;
        readOnlyDetails.designationName =
          staffRecord.designation?.title || staffRecord.designation?.name || undefined;
        readOnlyDetails.isTeaching = Boolean(staffRecord.designation?.isTeaching);
        readOnlyDetails.isHod = Boolean(
          staffRecord.department?.hodUserId && staffRecord.department.hodUserId === userId,
        );
        readOnlyDetails.employeeCode = staffRecord.employeeCode || undefined;
        readOnlyDetails.joiningDate = staffRecord.joiningDate
          ? new Date(staffRecord.joiningDate).toISOString().split("T")[0]
          : undefined;
        readOnlyDetails.confirmationDate = staffRecord.confirmationDate
          ? new Date(staffRecord.confirmationDate).toISOString().split("T")[0]
          : undefined;
        readOnlyDetails.contractType = staffRecord.contractType || undefined;
        readOnlyDetails.qualification = staffRecord.qualification || undefined;
        readOnlyDetails.experience = staffRecord.experience || undefined;
        readOnlyDetails.state = staffRecord.state || undefined;
        readOnlyDetails.district = staffRecord.district || undefined;
        readOnlyDetails.pincode = staffRecord.pincode || undefined;
        readOnlyDetails.panMasked = maskLast4(safeDecryptStr(staffRecord.panEncrypted));
        readOnlyDetails.bankNameMasked = safeDecryptStr(staffRecord.bankNameEncrypted);
        readOnlyDetails.bankIfscMasked = maskLast4(safeDecryptStr(staffRecord.bankIfscEncrypted));
        const rawAcct = safeDecryptStr(staffRecord.bankAccountEncrypted);
        readOnlyDetails.bankAccountLast4 = rawAcct ? rawAcct.slice(-4) : undefined;

        const [balances, stewardRows] = await withTenant(schoolId, async (tx) => {
          const lb = await tx
            .select({
              leaveType: leaveBalances.leaveType,
              allocatedDays: leaveBalances.allocatedDays,
              usedDays: leaveBalances.usedDays,
              carriedForwardDays: leaveBalances.carriedForwardDays,
            })
            .from(leaveBalances)
            .where(and(eq(leaveBalances.schoolId, schoolId), eq(leaveBalances.staffId, staffRecord.id)))
            .limit(10);
          const sw = await tx
            .select({
              seatRole: schoolStewardships.seatRole,
              isActive: schoolStewardships.isActive,
              isActing: schoolStewardships.isActing,
            })
            .from(schoolStewardships)
            .where(and(eq(schoolStewardships.schoolId, schoolId), eq(schoolStewardships.userId, userId)))
            .limit(10)
            .catch(() => [] as any[]);
          return [lb, sw];
        });

        readOnlyDetails.leaveBalances = balances.map((b: any) => ({
          leaveType: String(b.leaveType),
          allocated: Number(b.allocatedDays) || 0,
          used: Number(b.usedDays) || 0,
          carriedForward: Number(b.carriedForwardDays) || 0,
        }));
        readOnlyDetails.stewardships = stewardRows.map((s: any) => ({
          role: String(s.seatRole),
          isActing: Boolean(s.isActing),
          status: s.isActive ? "ACTIVE" : "INACTIVE",
        }));
      }
    } else if (ctx.role === "STUDENT" && schoolId) {
      studentRecord = await withTenant(schoolId, async (tx) => {
        const rec = await tx.query.students.findFirst({
          where: and(eq(students.userId, userId), isNull(students.deletedAt)),
        });
        if (!rec) return null;

        bloodGroup = rec.bloodGroup || null;
        readOnlyDetails.admissionNumber = rec.admissionNumber || undefined;
        readOnlyDetails.studentIdentifier = rec.studentIdentifier || undefined;
        readOnlyDetails.rollNumber = rec.rollNumber || undefined;
        readOnlyDetails.rollNumberStatus = rec.rollNumberStatus || undefined;
        readOnlyDetails.admissionDate = rec.admissionDate
          ? new Date(rec.admissionDate).toISOString().split("T")[0]
          : undefined;
        readOnlyDetails.previousSchool = rec.previousSchool || undefined;
        readOnlyDetails.category = rec.category || undefined;
        readOnlyDetails.motherTongue = rec.motherTongue || undefined;
        readOnlyDetails.religion = rec.religion || undefined;
        readOnlyDetails.nationality = rec.nationality || undefined;
        readOnlyDetails.state = rec.state || undefined;
        readOnlyDetails.district = rec.district || undefined;
        readOnlyDetails.pincode = rec.pincode || undefined;
        readOnlyDetails.penNumber = rec.penNumber || undefined;
        readOnlyDetails.penStatus = rec.penStatus || undefined;
        readOnlyDetails.apaarMasked = maskLast4(rec.apaarId);
        readOnlyDetails.apaarStatus = rec.apaarIdStatus || undefined;
        readOnlyDetails.boardRollNumber = rec.boardRollNumber || undefined;
        readOnlyDetails.optInTransport = Boolean(rec.optInTransport);
        readOnlyDetails.optInHostel = Boolean(rec.optInHostel);
        readOnlyDetails.rteApplicant = Boolean(rec.rteApplicant);
        readOnlyDetails.isCwsn = Boolean(rec.isCwsn);

        if (rec.currentClassId) {
          const cls = await tx.query.classes.findFirst({
            where: and(eq(classes.id, rec.currentClassId), eq(classes.schoolId, schoolId)),
          });
          if (cls) readOnlyDetails.className = cls.displayName || undefined;
        }

        if (rec.currentSectionId) {
          const sec = await tx.query.sections.findFirst({
            where: and(eq(sections.id, rec.currentSectionId), eq(sections.schoolId, schoolId)),
          });
          if (sec) readOnlyDetails.sectionName = sec.name || undefined;

          const cta = await tx.query.classTeacherAssignments.findFirst({
            where: and(
              eq(classTeacherAssignments.sectionId, rec.currentSectionId),
              eq(classTeacherAssignments.isActive, true),
              eq(classTeacherAssignments.schoolId, schoolId),
            ),
          });

          const teacherUserId = cta?.teacherId || sec?.classTeacherId;
          if (teacherUserId) {
            const teacherStaff = await tx.query.staff.findFirst({
              where: and(eq(staff.userId, teacherUserId), eq(staff.schoolId, schoolId)),
              with: { designation: true },
            });
            if (teacherStaff) {
              const fn = decryptData(teacherStaff.firstNameEncrypted) || "";
              const ln = decryptData(teacherStaff.lastNameEncrypted) || "";
              const fullName = `${fn} ${ln}`.trim();
              if (fullName) {
                readOnlyDetails.classTeacherName = fullName;
                readOnlyDetails.classTeacherDesignation =
                  teacherStaff.designation?.name || "Class Teacher";
              }
            }
          }
        }

        const familyRows = await tx
          .select({
            nameEncrypted: studentFamilyMembers.nameEncrypted,
            relation: studentFamilyMembers.relation,
            mobileEncrypted: studentFamilyMembers.mobileEncrypted,
            isPrimaryContact: studentFamilyMembers.isPrimaryContact,
            isEmergencyContact: studentFamilyMembers.isEmergencyContact,
          })
          .from(studentFamilyMembers)
          .where(
            and(
              eq(studentFamilyMembers.schoolId, schoolId),
              eq(studentFamilyMembers.studentId, rec.id),
              isNull(studentFamilyMembers.deletedAt),
            ),
          )
          .limit(5);

        readOnlyDetails.guardians = familyRows.map((g) => ({
          name: safeDecryptStr(g.nameEncrypted) || "Guardian",
          relation: String(g.relation),
          mobile: maskLast4(safeDecryptStr(g.mobileEncrypted)),
          isPrimary: Boolean(g.isPrimaryContact),
          isEmergency: Boolean(g.isEmergencyContact),
        }));

        const passRow = await tx.query.studentBusPasses.findFirst({
          where: and(
            eq(studentBusPasses.schoolId, schoolId),
            eq(studentBusPasses.studentId, rec.id),
            eq(studentBusPasses.isActive, true),
          ),
        });
        if (passRow) {
          const [routeRow, stopRow] = await Promise.all([
            passRow.routeId
              ? tx.query.routes.findFirst({
                  where: eq(routes.id, passRow.routeId),
                  columns: { routeName: true },
                })
              : Promise.resolve(null),
            passRow.routeStopId
              ? tx.query.routeStops.findFirst({
                  where: eq(routeStops.id, passRow.routeStopId),
                  columns: { stopName: true },
                })
              : Promise.resolve(null),
          ]);
          readOnlyDetails.busPass = {
            passNumber: (passRow as any).passNumber || undefined,
            routeName: routeRow?.routeName || undefined,
            stopName: stopRow?.stopName || undefined,
          };
        }

        return rec;
      });
    } else if (ctx.role === "DRIVER" && schoolId) {
      driverRecord = await withTenant(schoolId, async (tx) => {
        const drv = await tx.query.drivers.findFirst({
          where: and(eq(drivers.userId, userId), isNull(drivers.deletedAt)),
          with: { vehicle: true },
        });
        if (!drv) return null;

        const decryptedLicence = drv.licenceEncrypted
          ? decryptData(drv.licenceEncrypted) || undefined
          : undefined;
        readOnlyDetails.licenceNumber = decryptedLicence;
        readOnlyDetails.driverIsActive = Boolean(drv.isActive);
        readOnlyDetails.driverStaffLinked = Boolean(drv.staffId);
        readOnlyDetails.hasStaffRecord = Boolean(drv.staffId);

        if (drv.vehicle) {
          const v = drv.vehicle as any;
          readOnlyDetails.assignedVehicle = `${v.busNumber} (${v.registrationNumber})`;
          readOnlyDetails.vehicleDetails = {
            busNumber: v.busNumber,
            registrationNumber: v.registrationNumber,
            make: v.make || undefined,
            model: v.model || undefined,
            yearOfManufacture: v.yearOfManufacture || undefined,
            capacity: v.capacity || undefined,
            fitnessCertExpiryDate: v.fitnessCertExpiryDate
              ? new Date(v.fitnessCertExpiryDate).toISOString().split("T")[0]
              : undefined,
            insuranceExpiryDate: v.insuranceExpiryDate
              ? new Date(v.insuranceExpiryDate).toISOString().split("T")[0]
              : undefined,
            conductorName: safeDecryptStr(v.conductorNameEncrypted),
            conductorMobile: safeDecryptStr(v.conductorMobileEncrypted),
          };
          const routeRow = await tx.query.routes.findFirst({
            where: and(eq(routes.schoolId, schoolId), eq(routes.vehicleId, v.id)),
          });
          if (routeRow) {
            const stopRows = await tx
              .select({ id: routeStops.id })
              .from(routeStops)
              .where(eq(routeStops.routeId, routeRow.id));
            readOnlyDetails.assignedRoute = {
              routeName: (routeRow as any).name || (routeRow as any).routeName || "Assigned Route",
              routeCode: (routeRow as any).code || undefined,
              stopCount: stopRows.length,
            };
          }
        } else {
          readOnlyDetails.assignedVehicle = "Not assigned";
          readOnlyDetails.vehicleDetails = null;
        }
        return drv;
      });
    } else if (ctx.role === "PARENT" && schoolId) {
      await withTenant(schoolId, async (tx) => {
        const famRows = await tx
          .select({
            id: studentFamilyMembers.id,
            studentId: studentFamilyMembers.studentId,
            relation: studentFamilyMembers.relation,
            occupationEncrypted: studentFamilyMembers.occupationEncrypted,
            aadhaarLast4: studentFamilyMembers.aadhaarLast4,
            isPrimaryContact: studentFamilyMembers.isPrimaryContact,
            isEmergencyContact: studentFamilyMembers.isEmergencyContact,
            hasConsentAuthority: studentFamilyMembers.hasConsentAuthority,
          })
          .from(studentFamilyMembers)
          .where(
            and(
              eq(studentFamilyMembers.schoolId, schoolId),
              eq(studentFamilyMembers.userId, userId),
              isNull(studentFamilyMembers.deletedAt),
            ),
          );

        const firstFam = famRows[0];
        if (firstFam) {
          readOnlyDetails.relation = String(firstFam.relation);
          readOnlyDetails.occupation = safeDecryptStr(firstFam.occupationEncrypted);
          readOnlyDetails.isPrimaryContact = Boolean(firstFam.isPrimaryContact);
          readOnlyDetails.isEmergencyContact = Boolean(firstFam.isEmergencyContact);
          readOnlyDetails.hasConsentAuthority = Boolean(firstFam.hasConsentAuthority);
        }

        const wards = await tx
          .select({
            id: students.id,
            firstNameEncrypted: students.firstNameEncrypted,
            lastNameEncrypted: students.lastNameEncrypted,
            admissionNumber: students.admissionNumber,
            rollNumber: students.rollNumber,
            currentClassId: students.currentClassId,
            currentSectionId: students.currentSectionId,
          })
          .from(students)
          .where(
            and(
              eq(students.schoolId, schoolId),
              eq(students.primaryParentUserId, userId),
              isNull(students.deletedAt),
            ),
          )
          .limit(10);

        const wardList = [];
        for (const w of wards) {
          const [cls, sec] = await Promise.all([
            w.currentClassId
              ? tx.query.classes.findFirst({ where: eq(classes.id, w.currentClassId), columns: { displayName: true } })
              : Promise.resolve(null),
            w.currentSectionId
              ? tx.query.sections.findFirst({ where: eq(sections.id, w.currentSectionId), columns: { name: true } })
              : Promise.resolve(null),
          ]);
          const fn = safeDecryptStr(w.firstNameEncrypted) || "";
          const ln = safeDecryptStr(w.lastNameEncrypted) || "";
          wardList.push({
            id: w.id,
            fullName: `${fn} ${ln}`.trim() || "Student",
            admissionNumber: w.admissionNumber,
            className: cls?.displayName || undefined,
            sectionName: sec?.name || undefined,
            rollNumber: w.rollNumber || undefined,
          });
        }
        readOnlyDetails.linkedWards = wardList;

        const prefRow = await tx.query.parentNotificationPreferences.findFirst({
          where: and(
            eq(parentNotificationPreferences.schoolId, schoolId),
            eq(parentNotificationPreferences.parentUserId, userId),
          ),
        });
        readOnlyDetails.notificationPreferences = {
          tierOptOuts: (prefRow?.tierOptOuts as string[] | null) ?? [],
          quietHoursStart: prefRow?.quietHoursStart ?? null,
          quietHoursEnd: prefRow?.quietHoursEnd ?? null,
        };

        const consents = await tx
          .select({
            purposeId: consentRecords.purposeId,
            grantedAt: consentRecords.grantedAt,
          })
          .from(consentRecords)
          .where(and(eq(consentRecords.schoolId, schoolId), eq(consentRecords.parentUserId, userId)))
          .orderBy(desc(consentRecords.grantedAt))
          .limit(10)
          .catch(() => [] as any[]);

        readOnlyDetails.activeConsents = consents.map((c: any) => ({
          purpose: String(c.purposeId),
          grantedAt: c.grantedAt ? new Date(c.grantedAt).toISOString() : new Date().toISOString(),
        }));
      });
    }

    const activeSessions = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.userId, userId),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
        ),
      )
      .limit(50)
      .catch(() => []);

    const security: SecurityProfileSummary = {
      totpEnabled: Boolean(user.totpEnabled),
      lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt).toISOString() : null,
      passwordChangedAt: user.passwordChangedAt
        ? new Date(user.passwordChangedAt).toISOString()
        : null,
      createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : null,
      activeSessionCount: activeSessions.length,
    };

    const photoKey =
      person?.photoS3Key || staffRecord?.photoS3Key || studentRecord?.photoS3Key || null;
    let avatarUrl: string | null = null;
    if (photoKey) {
      try {
        avatarUrl = await getPresignedDownloadUrl(photoKey, 900);
      } catch (err) {
        console.warn("Could not generate presigned avatar download URL", err);
      }
    }

    const completeness = calculateUserProfileCompleteness({
      role: ctx.role,
      hasName: Boolean(decryptedFirstName && decryptedLastName),
      hasMobile: Boolean(decryptedMobile),
      hasEmail: Boolean(user.email),
      hasPhoto: Boolean(photoKey),
      hasGender: Boolean(person?.gender),
      hasDob: Boolean(person?.dateOfBirth),
      hasDepartmentOrDesignation: Boolean(
        staffRecord?.departmentId || staffRecord?.designationId,
      ),
      hasAcademicDetails: Boolean(studentRecord?.admissionNumber),
      hasIdentityNumber: Boolean(person?.aadhaarLast4 || staffRecord?.aadhaarLast4),
      hasBloodGroupOrCategory: Boolean(bloodGroup),
      hasLicence: Boolean(driverRecord?.licenceEncrypted),
    });

    let safeDob: string | null = null;
    if (person?.dateOfBirth) {
      try {
        const d = new Date(person.dateOfBirth);
        if (!isNaN(d.getTime())) safeDob = d.toISOString().split("T")[0] ?? null;
      } catch {}
    }

    return {
      success: true,
      profile: {
        id: user.id,
        personId: person ? person.id : "",
        role: ctx.role,
        email: user.email,
        schoolId: user.schoolId || null,
        firstName: decryptedFirstName,
        middleName: decryptedMiddleName,
        lastName: decryptedLastName,
        mobile: decryptedMobile,
        gender: person?.gender || "OTHER",
        dateOfBirth: safeDob,
        aadhaarLast4: person?.aadhaarLast4 || null,
        photoS3Key: photoKey,
        avatarUrl,
        address: decryptedAddress,
        emergencyContact: decryptedEmergencyContact,
        bloodGroup,
        preferredLanguage: user.languagePreference || "en",
        prefersDarkMode: user.prefersDarkMode || false,
        mustChangePassword: user.mustChangePassword || false,
        isEmailVerified: user.isEmailVerified,
        isMobileVerified: user.isMobileVerified,
      },
      completeness,
      readOnlyDetails,
      security,
      schoolSummary,
    };
  } catch (err: any) {
    console.error("[PROFILE SERVICE] getSelfProfileForActor error:", err);
    return { success: false, error: err?.message || "Failed to retrieve profile" };
  }
}

export async function updateSelfProfileForActor(
  data: SelfProfileUpdateInput,
): Promise<{ success: boolean; error?: string }> {
  const ctx = await requireAuth();
  const userId = ctx.userId;

  const rawInput = data as Record<string, any>;
  const prohibitedKeys = [
    "id",
    "role",
    "schoolId",
    "salary",
    "panEncrypted",
    "bankAccountEncrypted",
    "passwordHash",
    "mustChangePassword",
    "isActive",
  ];
  for (const key of prohibitedKeys) {
    if (rawInput[key] !== undefined) {
      return { success: false, error: `Forbidden field update: ${key}` };
    }
  }

  const validated = selfProfileUpdateSchema.parse(data);

  if (ctx.role === "STUDENT") {
    const minorBlocked = [
      "firstName",
      "middleName",
      "lastName",
      "mobile",
      "email",
      "address",
      "emergencyContact",
      "bloodGroup",
      "occupation",
      "hasGivenDpdpConsent",
    ] as const;
    for (const key of minorBlocked) {
      if (validated[key] !== undefined) {
        return {
          success: false,
          error: "FORBIDDEN: Student accounts can only update display preferences (theme and language).",
        };
      }
    }
  }

  if (
    (validated.emergencyContact || validated.address || validated.bloodGroup) &&
    !validated.hasGivenDpdpConsent
  ) {
    return {
      success: false,
      error:
        "Explicit DPDP consent is required to process emergency contact, address, or blood group data.",
    };
  }

  const normalizedBloodGroup =
    validated.bloodGroup !== undefined
      ? normalizeBloodGroupToEnum(validated.bloodGroup)
      : undefined;
  void normalizedBloodGroup;

  const isSuperAdmin = ctx.role === "SUPER_ADMIN" && !ctx.schoolId;
  const runScoped = <T>(cb: (tx: any) => Promise<T>) =>
    ctx.schoolId ? withTenant(ctx.schoolId, cb) : isSuperAdmin ? withPlatformContext(cb) : withAuthContext(cb);

  await runScoped(async (tx) => {
    const reqCtx = getClientRequestContext();
    const updatedKeys = Object.keys(validated).filter(
      (k) => k !== "hasGivenDpdpConsent" && validated[k as keyof typeof validated] !== undefined,
    );

    if (isSuperAdmin) {
      if (validated.firstName || validated.lastName) {
        const nextName = [validated.firstName, validated.middleName, validated.lastName]
          .filter(Boolean)
          .join(" ")
          .trim();
        if (nextName) {
          await tx
            .update(superAdminUsers)
            .set({ fullName: nextName, updatedAt: new Date() })
            .where(eq(superAdminUsers.id, userId));
        }
      }
      await tx.insert(platformAuditLogs).values({
        actorId: userId,
        actorEmail: ctx.email,
        action: "SUPER_ADMIN_PROFILE_UPDATED",
        ipAddress: reqCtx.ipAddress,
        metadata: { updatedKeys },
      });
      return;
    }

    const person = await tx.query.persons.findFirst({
      where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
    });

    const userUpdates: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (validated.themePreference) {
      userUpdates.prefersDarkMode = validated.themePreference === "dark";
    }
    if (validated.preferredLanguage) {
      userUpdates.languagePreference = validated.preferredLanguage;
    }
    if (validated.mobile) {
      userUpdates.mobileEncrypted = encryptData(validated.mobile);
      userUpdates.mobileSearchHash = computeMobileSearchHash(validated.mobile);
    }

    await tx.update(users).set(userUpdates).where(eq(users.id, userId));

    if (person) {
      const personUpdates: Partial<typeof persons.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (validated.firstName) {
        personUpdates.firstNameEncrypted = encryptData(validated.firstName);
        personUpdates.firstNameSearchHash = computeSearchHash(validated.firstName);
      }
      if (validated.middleName !== undefined) {
        personUpdates.middleNameEncrypted = validated.middleName
          ? encryptData(validated.middleName)
          : null;
      }
      if (validated.lastName) {
        personUpdates.lastNameEncrypted = encryptData(validated.lastName);
        personUpdates.lastNameSearchHash = computeSearchHash(validated.lastName);
      }
      if (validated.mobile) {
        personUpdates.primaryMobileEncrypted = encryptData(validated.mobile);
      }
      if (validated.email) {
        personUpdates.primaryEmailEncrypted = encryptData(validated.email);
      }
      await tx.update(persons).set(personUpdates).where(eq(persons.id, person.id));
    }

    const staffRow = await tx.query.staff.findFirst({
      where: and(eq(staff.userId, userId), isNull(staff.deletedAt)),
    });
    if (staffRow) {
      const staffUpdates: Partial<typeof staff.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (validated.firstName) {
        staffUpdates.firstNameEncrypted = encryptData(validated.firstName);
      }
      if (validated.lastName) {
        staffUpdates.lastNameEncrypted = encryptData(validated.lastName);
      }
      if (validated.address !== undefined) {
        staffUpdates.addressEncrypted = validated.address
          ? encryptData(validated.address)
          : null;
      }
      if (validated.emergencyContact !== undefined) {
        staffUpdates.emergencyContactEncrypted = validated.emergencyContact
          ? encryptData(validated.emergencyContact)
          : null;
      }
      if (validated.mobile) {
        staffUpdates.mobileEncrypted = encryptData(validated.mobile);
      }
      if (validated.email) {
        staffUpdates.emailEncrypted = encryptData(validated.email);
      }
      await tx.update(staff).set(staffUpdates).where(eq(staff.id, staffRow.id));
    }

    if (ctx.role === "DRIVER" && ctx.schoolId) {
      const drvRow = await tx.query.drivers.findFirst({
        where: and(eq(drivers.userId, userId), isNull(drivers.deletedAt)),
      });
      if (drvRow && (validated.mobile || validated.firstName || validated.lastName)) {
        const drvUpdates: Partial<typeof drivers.$inferInsert> = {
          updatedAt: new Date(),
        };
        if (validated.mobile) {
          drvUpdates.mobileEncrypted = encryptData(validated.mobile);
        }
        if (validated.firstName || validated.lastName) {
          const nextName = [validated.firstName, validated.lastName].filter(Boolean).join(" ").trim();
          if (nextName) drvUpdates.nameEncrypted = encryptData(nextName);
        }
        await tx.update(drivers).set(drvUpdates).where(eq(drivers.id, drvRow.id));
      }
    }

    if (ctx.role === "PARENT" && ctx.schoolId) {
      const famRows = await tx
        .select({ id: studentFamilyMembers.id })
        .from(studentFamilyMembers)
        .where(
          and(
            eq(studentFamilyMembers.schoolId, ctx.schoolId),
            eq(studentFamilyMembers.userId, userId),
            isNull(studentFamilyMembers.deletedAt),
          ),
        );
      if (famRows.length > 0 && (validated.mobile || validated.occupation !== undefined)) {
        const famUpdates: Partial<typeof studentFamilyMembers.$inferInsert> = {
          updatedAt: new Date(),
        };
        if (validated.mobile) {
          famUpdates.mobileEncrypted = encryptData(validated.mobile);
          famUpdates.mobileSearchHash = computeSearchHash(validated.mobile);
        }
        if (validated.occupation !== undefined) {
          famUpdates.occupationEncrypted = validated.occupation
            ? encryptData(validated.occupation)
            : null;
        }
        for (const row of famRows) {
          await tx
            .update(studentFamilyMembers)
            .set(famUpdates)
            .where(eq(studentFamilyMembers.id, row.id));
        }
      }
    }

    if (validated.hasGivenDpdpConsent && ctx.schoolId) {
      try {
        const purpose = await tx.query.consentPurposes.findFirst({
          where: eq(consentPurposes.schoolId, ctx.schoolId),
          columns: { id: true },
        });
        if (purpose?.id) {
          await tx.insert(consentRecords).values({
            schoolId: ctx.schoolId,
            dataPrincipalId: userId,
            purposeId: purpose.id,
            status: "GRANTED" as any,
            grantedAt: new Date(),
            ipAddress: reqCtx.ipAddress,
            userAgent: reqCtx.userAgent,
          } as any);
        }
      } catch {}
    }

    if (ctx.schoolId) {
      await tx.insert(auditLogs).values({
        userId,
        userEmail: "[audit-redacted]",
        userRole: ctx.role as any,
        schoolId: ctx.schoolId,
        action: "WRITE",
        tableName: "persons",
        recordId: person?.id || userId,
        purposeId: "self_service_profile_update",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: {
          updatedKeys,
          dpdpConsentGranted: validated.hasGivenDpdpConsent ?? false,
        },
      });
    }
  });

  if (ctx.schoolId) {
    await invalidateTeachingStaffCache(ctx.schoolId).catch(() => {});
  }

  return { success: true };
}

export async function uploadAvatarBufferForActor(input: {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
}): Promise<{ success: boolean; avatarUrl?: string; s3Key?: string; error?: string }> {
  const ctx = await requireAuth();
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!allowedTypes.includes(input.mimeType)) {
    return { success: false, error: "Only JPEG, PNG, or WebP images are permitted." };
  }
  if (input.sizeBytes > 2 * 1024 * 1024) {
    return { success: false, error: "Image file exceeds the 2MB size limit." };
  }
  if (!validateMagicBytes(input.mimeType, new Uint8Array(input.buffer))) {
    return { success: false, error: "Invalid image file signature (magic bytes mismatch)." };
  }

  const userId = ctx.userId;
  const schoolId = ctx.schoolId || "platform";
  const ext = input.fileName.split(".").pop()?.toLowerCase() || "jpg";

  const runScoped = <T>(cb: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
    ctx.schoolId ? withTenant(ctx.schoolId, cb) : withPlatformContext(cb);

  const person = await runScoped((tx) =>
    tx.query.persons.findFirst({
      where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
    }),
  );

  const previousPhotoKey = person?.photoS3Key || null;
  const personId = person?.id || userId;
  const s3Key = `${schoolId}/persons/${personId}/avatar-${Date.now()}.${ext}`;

  const uploadResult = await uploadBufferToS3(s3Key, input.buffer, input.mimeType);
  if (!uploadResult.success) {
    return { success: false, error: uploadResult.error || "Failed to upload avatar to S3" };
  }

  await runScoped(async (tx) => {
    if (person) {
      await tx
        .update(persons)
        .set({ photoS3Key: s3Key, updatedAt: new Date() })
        .where(eq(persons.id, person.id));
    }

    const staffRow = await tx.query.staff.findFirst({
      where: and(eq(staff.userId, userId), isNull(staff.deletedAt)),
    });
    if (staffRow) {
      await tx
        .update(staff)
        .set({ photoS3Key: s3Key, updatedAt: new Date() })
        .where(eq(staff.id, staffRow.id));
    }

    const studentRow = await tx.query.students.findFirst({
      where: and(eq(students.userId, userId), isNull(students.deletedAt)),
    });
    if (studentRow) {
      await tx
        .update(students)
        .set({ photoS3Key: s3Key, updatedAt: new Date() })
        .where(eq(students.id, studentRow.id));
    }
  });

  if (previousPhotoKey && previousPhotoKey !== s3Key) {
    await deleteStorageObject(previousPhotoKey).catch(() => {});
  }

  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId: ctx.schoolId || null,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "WRITE",
    tableName: "persons",
    recordId: personId,
    purposeId: "avatar_upload",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { s3Key, mimeType: input.mimeType, sizeBytes: input.sizeBytes },
  });

  const signedUrl = await getPresignedDownloadUrl(s3Key, 900);
  return { success: true, avatarUrl: signedUrl, s3Key };
}

export async function deleteAvatarForActor(): Promise<{ success: boolean; error?: string }> {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const runScoped = <T>(cb: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
    ctx.schoolId ? withTenant(ctx.schoolId, cb) : withPlatformContext(cb);

  const keysToDelete: string[] = [];
  await runScoped(async (tx) => {
    const person = await tx.query.persons.findFirst({
      where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
    });
    if (person?.photoS3Key) {
      keysToDelete.push(person.photoS3Key);
      await tx
        .update(persons)
        .set({ photoS3Key: null, updatedAt: new Date() })
        .where(eq(persons.id, person.id));
    }
    const staffRow = await tx.query.staff.findFirst({
      where: and(eq(staff.userId, userId), isNull(staff.deletedAt)),
    });
    if (staffRow?.photoS3Key) {
      keysToDelete.push(staffRow.photoS3Key);
      await tx
        .update(staff)
        .set({ photoS3Key: null, updatedAt: new Date() })
        .where(eq(staff.id, staffRow.id));
    }
    const studentRow = await tx.query.students.findFirst({
      where: and(eq(students.userId, userId), isNull(students.deletedAt)),
    });
    if (studentRow?.photoS3Key) {
      keysToDelete.push(studentRow.photoS3Key);
      await tx
        .update(students)
        .set({ photoS3Key: null, updatedAt: new Date() })
        .where(eq(students.id, studentRow.id));
    }
  });

  for (const key of new Set(keysToDelete)) {
    await deleteStorageObject(key).catch(() => {});
  }

  return { success: true };
}

const MANDATORY_ONBOARDING_DOC_TYPES = [
  "PAN_CARD",
  "AADHAAR_ID",
  "QUALIFICATION_CERT",
  "BANK_PROOF",
] as const;

export interface OnboardingDocRow {
  id: string;
  documentType: string;
  fileName: string;
  fileS3Key: string;
  createdAt: string;
}

export interface OnboardingDocumentsStatus {
  hasStaffRecord: boolean;
  staffId: string | null;
  schoolId: string | null;
  documents: OnboardingDocRow[];
  uploadedTypes: string[];
  missingMandatoryTypes: string[];
  isOnboardingComplete: boolean;
}

export async function getMyOnboardingDocumentsStatusForActor(): Promise<OnboardingDocumentsStatus> {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;

  if (!schoolId) {
    return {
      hasStaffRecord: false,
      staffId: null,
      schoolId: null,
      documents: [],
      uploadedTypes: [],
      missingMandatoryTypes: [],
      isOnboardingComplete: true,
    };
  }

  return withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt),
      ),
      columns: { id: true },
    });

    if (!staffRow) {
      return {
        hasStaffRecord: false,
        staffId: null,
        schoolId,
        documents: [],
        uploadedTypes: [],
        missingMandatoryTypes: [],
        isOnboardingComplete: true,
      };
    }

    const docs = await tx
      .select({
        id: staffDocuments.id,
        documentType: staffDocuments.documentType,
        fileName: staffDocuments.fileName,
        fileS3Key: staffDocuments.fileS3Key,
        createdAt: staffDocuments.createdAt,
      })
      .from(staffDocuments)
      .where(and(eq(staffDocuments.schoolId, schoolId), eq(staffDocuments.staffId, staffRow.id)))
      .orderBy(desc(staffDocuments.createdAt));

    const uploadedTypes = Array.from(new Set(docs.map((d) => d.documentType)));
    const missingMandatoryTypes = MANDATORY_ONBOARDING_DOC_TYPES.filter(
      (t) => !uploadedTypes.includes(t),
    );

    return {
      hasStaffRecord: true,
      staffId: staffRow.id,
      schoolId,
      documents: docs.map((d) => ({
        id: d.id,
        documentType: d.documentType,
        fileName: d.fileName,
        fileS3Key: d.fileS3Key,
        createdAt: d.createdAt.toISOString(),
      })),
      uploadedTypes,
      missingMandatoryTypes,
      isOnboardingComplete: missingMandatoryTypes.length === 0,
    };
  });
}

export async function saveMyStaffDocumentForActor(input: {
  documentType: string;
  fileName: string;
  fileS3Key: string;
}) {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return { success: false, error: "No school context found." };
  }

  const docType = input.documentType?.trim();
  const fileName = input.fileName?.trim();
  const fileS3Key = input.fileS3Key?.trim();
  if (!docType || !fileName || !fileS3Key) {
    return { success: false, error: "Document type, filename, and storage key are required." };
  }

  if (
    fileS3Key.includes("..") ||
    fileS3Key.includes("\\") ||
    fileS3Key.startsWith("/") ||
    !fileS3Key.startsWith(`${schoolId}/`)
  ) {
    return { success: false, error: "Invalid document storage key for this school." };
  }

  const result = await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt),
      ),
      columns: { id: true },
    });

    if (!staffRow) {
      return { success: false as const, error: "Staff profile not found for your account." };
    }

    // Strict ownership scoping: uploaded key must belong to this school and either this staffId
    // or a generic staff onboarding prefix scoped by this staffId.
    const allowedPrefix = `${schoolId}/staff/${staffRow.id}/`;
    const legacyPrefix = `${schoolId}/`;
    if (fileS3Key.includes("/staff/") && !fileS3Key.startsWith(allowedPrefix)) {
      return {
        success: false as const,
        code: "FORBIDDEN" as const,
        error: "Storage key does not belong to your staff profile.",
      };
    }
    if (!fileS3Key.startsWith(legacyPrefix)) {
      return { success: false as const, error: "Invalid document storage key for this school." };
    }

    // Capture superseded doc S3 key so we clean it up AFTER the DB transaction commits.
    const existingSameType = await tx
      .select({ id: staffDocuments.id, fileS3Key: staffDocuments.fileS3Key })
      .from(staffDocuments)
      .where(
        and(
          eq(staffDocuments.schoolId, schoolId),
          eq(staffDocuments.staffId, staffRow.id),
          eq(staffDocuments.documentType, docType),
        ),
      );
    const oldKeys = existingSameType
      .map((d) => d.fileS3Key)
      .filter((k) => k && k !== fileS3Key);

    await tx
      .delete(staffDocuments)
      .where(
        and(
          eq(staffDocuments.schoolId, schoolId),
          eq(staffDocuments.staffId, staffRow.id),
          eq(staffDocuments.documentType, docType),
        ),
      );

    const [inserted] = await tx
      .insert(staffDocuments)
      .values({
        schoolId,
        staffId: staffRow.id,
        documentType: docType,
        fileName,
        fileS3Key,
        uploadedById: userId,
      })
      .returning({
        id: staffDocuments.id,
        documentType: staffDocuments.documentType,
        fileName: staffDocuments.fileName,
        fileS3Key: staffDocuments.fileS3Key,
        createdAt: staffDocuments.createdAt,
      });

    if (!inserted) {
      return { success: false as const, error: "Failed to save document." };
    }

    return { success: true as const, staffId: staffRow.id, document: inserted, oldKeys };
  }).catch(async (err: any) => {
    // Prevent orphaned S3 objects if PostgreSQL persistence fails.
    await deleteStorageObject(fileS3Key).catch(() => {});
    return {
      success: false as const,
      error: err?.message || "Database error while saving document record.",
    };
  });

  if (!result.success) {
    return result;
  }

  if ("oldKeys" in result && Array.isArray(result.oldKeys)) {
    for (const oldKey of result.oldKeys) {
      await deleteStorageObject(oldKey).catch(() => {});
    }
  }

  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "WRITE",
    tableName: "staff_documents",
    recordId: result.document.id,
    purposeId: "staff_self_onboarding_doc_upload",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { documentType: docType, fileName, staffId: result.staffId },
  });

  return {
    success: true,
    staffId: result.staffId,
    document: {
      id: result.document.id,
      documentType: result.document.documentType,
      fileName: result.document.fileName,
      fileS3Key: result.document.fileS3Key,
      createdAt: result.document.createdAt.toISOString(),
    },
  };
}

export async function deleteMyStaffDocumentForActor(docId: string) {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return { success: false, error: "No school context found." };
  }

  const result = await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt),
      ),
      columns: { id: true },
    });

    if (!staffRow) {
      return { success: false as const, error: "Staff profile not found." };
    }

    const deleted = await tx
      .delete(staffDocuments)
      .where(
        and(
          eq(staffDocuments.id, docId),
          eq(staffDocuments.schoolId, schoolId),
          eq(staffDocuments.staffId, staffRow.id),
        ),
      )
      .returning({ id: staffDocuments.id, documentType: staffDocuments.documentType });

    const deletedDoc = deleted[0];
    if (!deletedDoc) {
      return { success: false as const, error: "Document not found or access denied." };
    }

    return { success: true as const, staffId: staffRow.id, deleted: deletedDoc };
  });

  if (!result.success) {
    return result;
  }

  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "DELETE",
    tableName: "staff_documents",
    recordId: docId,
    purposeId: "staff_self_onboarding_doc_delete",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { documentType: result.deleted.documentType, staffId: result.staffId },
  });

  return { success: true, staffId: result.staffId };
}

export async function getMyStaffDocumentPreviewUrlForActor(docId: string) {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return { success: false as const, error: "No school context found." };
  }

  const doc = await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt),
      ),
      columns: { id: true },
    });

    if (!staffRow) return null;

    return tx.query.staffDocuments.findFirst({
      where: and(
        eq(staffDocuments.id, docId),
        eq(staffDocuments.schoolId, schoolId),
        eq(staffDocuments.staffId, staffRow.id),
      ),
      columns: { fileS3Key: true, fileName: true },
    });
  });

  if (!doc) {
    return { success: false as const, error: "Document not found or access denied." };
  }

  const url = await getPresignedDownloadUrl(doc.fileS3Key, 900);

  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "READ",
    tableName: "staff_documents",
    recordId: docId,
    purposeId: "staff_self_onboarding_doc_preview",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { fileName: doc.fileName },
  });

  return { success: true as const, url, fileName: doc.fileName };
}

// ─── Public School Pages & Result Lookup ──────────────────────────────────────

export async function getPublicSchoolMetaPublic(schoolSlug: string) {
  return await withPlatformContext(async (tx) => {
    const school = await tx.query.schools.findFirst({
      where: eq(schools.slug, schoolSlug),
      columns: { id: true, name: true, slug: true, udiseCode: true, address: true },
    });
    return school ?? null;
  });
}

export async function getPublicResultsPageDataPublic(slug: string) {
  const school = await getPublicSchoolMetaPublic(slug);
  if (!school) return null;

  return await withTenant(school.id, async (tx) => {
    const rawSetups = await tx.query.reportCardSetups.findMany({
      where: eq(reportCardSetups.schoolId, school.id),
      orderBy: [desc(reportCardSetups.createdAt)],
    });

    const defaultSetup = rawSetups.find((s) => s.isActive) || rawSetups[0] || null;
    let isToppersEnabled = false;
    let top3Toppers: Array<{
      rank: number;
      studentName: string;
      className: string;
      percentage: number;
      overallGrade: string;
    }> = [];

    if (defaultSetup) {
      const settings = await tx.query.resultSettings.findFirst({
        where: and(
          eq(resultSettings.schoolId, school.id),
          eq(resultSettings.setupId, defaultSetup.id),
        ),
      });

      isToppersEnabled = Boolean(settings?.publicToppersEnabled);

      if (isToppersEnabled) {
        const [snapshots, allStudents, allClasses] = await Promise.all([
          tx.query.resultSnapshots.findMany({
            where: and(
              eq(resultSnapshots.schoolId, school.id),
              eq(resultSnapshots.setupId, defaultSetup.id),
              eq(resultSnapshots.isCurrent, true),
            ),
          }),
          tx.query.students.findMany({ where: eq(students.schoolId, school.id) }),
          tx.query.classes.findMany({ where: eq(classes.schoolId, school.id) }),
        ]);

        const studentMap = new Map(allStudents.map((s) => [s.id, s]));
        const classMap = new Map(allClasses.map((c) => [c.id, c.displayName]));

        const passedCandidates = snapshots
          .filter((snap) => {
            const payload = snap.payload as any;
            return payload?.summary?.resultStatus === "PASSED";
          })
          .map((snap) => {
            const payload = snap.payload as any;
            const st = studentMap.get(snap.studentId);
            const first = st ? decryptData(st.firstNameEncrypted) || "" : "";
            const last = st ? decryptData(st.lastNameEncrypted) || "" : "";
            const fullName = `${first} ${last}`.trim() || "Student";
            const className =
              st?.currentClassId && classMap.has(st.currentClassId)
                ? classMap.get(st.currentClassId)!
                : "Standard";

            return {
              rank: payload?.summary?.rank || 999,
              studentName: fullName,
              className,
              percentage: payload?.summary?.percentage || 0,
              overallGrade: payload?.summary?.overallGrade || "—",
            };
          });

        passedCandidates.sort((a, b) => a.rank - b.rank);
        top3Toppers = passedCandidates.slice(0, 3);
      }
    }

    return {
      school: {
        id: school.id,
        name: school.name,
        code: school.udiseCode ?? "",
        address: school.address ?? null,
      },
      setups: rawSetups.map((s) => ({
        id: s.id,
        name: s.name,
        isActive: s.isActive,
      })),
      defaultSetupId: defaultSetup?.id || "",
      toppers: top3Toppers,
      isToppersEnabled,
    };
  });
}

export async function lookupPublicResultsPublic(
  slug: string,
  clientIp: string,
  body: {
    setupId?: string | undefined;
    admissionNumber?: string | undefined;
    rollNumber?: string | undefined;
    dob?: string | undefined;
  },
): Promise<{ status: number; payload: Record<string, unknown> }> {
  const school = await getPublicSchoolMetaPublic(slug);
  if (!school) {
    return { status: 404, payload: { error: "School not found" } };
  }

  return await withTenant(school.id, async (tx) => {
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000);
    const recentLookups = await tx.query.publicResultLookups.findMany({
      where: and(
        eq(publicResultLookups.ipAddress, clientIp),
        gte(publicResultLookups.attemptedAt, oneMinuteAgo),
      ),
    });

    if (recentLookups.length >= 10) {
      return {
        status: 429,
        payload: {
          error: "Too many lookup attempts. Please wait 60 seconds before trying again.",
        },
      };
    }

    const identifier = (body.admissionNumber || body.rollNumber || "").trim();
    const dobInput = (body.dob || "").trim();

    if (!identifier || !dobInput) {
      return {
        status: 400,
        payload: {
          error: "Admission number (or Roll number) and Date of Birth are mandatory.",
        },
      };
    }

    let setupRecord = null;
    if (body.setupId) {
      setupRecord = await tx.query.reportCardSetups.findFirst({
        where: and(
          eq(reportCardSetups.id, body.setupId),
          eq(reportCardSetups.schoolId, school.id),
        ),
      });
    } else {
      setupRecord = await tx.query.reportCardSetups.findFirst({
        where: and(
          eq(reportCardSetups.schoolId, school.id),
          eq(reportCardSetups.isActive, true),
        ),
        orderBy: [desc(reportCardSetups.createdAt)],
      });

      if (!setupRecord) {
        setupRecord = await tx.query.reportCardSetups.findFirst({
          where: eq(reportCardSetups.schoolId, school.id),
          orderBy: [desc(reportCardSetups.createdAt)],
        });
      }
    }

    if (!setupRecord) {
      return {
        status: 404,
        payload: { error: "No published examination setups available for lookup." },
      };
    }

    const settings = await tx.query.resultSettings.findFirst({
      where: and(
        eq(resultSettings.schoolId, school.id),
        eq(resultSettings.setupId, setupRecord.id),
      ),
    });

    if (!settings || !settings.publicLookupEnabled) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 403,
        payload: {
          error: "Public result lookup has not been enabled for this examination term.",
        },
      };
    }

    if (settings.withholdAll) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 403,
        payload: {
          error:
            "Examination results are currently undergoing administrative verification and are withheld.",
        },
      };
    }

    if (settings.releaseAt && new Date(settings.releaseAt) > new Date()) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 403,
        payload: {
          error: `Results for this term will be released on ${new Date(
            settings.releaseAt,
          ).toLocaleString("en-IN")}.`,
        },
      };
    }

    const allStudents = await tx.query.students.findMany({
      where: and(eq(students.schoolId, school.id), eq(students.isActive, true)),
    });

    const targetStudent = allStudents.find((st) => {
      const matchAdm =
        st.admissionNumber && st.admissionNumber.toLowerCase() === identifier.toLowerCase();
      const matchRoll =
        st.rollNumber && st.rollNumber.toLowerCase() === identifier.toLowerCase();
      return matchAdm || matchRoll;
    });

    if (!targetStudent) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 404,
        payload: {
          error: "No candidate found matching the provided identification details.",
        },
      };
    }

    const studentDob = new Date(targetStudent.dateOfBirth);
    const parsedInputDob = new Date(dobInput);

    const isMatch =
      (parsedInputDob.getUTCFullYear() === studentDob.getUTCFullYear() &&
        parsedInputDob.getUTCMonth() === studentDob.getUTCMonth() &&
        parsedInputDob.getUTCDate() === studentDob.getUTCDate()) ||
      (parsedInputDob.getFullYear() === studentDob.getFullYear() &&
        parsedInputDob.getMonth() === studentDob.getMonth() &&
        parsedInputDob.getDate() === studentDob.getDate());

    if (!isMatch) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 401,
        payload: {
          error: "Date of Birth does not match institutional records for this student.",
        },
      };
    }

    const hold = await tx.query.resultHolds.findFirst({
      where: and(
        eq(resultHolds.schoolId, school.id),
        eq(resultHolds.setupId, setupRecord.id),
        eq(resultHolds.studentId, targetStudent.id),
      ),
    });

    if (hold) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 403,
        payload: {
          error: `Result is withheld by school administration: ${hold.reason}. Please contact the school office.`,
        },
      };
    }

    if (settings.feeLockMode === "HARD") {
      const invoices = await tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, school.id),
          eq(feeInvoices.studentId, targetStudent.id),
          isNull(feeInvoices.deletedAt),
        ),
        columns: { balanceAmount: true },
      });
      let dueAmount = 0;
      for (const inv of invoices) {
        const bal = parseFloat(inv.balanceAmount || "0");
        if (bal > 0) dueAmount += bal;
      }
      const threshold = parseFloat(settings.feeLockThresholdAmount || "0");
      if (dueAmount > threshold) {
        await tx.insert(publicResultLookups).values({
          schoolId: school.id,
          setupId: setupRecord.id,
          ipAddress: clientIp,
          success: false,
        });
        return {
          status: 403,
          payload: {
            error:
              "Result access locked due to pending tuition accounts clearance. Please contact school administration.",
          },
        };
      }
    }

    const snapshot = await tx.query.resultSnapshots.findFirst({
      where: and(
        eq(resultSnapshots.schoolId, school.id),
        eq(resultSnapshots.setupId, setupRecord.id),
        eq(resultSnapshots.studentId, targetStudent.id),
        eq(resultSnapshots.isCurrent, true),
      ),
      orderBy: [desc(resultSnapshots.version)],
    });

    if (!snapshot) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 404,
        payload: {
          error: "Result snapshot has not yet been compiled or published for this candidate.",
        },
      };
    }

    let className = "Standard";
    if (targetStudent.currentClassId) {
      const cls = await tx.query.classes.findFirst({
        where: eq(classes.id, targetStudent.currentClassId),
      });
      if (cls) className = cls.displayName;
    }

    const firstName = decryptData(targetStudent.firstNameEncrypted) || "";
    const lastName = decryptData(targetStudent.lastNameEncrypted) || "";
    const fullName = `${firstName} ${lastName}`.trim() || "Student";

    await tx.insert(publicResultLookups).values({
      schoolId: school.id,
      setupId: setupRecord.id,
      ipAddress: clientIp,
      success: true,
    });

    return {
      status: 200,
      payload: {
        success: true,
        school: {
          id: school.id,
          name: school.name,
          code: school.udiseCode,
        },
        setup: {
          id: setupRecord.id,
          name: setupRecord.name,
        },
        candidate: {
          name: fullName,
          admissionNumber: targetStudent.admissionNumber,
          rollNumber: targetStudent.rollNumber,
          className,
        },
        snapshotId: snapshot.id,
        version: snapshot.version,
        frozenAt: snapshot.frozenAt.toISOString(),
        payload: snapshot.payload,
      },
    };
  });
}
