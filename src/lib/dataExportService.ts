import { and, desc, eq, inArray, lt, or } from "drizzle-orm";
import { withTenant } from "./tenant";
import { auditLogs, dataExportJobs } from "@schoolmitra/database/schema";
import {
  SCHOOL_EXPORT_REGISTRY,
  estimateExportCounts,
  type DataExportMode,
} from "./schoolArchiveExporter";
import {
  getSignedDownloadUrl,
  getStorageObjectStream,
  storageObjectExists,
} from "./storage";

export interface ExportActor {
  userId: string;
  role: string;
  email?: string | null;
}

export interface ExportJobProgress {
  completedTables: number;
  totalTables: number;
  percentage: number;
  exportedRows: number;
  stageLabel: string;
}

const REQUEST_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
const APPROVAL_ROLES = new Set(["SUPER_ADMIN", "PRINCIPAL"]);
const STALE_RUNNING_MS = 2 * 60 * 1000;

export function assertCanRequestExport(role: string) {
  if (!REQUEST_ROLES.has(role)) {
    throw new Error("Forbidden: Only SCHOOL_ADMIN, PRINCIPAL, or SUPER_ADMIN can export school data.");
  }
}

export function assertCanApproveFullExport(role: string) {
  if (!APPROVAL_ROLES.has(role)) {
    throw new Error("Forbidden: Only PRINCIPAL or SUPER_ADMIN can approve FULL PII export jobs.");
  }
}

function formatModuleLabel(currentModule: string | null): string {
  if (!currentModule) return "Preparing archive";
  const parts = currentModule.split(":");
  const raw = parts[1] || parts[0] || currentModule;
  return raw.replace(/_/g, " ");
}

export function computeExportJobProgress(
  job: Pick<
    typeof dataExportJobs.$inferSelect,
    "status" | "currentModule" | "moduleProgress"
  >,
): ExportJobProgress {
  const totalTables = SCHOOL_EXPORT_REGISTRY.length;
  const entries = Object.values(job.moduleProgress || {});
  const completedTables = entries.filter((e) => e?.status === "DONE").length;
  const exportedRows = entries.reduce((sum, e) => sum + (Number(e?.rowCount) || 0), 0);

  if (job.status === "COMPLETED" || job.status === "PARTIAL" || job.status === "EXPIRED") {
    return {
      completedTables: Math.max(completedTables, totalTables),
      totalTables,
      percentage: 100,
      exportedRows,
      stageLabel:
        job.status === "COMPLETED"
          ? "Archive verified & ready"
          : job.status === "PARTIAL"
            ? "Completed with verification notice"
            : "Expired & purged",
    };
  }

  if (job.status === "VERIFYING") {
    return {
      completedTables,
      totalTables,
      percentage: 98,
      exportedRows,
      stageLabel: "Verifying row counts & SHA-256 checksums",
    };
  }

  if (job.status === "RUNNING") {
    const tableRatio = totalTables > 0 ? completedTables / totalTables : 0;
    const pct = Math.min(95, Math.max(completedTables > 0 ? Math.round(tableRatio * 95) : 2));
    return {
      completedTables,
      totalTables,
      percentage: pct,
      exportedRows,
      stageLabel: `Exporting ${formatModuleLabel(job.currentModule)}`,
    };
  }

  if (job.status === "FAILED") {
    const tableRatio = totalTables > 0 ? completedTables / totalTables : 0;
    return {
      completedTables,
      totalTables,
      percentage: Math.round(tableRatio * 95),
      exportedRows,
      stageLabel: "Export stopped or interrupted",
    };
  }

  return {
    completedTables: 0,
    totalTables,
    percentage: 0,
    exportedRows: 0,
    stageLabel:
      job.status === "PENDING_APPROVAL"
        ? "Waiting for Principal approval"
        : "Queued for worker",
  };
}

async function reconcileStaleActiveJobs(tx: any, schoolId: string): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_RUNNING_MS);
  await tx
    .update(dataExportJobs)
    .set({
      status: "FAILED",
      currentModule: null,
      workerLockToken: null,
      errorMessage:
        "Background export worker stopped responding or timed out. Use Resume / Rebuild Archive to run again.",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(dataExportJobs.schoolId, schoolId),
        inArray(dataExportJobs.status, ["RUNNING", "VERIFYING"]),
        or(
          lt(dataExportJobs.workerHeartbeatAt, cutoff),
          and(eq(dataExportJobs.attemptCount, 0), lt(dataExportJobs.updatedAt, cutoff)),
        ),
      ),
    );
}

export async function estimateSchoolDataExport(
  schoolId: string,
  scopeYears: "ALL" | string[],
  actor: ExportActor,
): Promise<Record<string, number>> {
  assertCanRequestExport(actor.role);
  return withTenant(schoolId, (tx) =>
    estimateExportCounts(tx, schoolId, scopeYears),
  );
}

export async function requestDataExportJob(
  schoolId: string,
  input: {
    mode?: DataExportMode;
    purpose?: string;
    scopeYears?: "ALL" | string[];
    rolloverRunId?: string | null;
  },
  actor: ExportActor,
): Promise<
  | { success: true; job: typeof dataExportJobs.$inferSelect }
  | { success: false; error: "EXPORT_IN_PROGRESS"; activeJobId: string }
> {
  assertCanRequestExport(actor.role);
  const mode: DataExportMode = input.mode === "FULL" ? "FULL" : "SAFE";
  const scopeYears: "ALL" | string[] = input.scopeYears ?? "ALL";
  const purpose =
    (input.purpose || "").trim() ||
    (mode === "FULL"
      ? "data portability under DPDP Act 2023"
      : "school archive and portability");

  return withTenant(schoolId, async (tx) => {
    await reconcileStaleActiveJobs(tx, schoolId);

    // BR8 Concurrency Guard: Reject if an active export exists for this school
    const activeJob = await tx.query.dataExportJobs.findFirst({
      where: and(
        eq(dataExportJobs.schoolId, schoolId),
        inArray(dataExportJobs.status, ["QUEUED", "RUNNING", "VERIFYING"]),
      ),
    });
    if (activeJob) {
      return {
        success: false,
        error: "EXPORT_IN_PROGRESS",
        activeJobId: activeJob.id,
      };
    }

    const estimateJson = await estimateExportCounts(tx, schoolId, scopeYears);
    const isFullApprovedImmediately = mode === "SAFE";

    const [created] = await tx
      .insert(dataExportJobs)
      .values({
        schoolId,
        requestedById: actor.userId,
        mode,
        purpose,
        scopeYears,
        status: isFullApprovedImmediately ? "QUEUED" : "PENDING_APPROVAL",
        estimateJson,
        rolloverRunId: input.rolloverRunId ?? null,
      })
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role as any,
      action: "EXPORT",
      tableName: "data_export_jobs",
      recordId: created!.id,
      purposeId: purpose,
      ipAddress: "0.0.0.0",
      userAgent: "DataExportService",
      metadata: {
        event: "EXPORT_REQUESTED",
        mode,
        scopeYears,
        status: created!.status,
      },
    });

    return { success: true, job: created! };
  });
}

export async function approveFullDataExportJob(
  schoolId: string,
  jobId: string,
  actor: ExportActor,
): Promise<typeof dataExportJobs.$inferSelect> {
  assertCanApproveFullExport(actor.role);

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.dataExportJobs.findFirst({
      where: and(
        eq(dataExportJobs.id, jobId),
        eq(dataExportJobs.schoolId, schoolId),
      ),
    });
    if (!existing) throw new Error("Data export job not found.");
    if (existing.status !== "PENDING_APPROVAL") {
      throw new Error(`Export job is ${existing.status}, not PENDING_APPROVAL.`);
    }

    const [updated] = await tx
      .update(dataExportJobs)
      .set({
        status: "QUEUED",
        approvedById: actor.userId,
        approvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(dataExportJobs.id, jobId))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "principal@schoolmitra.internal",
      userRole: actor.role as any,
      action: "WRITE",
      tableName: "data_export_jobs",
      recordId: jobId,
      purposeId: existing.purpose,
      ipAddress: "0.0.0.0",
      userAgent: "DataExportService",
      metadata: { event: "EXPORT_APPROVED", mode: existing.mode },
    });

    return updated!;
  });
}

export async function cancelDataExportJob(
  schoolId: string,
  jobId: string,
  actor: ExportActor,
): Promise<typeof dataExportJobs.$inferSelect> {
  assertCanRequestExport(actor.role);

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.dataExportJobs.findFirst({
      where: and(
        eq(dataExportJobs.id, jobId),
        eq(dataExportJobs.schoolId, schoolId),
      ),
    });
    if (!existing) throw new Error("Data export job not found.");
    if (
      existing.status === "COMPLETED" ||
      existing.status === "PARTIAL" ||
      existing.status === "EXPIRED"
    ) {
      throw new Error(`Export job is already ${existing.status}.`);
    }

    const [updated] = await tx
      .update(dataExportJobs)
      .set({
        status: "FAILED",
        currentModule: null,
        workerLockToken: null,
        errorMessage: "Cancelled by administrator.",
        updatedAt: new Date(),
      })
      .where(and(eq(dataExportJobs.id, jobId), eq(dataExportJobs.schoolId, schoolId)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role as any,
      action: "WRITE",
      tableName: "data_export_jobs",
      recordId: jobId,
      purposeId: existing.purpose,
      ipAddress: "0.0.0.0",
      userAgent: "DataExportService",
      metadata: { event: "EXPORT_CANCELLED", previousStatus: existing.status },
    });

    return updated!;
  });
}

export async function prepareRetryDataExportJob(
  schoolId: string,
  jobId: string,
  actor: ExportActor,
): Promise<typeof dataExportJobs.$inferSelect> {
  assertCanRequestExport(actor.role);

  return withTenant(schoolId, async (tx) => {
    await reconcileStaleActiveJobs(tx, schoolId);

    const existing = await tx.query.dataExportJobs.findFirst({
      where: and(
        eq(dataExportJobs.id, jobId),
        eq(dataExportJobs.schoolId, schoolId),
      ),
    });
    if (!existing) throw new Error("Data export job not found.");
    if (existing.status === "EXPIRED") {
      throw new Error("Expired export jobs cannot be rebuilt. Please start a new export.");
    }
    if (existing.status === "PENDING_APPROVAL") {
      throw new Error("This FULL export job still requires Principal approval.");
    }

    const otherActive = await tx.query.dataExportJobs.findFirst({
      where: and(
        eq(dataExportJobs.schoolId, schoolId),
        inArray(dataExportJobs.status, ["QUEUED", "RUNNING", "VERIFYING"]),
      ),
    });
    if (otherActive && otherActive.id !== jobId) {
      throw new Error(`Another export job (${otherActive.id.slice(0, 8)}) is currently active.`);
    }

    const [updated] = await tx
      .update(dataExportJobs)
      .set({
        status: "QUEUED",
        currentModule: "retrying:archive",
        errorMessage: null,
        workerLockToken: null,
        updatedAt: new Date(),
      })
      .where(and(eq(dataExportJobs.id, jobId), eq(dataExportJobs.schoolId, schoolId)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role as any,
      action: "WRITE",
      tableName: "data_export_jobs",
      recordId: jobId,
      purposeId: existing.purpose,
      ipAddress: "0.0.0.0",
      userAgent: "DataExportService",
      metadata: { event: "EXPORT_RETRY_QUEUED", previousStatus: existing.status },
    });

    return updated!;
  });
}

export async function listDataExportJobs(schoolId: string, actor: ExportActor) {
  assertCanRequestExport(actor.role);
  return withTenant(schoolId, async (tx) => {
    await reconcileStaleActiveJobs(tx, schoolId);
    return tx.query.dataExportJobs.findMany({
      where: eq(dataExportJobs.schoolId, schoolId),
      orderBy: [desc(dataExportJobs.createdAt)],
      limit: 25,
    });
  });
}

export async function listDataExportJobsWithProgress(schoolId: string, actor: ExportActor) {
  const rows = await listDataExportJobs(schoolId, actor);
  return rows.map((j) => ({
    id: j.id,
    mode: j.mode,
    purpose: j.purpose,
    scopeYears: j.scopeYears,
    status: j.status,
    attemptCount: j.attemptCount,
    currentModule: j.currentModule,
    errorMessage: j.errorMessage ?? null,
    estimateJson: j.estimateJson ?? null,
    verificationReport: j.verificationReport ?? null,
    checksumSha256: j.checksumSha256 ?? null,
    fileSizeBytes: j.fileSizeBytes ?? null,
    expiresAt: j.expiresAt.toISOString(),
    createdAt: j.createdAt.toISOString(),
    progress: computeExportJobProgress(j),
  }));
}

async function resolveReadyDownloadJob(
  tx: any,
  schoolId: string,
  jobId: string,
) {
  const job = await tx.query.dataExportJobs.findFirst({
    where: and(
      eq(dataExportJobs.id, jobId),
      eq(dataExportJobs.schoolId, schoolId),
    ),
  });
  if (!job) throw new Error("Export job not found.");
  if (job.status === "EXPIRED" || (job.expiresAt && job.expiresAt < new Date())) {
    throw new Error("Export archive has expired under 7-day retention policy.");
  }
  if (job.status !== "COMPLETED" && job.status !== "PARTIAL") {
    throw new Error(`Export job is ${job.status} and not ready for download.`);
  }
  if (!job.s3Key) {
    throw new Error("Archive storage key missing.");
  }

  const exists = await storageObjectExists(job.s3Key, schoolId);
  if (!exists) {
    throw new Error("Archive file not found in storage. Click Retry / Rebuild Archive to regenerate it.");
  }

  return job;
}

async function recordDownloadAudit(
  tx: any,
  schoolId: string,
  job: typeof dataExportJobs.$inferSelect,
  actor: ExportActor,
) {
  await tx.insert(auditLogs).values({
    schoolId,
    userId: actor.userId,
    userEmail: actor.email || "admin@schoolmitra.internal",
    userRole: actor.role as any,
    action: "EXPORT",
    tableName: "data_export_jobs",
    recordId: job.id,
    purposeId: job.purpose,
    ipAddress: "0.0.0.0",
    userAgent: "DataExportService",
    metadata: {
      event: "EXPORT_DOWNLOADED",
      mode: job.mode,
      checksumSha256: job.checksumSha256,
    },
  });
}

export async function prepareExportDownloadStream(
  schoolId: string,
  jobId: string,
  actor: ExportActor,
  options?: { auditDownload?: boolean },
): Promise<{
  stream: ReadableStream<Uint8Array>;
  contentLength?: number;
  fileName: string;
  checksumSha256: string | null;
}> {
  assertCanRequestExport(actor.role);

  const job = await withTenant(schoolId, async (tx) => {
    const ready = await resolveReadyDownloadJob(tx, schoolId, jobId);
    if (options?.auditDownload !== false) {
      await recordDownloadAudit(tx, schoolId, ready, actor);
    }
    return ready;
  });

  const { stream, contentLength } = await getStorageObjectStream(job.s3Key!, schoolId);
  const resolvedLength = contentLength ?? job.fileSizeBytes ?? undefined;
  return {
    stream,
    ...(resolvedLength !== undefined ? { contentLength: resolvedLength } : {}),
    fileName: `schoolmitra-export-${job.mode.toLowerCase()}-${job.id.slice(0, 8)}.zip`,
    checksumSha256: job.checksumSha256,
  };
}

export async function verifyExportReadyForDownload(
  schoolId: string,
  jobId: string,
  actor: ExportActor,
): Promise<{ fileName: string; fileSizeBytes: number | null; checksumSha256: string | null }> {
  assertCanRequestExport(actor.role);
  return withTenant(schoolId, async (tx) => {
    const ready = await resolveReadyDownloadJob(tx, schoolId, jobId);
    return {
      fileName: `schoolmitra-export-${ready.mode.toLowerCase()}-${ready.id.slice(0, 8)}.zip`,
      fileSizeBytes: ready.fileSizeBytes ?? null,
      checksumSha256: ready.checksumSha256 ?? null,
    };
  });
}

export async function getExportDownloadUrl(
  schoolId: string,
  jobId: string,
  actor: ExportActor,
): Promise<{ url: string; fileName: string; checksumSha256: string | null }> {
  assertCanRequestExport(actor.role);

  return withTenant(schoolId, async (tx) => {
    const job = await resolveReadyDownloadJob(tx, schoolId, jobId);

    const url = await getSignedDownloadUrl(job.s3Key!, undefined, 900, schoolId);
    if (!url) throw new Error("Failed to generate download URL.");

    await recordDownloadAudit(tx, schoolId, job, actor);

    return {
      url,
      fileName: `schoolmitra-export-${job.mode.toLowerCase()}-${job.id.slice(0, 8)}.zip`,
      checksumSha256: job.checksumSha256,
    };
  });
}
