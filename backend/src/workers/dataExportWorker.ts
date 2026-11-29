import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { randomUUID } from "node:crypto";
import { withTenant, withPlatformContext } from "../lib/tenant";
import {
  auditLogs,
  dataExportJobs,
  domainEvents,
  academicYears,
  exams,
  fiscalPeriods,
} from "@/db/schema";
import {
  startMultipartUpload,
  uploadMultipartPart,
  finishMultipartUpload,
  abortMultipartUploadSafe,
  deleteStorageObject,
  MULTIPART_CHUNK_SIZE_BYTES,
} from "../lib/storage";
import { StreamingZip64Writer } from "../lib/streamingZip64";
import {
  SCHOOL_EXPORT_REGISTRY,
  buildDataDictionary,
  sanitizeExportRow,
  rowsToCsvWithRawHeaders,
  verifyExportCounts,
  type DataExportMode,
} from "../lib/schoolArchiveExporter";
import { logger } from "../lib/logger";

const STALE_WORKER_HEARTBEAT_MS = 2 * 60 * 1000;

export function launchDataExportJobInBackground(jobId: string, schoolId: string): void {
  setImmediate(() => {
    runDataExportJob(jobId, schoolId).catch(async (err) => {
      logger.error({ err, jobId, schoolId }, "[DataExportWorker] Unhandled background export failure");
      try {
        await withTenant(schoolId, (tx) =>
          tx
            .update(dataExportJobs)
            .set({
              status: "FAILED",
              currentModule: null,
              workerLockToken: null,
              errorMessage:
                err instanceof Error ? err.message : "Background export execution failed.",
              updatedAt: new Date(),
            })
            .where(eq(dataExportJobs.id, jobId)),
        );
      } catch (innerErr) {
        logger.error({ innerErr, jobId, schoolId }, "[DataExportWorker] Failed to persist fallback error state");
      }
    });
  });
}

export async function runDataExportJob(
  jobId: string,
  schoolId: string,
): Promise<{
  status: "COMPLETED" | "PARTIAL" | "FAILED";
  checksumSha256?: string;
  s3Key?: string;
  errorMessage?: string;
}> {
  const lockToken = randomUUID();

  // 1. Atomically claim QUEUED / FAILED / PARTIAL or stale RUNNING job & increment attemptCount
  const claimed = await withTenant(schoolId, async (tx) => {
    const job = await tx.query.dataExportJobs.findFirst({
      where: and(
        eq(dataExportJobs.id, jobId),
        eq(dataExportJobs.schoolId, schoolId),
      ),
    });
    if (!job) throw new Error("Data export job not found.");
    if (job.status === "PENDING_APPROVAL") {
      throw new Error("FULL export requires Principal approval before running.");
    }
    if (job.status === "EXPIRED") {
      throw new Error("Expired export job cannot be re-run.");
    }
    if (job.status === "RUNNING" || job.status === "VERIFYING") {
      const lastBeat = job.workerHeartbeatAt ?? job.updatedAt;
      const elapsed = lastBeat ? Date.now() - new Date(lastBeat).getTime() : Infinity;
      if (elapsed < STALE_WORKER_HEARTBEAT_MS) {
        throw new Error("Export job is already actively running in another worker.");
      }
    }

    const nextAttempt = (job.attemptCount ?? 0) + 1;
    const versionedKey = `schools/${schoolId}/exports/${job.id}/v${nextAttempt}/archive.zip`;

    const [updated] = await tx
      .update(dataExportJobs)
      .set({
        status: "RUNNING",
        attemptCount: nextAttempt,
        s3Key: versionedKey,
        currentModule: "initializing:archive",
        moduleProgress: {},
        workerLockToken: lockToken,
        workerHeartbeatAt: new Date(),
        errorMessage: null,
        updatedAt: new Date(),
      })
      .where(eq(dataExportJobs.id, job.id))
      .returning();

    return updated!;
  });

  const s3Key = claimed.s3Key!;
  const mode = claimed.mode as DataExportMode;
  const scopeYears = claimed.scopeYears as "ALL" | string[];
  const yearFilterIds = scopeYears === "ALL" ? null : scopeYears;
  const progress: Record<
    string,
    { status: "PENDING" | "DONE" | "FAILED"; rowCount: number; updatedAt: string }
  > = {};
  const exportedCounts: Record<string, number> = {};
  const docsIndexRows: Array<Record<string, unknown>> = [];

  let uploadId: string | null = null;

  try {
    const started = await startMultipartUpload(s3Key, "application/zip");
    uploadId = started.uploadId;

    const zipWriter = new StreamingZip64Writer(
      {
        uploadPart: (partNumber, chunk) =>
          uploadMultipartPart(s3Key, uploadId!, partNumber, chunk),
      },
      MULTIPART_CHUNK_SIZE_BYTES,
    );

    // Resolve reference maps for readable folder partitions
    const refData = await withTenant(schoolId, async (tx) => {
      const [ayRows, examRows, fyRows] = await Promise.all([
        tx.query.academicYears.findMany({
          where: eq(academicYears.schoolId, schoolId),
        }),
        tx.query.exams.findMany({
          where: eq(exams.schoolId, schoolId),
        }),
        tx.query.fiscalPeriods.findMany({
          where: eq(fiscalPeriods.schoolId, schoolId),
        }),
      ]);
      return { ayRows, examRows, fyRows };
    });

    const ayLabelById = new Map(refData.ayRows.map((a) => [a.id, a.label]));
    const examSlugById = new Map(
      refData.examRows.map((e) => [
        e.id,
        `${e.name.replace(/[^a-zA-Z0-9_-]/g, "_")}_${e.id.slice(0, 8)}`,
      ]),
    );

    // 2. Stream all verified modules and persist per-table progress in real time
    for (const spec of SCHOOL_EXPORT_REGISTRY) {
      const cfg = getTableConfig(spec.table);
      const colNames = cfg.columns.map((c) => c.name);
      const colSet = new Set(colNames);

      const res = await withTenant(schoolId, async (tx) => {
        const [activeCheck] = await tx
          .update(dataExportJobs)
          .set({
            currentModule: `${spec.moduleGroup}:${spec.tableName}`,
            workerHeartbeatAt: new Date(),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(dataExportJobs.id, jobId),
              eq(dataExportJobs.workerLockToken, lockToken),
            ),
          )
          .returning({ id: dataExportJobs.id });

        if (!activeCheck) {
          throw new Error("Export job lock was superseded or cancelled.");
        }

        let whereSql = colSet.has("school_id")
          ? sql`${sql.identifier(spec.tableName)}.school_id = ${schoolId}::uuid`
          : spec.tableName === "schools"
            ? sql`${sql.identifier(spec.tableName)}.id = ${schoolId}::uuid`
            : sql`1 = 1`;

        if (colSet.has("academic_year_id") && yearFilterIds && yearFilterIds.length > 0) {
          const idList = sql.join(yearFilterIds.map((id) => sql`${id}::uuid`), sql`, `);
          whereSql = sql`${whereSql} AND (${sql.identifier(spec.tableName)}.academic_year_id IS NULL OR ${sql.identifier(spec.tableName)}.academic_year_id IN (${idList}))`;
        }

        const q = await tx.execute(
          sql`SELECT * FROM ${sql.identifier(spec.tableName)} WHERE ${whereSql}`,
        );
        return ((q as any).rows ?? q) as Array<Record<string, unknown>>;
      });

      const sanitizedRows = res.map((r) => sanitizeExportRow(r, mode));
      exportedCounts[spec.tableName] = sanitizedRows.length;

      // Capture S3 document keys for 15_documents_index
      if (
        spec.tableName === "transfer_certificates" ||
        spec.tableName === "report_cards" ||
        spec.tableName === "admission_documents" ||
        spec.tableName === "assignment_submissions"
      ) {
        for (const r of sanitizedRows) {
          const docKey = r.s3_key ?? r.pdf_url ?? r.file_url ?? r.document_url;
          if (docKey) {
            docsIndexRows.push({
              source_table: spec.tableName,
              record_id: r.id,
              storage_key_or_url: String(docKey),
              refetch_endpoint: `/api/receipt/download?key=${encodeURIComponent(String(docKey))}`,
            });
          }
        }
      }

      const rawHeaders = colNames.filter(
        (c) =>
          c !== "password_hash" &&
          c !== "totp_secret" &&
          c !== "session_token" &&
          c !== "endpoint" &&
          c !== "p256dh" &&
          c !== "auth" &&
          c !== "secret_value" &&
          c !== "nonce" &&
          c !== "token_hash" &&
          !(mode === "SAFE" && c.endsWith("_search_hash")),
      );

      // Partition into Academic Year, Exam, Financial Year, or Root
      if (spec.scopeType === "ACADEMIC_YEAR" && colSet.has("academic_year_id")) {
        const buckets = new Map<string, Array<Record<string, unknown>>>();
        for (const row of sanitizedRows) {
          const ayId = row.academic_year_id ? String(row.academic_year_id) : "unscoped";
          const folderName = (ayLabelById.get(ayId) || ayId).replace(/[^a-zA-Z0-9_-]/g, "_");
          if (!buckets.has(folderName)) buckets.set(folderName, []);
          buckets.get(folderName)!.push(row);
        }
        if (buckets.size === 0) {
          await zipWriter.addFile(
            `${spec.folder}/${spec.tableName}.csv`,
            rowsToCsvWithRawHeaders([], rawHeaders),
          );
          await zipWriter.addFile(
            `${spec.folder}/${spec.tableName}.json`,
            JSON.stringify([], null, 2),
          );
        } else {
          for (const [folderName, bucketRows] of buckets.entries()) {
            await zipWriter.addFile(
              `${spec.folder}/${folderName}/${spec.tableName}.csv`,
              rowsToCsvWithRawHeaders(bucketRows, rawHeaders),
            );
            await zipWriter.addFile(
              `${spec.folder}/${folderName}/${spec.tableName}.json`,
              JSON.stringify(bucketRows, null, 2),
            );
          }
        }
      } else if (spec.scopeType === "EXAM" && colSet.has("exam_id")) {
        const buckets = new Map<string, Array<Record<string, unknown>>>();
        for (const row of sanitizedRows) {
          const exId = row.exam_id ? String(row.exam_id) : "general";
          const slug = examSlugById.get(exId) || exId;
          if (!buckets.has(slug)) buckets.set(slug, []);
          buckets.get(slug)!.push(row);
        }
        if (buckets.size === 0) {
          await zipWriter.addFile(
            `${spec.folder}/${spec.tableName}.csv`,
            rowsToCsvWithRawHeaders([], rawHeaders),
          );
          await zipWriter.addFile(
            `${spec.folder}/${spec.tableName}.json`,
            JSON.stringify([], null, 2),
          );
        } else {
          for (const [slug, bucketRows] of buckets.entries()) {
            await zipWriter.addFile(
              `${spec.folder}/${slug}/${spec.tableName}.csv`,
              rowsToCsvWithRawHeaders(bucketRows, rawHeaders),
            );
            await zipWriter.addFile(
              `${spec.folder}/${slug}/${spec.tableName}.json`,
              JSON.stringify(bucketRows, null, 2),
            );
          }
        }
      } else if (spec.scopeType === "FINANCIAL_YEAR") {
        const fyLabel =
          refData.fyRows[0]?.financialYearStart
            ? `FY_${String(refData.fyRows[0].financialYearStart).slice(0, 4)}`
            : "FY_ALL";
        await zipWriter.addFile(
          `${spec.folder}/${fyLabel}/${spec.tableName}.csv`,
          rowsToCsvWithRawHeaders(sanitizedRows, rawHeaders),
        );
        await zipWriter.addFile(
          `${spec.folder}/${fyLabel}/${spec.tableName}.json`,
          JSON.stringify(sanitizedRows, null, 2),
        );
      } else {
        await zipWriter.addFile(
          `${spec.folder}/${spec.tableName}.csv`,
          rowsToCsvWithRawHeaders(sanitizedRows, rawHeaders),
        );
        await zipWriter.addFile(
          `${spec.folder}/${spec.tableName}.json`,
          JSON.stringify(sanitizedRows, null, 2),
        );
      }

      progress[spec.tableName] = {
        status: "DONE",
        rowCount: sanitizedRows.length,
        updatedAt: new Date().toISOString(),
      };

      await withTenant(schoolId, (tx) =>
        tx
          .update(dataExportJobs)
          .set({
            moduleProgress: { ...progress },
            workerHeartbeatAt: new Date(),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(dataExportJobs.id, jobId),
              eq(dataExportJobs.workerLockToken, lockToken),
            ),
          ),
      );
    }

    // 3. Write 15_documents_index + data_dictionary + 00_manifest + checksums.sha256
    await withTenant(schoolId, (tx) =>
      tx
        .update(dataExportJobs)
        .set({
          currentModule: "15_documents_index:documents_manifest",
          workerHeartbeatAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(dataExportJobs.id, jobId),
            eq(dataExportJobs.workerLockToken, lockToken),
          ),
        ),
    );
    await zipWriter.addFile(
      "15_documents_index/documents_manifest.csv",
      rowsToCsvWithRawHeaders(docsIndexRows, [
        "source_table",
        "record_id",
        "storage_key_or_url",
        "refetch_endpoint",
      ]),
    );
    await zipWriter.addFile(
      "15_documents_index/documents_manifest.json",
      JSON.stringify(docsIndexRows, null, 2),
    );

    const dict = buildDataDictionary();
    await zipWriter.addFile("data_dictionary/tables.json", JSON.stringify(dict.tables, null, 2));
    await zipWriter.addFile("data_dictionary/enums.json", JSON.stringify(dict.enums, null, 2));

    // Verify DB row counts against exported counts inside tenant boundary
    const verificationReport = await withTenant(schoolId, async (tx) => {
      await tx
        .update(dataExportJobs)
        .set({
          status: "VERIFYING",
          currentModule: "verifying:integrity_and_checksums",
          moduleProgress: progress,
          workerHeartbeatAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(dataExportJobs.id, jobId));
      return await verifyExportCounts(tx, schoolId, scopeYears, exportedCounts);
    });

    const finalStatus: "COMPLETED" | "PARTIAL" =
      verificationReport.totalDiscrepancies > 0 ? "PARTIAL" : "COMPLETED";

    const manifest = {
      jobId,
      schoolId,
      mode,
      purpose: claimed.purpose,
      scopeYears,
      status: finalStatus,
      generatedAt: new Date().toISOString(),
      tableCounts: exportedCounts,
      verificationReport,
    };

    await zipWriter.addFile("00_manifest/manifest.json", JSON.stringify(manifest, null, 2));
    await zipWriter.addFile(
      "00_manifest/README.txt",
      `SchoolMitra Full School Data Archive\r\nJob: ${jobId}\r\nMode: ${mode}\r\nPurpose: ${claimed.purpose}\r\nStatus: ${finalStatus}\r\nCSV headers use raw PostgreSQL snake_case column names; full JSON sidecars accompany every CSV.\r\n`,
    );

    const checksumLines = zipWriter
      .getFileChecksums()
      .map((f) => `${f.sha256}  ${f.path}`)
      .join("\n");
    await zipWriter.addFile("checksums.sha256", checksumLines + "\n");

    const { parts, checksumSha256, totalBytes } = await zipWriter.finalize();
    await finishMultipartUpload(s3Key, uploadId!, parts);

    // Persist COMPLETED / PARTIAL + emit outbox domain event + audit log
    await withTenant(schoolId, async (tx) => {
      await tx
        .update(dataExportJobs)
        .set({
          status: finalStatus,
          currentModule: null,
          workerLockToken: null,
          moduleProgress: progress,
          manifestJson: manifest,
          verificationReport,
          checksumSha256,
          fileSizeBytes: totalBytes,
          workerHeartbeatAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(dataExportJobs.id, jobId));

      if (finalStatus === "COMPLETED") {
        await tx.insert(domainEvents).values({
          schoolId,
          aggregateId: jobId,
          eventType: "DataExportCompletedEvent",
          payload: {
            jobId,
            schoolId,
            mode,
            checksumSha256,
            fileSizeBytes: totalBytes,
            rolloverRunId: claimed.rolloverRunId ?? null,
          },
          status: "PENDING",
        });
      }

      await tx.insert(auditLogs).values({
        schoolId,
        userId: claimed.approvedById ?? claimed.requestedById,
        userEmail: "system-export-worker@schoolmitra.internal",
        userRole: "PRINCIPAL",
        action: "WRITE",
        tableName: "data_export_jobs",
        recordId: jobId,
        purposeId: claimed.purpose,
        ipAddress: "0.0.0.0",
        userAgent: "DataExportWorker/1.0",
        metadata: {
          event: finalStatus === "COMPLETED" ? "EXPORT_COMPLETED" : "EXPORT_PARTIAL",
          checksumSha256,
          totalDiscrepancies: verificationReport.totalDiscrepancies,
        },
      });
    });

    return { status: finalStatus, checksumSha256, s3Key };
  } catch (err: any) {
    if (uploadId) {
      await abortMultipartUploadSafe(s3Key, uploadId);
    }
    const errMessage = err?.message || "Export failed";
    logger.error({ err, jobId, schoolId }, "[DataExportWorker] Job failed");
    await withTenant(schoolId, async (tx) => {
      await tx
        .update(dataExportJobs)
        .set({
          status: "FAILED",
          currentModule: null,
          workerLockToken: null,
          moduleProgress: progress,
          errorMessage: errMessage,
          workerHeartbeatAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(dataExportJobs.id, jobId));
    });
    return { status: "FAILED", errorMessage: errMessage };
  }
}

/**
 * 7-day retention expiry sweep: deletes expired S3 archive objects, marks EXPIRED,
 * clears s3_key, and records an audit log entry per purged export.
 */
export async function purgeExpiredDataExports(
  targetSchoolId?: string,
): Promise<{ expiredCount: number }> {
  const now = new Date();
  const schoolIds: string[] = targetSchoolId
    ? [targetSchoolId]
    : await withPlatformContext(async (tx) => {
        const rows = await tx.query.schools.findMany({ columns: { id: true } });
        return rows.map((r: any) => r.id);
      });

  let expiredCount = 0;
  for (const sid of schoolIds) {
    const expiredJobs = await withTenant(sid, (tx) =>
      tx.query.dataExportJobs.findMany({
        where: and(
          eq(dataExportJobs.schoolId, sid),
          inArray(dataExportJobs.status, ["COMPLETED", "PARTIAL"]),
          lt(dataExportJobs.expiresAt, now),
        ),
      }),
    );

    for (const job of expiredJobs) {
      if (job.s3Key) {
        await deleteStorageObject(job.s3Key);
      }
      await withTenant(sid, async (tx) => {
        await tx
          .update(dataExportJobs)
          .set({
            status: "EXPIRED",
            s3Key: null,
            expiredAt: now,
            updatedAt: now,
          })
          .where(eq(dataExportJobs.id, job.id));

        await tx.insert(auditLogs).values({
          schoolId: sid,
          userId: job.requestedById,
          userEmail: "retention-cron@schoolmitra.internal",
          userRole: "SUPER_ADMIN",
          action: "WRITE",
          tableName: "data_export_jobs",
          recordId: job.id,
          purposeId: "data_export_7day_retention_cleanup",
          ipAddress: "0.0.0.0",
          userAgent: "ExportRetentionWorker/1.0",
          metadata: { event: "EXPORT_EXPIRED_DELETED", previousKey: job.s3Key },
        });
      });
      expiredCount++;
    }
  }

  return { expiredCount };
}
