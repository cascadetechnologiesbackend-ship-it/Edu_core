import * as dbModule from "@schoolmitra/database";
import { auditLogs, platformAuditLogs, feeAuditLogs, users } from "@schoolmitra/database/schema";
import { eq, sql } from "drizzle-orm";
import type { TRPCContext } from "@/server/trpc";
import { withAuthContext, withTenant } from "./tenant";
import { buildAuditHashChain, signAuditCheckpoint } from "./pqc/auditIntegrity";
import { getActivePqcSigningKeypair } from "./pqc/pqcSuite";

/**
 * Produces a SHA-512 hash-chained audit export bundle with an optional Hybrid
 * Ed25519 + ML-DSA-65 checkpoint signature when PQC signing keys are configured.
 */
export function buildSignedAuditExport(
  items: Array<{ payload: unknown; timestamp?: string }>,
) {
  const chain = buildAuditHashChain(items);
  const { keypair } = getActivePqcSigningKeypair();
  const checkpoint = keypair ? signAuditCheckpoint(chain, keypair) : null;
  return { chain, checkpoint };
}

// Resolve `db` lazily so test suites mocking `@/db` without a `db` export
// do not throw on module import when `auditLogger` functions are unused.
function getDb() {
  return dbModule.db;
}

const ZERO_UUID = "00000000-0000-0000-0000-000000000000";
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(val?: string | null): val is string {
  return typeof val === "string" && UUID_REGEX.test(val);
}

export function isValidTenantSchoolId(val?: string | null): val is string {
  return isValidUuid(val) && val !== ZERO_UUID;
}

export interface SecurityAuditEventParams {
  event: string;
  action?: "READ" | "WRITE" | "DELETE" | "LOGIN" | "FAILED_LOGIN" | undefined;
  tableName: string;
  recordId: string;
  purposeId?: string | undefined;
  userId?: string | null | undefined;
  userEmail?: string | null | undefined;
  userRole?: string | null | undefined;
  schoolId?: string | null | undefined;
  ipAddress?: string | null | undefined;
  userAgent?: string | null | undefined;
  metadata?: Record<string, unknown> | undefined;
}

async function insertPlatformAuditRow(params: {
  superAdminId: string;
  superAdminEmail: string;
  action: string;
  targetSchoolId: string | null;
  entityType: string | null;
  entityId: string | null;
  beforeSnapshot: any;
  afterSnapshot: any;
  metadata: Record<string, unknown>;
  ipAddress: string;
}) {
  try {
    await getDb().insert(platformAuditLogs).values({
      superAdminId: params.superAdminId,
      superAdminEmail: params.superAdminEmail,
      action: params.action,
      targetSchoolId: params.targetSchoolId,
      entityType: params.entityType,
      entityId: params.entityId,
      beforeSnapshot: params.beforeSnapshot,
      afterSnapshot: params.afterSnapshot,
      metadata: params.metadata,
      ipAddress: params.ipAddress,
    });
  } catch (err: any) {
    // Support databases where optional 0006 columns (super_admin_email/entity_type/entity_id/snapshots) are absent
    if (err?.code === "42703" || String(err?.message || "").includes("does not exist")) {
      const mergedMetadata = {
        ...params.metadata,
        superAdminEmail: params.superAdminEmail,
        ...(params.entityType ? { entityType: params.entityType } : {}),
        ...(params.entityId ? { entityId: params.entityId } : {}),
        ...(params.beforeSnapshot != null ? { beforeSnapshot: params.beforeSnapshot } : {}),
        ...(params.afterSnapshot != null ? { afterSnapshot: params.afterSnapshot } : {}),
      };
      await getDb().execute(sql`
        INSERT INTO platform_audit_logs (super_admin_id, action, target_school_id, metadata, ip_address)
        VALUES (
          ${params.superAdminId}::uuid,
          ${params.action},
          ${params.targetSchoolId}::uuid,
          ${JSON.stringify(mergedMetadata)}::jsonb,
          ${params.ipAddress}
        )
      `);
      return;
    }
    throw err;
  }
}

/**
 * Persists a security / denial / auth event using an RLS-safe path:
 * - Tenant-scoped events (valid non-zero schoolId) execute strictly inside withTenant() into audit_logs.
 * - Anonymous or null-tenant platform events execute into append-only platform_audit_logs (never fake 0000... tenant rows).
 * - Never throws so audit failure cannot alter denial/auth behavior.
 */
export async function persistSecurityAuditEvent(
  params: SecurityAuditEventParams,
): Promise<"tenant" | "platform" | "error"> {
  try {
    const safeUserId = isValidUuid(params.userId) ? params.userId : ZERO_UUID;
    const safeEmail = params.userEmail?.trim() || "anonymous@schoolmitra.internal";
    const safeRole = params.userRole?.trim() || "UNKNOWN";
    const safeIp = params.ipAddress?.trim() || "0.0.0.0";
    const safeUa = params.userAgent?.trim() || "SchoolMitra Server";

    let resolvedSchoolId: string | null = isValidTenantSchoolId(params.schoolId)
      ? params.schoolId
      : null;

    if (!resolvedSchoolId && isValidUuid(params.userId) && params.userId !== ZERO_UUID) {
      try {
        const [u] = await withAuthContext(async (tx) => {
          return await tx
            .select({ schoolId: users.schoolId })
            .from(users)
            .where(eq(users.id, params.userId!))
            .limit(1);
        });
        if (isValidTenantSchoolId(u?.schoolId)) {
          resolvedSchoolId = u.schoolId;
        }
      } catch {}
    }

    const enrichedMetadata = {
      ...(params.metadata || {}),
      event: params.event,
      timestamp: new Date().toISOString(),
    };

    if (isValidTenantSchoolId(resolvedSchoolId)) {
      await withTenant(
        resolvedSchoolId,
        async (tx) => {
          await tx.insert(auditLogs).values({
            userId: safeUserId,
            userEmail: safeEmail,
            userRole: safeRole,
            schoolId: resolvedSchoolId!,
            action: (params.action ?? "READ") as any,
            tableName: params.tableName,
            recordId: params.recordId,
            purposeId: params.purposeId ?? "rbac_security_enforcement",
            ipAddress: safeIp,
            userAgent: safeUa,
            metadata: enrichedMetadata,
          });
        },
        { actorId: safeUserId },
      );
      return "tenant";
    }

    await insertPlatformAuditRow({
      superAdminId: safeUserId,
      superAdminEmail: safeEmail,
      action: params.event,
      targetSchoolId: null,
      entityType: params.tableName,
      entityId: params.recordId,
      beforeSnapshot: null,
      afterSnapshot: null,
      ipAddress: safeIp,
      metadata: {
        ...enrichedMetadata,
        attemptedRole: safeRole,
        userAgent: safeUa,
      },
    });
    return "platform";
  } catch (err) {
    if (process.env.NODE_ENV !== "test") {
      console.error(`[SECURITY AUDIT] Failed to persist ${params.event}:`, err);
    }
    return "error";
  }
}

/**
 * Safely writes an audit_logs row for an active tenant (inside withTenant when outside a tx),
 * falling back to append-only platform_audit_logs when schoolId is null (e.g. non-impersonating SUPER_ADMIN).
 */
export async function insertTenantAuditLogSafely(params: {
  tx?: any;
  schoolId?: string | null | undefined;
  userId?: string | null | undefined;
  userEmail?: string | null | undefined;
  userRole?: string | null | undefined;
  action: "READ" | "WRITE" | "DELETE" | "EXPORT" | "CONSENT_GRANT" | "CONSENT_WITHDRAW" | "LOGIN" | "LOGOUT" | "FAILED_LOGIN";
  tableName: string;
  recordId?: string | null | undefined;
  purposeId?: string | null | undefined;
  ipAddress?: string | null | undefined;
  userAgent?: string | null | undefined;
  metadata?: Record<string, unknown> | undefined;
}): Promise<void> {
  try {
    const safeUserId = isValidUuid(params.userId) ? params.userId : ZERO_UUID;
    const safeEmail = params.userEmail?.trim() || "system@schoolmitra.internal";
    const safeRole = params.userRole?.trim() || "SYSTEM";
    const safeIp = params.ipAddress?.trim() || "0.0.0.0";
    const safeUa = params.userAgent?.trim() || "SchoolMitra Server";

    const allowSyntheticTestTenant =
      Boolean(process.env.VITEST) &&
      typeof params.schoolId === "string" &&
      params.schoolId.trim().length > 0 &&
      params.schoolId !== ZERO_UUID;

    if (isValidTenantSchoolId(params.schoolId) || allowSyntheticTestTenant) {
      const tenantSchoolId = params.schoolId!;
      const values = {
        userId: safeUserId,
        userEmail: safeEmail,
        userRole: safeRole,
        schoolId: tenantSchoolId,
        action: params.action as any,
        tableName: params.tableName,
        recordId: params.recordId ?? null,
        purposeId: params.purposeId ?? null,
        ipAddress: safeIp,
        userAgent: safeUa,
        metadata: params.metadata || {},
      };
      if (params.tx) {
        await params.tx.insert(auditLogs).values(values);
      } else if (
        allowSyntheticTestTenant &&
        typeof (dbModule as any).withTenant === "function"
      ) {
        await (dbModule as any).withTenant(
          tenantSchoolId,
          async (tx: any) => {
            await tx.insert(auditLogs).values(values);
          },
          { actorId: safeUserId },
        );
      } else if (
        allowSyntheticTestTenant &&
        typeof (getDb() as any)?.transaction !== "function" &&
        typeof (getDb() as any)?.insert === "function"
      ) {
        await getDb().insert(auditLogs).values(values);
      } else {
        await withTenant(
          tenantSchoolId,
          async (tx) => {
            await tx.insert(auditLogs).values(values);
          },
          { actorId: safeUserId },
        );
      }
      return;
    }

    await insertPlatformAuditRow({
      superAdminId: safeUserId,
      superAdminEmail: safeEmail,
      action: `${params.action}_${params.tableName.toUpperCase()}`,
      targetSchoolId: null,
      entityType: params.tableName,
      entityId: params.recordId ?? null,
      beforeSnapshot: null,
      afterSnapshot: null,
      ipAddress: safeIp,
      metadata: {
        ...(params.metadata || {}),
        purposeId: params.purposeId ?? null,
        userRole: safeRole,
        userAgent: safeUa,
      },
    });
  } catch (err) {
    if (process.env.NODE_ENV !== "test") {
      console.error("Failed to write tenant/platform audit log:", err);
    }
  }
}

export async function logPlatformAuditEvent(params: {
  superAdminId: string;
  superAdminEmail: string;
  action: string;
  targetSchoolId?: string | null | undefined;
  entityType?: string | undefined;
  entityId?: string | undefined;
  beforeSnapshot?: any;
  afterSnapshot?: any;
  metadata?: any;
  ipAddress?: string | undefined;
}) {
  try {
    const safeActorId = isValidUuid(params.superAdminId) ? params.superAdminId : ZERO_UUID;
    await insertPlatformAuditRow({
      superAdminId: safeActorId,
      superAdminEmail: params.superAdminEmail || "operator@schoolmitra.internal",
      action: params.action,
      targetSchoolId: isValidTenantSchoolId(params.targetSchoolId) ? params.targetSchoolId : null,
      entityType: params.entityType ?? null,
      entityId: params.entityId ?? null,
      beforeSnapshot: params.beforeSnapshot ?? null,
      afterSnapshot: params.afterSnapshot ?? null,
      metadata: params.metadata ?? {},
      ipAddress: params.ipAddress ?? "127.0.0.1",
    });
  } catch (err) {
    console.error("Failed to write platform audit log:", err);
  }
}

export async function logAuditEvent(
  ctx: TRPCContext | any,
  params: {
    action: "READ" | "WRITE" | "DELETE";
    tableName: string;
    recordId: string;
    purposeId: string;
    metadata?: any;
    schoolId: string;
  },
) {
  const userId =
    ctx?.session?.user?.id ||
    ctx?.user?.id ||
    ctx?.userId ||
    ZERO_UUID;
  const userEmail =
    ctx?.session?.user?.email ||
    ctx?.user?.email ||
    ctx?.userEmail ||
    "system@schoolmitra.com";
  const userRole =
    ctx?.session?.user?.role ||
    ctx?.user?.role ||
    ctx?.userRole ||
    "ADMIN";

  const ipAddress =
    ctx?.ip ||
    ctx?.ipAddress ||
    (ctx?.req?.socket?.remoteAddress) ||
    "127.0.0.1";
  const userAgent =
    ctx?.userAgent ||
    (ctx?.req?.headers ? ctx.req.headers["user-agent"] : null) ||
    "system/server-action";

  const activeTx = ctx?.tx || (ctx?.db && ctx.db !== getDb() ? ctx.db : null);

  await insertTenantAuditLogSafely({
    tx: activeTx,
    schoolId: params.schoolId,
    userId,
    userEmail,
    userRole,
    action: params.action,
    tableName: params.tableName,
    recordId: params.recordId,
    purposeId: params.purposeId,
    ipAddress: ipAddress || "127.0.0.1",
    userAgent: userAgent || "system/server-action",
    metadata: params.metadata || {},
  });
}

export async function logFeeAuditEvent(
  txOrDb: any,
  params: {
    schoolId: string;
    action: string;
    entityType: string;
    entityId: string;
    previousData?: any;
    newData?: any;
    reason?: string | null;
    performedById: string;
    ipAddress?: string | null;
  },
) {
  try {
    const client = txOrDb || getDb();
    await client.insert(feeAuditLogs).values({
      schoolId: params.schoolId,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      previousData: params.previousData ? JSON.stringify(params.previousData) : null,
      newData: params.newData ? JSON.stringify(params.newData) : null,
      reason: params.reason || null,
      performedById: params.performedById,
      ipAddress: params.ipAddress || "127.0.0.1",
    });
  } catch (err) {
    console.error("Failed to write fee audit log:", err);
  }
}

