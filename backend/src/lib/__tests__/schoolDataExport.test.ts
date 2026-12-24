import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { withTenant } from "../tenant";
import {
  StreamingZip64Writer,
  computeCrc32,
} from "../streamingZip64";
import {
  NEVER_EXPORT_COLUMNS,
  SCHOOL_EXPORT_REGISTRY,
  buildDataDictionary,
  rowsToCsvWithRawHeaders,
  sanitizeExportRow,
  verifyExportCounts,
} from "../schoolArchiveExporter";
import {
  approveFullDataExportJob,
  cancelDataExportJob,
  estimateSchoolDataExport,
  getExportDownloadUrl,
  listDataExportJobsWithProgress,
  prepareExportDownloadStream,
  prepareRetryDataExportJob,
  requestDataExportJob,
  verifyExportReadyForDownload,
} from "../dataExportService";
import {
  purgeExpiredDataExports,
  runDataExportJob,
} from "../../workers/dataExportWorker";
import { db } from "@schoolmitra/database";
import {
  academicYears,
  dataExportJobs,
  domainEvents,
  rolloverRuns,
  schools,
  users,
} from "@schoolmitra/database/schema";
import { executeRolloverRun } from "../rolloverEngine";

describe("Full-School Data Export, DPDP Governance, ZIP64 Streaming & Rollover Gate", () => {
  const runTag = randomUUID().slice(0, 6);
  const schoolA = randomUUID();
  const yearA = randomUUID();
  const adminUser = randomUUID();

  beforeAll(async () => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "");
    vi.stubEnv("S3_ACCESS_KEY_ID", "");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "");
    vi.stubEnv("S3_SECRET_ACCESS_KEY", "");

    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)`);
      await tx.insert(schools).values({
        id: schoolA,
        name: `Data Export Test School ${runTag}`,
        slug: `export-test-${runTag}`,
        board: "CBSE",
        udiseCode: `99${Math.floor(100000000 + Math.random() * 899999999)}`,
        state: "Delhi",
        city: "New Delhi",
        address: "1 Export Way",
        pincode: "110001",
        email: `export-${runTag}@schoolmitra.test`,
        phone: "9876543210",
        principalName: "Export Principal",
        establishedYear: 2015,
        isActive: true,
      });
    });

    await withTenant(schoolA, async (tx) => {
      await tx.insert(users).values({
        id: adminUser,
        email: `export-admin-${runTag}@schoolmitra.test`,
        passwordHash: "not-used-in-test",
        schoolId: schoolA,
        isActive: true,
      });
      await tx.insert(academicYears).values({
        id: yearA,
        schoolId: schoolA,
        label: "2026-27",
        startDate: new Date("2026-04-01T00:00:00Z"),
        endDate: new Date("2027-03-31T23:59:59Z"),
        isActive: true,
      });
    });
  });

  afterAll(async () => {
    await db.execute(sql`SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)`);
    await withTenant(schoolA, async (tx) => {
      await tx.delete(rolloverRuns).where(eq(rolloverRuns.schoolId, schoolA));
      await tx.delete(dataExportJobs).where(eq(dataExportJobs.schoolId, schoolA));
      await tx.delete(domainEvents).where(eq(domainEvents.schoolId, schoolA));
      await tx.delete(academicYears).where(eq(academicYears.schoolId, schoolA));
    }).catch(() => {});
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)`);
      await tx
        .update(schools)
        .set({ isActive: false, status: "ARCHIVED", deletedAt: new Date() })
        .where(eq(schools.id, schoolA));
    }).catch(() => {});
  });

  it("1. Local CRC32 + StreamingZip64Writer emits valid ZIP64 STORE parts in chunked increments", async () => {
    expect(computeCrc32(Buffer.from("123456789"))).toBe(0xcbf43926);

    const parts: Buffer[] = [];
    const writer = new StreamingZip64Writer(
      {
        uploadPart: async (partNumber, chunk) => {
          parts.push(chunk);
          return { PartNumber: partNumber, ETag: `"etag-${partNumber}"` };
        },
      },
      128,
    );

    await writer.addFile("00_manifest/test.txt", "A".repeat(200));
    await writer.addFile("checksums.sha256", "abc  00_manifest/test.txt\n");
    const res = await writer.finalize();

    const fullZip = Buffer.concat(parts);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    expect(res.totalBytes).toBe(fullZip.length);
    expect(res.checksumSha256).toHaveLength(64);
    expect(fullZip.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBe(true);
    expect(fullZip.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]))).toBe(true);
  });

  it("2. SAFE vs FULL PII filtering, Never-Export blocklist, raw snake_case headers & formula neutralization", () => {
    const raw = {
      id: "u1",
      password_hash: "bcrypt-secret-hash",
      totp_secret: "JBSWY3DPEHPK3PXP",
      p256dh: "push-key",
      first_name: "=CMD()",
      mobile: "9876543210",
      mobile_search_hash: "sha256-hash",
    };

    const safeRow = sanitizeExportRow(raw, "SAFE");
    expect(safeRow).not.toHaveProperty("password_hash");
    expect(safeRow).not.toHaveProperty("totp_secret");
    expect(safeRow).not.toHaveProperty("p256dh");
    expect(safeRow).not.toHaveProperty("mobile_search_hash");
    expect(safeRow.mobile).toBe("******3210");
    expect(safeRow.first_name).toBe("=***");

    const fullRow = sanitizeExportRow(raw, "FULL");
    expect(fullRow).not.toHaveProperty("password_hash");
    expect(fullRow).not.toHaveProperty("totp_secret");
    expect(fullRow.mobile).toBe("9876543210");
    expect(fullRow.first_name).toBe("=CMD()");

    const csv = rowsToCsvWithRawHeaders([fullRow], ["id", "first_name", "mobile"]);
    expect(csv).toContain('"id","first_name","mobile"');
    expect(csv).toContain(`"'=CMD()"`);

    const dict = buildDataDictionary();
    expect(dict.tables.users!.some((c) => NEVER_EXPORT_COLUMNS.has(c.column))).toBe(false);
    expect(SCHOOL_EXPORT_REGISTRY.some((r) => r.moduleGroup === "14_dpdp_and_rollover")).toBe(true);
  });

  it("3. Live DB: estimate, BR8 lock, approval, streaming ZIP, progress tracking, stream download & expiry", async () => {
    await withTenant(schoolA, async (tx) => {
      await tx
        .update(dataExportJobs)
        .set({ status: "EXPIRED" })
        .where(eq(dataExportJobs.schoolId, schoolA));
    });

    const est = await estimateSchoolDataExport(schoolA, "ALL", {
      userId: adminUser,
      role: "SCHOOL_ADMIN",
    });
    expect(est.schools).toBeGreaterThanOrEqual(1);

    // 3a. FULL request by SCHOOL_ADMIN creates PENDING_APPROVAL and cannot run until PRINCIPAL approves
    const fullReq = await requestDataExportJob(
      schoolA,
      { mode: "FULL", purpose: "data portability under DPDP Act 2023" },
      { userId: adminUser, role: "SCHOOL_ADMIN" },
    );
    expect(fullReq.success).toBe(true);
    if (!fullReq.success) throw new Error("Expected success");
    expect(fullReq.job.status).toBe("PENDING_APPROVAL");

    await expect(
      approveFullDataExportJob(schoolA, fullReq.job.id, {
        userId: adminUser,
        role: "SCHOOL_ADMIN",
      }),
    ).rejects.toThrow(/Forbidden/);

    const approved = await approveFullDataExportJob(schoolA, fullReq.job.id, {
      userId: adminUser,
      role: "PRINCIPAL",
    });
    expect(approved.status).toBe("QUEUED");

    // 3b. Concurrency guard rejects second active request while QUEUED
    const duplicate = await requestDataExportJob(
      schoolA,
      { mode: "SAFE" },
      { userId: adminUser, role: "SCHOOL_ADMIN" },
    );
    expect(duplicate.success).toBe(false);
    if (!duplicate.success) {
      expect(duplicate.error).toBe("EXPORT_IN_PROGRESS");
      expect(duplicate.activeJobId).toBe(approved.id);
    }

    // 3c. Worker streams ZIP64 + updates per-table moduleProgress + emits domain event
    const runRes = await runDataExportJob(approved.id, schoolA);
    expect(runRes.status).toBe("COMPLETED");
    expect(runRes.checksumSha256).toHaveLength(64);

    const jobsWithProgress = await listDataExportJobsWithProgress(schoolA, {
      userId: adminUser,
      role: "PRINCIPAL",
    });
    const completedJob = jobsWithProgress.find((j) => j.id === approved.id);
    expect(completedJob?.progress.percentage).toBe(100);
    expect(completedJob?.progress.completedTables).toBe(SCHOOL_EXPORT_REGISTRY.length);
    expect(completedJob?.progress.totalTables).toBe(SCHOOL_EXPORT_REGISTRY.length);

    const evt = await withTenant(schoolA, (tx) =>
      tx.query.domainEvents.findFirst({
        where: and(
          eq(domainEvents.schoolId, schoolA),
          eq(domainEvents.aggregateId, approved.id),
          eq(domainEvents.eventType, "DataExportCompletedEvent"),
        ),
      }),
    );
    expect(evt).toBeDefined();

    // 3d. Preflight readiness & binary ZIP stream download verification
    const readyMeta = await verifyExportReadyForDownload(schoolA, approved.id, {
      userId: adminUser,
      role: "PRINCIPAL",
    });
    expect(readyMeta.fileName).toContain(".zip");

    const dlStream = await prepareExportDownloadStream(schoolA, approved.id, {
      userId: adminUser,
      role: "PRINCIPAL",
    });
    const reader = dlStream.stream.getReader();
    const chunks: Uint8Array[] = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    const zipBytes = Buffer.concat(chunks);
    expect(zipBytes.subarray(0, 2).toString("utf8")).toBe("PK");
    expect(zipBytes.length).toBeGreaterThan(100);

    const dl = await getExportDownloadUrl(schoolA, approved.id, {
      userId: adminUser,
      role: "PRINCIPAL",
    });
    expect(dl.checksumSha256).toBe(runRes.checksumSha256);
    expect(dl.fileName).toContain(".zip");

    // 3e. Stale RUNNING worker job is auto-reconciled to FAILED & supports retry/cancel
    const staleReq = await requestDataExportJob(
      schoolA,
      { mode: "SAFE" },
      { userId: adminUser, role: "SCHOOL_ADMIN" },
    );
    expect(staleReq.success).toBe(true);
    if (!staleReq.success) throw new Error("Expected stale job setup");

    const staleTs = new Date(Date.now() - 10 * 60 * 1000);
    await withTenant(schoolA, (tx) =>
      tx
        .update(dataExportJobs)
        .set({
          status: "RUNNING",
          attemptCount: 1,
          workerHeartbeatAt: staleTs,
          updatedAt: staleTs,
        })
        .where(eq(dataExportJobs.id, staleReq.job.id)),
    );

    const listedAfterStale = await listDataExportJobsWithProgress(schoolA, {
      userId: adminUser,
      role: "SCHOOL_ADMIN",
    });
    const reconciled = listedAfterStale.find((j) => j.id === staleReq.job.id);
    expect(reconciled?.status).toBe("FAILED");
    expect(reconciled?.errorMessage).toMatch(/timed out|stopped responding/i);

    const retried = await prepareRetryDataExportJob(schoolA, staleReq.job.id, {
      userId: adminUser,
      role: "SCHOOL_ADMIN",
    });
    expect(retried.status).toBe("QUEUED");

    const cancelled = await cancelDataExportJob(schoolA, staleReq.job.id, {
      userId: adminUser,
      role: "SCHOOL_ADMIN",
    });
    expect(cancelled.status).toBe("FAILED");
    expect(cancelled.errorMessage).toContain("Cancelled");

    // 3f. verifyExport detects discrepancy -> delta != 0
    const mismatch = await withTenant(schoolA, (tx) =>
      verifyExportCounts(tx, schoolA, "ALL", { schools: 999 }),
    );
    expect(mismatch.totalDiscrepancies).toBeGreaterThan(0);

    // 3g. 7-day expiry sweep purges expired jobs
    await withTenant(schoolA, (tx) =>
      tx
        .update(dataExportJobs)
        .set({ expiresAt: new Date(Date.now() - 86400_000) })
        .where(eq(dataExportJobs.id, approved.id)),
    );
    const sweep = await purgeExpiredDataExports(schoolA);
    expect(sweep.expiredCount).toBeGreaterThanOrEqual(1);

    await expect(
      getExportDownloadUrl(schoolA, approved.id, {
        userId: adminUser,
        role: "PRINCIPAL",
      }),
    ).rejects.toThrow(/expired/i);

    // 3h. Rollover Snapshot Gate rejects EXPIRED/incomplete snapshotJobId
    const fakeRunId = randomUUID();
    await withTenant(schoolA, async (tx) => {
      await tx
        .update(rolloverRuns)
        .set({ status: "CANCELLED" })
        .where(
          and(
            eq(rolloverRuns.schoolId, schoolA),
            eq(rolloverRuns.fromYearId, yearA),
          ),
        );
      await tx.insert(rolloverRuns).values({
        id: fakeRunId,
        schoolId: schoolA,
        fromYearId: yearA,
        status: "DRY_RUN_DONE",
        config: {
          toYearLabel: "2099-00",
          startDate: "2099-04-01",
          endDate: "2100-03-31",
          snapshotJobId: approved.id,
        },
      });
    });

    await expect(
      executeRolloverRun(schoolA, fakeRunId, {
        userId: adminUser,
        role: "PRINCIPAL",
        email: "principal@schoola.test",
      }),
    ).rejects.toThrow(/SNAPSHOT_INCOMPLETE/);
  }, 45000);
});
