import { withTenant, type TenantTransaction } from "./tenant";
import { schools, auditLogs, domainEvents } from "@schoolmitra/database";
import {
  DEFAULT_SCHOOL_IDENTITY_SETTINGS,
  schoolIdentitySettingsSchema,
  type SchoolIdentitySettings,
} from "@schoolmitra/validators";
import { eq } from "drizzle-orm";

export interface IdentityActor {
  userId: string;
  email: string;
  role: string;
}

export interface IdentityAuditContext {
  ipAddress?: string | undefined;
  userAgent?: string | undefined;
}

const WRITE_ALLOWED_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);

export function extractSchoolIdentitySettings(
  featureFlags: unknown,
): SchoolIdentitySettings {
  const raw =
    featureFlags && typeof featureFlags === "object"
      ? (featureFlags as Record<string, unknown>)
      : {};
  const parsed = schoolIdentitySettingsSchema.safeParse({
    lateAdmissionRollPolicy: raw.lateAdmissionRollPolicy,
    studentIdPattern: raw.studentIdPattern,
    apaarMode: raw.apaarMode,
    apaarPrefixRegex: raw.apaarPrefixRegex ?? null,
    dpoContactEmail: raw.dpoContactEmail ?? null,
    waitlistOfferExpiryDays: raw.waitlistOfferExpiryDays ?? 7,
    midYearRequiresTcVerification:
      typeof raw.midYearRequiresTcVerification === "boolean"
        ? raw.midYearRequiresTcVerification
        : true,
    tcDuesPolicy: raw.tcDuesPolicy,
  });
  if (parsed.success) {
    return parsed.data;
  }
  return {
    lateAdmissionRollPolicy:
      raw.lateAdmissionRollPolicy === "RENUMBER" ? "RENUMBER" : "APPEND",
    studentIdPattern:
      typeof raw.studentIdPattern === "string" &&
      raw.studentIdPattern.includes("{SEQ}")
        ? raw.studentIdPattern
        : DEFAULT_SCHOOL_IDENTITY_SETTINGS.studentIdPattern,
    apaarMode: raw.apaarMode === "API" ? "API" : "MANUAL_SDMS",
    apaarPrefixRegex: null,
    dpoContactEmail: null,
    waitlistOfferExpiryDays: 7,
    midYearRequiresTcVerification:
      typeof raw.midYearRequiresTcVerification === "boolean"
        ? raw.midYearRequiresTcVerification
        : true,
    tcDuesPolicy:
      raw.tcDuesPolicy === "HARD_BLOCK"
        ? "HARD_BLOCK"
        : "STATUTORY_NON_BLOCKING",
  };
}

export async function getSchoolIdentitySettings(
  schoolId: string,
  tx?: TenantTransaction,
): Promise<SchoolIdentitySettings> {
  const run = async (exec: TenantTransaction) => {
    const row = await exec.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { featureFlags: true },
    });
    return extractSchoolIdentitySettings(row?.featureFlags);
  };

  if (tx) return run(tx);
  return withTenant(schoolId, run);
}

export type UpdateSchoolIdentitySettingsResult =
  | { success: true; settings: SchoolIdentitySettings }
  | {
      success: false;
      errorCode: "FORBIDDEN" | "INVALID_SETTINGS" | "SCHOOL_NOT_FOUND";
      error: string;
    };

export async function updateSchoolIdentitySettings(
  schoolId: string,
  input: Partial<SchoolIdentitySettings>,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<UpdateSchoolIdentitySettingsResult> {
  if (!WRITE_ALLOWED_ROLES.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Only School Admin or Principal may update identity settings.",
    };
  }

  return withTenant(schoolId, async (tx) => {
    const schoolRow = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { id: true, featureFlags: true },
    });
    if (!schoolRow) {
      return {
        success: false,
        errorCode: "SCHOOL_NOT_FOUND",
        error: "School record not found.",
      };
    }

    const currentFlags =
      schoolRow.featureFlags && typeof schoolRow.featureFlags === "object"
        ? (schoolRow.featureFlags as Record<string, unknown>)
        : {};
    const currentSettings = extractSchoolIdentitySettings(currentFlags);

    const parsed = schoolIdentitySettingsSchema.safeParse({
      lateAdmissionRollPolicy:
        input.lateAdmissionRollPolicy ?? currentSettings.lateAdmissionRollPolicy,
      studentIdPattern: input.studentIdPattern ?? currentSettings.studentIdPattern,
      apaarMode: input.apaarMode ?? currentSettings.apaarMode,
      apaarPrefixRegex:
        input.apaarPrefixRegex !== undefined
          ? input.apaarPrefixRegex
          : currentSettings.apaarPrefixRegex,
      dpoContactEmail:
        input.dpoContactEmail !== undefined
          ? input.dpoContactEmail
          : currentSettings.dpoContactEmail,
      waitlistOfferExpiryDays:
        input.waitlistOfferExpiryDays ?? currentSettings.waitlistOfferExpiryDays,
      midYearRequiresTcVerification:
        input.midYearRequiresTcVerification !== undefined
          ? input.midYearRequiresTcVerification
          : currentSettings.midYearRequiresTcVerification,
      tcDuesPolicy: input.tcDuesPolicy ?? currentSettings.tcDuesPolicy,
    });

    if (!parsed.success) {
      return {
        success: false,
        errorCode: "INVALID_SETTINGS",
        error:
          parsed.error.issues[0]?.message || "Invalid school identity settings.",
      };
    }

    const nextFlags = {
      ...currentFlags,
      lateAdmissionRollPolicy: parsed.data.lateAdmissionRollPolicy,
      studentIdPattern: parsed.data.studentIdPattern,
      apaarMode: parsed.data.apaarMode,
      apaarPrefixRegex: parsed.data.apaarPrefixRegex ?? null,
      dpoContactEmail: parsed.data.dpoContactEmail ?? null,
      waitlistOfferExpiryDays: parsed.data.waitlistOfferExpiryDays,
      midYearRequiresTcVerification: parsed.data.midYearRequiresTcVerification,
      tcDuesPolicy: parsed.data.tcDuesPolicy,
    };

    const now = new Date();
    await tx
      .update(schools)
      .set({ featureFlags: nextFlags, updatedAt: now })
      .where(eq(schools.id, schoolId));

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "schools",
      recordId: schoolId,
      purposeId: "student_identity_management",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "SchoolIdentitySettings",
      metadata: {
        previousSettings: currentSettings,
        nextSettings: parsed.data,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: schoolId,
      eventType: "SchoolIdentitySettingsUpdatedEvent",
      payload: {
        schoolId,
        settings: parsed.data,
        updatedByUserId: actor.userId,
      },
      status: "PENDING",
    });

    return { success: true, settings: parsed.data };
  });
}
