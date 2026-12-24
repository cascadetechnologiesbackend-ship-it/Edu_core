import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { withPlatformContext, withTenant } from "@schoolmitra/database/tenant";
import { db } from "@schoolmitra/database";
import {
  academicYears,
  admissionApplications,
  auditLogs,
  exams,
  markEntries,
  publicIntakeRateLimits,
  schools,
  students,
  subjects,
  tcVerificationLookups,
  transferCertificates,
  usageEvents,
  userPushSubscriptions,
  users,
} from "@schoolmitra/database/schema";
import type { AuthSession } from "@/lib/auth/sessionToken";
import {
  deleteAvatarForActor,
  lookupPublicResultsPublic,
  uploadAvatarBufferForActor,
} from "@/lib/account/accountService";
import { checkApplicantPenDuplicate } from "@/lib/admissionsScreeningService";
import { persistSecurityAuditEvent } from "@/lib/auditLogger";
import { autoAssignFeeStructuresToStudent } from "@/lib/feeAssignmentEngine";
import { computeSearchHash, decryptData, encryptData } from "@/lib/encryption";
import { assertTeacherTeaches } from "@/lib/examPermissions";
import { generateTopperCertificatePdfForActor } from "@/lib/exams/topperCertificatePdf";
import {
  DATASET_SCHEMAS,
  IMPORT_EXPORT_AUTH_ROLES,
  MAX_IMPORT_ROWS,
  canRoleExportDataset,
  canRoleImportDataset,
  generateCsvTemplate,
  parseCsvText,
  sanitizeForSpreadsheet,
  validateImportBatch,
  type ImportDatasetKey,
} from "@/lib/importExportEngine";
import { executeImportExportJob } from "@/lib/importExportProcessor";
import {
  getActivePqcSigningKeypair,
  signDocumentHybrid,
} from "@/lib/pqc/pqcSuite";
import { checkRateLimit } from "@/lib/rateLimiter";
import { getBullMQValkeyConnection, getRedisUrl } from "@/lib/redisConnection";
import { getClientRequestContext, runWithClientRequestContext } from "../../lib/requestContext";
import { requireAuth, requireSchool, runWithRequestAuthContext } from "@/lib/serverAuth";
import {
  MAX_FILE_SIZE_BYTES,
  downloadBufferFromS3,
  getPresignedUploadUrl,
  uploadBufferToS3,
  validateSchoolScopedKey,
} from "@/lib/storage";
import { validateUxEvent, type UxEventPayload } from "@/lib/telemetryRegistry";
import { processDailyWaitlistAcrossSchools } from "@/lib/waitlistService";
import { batchSchema, containsProhibitedPii, recordFieldMetric, vitalsLogger } from "@/lib/webVitals";
import { purgeExpiredDataExports } from "@/workers/dataExportWorker";
import { processDueExamApprovals } from "@/workers/examApprovalWorker";
import { runDailyLateFeeWorker } from "@/workers/feeLateFeeWorker";
import { runDailyFeeReminderWorker } from "@/workers/feeReminderWorker";
import { getWorkerHeartbeatStatus, recordWorkerHeartbeat } from "@/workers/financeAutomation";
import { drainQueuedSms, flushQuietHoursNotifications } from "@/workers/notificationQueueWorker";
import {
  PUBLIC_UPLOAD_ALLOWED_MIMES,
  PUBLIC_UPLOAD_MAX_BYTES,
  PUBLIC_UPLOAD_MAX_FILES,
  normalizeIndianPhone,
  publicApplicationSchema,
  validateMagicBytes,
  verifyTcLookupSchema,
  webPushSubscriptionSchema,
} from "@schoolmitra/validators";

export interface Checkpoint7RouteHelpers {
  resolveVerifiedSession: (req: FastifyRequest) => Promise<{
    session: AuthSession | null;
    impersonationToken: string | null;
  }>;
  getClientIp: (req: FastifyRequest) => string;
}

const ALL_UPLOAD_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "HR_MANAGER",
  "TEACHER",
  "PARENT",
  "STUDENT",
  "LIBRARIAN",
  "TRANSPORT_MANAGER",
  "ACCOUNTANT",
] as const;

const ALLOWED_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".pdf",
  ".csv",
  ".xlsx",
  ".docx",
  ".txt",
]);

const FILE_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
};

const SUPPORTED_COMMIT_DATASETS = new Set<string>([
  "STUDENTS",
  "FEE_HEADS",
  "CLASSES",
  "SUBJECTS",
  "STAFF",
  "TEACHERS",
]);

function isPermittedFileExtension(nameOrKey: string): boolean {
  const ext = path.extname(nameOrKey).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) ?? "";
  } catch {
    return "";
  }
}

function mapAuthErrorStatus(message: string): number {
  const lower = message.toLowerCase();
  if (lower.includes("unauthorized")) return 401;
  if (lower.includes("forbidden")) return 403;
  return 500;
}

function serializeRowsToCsv(rows: Record<string, string>[]): string {
  if (rows.length === 0) return "";
  const headers = Array.from(
    rows.reduce((set, r) => {
      Object.keys(r).forEach((k) => set.add(k));
      return set;
    }, new Set<string>()),
  );
  const esc = (v: string) => {
    const safe = sanitizeForSpreadsheet(v);
    return safe.includes(",") || safe.includes('"') || safe.includes("\n")
      ? `"${safe.replace(/"/g, '""')}"`
      : safe;
  };
  return (
    [headers.map(esc).join(","), ...rows.map((r) => headers.map((h) => esc(r[h] ?? "")).join(","))].join("\n") +
    "\n"
  );
}

function extractJsonBody(body: unknown): Record<string, unknown> {
  if (Buffer.isBuffer(body)) {
    const txt = body.toString("utf8");
    return txt ? (JSON.parse(txt) as Record<string, unknown>) : {};
  }
  if (body instanceof Uint8Array) {
    const txt = Buffer.from(body).toString("utf8");
    return txt ? (JSON.parse(txt) as Record<string, unknown>) : {};
  }
  if (typeof body === "string") {
    return body ? (JSON.parse(body) as Record<string, unknown>) : {};
  }
  if (body && typeof body === "object") {
    return body as Record<string, unknown>;
  }
  return {};
}

async function parseMultipartBody(req: FastifyRequest): Promise<FormData> {
  const ct = String(req.headers["content-type"] || "");
  const buf = Buffer.isBuffer(req.body)
    ? req.body
    : Buffer.from((req.body as Uint8Array) ?? []);
  const webReq = new Request("http://localhost/upload", {
    method: "POST",
    headers: { "content-type": ct },
    body: new Uint8Array(buf),
  });
  return await webReq.formData();
}

function verifyCronHeader(authHeader: string | undefined): boolean {
  const rawSecret = process.env.CRON_SECRET?.trim() || "";
  const secret =
    rawSecret.length > 0
      ? rawSecret
      : process.env.NODE_ENV !== "production"
        ? "dev-cron-secret-fallback"
        : null;
  if (!secret || !authHeader) return false;
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(authHeader, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyWhatsAppSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) return false;
  const expected =
    "sha256=" + crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const actualBuf = Buffer.from(signatureHeader);
  const expectedBuf = Buffer.from(expected);
  return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export async function registerCheckpoint7Routes(
  app: FastifyInstance,
  helpers: Checkpoint7RouteHelpers,
): Promise<void> {
  const withAuthCtx = async <T>(
    req: FastifyRequest,
    fn: (session: AuthSession | null) => Promise<T>,
  ): Promise<T> => {
    const { session, impersonationToken } = await helpers.resolveVerifiedSession(req);
    const ip = helpers.getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext({ session, rawImpersonationToken: impersonationToken }, () =>
        fn(session),
      ),
    );
  };

  // ─── Scoped Multipart / Binary / Raw Webhook Routes ──────────────────────────
  await app.register(async (scope) => {
    scope.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => {
      done(null, body);
    });
    scope.addContentTypeParser("multipart/form-data", { parseAs: "buffer" }, (_req, body, done) => {
      done(null, body);
    });
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => {
      done(null, body);
    });

    scope.post("/api/profile/avatar", { bodyLimit: 4 * 1024 * 1024 }, async (req, reply) => {
      return await withAuthCtx(req, async (session) => {
        if (!session?.user?.id) {
          return reply.code(401).send({ success: false, error: "Unauthorized" });
        }
        try {
          const formData = await parseMultipartBody(req);
          const file = formData.get("file");
          if (!file || typeof file !== "object" || !("arrayBuffer" in file)) {
            return reply.code(400).send({ success: false, error: "No image file provided" });
          }
          const f = file as File;
          const buffer = Buffer.from(await f.arrayBuffer());
          const res = await uploadAvatarBufferForActor({
            buffer,
            mimeType: f.type,
            fileName: f.name || "avatar.jpg",
            sizeBytes: f.size,
          });
          return reply.code(res.success ? 200 : 400).send(res);
        } catch (err: any) {
          return reply.code(500).send({ success: false, error: err?.message || "Avatar upload failed" });
        }
      });
    });

    scope.delete("/api/profile/avatar", async (req, reply) => {
      return await withAuthCtx(req, async (session) => {
        if (!session?.user?.id) {
          return reply.code(401).send({ success: false, error: "Unauthorized" });
        }
        try {
          const res = await deleteAvatarForActor();
          return reply.code(res.success ? 200 : 400).send(res);
        } catch (err: any) {
          return reply.code(500).send({ success: false, error: err?.message || "Avatar delete failed" });
        }
      });
    });

    scope.post(
      "/api/apply/:schoolSlug",
      { bodyLimit: 20 * 1024 * 1024 },
      async (req, reply) => {
        const { schoolSlug } = req.params as { schoolSlug: string };
        try {
          const clientIp = helpers.getClientIp(req) || "127.0.0.1";
          const school = await withPlatformContext((tx) =>
            tx.query.schools.findFirst({
              where: eq(schools.slug, schoolSlug),
              columns: { id: true, name: true, slug: true },
            }),
          );
          if (!school) {
            return reply.code(404).send({ error: "School not found" });
          }

          const redisAllowed = await checkRateLimit(
            `rate:public-apply:${school.id}:${clientIp}`,
            10,
            60_000,
          );
          if (!redisAllowed) {
            return reply
              .code(429)
              .send({ error: "Too many application attempts. Please wait 60 seconds." });
          }

          const oneMinuteAgo = new Date(Date.now() - 60_000);
          const recentDbHits = await withTenant(school.id, async (tx) => {
            const hits = await tx.query.publicIntakeRateLimits.findMany({
              where: and(
                eq(publicIntakeRateLimits.schoolId, school.id),
                eq(publicIntakeRateLimits.clientIp, clientIp),
                gte(publicIntakeRateLimits.createdAt, oneMinuteAgo),
              ),
              columns: { id: true },
            });
            if (hits.length < 10) {
              await tx.insert(publicIntakeRateLimits).values({
                schoolId: school.id,
                clientIp,
              });
            }
            return hits;
          });

          if (recentDbHits.length >= 10) {
            return reply
              .code(429)
              .send({ error: "Too many application attempts. Please wait 60 seconds." });
          }

          const contentType = String(req.headers["content-type"] || "");
          let payloadRaw: Record<string, unknown> = {};
          const validatedUploads: Array<{ s3Key: string; mimeType: string; size: number }> = [];

          if (contentType.includes("multipart/form-data")) {
            const formData = await parseMultipartBody(req);
            const jsonPart = formData.get("payload");
            payloadRaw =
              typeof jsonPart === "string"
                ? (JSON.parse(jsonPart) as Record<string, unknown>)
                : {};

            const files: Array<{
              name: string;
              type: string;
              size: number;
              slice: (start?: number, end?: number) => Blob;
            }> = [];
            for (const entry of formData.getAll("files")) {
              if (
                typeof entry === "object" &&
                entry !== null &&
                "arrayBuffer" in entry &&
                "slice" in entry
              ) {
                const candidate = entry as unknown as {
                  name?: string;
                  type?: string;
                  size?: number;
                  slice: (start?: number, end?: number) => Blob;
                };
                files.push({
                  name: String(candidate.name || "upload.bin"),
                  type: String(candidate.type || ""),
                  size: Number(candidate.size ?? 0),
                  slice: candidate.slice.bind(candidate),
                });
              }
            }
            if (files.length > PUBLIC_UPLOAD_MAX_FILES) {
              return reply
                .code(400)
                .send({ error: `Maximum ${PUBLIC_UPLOAD_MAX_FILES} files allowed.` });
            }

            for (const file of files) {
              if (
                !PUBLIC_UPLOAD_ALLOWED_MIMES.includes(
                  file.type as (typeof PUBLIC_UPLOAD_ALLOWED_MIMES)[number],
                )
              ) {
                return reply
                  .code(400)
                  .send({ error: "Unsupported file type. Only PDF, JPEG, or PNG allowed." });
              }
              if (file.size > PUBLIC_UPLOAD_MAX_BYTES) {
                return reply.code(400).send({ error: "File exceeds 5 MB limit." });
              }
              const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
              if (!validateMagicBytes(file.type, bytes)) {
                return reply
                  .code(400)
                  .send({ error: "File signature does not match declared MIME type." });
              }
              validatedUploads.push({
                s3Key: file.name,
                mimeType: file.type,
                size: file.size,
              });
            }
          } else {
            payloadRaw = extractJsonBody(req.body);
          }

          const parsed = publicApplicationSchema.safeParse(payloadRaw);
          if (!parsed.success) {
            return reply.code(400).send({
              error: "Invalid application input or missing DPDP Section 9(1) consent.",
              issues: parsed.error.flatten().fieldErrors,
            });
          }

          const data = parsed.data;
          const normPhone = normalizeIndianPhone(data.guardianMobile);
          const guardianMobileHash = computeSearchHash(normPhone);

          await checkApplicantPenDuplicate(school.id, {
            penNumber: data.knownPenNumber,
            knownApaarId: data.knownApaarId,
            guardianMobile: normPhone,
            applicantName: data.applicantName,
            dateOfBirth: data.dateOfBirth,
          });

          const applicationId = crypto.randomUUID();
          const appNumber = `PUB-${new Date().getFullYear()}-${applicationId.slice(0, 6).toUpperCase()}`;
          const serverConsentTimestamp = new Date();
          const uploadKeys = validatedUploads.map(
            (u, idx) =>
              `public-intake/${school.id}/${applicationId}/${idx + 1}-${u.s3Key.replace(/[^a-zA-Z0-9._-]/g, "_")}`,
          );

          await withTenant(school.id, async (tx) => {
            const activeYear = await tx.query.academicYears.findFirst({
              where: and(
                eq(academicYears.schoolId, school.id),
                eq(academicYears.isActive, true),
              ),
              columns: { id: true },
            });
            if (!activeYear) {
              throw new Error("No active academic year configured.");
            }

            await tx.insert(admissionApplications).values({
              id: applicationId,
              applicationNumber: appNumber,
              schoolId: school.id,
              academicYearId: activeYear.id,
              applicantNameEncrypted: encryptData(data.applicantName),
              dateOfBirth: new Date(`${data.dateOfBirth}T00:00:00.000Z`),
              gender: data.gender,
              category: data.category,
              gradeAppliedFor: data.gradeAppliedFor as any,
              fatherNameEncrypted: encryptData(data.fatherName),
              motherNameEncrypted: encryptData(data.motherName),
              primaryContactMobileEncrypted: encryptData(normPhone),
              primaryContactEmailEncrypted: encryptData(data.guardianEmail),
              addressEncrypted: encryptData(data.address),
              pincode: data.pincode,
              isRteApplicant: data.isRteApplicant,
              knownPenNumber: data.knownPenNumber?.trim() || null,
              knownApaarId:
                data.initialApaarConsentChoice === "OPTION_A_CONSENT"
                  ? data.knownApaarId?.trim() || null
                  : null,
              initialApaarConsentChoice: data.initialApaarConsentChoice,
              guardianMobileHash,
              consentRecordedAt: serverConsentTimestamp,
              dpdpConsentTimestamp: serverConsentTimestamp,
              dpdpConsentVersion: data.dpdpConsentVersion,
              dpdpConsentMeta: {
                clientIp,
                uploadedFiles: uploadKeys,
              },
              status: "APPLIED",
            });
          });

          return reply.code(200).send({
            accepted: true,
            applicationNumber: appNumber,
            message:
              "Application received. The school admissions office will contact you with next steps.",
          });
        } catch (err) {
          console.error("[PublicApplyAPI] Error:", err);
          return reply.code(500).send({ error: "Unable to process application." });
        }
      },
    );

    scope.post("/api/upload", async (req, reply) => {
      return await withAuthCtx(req, async () => {
        try {
          const session = await requireAuth(ALL_UPLOAD_ROLES);
          const body = extractJsonBody(req.body);
          const { filename, contentType, prefix = "uploads" } = body as {
            filename?: string;
            contentType?: string;
            prefix?: string;
          };

          if (!filename || !contentType) {
            return reply
              .code(400)
              .send({ success: false, message: "Missing filename or contentType" });
          }
          if (!isPermittedFileExtension(filename)) {
            return reply.code(400).send({ success: false, message: "File type not permitted" });
          }

          const schoolPrefix = session.schoolId ?? "platform";
          const cleanPrefix = String(prefix).replace(/[^a-zA-Z0-9_\-]/g, "");
          const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
          const sanitizedName = filename.replace(/[^a-zA-Z0-9.\-_]/g, "_");
          const key = `${schoolPrefix}/${cleanPrefix}/${uniqueSuffix}-${sanitizedName}`;
          const url = await getPresignedUploadUrl(key, contentType);
          return reply.code(200).send({ success: true, url, key });
        } catch (error: any) {
          const msg = error?.message || "Failed to generate upload URL";
          return reply.code(mapAuthErrorStatus(msg)).send({ success: false, message: msg });
        }
      });
    });

    scope.put("/api/upload", { bodyLimit: 12 * 1024 * 1024 }, async (req, reply) => {
      return await withAuthCtx(req, async () => {
        try {
          const session = await requireAuth();
          const query = (req.query || {}) as { key?: string };
          const key = query.key;
          if (!key) {
            return reply.code(400).send({ success: false, message: "Missing key parameter" });
          }

          if (key.includes("..") || key.includes("\\") || key.startsWith("/")) {
            return reply
              .code(400)
              .send({ success: false, message: "Invalid file destination path" });
          }

          const expectedPrefix = session.schoolId ?? "platform";
          if (session.role !== "SUPER_ADMIN" && !key.startsWith(`${expectedPrefix}/`)) {
            return reply
              .code(403)
              .send({ success: false, message: "Cross-school storage access denied" });
          }

          if (!isPermittedFileExtension(key)) {
            return reply.code(400).send({ success: false, message: "File type not permitted" });
          }

          const buffer = Buffer.isBuffer(req.body)
            ? req.body
            : Buffer.from((req.body as Uint8Array) ?? []);
          if (buffer.length > MAX_FILE_SIZE_BYTES) {
            return reply
              .code(400)
              .send({ success: false, message: "File size exceeds 10MB limit" });
          }

          const contentType = String(req.headers["content-type"] || "application/octet-stream");
          const uploaded = await uploadBufferToS3(key, buffer, contentType);
          if (!uploaded.success) {
            const uploadBase = path.resolve(process.cwd(), "public", "uploads");
            const sanitizedKey = key
              .split(/[\/\\]/)
              .map((segment) => segment.replace(/[^a-zA-Z0-9.\-_]/g, "_"))
              .filter((segment) => segment !== "." && segment !== "..")
              .join(path.sep);
            const resolvedPath = path.resolve(uploadBase, sanitizedKey);
            if (!resolvedPath.startsWith(uploadBase) || resolvedPath === uploadBase) {
              return reply
                .code(400)
                .send({ success: false, message: "Invalid file destination path" });
            }
            await fs.promises.mkdir(path.dirname(resolvedPath), { recursive: true });
            await fs.promises.writeFile(resolvedPath, buffer);
          }

          return reply.code(200).send({ success: true, key });
        } catch (error: any) {
          const msg = error?.message || "Failed to save file";
          return reply.code(mapAuthErrorStatus(msg)).send({ success: false, message: msg });
        }
      });
    });

    scope.post(
      "/api/import-export/import",
      { bodyLimit: 15 * 1024 * 1024 },
      async (req, reply) => {
        return await withAuthCtx(req, async () => {
          try {
            const ctx = await requireAuth(IMPORT_EXPORT_AUTH_ROLES);
            const school = await requireSchool(ctx);
            const reqCtx = getClientRequestContext();

            const contentType = String(req.headers["content-type"] || "");
            let datasetKey = "" as ImportDatasetKey;
            let format: "CSV" | "XLSX" = "CSV";
            let dryRun = false;
            let fileBuffer: Buffer | null = null;
            let csvText = "";
            let jsonRows: Record<string, string>[] | null = null;

            if (contentType.includes("multipart/form-data")) {
              const formData = await parseMultipartBody(req);
              datasetKey = String(formData.get("datasetKey") || "").toUpperCase() as ImportDatasetKey;
              dryRun = String(formData.get("dryRun") || "false").toLowerCase() === "true";

              const uploaded = formData.get("file");
              const rawCsv = formData.get("csvText");

              if (uploaded && typeof uploaded === "object" && "arrayBuffer" in uploaded) {
                const f = uploaded as File;
                if (f.size > MAX_FILE_SIZE_BYTES) {
                  return reply
                    .code(400)
                    .send({ error: "Uploaded file exceeds 10MB maximum allowed limit." });
                }
                const ab = await f.arrayBuffer();
                fileBuffer = Buffer.from(ab);
                const lowerName = (f.name || "").toLowerCase();
                if (lowerName.endsWith(".xlsx") || lowerName.endsWith(".xls")) {
                  format = "XLSX";
                } else {
                  format = "CSV";
                  csvText = fileBuffer.toString("utf-8");
                }
              } else if (typeof rawCsv === "string" && rawCsv.trim()) {
                csvText = rawCsv;
                fileBuffer = Buffer.from(csvText, "utf-8");
              }
            } else {
              const body = req.body ? extractJsonBody(req.body) : null;
              if (!body || typeof body !== "object") {
                return reply.code(400).send({ error: "Invalid request body." });
              }
              datasetKey = String(body.datasetKey || "").toUpperCase() as ImportDatasetKey;
              format = String(body.format || "CSV").toUpperCase() === "XLSX" ? "XLSX" : "CSV";
              dryRun = Boolean(body.dryRun);
              if (Array.isArray(body.rows)) {
                jsonRows = body.rows as Record<string, string>[];
                csvText = serializeRowsToCsv(jsonRows);
                fileBuffer = Buffer.from(csvText, "utf-8");
              } else if (typeof body.csvText === "string") {
                csvText = body.csvText;
                fileBuffer = Buffer.from(csvText, "utf-8");
              }
            }

            if (!DATASET_SCHEMAS[datasetKey]) {
              return reply
                .code(400)
                .send({ error: `Invalid import datasetKey: ${datasetKey || "missing"}` });
            }

            if (!canRoleImportDataset(ctx.role, datasetKey)) {
              return reply.code(403).send({
                error: `Forbidden: Role ${ctx.role} is not authorized to import ${datasetKey}.`,
              });
            }

            if (!fileBuffer || fileBuffer.length === 0) {
              return reply
                .code(400)
                .send({ error: "No import file or data rows supplied." });
            }

            if (dryRun) {
              let parsedRows: Record<string, string>[] = jsonRows ?? [];
              if (!jsonRows) {
                if (format === "XLSX") {
                  const wb = new ExcelJS.Workbook();
                  await wb.xlsx.load(fileBuffer as any);
                  const ws =
                    wb.worksheets.find((s) => (s.actualRowCount || s.rowCount) > 1) ||
                    wb.worksheets[0];
                  if (!ws) {
                    return reply.code(400).send({ error: "XLSX file has no worksheets." });
                  }
                  const headers: string[] = [];
                  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => {
                    headers[col] = String(cell.text || cell.value || "").trim();
                  });
                  ws.eachRow((row, rn) => {
                    if (rn === 1) return;
                    const rec: Record<string, string> = {};
                    let hasVal = false;
                    row.eachCell({ includeEmpty: true }, (cell, col) => {
                      const h = headers[col];
                      if (!h) return;
                      const v = String(cell.text || cell.value || "").trim();
                      if (v) hasVal = true;
                      rec[h] = v;
                    });
                    if (hasVal) parsedRows.push(rec);
                  });
                } else {
                  parsedRows = parseCsvText(csvText).rows;
                }
              }

              if (parsedRows.length === 0) {
                return reply
                  .code(400)
                  .send({ error: "No data rows supplied for validation." });
              }
              if (parsedRows.length > MAX_IMPORT_ROWS) {
                return reply.code(400).send({
                  error: `Import file exceeds maximum allowed limit of ${MAX_IMPORT_ROWS} rows.`,
                });
              }

              const summary = validateImportBatch(datasetKey, parsedRows);
              return reply.code(200).send({ dryRun: true, ...summary });
            }

            if (!SUPPORTED_COMMIT_DATASETS.has(datasetKey)) {
              return reply.code(400).send({
                error: `Import execution for dataset ${datasetKey} is not enabled. Supported: ${Array.from(
                  SUPPORTED_COMMIT_DATASETS,
                ).join(", ")}.`,
              });
            }

            const jobId = crypto.randomUUID();
            const ext = format === "XLSX" ? "xlsx" : "csv";
            const s3Key = `schools/${school.id}/imports/${jobId}.${ext}`;
            const mimeType =
              format === "XLSX"
                ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                : "text/csv; charset=utf-8";

            const uploadRes = await uploadBufferToS3(s3Key, fileBuffer, mimeType);
            if (!uploadRes.success) {
              return reply
                .code(500)
                .send({ error: uploadRes.error || "Failed to store uploaded import file." });
            }

            await withTenant(school.id, async (tx) => {
              await tx.execute(sql`
                INSERT INTO import_export_jobs (
                  id, school_id, created_by, job_type, module, dataset_key, status, format, file_key, expires_at
                ) VALUES (
                  ${jobId}, ${school.id}, ${ctx.userId}, 'IMPORT', 'DATA_EXCHANGE', ${datasetKey}, 'QUEUED', ${format}, ${s3Key}, NOW() + interval '7 days'
                )
              `);

              await tx.insert(auditLogs).values({
                schoolId: school.id,
                userId: ctx.userId,
                userEmail: ctx.email || "admin@schoolmitra.internal",
                userRole: ctx.role as any,
                action: "WRITE",
                tableName: "import_export_jobs",
                recordId: jobId,
                purposeId: "bulk_data_import_requested",
                ipAddress: reqCtx.ipAddress || "0.0.0.0",
                userAgent: reqCtx.userAgent || "FastifyAPI",
                metadata: { datasetKey, format },
              });
            });

            const hasRedis = Boolean(
              getRedisUrl() || process.env.VALKEY_HOST || process.env.REDIS_HOST,
            );

            if (hasRedis) {
              const { Queue } = await import("bullmq");
              const queue = new Queue("import-export-jobs", {
                connection: getBullMQValkeyConnection(),
              });
              try {
                await queue.add("import", {
                  jobId,
                  schoolId: school.id,
                  userId: ctx.userId,
                  userEmail: ctx.email,
                  userRole: ctx.role,
                  jobType: "IMPORT",
                  entityType: datasetKey,
                  format: format.toLowerCase(),
                  s3Key,
                });
              } catch (enqueueErr) {
                const errMsg =
                  enqueueErr instanceof Error ? enqueueErr.message : "Failed to enqueue import job.";
                await withTenant(school.id, async (tx) => {
                  await tx.execute(sql`
                    UPDATE import_export_jobs
                    SET
                      status = 'FAILED',
                      metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{errorMessage}', ${JSON.stringify(errMsg)}::jsonb),
                      updated_at = NOW()
                    WHERE id = ${jobId} AND school_id = ${school.id}
                  `);
                });
                return reply.code(500).send({ jobId, status: "FAILED", error: errMsg });
              } finally {
                await queue.close().catch(() => {});
              }

              return reply.code(202).send({
                jobId,
                schoolId: school.id,
                datasetKey,
                format,
                status: "QUEUED",
                recordCount: null,
                errorCount: null,
                errorDownloadUrl: null,
              });
            }

            const result = await executeImportExportJob({
              jobId,
              schoolId: school.id,
              userId: ctx.userId,
              userEmail: ctx.email,
              userRole: ctx.role,
              jobType: "IMPORT",
              entityType: datasetKey,
              format: format.toLowerCase() as "csv" | "xlsx",
              s3Key,
            });

            return reply.code(result.status === "FAILED" ? 422 : 200).send({
              jobId,
              schoolId: school.id,
              datasetKey,
              format,
              status: result.status,
              recordCount: result.recordCount,
              errorCount: result.errorCount,
              errorDownloadUrl: result.errorCsvKey
                ? `/api/import-export/jobs/${encodeURIComponent(jobId)}/download?type=errors`
                : null,
            });
          } catch (err) {
            const message = err instanceof Error ? err.message : "Failed to execute import job";
            return reply.code(mapAuthErrorStatus(message)).send({ error: message });
          }
        });
      },
    );

    scope.post("/api/webhooks/whatsapp", async (req, reply) => {
      try {
        const rawBuf = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from((req.body as Uint8Array) ?? []);
        const rawBody = rawBuf.toString("utf8");
        const secret = process.env.WHATSAPP_WEBHOOK_SECRET || "";
        const sigHeader =
          (typeof req.headers["x-hub-signature-256"] === "string"
            ? req.headers["x-hub-signature-256"]
            : undefined) ||
          (typeof req.headers["x-wa-signature"] === "string"
            ? req.headers["x-wa-signature"]
            : undefined);

        if (secret && !verifyWhatsAppSignature(rawBody, sigHeader, secret)) {
          return reply.code(401).send({ error: "Invalid webhook signature" });
        }

        const payload = JSON.parse(rawBody || "{}");
        const entries = Array.isArray(payload?.entry) ? payload.entry : [];
        for (const entry of entries) {
          const changes = Array.isArray(entry?.changes) ? entry.changes : [];
          for (const change of changes) {
            const statuses = change?.value?.statuses || [];
            for (const st of statuses) {
              console.log(
                `[WhatsApp Webhook] status=${st.status} id=${st.id} recipient=${st.recipient_id}`,
              );
            }
            const messages = change?.value?.messages || [];
            for (const msg of messages) {
              console.log(
                `[WhatsApp Webhook] inbound from=${msg.from} type=${msg.type} id=${msg.id}`,
              );
            }
          }
        }
        return reply.code(200).send({ received: true });
      } catch (err: any) {
        console.error("[WhatsApp Webhook] Error:", err);
        return reply.code(400).send({ error: "Invalid payload" });
      }
    });
  });

  app.get("/api/webhooks/whatsapp", async (req, reply) => {
    const query = (req.query || {}) as {
      "hub.mode"?: string;
      "hub.verify_token"?: string;
      "hub.challenge"?: string;
    };
    const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "wa-sim-verify-token";
    if (
      query["hub.mode"] === "subscribe" &&
      query["hub.verify_token"] === verifyToken &&
      query["hub.challenge"]
    ) {
      return reply.code(200).send(query["hub.challenge"]);
    }
    return reply.code(403).send({ error: "Forbidden" });
  });

  // ─── Public Lookup APIs ──────────────────────────────────────────────────────
  app.post("/api/s/:slug/results/lookup", async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const clientIp = helpers.getClientIp(req) || "127.0.0.1";
    const body = (req.body || {}) as {
      setupId?: string;
      admissionNumber?: string;
      rollNumber?: string;
      dob?: string;
    };
    try {
      const result = await lookupPublicResultsPublic(slug, clientIp, body);
      return reply.code(result.status).send(result.payload);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Internal error";
      console.error("[public-result-lookup]", message);
      return reply
        .code(500)
        .send({ error: "An unexpected error occurred while processing result lookup." });
    }
  });

  app.post("/api/verify-tc/:schoolSlug", async (req, reply) => {
    const { schoolSlug } = req.params as { schoolSlug: string };
    try {
      const clientIp = helpers.getClientIp(req) || "127.0.0.1";
      const school = await withPlatformContext((tx) =>
        tx.query.schools.findFirst({
          where: eq(schools.slug, schoolSlug),
          columns: { id: true, name: true, slug: true, udiseCode: true },
        }),
      );

      if (!school) {
        return reply.code(404).send({ error: "School not found" });
      }

      const allowed = await checkRateLimit(`rate:verify-tc:${clientIp}`, 10, 60_000);
      if (!allowed) {
        return reply
          .code(429)
          .send({ error: "Too many verification attempts. Please wait 60 seconds." });
      }

      const oneMinuteAgo = new Date(Date.now() - 60_000);
      const recentDbLookups = await withTenant(school.id, (tx) =>
        tx.query.tcVerificationLookups.findMany({
          where: and(
            eq(tcVerificationLookups.schoolId, school.id),
            eq(tcVerificationLookups.clientIp, clientIp),
            gte(tcVerificationLookups.createdAt, oneMinuteAgo),
          ),
          columns: { id: true },
        }),
      );

      if (recentDbLookups.length >= 10) {
        return reply
          .code(429)
          .send({ error: "Too many verification attempts. Please wait 60 seconds." });
      }

      const parsed = verifyTcLookupSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error:
            parsed.error.issues[0]?.message ||
            "Provide either verificationHash OR both tcNumber and admissionNumber.",
        });
      }

      const { verificationHash, tcNumber, admissionNumber } = parsed.data;
      const lookupMethod = verificationHash ? "HASH" : "TC_AND_ADMISSION";

      const match = await withTenant(school.id, async (tx) => {
        if (verificationHash) {
          const tc = await tx.query.transferCertificates.findFirst({
            where: and(
              eq(transferCertificates.schoolId, school.id),
              eq(transferCertificates.verificationHash, verificationHash.toLowerCase()),
              eq(transferCertificates.publicVerificationEnabled, true),
            ),
          });
          if (!tc) return null;

          const student = await tx.query.students.findFirst({
            where: and(eq(students.id, tc.studentId), eq(students.schoolId, school.id)),
            columns: {
              firstNameEncrypted: true,
              middleNameEncrypted: true,
              lastNameEncrypted: true,
              admissionNumber: true,
            },
          });
          return student ? { tc, student } : null;
        }

        if (tcNumber && admissionNumber) {
          const student = await tx.query.students.findFirst({
            where: and(
              eq(students.schoolId, school.id),
              eq(students.admissionNumber, admissionNumber),
            ),
            columns: {
              id: true,
              firstNameEncrypted: true,
              middleNameEncrypted: true,
              lastNameEncrypted: true,
              admissionNumber: true,
            },
          });
          if (!student) return null;

          const tc = await tx.query.transferCertificates.findFirst({
            where: and(
              eq(transferCertificates.schoolId, school.id),
              eq(transferCertificates.studentId, student.id),
              eq(transferCertificates.tcNumber, tcNumber),
              eq(transferCertificates.publicVerificationEnabled, true),
            ),
          });
          return tc ? { tc, student } : null;
        }

        return null;
      });

      await withTenant(school.id, (tx) =>
        tx.insert(tcVerificationLookups).values({
          schoolId: school.id,
          tcNumber: match?.tc.tcNumber ?? tcNumber ?? null,
          lookupMethod,
          result: match
            ? match.tc.isRevoked
              ? "REVOKED"
              : "VERIFIED"
            : "NOT_FOUND",
          clientIp,
        }),
      );

      if (!match) {
        return reply.code(404).send({
          verified: false,
          status: "NOT_FOUND",
          message: "No matching Transfer Certificate found.",
        });
      }

      const studentName = [
        safeDecrypt(match.student.firstNameEncrypted),
        safeDecrypt(match.student.middleNameEncrypted),
        safeDecrypt(match.student.lastNameEncrypted),
      ]
        .filter(Boolean)
        .join(" ")
        .trim();

      const certificate = {
        tcNumber: match.tc.tcNumber,
        issueDate: match.tc.issueDate,
        academicYear: match.tc.academicYear,
        classAtLeaving: match.tc.classAtLeaving,
        duesCleared: match.tc.duesCleared,
        isDuplicate: match.tc.isDuplicate,
        isRevoked: match.tc.isRevoked,
        revokedAt: match.tc.revokedAt ? match.tc.revokedAt.toISOString().slice(0, 10) : null,
        studentName: studentName || "Student",
        schoolName: school.name,
        udiseCode: school.udiseCode || "UNKNOWN",
      };

      const { keypair } = getActivePqcSigningKeypair();
      const pqcProof = keypair
        ? signDocumentHybrid(JSON.stringify(certificate), keypair, "tc-verification")
        : null;

      return reply.code(200).send({
        verified: !match.tc.isRevoked,
        status: match.tc.isRevoked ? "REVOKED" : "VALID",
        certificate,
        ...(pqcProof ? { pqcProof } : {}),
      });
    } catch (err) {
      console.error("[verify-tc] lookup error:", err);
      return reply
        .code(500)
        .send({ error: "Unable to verify Transfer Certificate at this time." });
    }
  });

  // ─── Certificates, Staff Exam Results, Files, Push, UX Events ───────────────
  app.get("/api/certificates/:id/download", async (req, reply) => {
    const { id } = req.params as { id: string };
    return await withAuthCtx(req, async (session) => {
      if (!session?.user?.id) {
        return reply.code(401).send({ error: "Unauthorized" });
      }
      try {
        const result = await generateTopperCertificatePdfForActor(id);
        if (!result.ok) {
          return reply.code(result.status).send(result.payload);
        }
        reply.header("Content-Type", "application/pdf");
        reply.header("Content-Disposition", result.contentDisposition);
        reply.header("Cache-Control", "no-store");
        reply.header("X-Content-Type-Options", "nosniff");
        return reply.code(200).send(result.buffer);
      } catch (err: any) {
        return reply
          .code(500)
          .send({ error: err?.message || "Failed to generate certificate PDF" });
      }
    });
  });

  app.get("/api/staff/exam-results/:examId", async (req, reply) => {
    const { examId } = req.params as { examId: string };
    const query = (req.query || {}) as { classId?: string; subjectId?: string };
    return await withAuthCtx(req, async (session) => {
      if (!session?.user?.id || !session.user.role) {
        return reply.code(401).send({ error: "Unauthorized" });
      }
      try {
        const reqCtx = getClientRequestContext();
        const clientIp =
          !reqCtx.ipAddress || reqCtx.ipAddress === "127.0.0.1" || reqCtx.ipAddress === "::1"
            ? "0.0.0.0"
            : reqCtx.ipAddress;
        const clientUa = reqCtx.userAgent || "StaffAPI";
        const role = session.user.role;
        const STAFF_ROLES = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"];

        if (!STAFF_ROLES.includes(role)) {
          await persistSecurityAuditEvent({
            event: "UNAUTHORIZED_API_ACCESS",
            action: "READ",
            tableName: "api",
            recordId: `/api/staff/exam-results/${examId}`,
            purposeId: "rbac_security_enforcement",
            userId: session.user.id,
            userEmail: session.user.email,
            userRole: role,
            schoolId: session.user.schoolId,
            ipAddress: clientIp,
            userAgent: clientUa,
            metadata: { reason: "ROLE_DENIED", examId },
          });
          return reply
            .code(403)
            .send({ error: "Forbidden: role lacks staff examination access" });
        }

        const userSchoolId = session.user.schoolId;
        const isSuperAdmin = role === "SUPER_ADMIN";

        if (!isSuperAdmin && (!userSchoolId || typeof userSchoolId !== "string")) {
          return reply.code(403).send({
            error: "Forbidden: tenant school scope required for staff examination access",
          });
        }

        const exam = isSuperAdmin
          ? await withPlatformContext((tx) =>
              tx.query.exams.findFirst({ where: eq(exams.id, examId) }),
            )
          : await withTenant(userSchoolId!, (tx) =>
              tx.query.exams.findFirst({
                where: and(eq(exams.id, examId), eq(exams.schoolId, userSchoolId!)),
              }),
            );

        if (!exam) {
          if (!isSuperAdmin && userSchoolId) {
            try {
              const foreignExam = await withPlatformContext((tx) =>
                tx.query.exams.findFirst({ where: eq(exams.id, examId) }),
              );
              if (foreignExam && foreignExam.schoolId !== userSchoolId) {
                await persistSecurityAuditEvent({
                  event: "CROSS_TENANT_EXAM_RESULTS_ACCESS_ATTEMPT",
                  action: "READ",
                  tableName: "exams",
                  recordId: examId,
                  purposeId: "cross_tenant_violation",
                  userId: session.user.id,
                  userEmail: session.user.email || "staff@schoolmitra.internal",
                  userRole: role,
                  schoolId: userSchoolId,
                  ipAddress: clientIp,
                  userAgent: clientUa,
                  metadata: {
                    attemptedExamId: examId,
                    attemptedSchoolId: foreignExam.schoolId,
                    actorSchoolId: userSchoolId,
                  },
                });
              }
            } catch {}
          }
          return reply.code(404).send({ error: "Exam not found" });
        }

        const effectiveSchoolId = exam.schoolId;

        if (role === "TEACHER") {
          const isAssigned = await assertTeacherTeaches({
            teacherId: session.user.id,
            schoolId: effectiveSchoolId,
            role: "TEACHER",
            ...(query.classId ? { classId: query.classId } : {}),
            ...(query.subjectId ? { subjectId: query.subjectId } : {}),
          });

          if (!isAssigned) {
            await persistSecurityAuditEvent({
              event: "TEACHER_UNASSIGNED_EXAM_QUERY",
              action: "READ",
              tableName: "mark_entries",
              recordId: examId,
              purposeId: "rbac_security_enforcement",
              userId: session.user.id,
              userEmail: session.user.email || "teacher@schoolmitra.internal",
              userRole: "TEACHER",
              schoolId: effectiveSchoolId,
              ipAddress: clientIp,
              userAgent: clientUa,
              metadata: {
                examId,
                classId: query.classId ?? null,
                subjectId: query.subjectId ?? null,
              },
            });
            return reply.code(403).send({
              error: "Forbidden: teacher is not assigned to this class/subject in this school",
            });
          }
        }

        const payload = await withTenant(effectiveSchoolId, async (tx) => {
          const marksConditions = [
            eq(markEntries.examId, examId),
            eq(markEntries.schoolId, effectiveSchoolId),
          ];
          if (query.subjectId) {
            marksConditions.push(eq(markEntries.subjectId, query.subjectId));
          }

          const marks = await tx.query.markEntries.findMany({
            where: and(...marksConditions),
            limit: 500,
          });

          const studentIds = Array.from(new Set(marks.map((m) => m.studentId)));
          const subjectIds = Array.from(new Set(marks.map((m) => m.subjectId)));

          const [studentsList, subjectsList] = await Promise.all([
            studentIds.length > 0
              ? tx.query.students.findMany({
                  where: and(
                    inArray(students.id, studentIds),
                    eq(students.schoolId, effectiveSchoolId),
                  ),
                })
              : [],
            subjectIds.length > 0
              ? tx.query.subjects.findMany({
                  where: and(
                    inArray(subjects.id, subjectIds),
                    eq(subjects.schoolId, effectiveSchoolId),
                  ),
                })
              : [],
          ]);

          const studentMap = new Map(studentsList.map((s) => [s.id, s]));
          const subjectMap = new Map(subjectsList.map((s) => [s.id, s]));

          const results = marks.map((m) => {
            const st = studentMap.get(m.studentId);
            const sub = subjectMap.get(m.subjectId);
            let studentName = "Student";
            if (st) {
              try {
                const first = decryptData(st.firstNameEncrypted);
                const last = st.lastNameEncrypted ? decryptData(st.lastNameEncrypted) : "";
                studentName = `${first} ${last}`.trim();
              } catch {
                studentName = "Student";
              }
            }
            return {
              id: m.id,
              studentId: m.studentId,
              studentName,
              admissionNumber: st?.admissionNumber ?? "—",
              subjectId: m.subjectId,
              subjectName: sub?.name ?? "—",
              marksObtained: m.marksObtained,
              maxMarks: m.maxMarks,
              isAbsent: m.isAbsent,
              isMedicalExempt: m.isMedicalExempt,
            };
          });

          return {
            success: true,
            exam: {
              id: exam.id,
              name: exam.name,
              startDate: exam.startDate,
              endDate: exam.endDate,
              isLocked: exam.isLocked,
            },
            count: results.length,
            results,
          };
        });

        return reply.code(200).send(payload);
      } catch (err: any) {
        return reply.code(500).send({ error: err?.message || "Unknown error" });
      }
    });
  });

  app.get("/api/files", async (req, reply) => {
    return await withAuthCtx(req, async () => {
      try {
        const ctx = await requireAuth(ALL_UPLOAD_ROLES);
        const query = (req.query || {}) as { key?: string };
        const key = query.key;
        if (!key) {
          return reply.code(400).send({ error: "Missing key" });
        }

        const normalizedKey = key.replace(/\\/g, "/").replace(/^\/+/, "");
        if (normalizedKey.includes("..")) {
          return reply.code(400).send({ error: "Invalid file path" });
        }

        if (ctx.role !== "SUPER_ADMIN") {
          if (!ctx.schoolId || !validateSchoolScopedKey(normalizedKey, ctx.schoolId)) {
            return reply.code(403).send({ error: "Forbidden" });
          }
        }

        let fileBuffer: Buffer | null = null;
        try {
          fileBuffer = await downloadBufferFromS3(
            normalizedKey,
            ctx.role === "SUPER_ADMIN" ? undefined : ctx.schoolId!,
          );
        } catch {
          const uploadBase = path.resolve(process.cwd(), "public", "uploads");
          const sanitizedKey = normalizedKey
            .split(/[\/\\]/)
            .map((segment) => segment.replace(/[^a-zA-Z0-9.\-_]/g, "_"))
            .filter((segment) => segment !== "." && segment !== "..")
            .join(path.sep);
          const resolvedPath = path.resolve(uploadBase, sanitizedKey);
          if (!resolvedPath.startsWith(uploadBase) || resolvedPath === uploadBase) {
            return reply.code(400).send({ error: "Invalid file path" });
          }
          if (fs.existsSync(resolvedPath)) {
            fileBuffer = await fs.promises.readFile(resolvedPath);
          }
        }

        if (!fileBuffer) {
          return reply.code(404).send({ error: "File not found" });
        }

        const ext = path.extname(normalizedKey).toLowerCase();
        const contentType = FILE_MIME_TYPES[ext] || "application/octet-stream";
        reply.header("Content-Type", contentType);
        reply.header("Cache-Control", "private, max-age=300");
        reply.header("X-Content-Type-Options", "nosniff");
        return reply.code(200).send(fileBuffer);
      } catch (error: any) {
        const msg = error?.message || "Failed to load file";
        return reply.code(mapAuthErrorStatus(msg)).send({ error: msg });
      }
    });
  });

  app.post("/api/push/subscribe", async (req, reply) => {
    return await withAuthCtx(req, async (session) => {
      if (!session?.user?.id) {
        return reply.code(401).send({ error: "Unauthorized" });
      }
      const parsed = webPushSubscriptionSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: "Invalid subscription payload", details: parsed.error.format() });
      }
      try {
        const { endpoint, keys } = parsed.data;
        const userAgent =
          typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null;
        const userId = session.user.id;
        const schoolId = session.user.schoolId || null;
        const runScoped = <T>(cb: (tx: any) => Promise<T>) =>
          schoolId ? withTenant(schoolId, cb) : withPlatformContext(cb);

        await runScoped(async (tx) => {
          await tx
            .insert(userPushSubscriptions)
            .values({
              userId,
              schoolId,
              endpoint,
              p256dh: keys.p256dh,
              auth: keys.auth,
              userAgent,
            })
            .onConflictDoUpdate({
              target: userPushSubscriptions.endpoint,
              set: {
                userId,
                schoolId,
                p256dh: keys.p256dh,
                auth: keys.auth,
                userAgent,
                updatedAt: sql`now()`,
              },
            });
        });

        return reply.code(200).send({
          success: true,
          message: "Push notifications successfully enabled.",
        });
      } catch (err: any) {
        return reply
          .code(500)
          .send({ error: "Failed to save push subscription", details: err?.message });
      }
    });
  });

  app.post("/api/ux-events", async (req, reply) => {
    return await withAuthCtx(req, async (session) => {
      if (!session?.user?.id || !session.user.schoolId) {
        return reply.code(401).send({ error: "Valid school session required" });
      }
      const schoolId = session.user.schoolId;
      const userId = session.user.id;

      const allowed = await checkRateLimit(`rate:ux-events:${schoolId}:${userId}`, 100, 60_000);
      if (!allowed) {
        return reply
          .code(429)
          .send({ error: "Too many interaction events. Rate limit exceeded." });
      }

      const rawBody = req.body;
      if (rawBody === undefined || rawBody === null) {
        return reply.code(400).send({ error: "Malformed JSON body" });
      }

      const rawEvents: unknown[] = Array.isArray(rawBody)
        ? rawBody
        : Array.isArray((rawBody as any)?.events)
          ? (rawBody as any).events
          : [rawBody];

      if (rawEvents.length === 0) {
        return reply.code(400).send({ error: "No events provided" });
      }
      if (rawEvents.length > 50) {
        return reply
          .code(400)
          .send({ error: "Batch size exceeds maximum limit of 50 events" });
      }

      const validated: UxEventPayload[] = [];
      for (let i = 0; i < rawEvents.length; i++) {
        const result = validateUxEvent(rawEvents[i]);
        if (!result.valid) {
          return reply
            .code(400)
            .send({ error: `Validation failure at index ${i}: ${result.reason}` });
        }
        validated.push(result.data);
      }

      const insertedCount = await withTenant(schoolId, async (tx) => {
        const dbUser = await tx.query.users.findFirst({
          where: and(eq(users.id, userId), eq(users.schoolId, schoolId)),
          columns: { id: true, schoolId: true, isActive: true },
        });
        if (!dbUser || !dbUser.isActive || !dbUser.schoolId) {
          return null;
        }
        const rowsToInsert = validated.map((event) => ({
          schoolId: dbUser.schoolId!,
          screen: event.screen,
          elementId: event.elementId,
          elementLabel: event.elementLabel,
          action: event.action,
          role: session.user.role || "UNKNOWN",
          userId: dbUser.id,
          createdAt: new Date(),
        }));
        await tx.insert(usageEvents).values(rowsToInsert);
        return rowsToInsert.length;
      });

      if (insertedCount === null) {
        return reply.code(401).send({ error: "Valid school session required" });
      }
      return reply.code(200).send({ success: true, count: insertedCount });
    });
  });

  app.get("/api/debug-session", async (req, reply) => {
    if (process.env.NODE_ENV !== "development") {
      return reply.code(404).send();
    }
    return await withAuthCtx(req, async (session) => {
      if (!session?.user?.id) {
        return reply.code(401).send({ error: "No session" });
      }
      try {
        const dbUser = await withPlatformContext((tx) =>
          tx.query.users.findFirst({
            where: eq(users.id, session.user.id),
            columns: { id: true, email: true },
          }),
        );
        return reply.code(200).send({
          sessionUser: session.user,
          foundInDb: !!dbUser,
          dbUser: dbUser ? { id: dbUser.id, email: dbUser.email } : null,
        });
      } catch (err: any) {
        return reply.code(500).send({ error: err?.message || "Unknown error" });
      }
    });
  });

  app.get("/api/health/worker", async (_req, reply) => {
    const startedAt = Date.now();
    try {
      const heartbeat = await getWorkerHeartbeatStatus("educore-finance-worker");
      const durationMs = Date.now() - startedAt;
      if (!heartbeat.isAlive && heartbeat.status === "stale") {
        return reply.code(503).send({
          status: "degraded",
          worker: heartbeat.workerName,
          heartbeatStatus: heartbeat.status,
          ageSeconds: heartbeat.ageSeconds,
          lastSeenAt: heartbeat.lastSeenAt,
          durationMs,
          timestamp: new Date().toISOString(),
        });
      }
      return reply.code(200).send({
        status: heartbeat.isAlive ? "ok" : "waiting",
        worker: heartbeat.workerName,
        heartbeatStatus: heartbeat.status,
        ageSeconds: heartbeat.ageSeconds ?? 0,
        lastSeenAt: heartbeat.lastSeenAt ?? null,
        durationMs,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      return reply.code(500).send({
        status: "error",
        error: err?.message || "Failed to inspect worker heartbeat",
        timestamp: new Date().toISOString(),
      });
    }
  });

  // ─── Import/Export APIs ──────────────────────────────────────────────────────
  app.get("/api/import-export/jobs", async (req, reply) => {
    return await withAuthCtx(req, async () => {
      try {
        const ctx = await requireAuth(IMPORT_EXPORT_AUTH_ROLES);
        const school = await requireSchool(ctx);
        const rows = await withTenant(school.id, async (tx) => {
          await tx.execute(sql`
            UPDATE import_export_jobs
            SET status = 'EXPIRED', updated_at = NOW()
            WHERE school_id = ${school.id}
              AND expires_at IS NOT NULL
              AND expires_at < NOW()
              AND status IN ('COMPLETED', 'COMPLETED_WITH_ERRORS')
          `);
          const res = await tx.execute(sql`
            SELECT
              id, school_id, job_type, dataset_key, format, status,
              record_count, error_count, file_key, error_csv_key, metadata,
              expires_at, created_at, updated_at
            FROM import_export_jobs
            WHERE school_id = ${school.id}
            ORDER BY created_at DESC
            LIMIT 30
          `);
          return res.rows as Array<Record<string, any>>;
        });

        const visibleJobs = rows
          .filter((row) =>
            row.job_type === "IMPORT"
              ? canRoleImportDataset(ctx.role, row.dataset_key)
              : canRoleExportDataset(ctx.role, row.dataset_key),
          )
          .map((row) => {
            const isExpired =
              row.status === "EXPIRED" ||
              (row.expires_at ? new Date(row.expires_at).getTime() < Date.now() : false);
            return {
              jobId: row.id,
              schoolId: row.school_id,
              jobType: row.job_type,
              datasetKey: row.dataset_key,
              format: row.format,
              status: isExpired ? "EXPIRED" : row.status,
              recordCount: row.record_count,
              errorCount: row.error_count,
              errorMessage:
                typeof row.metadata?.errorMessage === "string"
                  ? row.metadata.errorMessage
                  : null,
              downloadUrl:
                !isExpired &&
                row.job_type === "EXPORT" &&
                row.status === "COMPLETED" &&
                row.file_key
                  ? `/api/import-export/jobs/${encodeURIComponent(row.id)}/download`
                  : null,
              errorDownloadUrl:
                !isExpired && row.error_csv_key
                  ? `/api/import-export/jobs/${encodeURIComponent(row.id)}/download?type=errors`
                  : null,
              expiresAt: row.expires_at,
              createdAt: row.created_at,
              updatedAt: row.updated_at,
            };
          });

        return reply.code(200).send({ jobs: visibleJobs });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to load jobs";
        return reply.code(mapAuthErrorStatus(message)).send({ error: message });
      }
    });
  });

  app.get("/api/import-export/jobs/:jobId", async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    return await withAuthCtx(req, async () => {
      try {
        const ctx = await requireAuth(IMPORT_EXPORT_AUTH_ROLES);
        const school = await requireSchool(ctx);

        const row = await withTenant(school.id, async (tx) => {
          const result = await tx.execute(sql`
            SELECT
              id, school_id, job_type, dataset_key, format, status,
              record_count, error_count, file_key, error_csv_key, metadata,
              expires_at, created_at, updated_at
            FROM import_export_jobs
            WHERE id = ${jobId} AND school_id = ${school.id}
            LIMIT 1
          `);
          return result.rows[0] as Record<string, any> | undefined;
        });

        if (!row) {
          return reply.code(404).send({ error: "Import/export job not found." });
        }

        const authorized =
          row.job_type === "IMPORT"
            ? canRoleImportDataset(ctx.role, row.dataset_key)
            : canRoleExportDataset(ctx.role, row.dataset_key);

        if (!authorized) {
          return reply.code(403).send({
            error: `Forbidden: Role ${ctx.role} cannot access ${row.dataset_key} job.`,
          });
        }

        let currentStatus = String(row.status);
        const isExpired =
          currentStatus === "EXPIRED" ||
          (row.expires_at ? new Date(row.expires_at).getTime() < Date.now() : false);

        if (isExpired && currentStatus !== "EXPIRED") {
          currentStatus = "EXPIRED";
          await withTenant(school.id, async (tx) => {
            await tx.execute(sql`
              UPDATE import_export_jobs
              SET status = 'EXPIRED', updated_at = NOW()
              WHERE id = ${jobId} AND school_id = ${school.id}
            `);
          });
        }

        return reply.code(200).send({
          jobId: row.id,
          schoolId: row.school_id,
          jobType: row.job_type,
          datasetKey: row.dataset_key,
          format: row.format,
          status: currentStatus,
          recordCount: row.record_count,
          errorCount: row.error_count,
          errorMessage:
            typeof row.metadata?.errorMessage === "string" ? row.metadata.errorMessage : null,
          downloadUrl:
            !isExpired &&
            row.job_type === "EXPORT" &&
            currentStatus === "COMPLETED" &&
            row.file_key
              ? `/api/import-export/jobs/${encodeURIComponent(jobId)}/download`
              : null,
          errorDownloadUrl:
            !isExpired && row.error_csv_key
              ? `/api/import-export/jobs/${encodeURIComponent(jobId)}/download?type=errors`
              : null,
          expiresAt: row.expires_at,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to fetch job status";
        return reply.code(mapAuthErrorStatus(message)).send({ error: message });
      }
    });
  });

  app.get("/api/import-export/jobs/:jobId/download", async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    const query = (req.query || {}) as { type?: string };
    return await withAuthCtx(req, async () => {
      try {
        const ctx = await requireAuth(IMPORT_EXPORT_AUTH_ROLES);
        const school = await requireSchool(ctx);
        const reqCtx = getClientRequestContext();
        const downloadType = query.type ?? null;

        const row = await withTenant(school.id, async (tx) => {
          const result = await tx.execute(sql`
            SELECT
              id, school_id, job_type, dataset_key, format, status,
              file_key, error_csv_key, expires_at
            FROM import_export_jobs
            WHERE id = ${jobId} AND school_id = ${school.id}
            LIMIT 1
          `);
          return result.rows[0] as Record<string, any> | undefined;
        });

        if (!row || row.school_id !== school.id) {
          return reply.code(404).send({ error: "Import/export job not found." });
        }

        const authorized =
          row.job_type === "IMPORT"
            ? canRoleImportDataset(ctx.role, row.dataset_key)
            : canRoleExportDataset(ctx.role, row.dataset_key);

        if (!authorized) {
          return reply.code(403).send({
            error: `Forbidden: Role ${ctx.role} cannot download ${row.dataset_key} artifact.`,
          });
        }

        const isExpired =
          row.status === "EXPIRED" ||
          (row.expires_at ? new Date(row.expires_at).getTime() < Date.now() : false);

        if (isExpired) {
          if (row.status !== "EXPIRED") {
            await withTenant(school.id, async (tx) => {
              await tx.execute(sql`
                UPDATE import_export_jobs
                SET status = 'EXPIRED', updated_at = NOW()
                WHERE id = ${jobId} AND school_id = ${school.id}
              `);
            });
          }
          return reply.code(410).send({ error: "This export/import artifact has expired." });
        }

        const targetKey =
          downloadType === "errors"
            ? (row.error_csv_key as string | null)
            : (row.file_key as string | null);
        if (!targetKey) {
          return reply
            .code(404)
            .send({ error: "Requested artifact is not available for this job." });
        }

        if (!validateSchoolScopedKey(targetKey, school.id)) {
          return reply
            .code(403)
            .send({ error: "Forbidden: Storage key outside tenant scope." });
        }

        const fileBuffer = await downloadBufferFromS3(targetKey, school.id);
        const isErrors = downloadType === "errors";
        const lowerKey = targetKey.toLowerCase();
        let contentType = "text/csv; charset=utf-8";
        let ext = "csv";
        if (!isErrors && lowerKey.endsWith(".xlsx")) {
          contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
          ext = "xlsx";
        } else if (!isErrors && lowerKey.endsWith(".pdf")) {
          contentType = "application/pdf";
          ext = "pdf";
        }

        const safeDataset = String(row.dataset_key).toLowerCase().replace(/[^a-z0-9_-]/g, "_");
        const filename = isErrors
          ? `${safeDataset}_errors_${jobId.slice(0, 8)}.csv`
          : `${safeDataset}_export_${jobId.slice(0, 8)}.${ext}`;

        await withTenant(school.id, async (tx) => {
          await tx.insert(auditLogs).values({
            schoolId: school.id,
            userId: ctx.userId,
            userEmail: ctx.email || "admin@schoolmitra.internal",
            userRole: ctx.role as any,
            action: "EXPORT",
            tableName: "import_export_jobs",
            recordId: jobId,
            purposeId: isErrors ? "import_error_csv_download" : "bulk_export_download",
            ipAddress: reqCtx.ipAddress || "0.0.0.0",
            userAgent: reqCtx.userAgent || "FastifyAPI",
            metadata: {
              datasetKey: row.dataset_key,
              jobType: row.job_type,
              format: ext.toUpperCase(),
              downloadType: isErrors ? "errors" : "artifact",
            },
          });
        });

        reply.header("Content-Type", contentType);
        reply.header("Content-Disposition", `attachment; filename="${filename}"`);
        reply.header("Cache-Control", "no-store");
        reply.header("X-Content-Type-Options", "nosniff");
        return reply.code(200).send(fileBuffer);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to download artifact";
        const lower = message.toLowerCase();
        if (lower.includes("enoent") || lower.includes("nosuchkey")) {
          return reply.code(404).send({ error: "Artifact file not found in storage." });
        }
        return reply.code(mapAuthErrorStatus(message)).send({ error: message });
      }
    });
  });

  app.post("/api/import-export/export", async (req, reply) => {
    return await withAuthCtx(req, async () => {
      try {
        const ctx = await requireAuth(IMPORT_EXPORT_AUTH_ROLES);
        const school = await requireSchool(ctx);
        const reqCtx = getClientRequestContext();
        const body = req.body as Record<string, any> | null;
        if (!body || typeof body !== "object") {
          return reply.code(400).send({ error: "Invalid JSON request body." });
        }

        const VALID_FORMATS = new Set(["CSV", "XLSX", "PDF"]);
        const VALID_SCOPES = new Set(["all", "filtered", "dateRange"]);
        const datasetKey = String(body.datasetKey || "").toUpperCase() as ImportDatasetKey;
        const format = String(body.format || "").toUpperCase();
        const scope = String(body.scope || "all");
        const columns = Array.isArray(body.columns) ? body.columns.map(String) : [];
        const dateFrom = body.dateFrom ? String(body.dateFrom) : undefined;
        const dateTo = body.dateTo ? String(body.dateTo) : undefined;
        const academicYearId = body.academicYearId ? String(body.academicYearId) : undefined;
        const classId = body.classId ? String(body.classId) : undefined;
        const sectionId = body.sectionId ? String(body.sectionId) : undefined;

        if (!DATASET_SCHEMAS[datasetKey]) {
          return reply
            .code(400)
            .send({ error: `Invalid export datasetKey: ${datasetKey || "missing"}` });
        }
        if (!canRoleExportDataset(ctx.role, datasetKey)) {
          return reply.code(403).send({
            error: `Forbidden: Role ${ctx.role} is not authorized to export ${datasetKey}.`,
          });
        }
        if (!VALID_FORMATS.has(format)) {
          return reply.code(400).send({
            error: `Invalid export format: ${format}. Must be CSV, XLSX, or PDF.`,
          });
        }
        if (!VALID_SCOPES.has(scope)) {
          return reply.code(400).send({ error: `Invalid export scope: ${scope}.` });
        }
        if (scope === "dateRange") {
          if (!dateFrom || !dateTo) {
            return reply.code(400).send({
              error: "dateFrom and dateTo are required when scope is dateRange.",
            });
          }
          if (dateFrom > dateTo) {
            return reply.code(400).send({ error: "dateFrom cannot be after dateTo." });
          }
        }

        const jobId = crypto.randomUUID();
        const createdAt = new Date().toISOString();
        const filters = {
          scope,
          columns,
          ...(dateFrom ? { dateFrom } : {}),
          ...(dateTo ? { dateTo } : {}),
          ...(academicYearId ? { academicYearId } : {}),
          ...(classId ? { classId } : {}),
          ...(sectionId ? { sectionId } : {}),
        };
        const metadataJson = JSON.stringify(filters);

        await withTenant(school.id, async (tx) => {
          await tx.execute(sql`
            INSERT INTO import_export_jobs (
              id, school_id, created_by, job_type, module, dataset_key, status, format, metadata, expires_at
            ) VALUES (
              ${jobId}, ${school.id}, ${ctx.userId}, 'EXPORT', 'DATA_EXCHANGE', ${datasetKey}, 'QUEUED', ${format}, ${metadataJson}::jsonb, NOW() + interval '7 days'
            )
          `);
          await tx.insert(auditLogs).values({
            schoolId: school.id,
            userId: ctx.userId,
            userEmail: ctx.email || "admin@schoolmitra.internal",
            userRole: ctx.role as any,
            action: "EXPORT",
            tableName: "import_export_jobs",
            recordId: jobId,
            purposeId: "bulk_data_export_requested",
            ipAddress: reqCtx.ipAddress || "0.0.0.0",
            userAgent: reqCtx.userAgent || "FastifyAPI",
            metadata: { datasetKey, format, scope },
          });
        });

        const hasRedis = Boolean(
          getRedisUrl() || process.env.VALKEY_HOST || process.env.REDIS_HOST,
        );
        if (hasRedis) {
          const { Queue } = await import("bullmq");
          const queue = new Queue("import-export-jobs", {
            connection: getBullMQValkeyConnection(),
          });
          try {
            await queue.add("export", {
              jobId,
              schoolId: school.id,
              userId: ctx.userId,
              userEmail: ctx.email,
              userRole: ctx.role,
              jobType: "EXPORT",
              entityType: datasetKey,
              format: format.toLowerCase(),
              filters,
            });
          } catch (enqueueErr) {
            const errMsg =
              enqueueErr instanceof Error ? enqueueErr.message : "Failed to enqueue export job.";
            await withTenant(school.id, async (tx) => {
              await tx.execute(sql`
                UPDATE import_export_jobs
                SET
                  status = 'FAILED',
                  metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{errorMessage}', ${JSON.stringify(errMsg)}::jsonb),
                  updated_at = NOW()
                WHERE id = ${jobId} AND school_id = ${school.id}
              `);
            });
            return reply.code(500).send({ jobId, status: "FAILED", error: errMsg });
          } finally {
            await queue.close().catch(() => {});
          }

          return reply.code(202).send({
            jobId,
            schoolId: school.id,
            datasetKey,
            format,
            scope,
            columns,
            status: "QUEUED",
            createdAt,
            downloadUrl: null,
          });
        }

        const execResult = await executeImportExportJob({
          jobId,
          schoolId: school.id,
          userId: ctx.userId,
          userEmail: ctx.email,
          userRole: ctx.role,
          jobType: "EXPORT",
          entityType: datasetKey,
          format: format.toLowerCase() as "csv" | "xlsx" | "pdf",
          filters,
        });

        return reply.code(200).send({
          jobId,
          schoolId: school.id,
          datasetKey,
          format,
          scope,
          columns,
          status: execResult.status,
          recordCount: execResult.recordCount,
          createdAt,
          downloadUrl: `/api/import-export/jobs/${encodeURIComponent(jobId)}/download`,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to create export job";
        return reply.code(mapAuthErrorStatus(message)).send({ error: message });
      }
    });
  });

  app.get("/api/import-export/template", async (req, reply) => {
    const query = (req.query || {}) as { dataset?: string; format?: string };
    return await withAuthCtx(req, async () => {
      try {
        const ctx = await requireAuth(IMPORT_EXPORT_AUTH_ROLES);
        await requireSchool(ctx);

        const datasetParam = (query.dataset || "").toUpperCase() as ImportDatasetKey;
        const formatParam = (query.format || "xlsx").toLowerCase();
        const schema = DATASET_SCHEMAS[datasetParam];

        if (!schema) {
          return reply
            .code(400)
            .send({ error: `Unknown or unsupported dataset: ${datasetParam || "missing"}` });
        }
        if (
          !canRoleImportDataset(ctx.role, datasetParam) &&
          !canRoleExportDataset(ctx.role, datasetParam)
        ) {
          return reply.code(403).send({
            error: `Forbidden: Role ${ctx.role} cannot access template for ${datasetParam}.`,
          });
        }

        if (formatParam === "csv") {
          const csv = generateCsvTemplate(datasetParam);
          reply.header("Content-Type", "text/csv; charset=utf-8");
          reply.header(
            "Content-Disposition",
            `attachment; filename="${datasetParam.toLowerCase()}-import-template.csv"`,
          );
          return reply.code(200).send(csv);
        }

        const workbook = new ExcelJS.Workbook();
        workbook.creator = "SchoolMitra ERP";
        workbook.created = new Date();

        const dataSheet = workbook.addWorksheet("Import Data");
        dataSheet.columns = schema.columns.map((col) => ({
          header: col.label,
          key: col.key,
          width: Math.max(col.label.length + 6, 20),
        }));
        dataSheet.getRow(1).font = { bold: true };
        const sampleRow: Record<string, string> = {};
        for (const col of schema.columns) {
          sampleRow[col.key] = col.sampleValue;
        }
        dataSheet.addRow(sampleRow);

        const instructionsSheet = workbook.addWorksheet("Instructions");
        instructionsSheet.columns = [
          { header: "Field", key: "field", width: 28 },
          { header: "Required", key: "required", width: 12 },
          { header: "Type", key: "type", width: 14 },
          { header: "Notes / Allowed Values", key: "notes", width: 48 },
        ];
        instructionsSheet.getRow(1).font = { bold: true };
        for (const col of schema.columns) {
          instructionsSheet.addRow({
            field: col.label,
            required: col.required ? "YES" : "NO",
            type: col.type.toUpperCase(),
            notes: col.allowedEnums?.length
              ? `Allowed: ${col.allowedEnums.join(", ")}`
              : `Sample: ${col.sampleValue || "N/A"}`,
          });
        }

        const refSheet = workbook.addWorksheet("Reference Values");
        refSheet.columns = [
          { header: "Column", key: "column", width: 28 },
          { header: "Allowed Values", key: "values", width: 60 },
        ];
        refSheet.getRow(1).font = { bold: true };
        const enumCols = schema.columns.filter((c) => c.allowedEnums && c.allowedEnums.length > 0);
        if (enumCols.length === 0) {
          refSheet.addRow({
            column: "General",
            values: "No restricted enum values for this dataset.",
          });
        } else {
          for (const col of enumCols) {
            refSheet.addRow({
              column: col.label,
              values: col.allowedEnums!.join(", "),
            });
          }
        }

        const buffer = await workbook.xlsx.writeBuffer();
        const filename = `${datasetParam.toLowerCase()}-import-template.xlsx`;
        reply.header(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        );
        reply.header("Content-Disposition", `attachment; filename="${filename}"`);
        return reply.code(200).send(Buffer.from(buffer as ArrayBuffer));
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to generate template";
        return reply.code(mapAuthErrorStatus(message)).send({ error: message });
      }
    });
  });

  // ─── Telemetry Vitals API ────────────────────────────────────────────────────
  app.post("/api/telemetry/vitals", async (req, reply) => {
    try {
      const ip = helpers.getClientIp(req) || "127.0.0.1";
      const allowed = await checkRateLimit(`rate:telemetry:${ip}`, 30, 60_000);
      if (!allowed) {
        vitalsLogger.warn({ ip }, "[RATE_LIMIT] Telemetry rate limit exceeded");
        return reply.code(429).send({ error: "Too many requests. Rate limit exceeded." });
      }

      const parseResult = batchSchema.safeParse(req.body);
      if (!parseResult.success) {
        return reply
          .code(400)
          .send({ error: "Invalid web vitals payload", details: parseResult.error.issues });
      }

      const batch = parseResult.data;
      if (containsProhibitedPii(batch)) {
        vitalsLogger.warn(
          { schoolId: batch.schoolId, role: batch.role },
          "[PF-R111 VIOLATION] Rejected web-vitals batch containing student identifiers",
        );
        return reply
          .code(422)
          .send({ error: "Payload contains prohibited identifiers (PF-R111)" });
      }

      for (const m of batch.metrics) {
        recordFieldMetric(m.route, m.name, m.value, batch.deviceTier);
      }

      vitalsLogger.info(
        {
          appVersion: batch.appVersion,
          deviceTier: batch.deviceTier,
          connectionType: batch.connectionType,
          role: batch.role,
          schoolId: batch.schoolId,
          count: batch.metrics.length,
          metrics: batch.metrics.map((m) => ({ name: m.name, value: m.value })),
        },
        `[WEB_VITALS] Ingested ${batch.metrics.length} metrics`,
      );

      return reply.code(200).send({ ok: true, count: batch.metrics.length });
    } catch (err: any) {
      vitalsLogger.error({ err }, "Error processing web vitals telemetry");
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // ─── Scheduled Cron Endpoints (Strict CRON_SECRET Bearer Auth) ───────────────
  const registerCronPost = (
    pathStr: string,
    handler: (req: FastifyRequest) => Promise<unknown>,
    alsoGet = false,
  ) => {
    const exec = async (req: FastifyRequest, reply: any) => {
      if (!verifyCronHeader(req.headers.authorization)) {
        return reply
          .code(401)
          .send({ error: "Unauthorized cron request: valid Bearer token required" });
      }
      try {
        const result = await handler(req);
        return reply.code(200).send(result);
      } catch (err: any) {
        const errorId = crypto.randomUUID();
        console.error(`[CRON_ERROR] [ID:${errorId}]`, err);
        return reply.code(500).send({ error: "Internal Server Error", errorId });
      }
    };
    app.post(pathStr, exec);
    if (alsoGet) app.get(pathStr, exec);
  };

  registerCronPost("/api/cron/exam-approvals", async () => {
    const summary = await processDueExamApprovals(new Date());
    return {
      success: true,
      message: `Processed ${summary.dueCount} scheduled exam approvals (${summary.publishedCount} published, ${summary.skippedCount} skipped).`,
      data: summary,
    };
  });

  registerCronPost(
    "/api/cron/export-cleanup",
    async () => {
      await recordWorkerHeartbeat("export-cleanup-cron", "RUNNING").catch(() => {});
      const result = await purgeExpiredDataExports();
      await recordWorkerHeartbeat("export-cleanup-cron", "IDLE").catch(() => {});
      return { ok: true, expiredCount: result.expiredCount, ranAt: new Date().toISOString() };
    },
    true,
  );

  registerCronPost("/api/cron/fee-reminders", async () => {
    const summary = await runDailyFeeReminderWorker(new Date());
    return {
      success: true,
      message: `Processed ${summary.schoolsProcessed} schools: ${summary.totalRemindersSent} neutral fee reminders dispatched.`,
      data: summary,
    };
  });

  registerCronPost("/api/cron/generate-invoices", async () => {
    await recordWorkerHeartbeat("generate-invoices", "RUNNING").catch(() => {});
    try {
      const allSchools = await withPlatformContext<Array<{ id: string; name: string }>>((tx) =>
        tx.query.schools.findMany({ columns: { id: true, name: true } }),
      );
      let totalInvoicesGenerated = 0;
      let processedSchools = 0;

      for (const school of allSchools) {
        const countForSchool = await withTenant(school.id, async (tx) => {
          const activeYear = await tx.query.academicYears.findFirst({
            where: and(eq(academicYears.schoolId, school.id), eq(academicYears.isActive, true)),
            columns: { id: true },
          });
          if (!activeYear) return null;

          const activeStudents = await tx.query.students.findMany({
            where: and(eq(students.schoolId, school.id), eq(students.isActive, true)),
            columns: { id: true, currentClassId: true },
          });

          let generated = 0;
          for (const student of activeStudents) {
            if (!student.currentClassId) continue;
            generated += await autoAssignFeeStructuresToStudent(student.id, tx, school.id);
          }
          return generated;
        });

        if (countForSchool !== null) {
          totalInvoicesGenerated += countForSchool;
          processedSchools++;
        }
      }
      await recordWorkerHeartbeat("generate-invoices", "IDLE").catch(() => {});
      return {
        success: true,
        message: `Generated ${totalInvoicesGenerated} invoices across ${processedSchools} schools.`,
        data: { schoolsProcessed: processedSchools, invoicesGenerated: totalInvoicesGenerated },
      };
    } catch (err) {
      await recordWorkerHeartbeat("generate-invoices", "FAILED").catch(() => {});
      throw err;
    }
  });

  registerCronPost("/api/cron/late-fees", async () => {
    const summary = await runDailyLateFeeWorker(new Date());
    return {
      success: true,
      message: `Applied late fees to ${summary.totalLateFeesApplied} invoices and defaulted ${summary.totalPlansDefaulted} installment plans across ${summary.schoolsProcessed} schools.`,
      data: summary,
    };
  });

  registerCronPost("/api/cron/notifications", async (req) => {
    const query = (req.query || {}) as { schoolId?: string };
    const targetSchoolId = query.schoolId || undefined;
    await recordWorkerHeartbeat("notification-queue", "RUNNING").catch(() => {});
    const flushResult = await flushQuietHoursNotifications(targetSchoolId);
    const drainResult = await drainQueuedSms(targetSchoolId);
    await recordWorkerHeartbeat("notification-queue", "IDLE").catch(() => {});
    return {
      success: true,
      timestamp: new Date().toISOString(),
      flush: flushResult,
      drain: drainResult,
    };
  });

  registerCronPost("/api/cron/waitlist", async () => {
    await recordWorkerHeartbeat("waitlist-cron", "RUNNING").catch(() => {});
    const summary = await processDailyWaitlistAcrossSchools(new Date());
    await recordWorkerHeartbeat("waitlist-cron", "IDLE").catch(() => {});
    return {
      success: true,
      message: `Processed ${summary.schoolsProcessed} schools: ${summary.totalExpired} expired, ${summary.totalOffered} offered.`,
      data: {
        schoolsProcessed: summary.schoolsProcessed,
        totalExpired: summary.totalExpired,
        totalOffered: summary.totalOffered,
      },
    };
  });
}
