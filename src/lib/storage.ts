import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { promises as fs } from "node:fs";
import * as fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { logger } from "./logger";
import { encryptObjectPqc, decryptObjectPqc } from "./pqc/pqcObjectCipher";

function isDirectPresignAvatarKey(key: string): boolean {
  return key.includes("/persons/") || key.includes("/avatars/");
}

function getConfiguredPqcKemPublic(key?: string) {
  if (key && isDirectPresignAvatarKey(key)) {
    return null; // Keep browser <img> avatars on direct S3 SSE-KMS presigned URLs
  }
  if (
    process.env.PQC_OBJECT_ENCRYPTION_ENABLED === "true" &&
    process.env.PQC_X25519_PUBLIC_KEY_B64 &&
    process.env.PQC_MLKEM768_PUBLIC_KEY_B64
  ) {
    return {
      keyId: process.env.PQC_KEM_KEY_ID || "kem-prod-1",
      x25519PublicKeyB64: process.env.PQC_X25519_PUBLIC_KEY_B64,
      mlKem768PublicKeyB64: process.env.PQC_MLKEM768_PUBLIC_KEY_B64,
    };
  }
  return null;
}

function getConfiguredPqcKemPrivate() {
  if (
    process.env.PQC_X25519_PRIVATE_KEY_PEM &&
    process.env.PQC_MLKEM768_SECRET_KEY_B64
  ) {
    return {
      keyId: process.env.PQC_KEM_KEY_ID || "kem-prod-1",
      x25519PrivateKeyPem: process.env.PQC_X25519_PRIVATE_KEY_PEM,
      mlKem768SecretKeyB64: process.env.PQC_MLKEM768_SECRET_KEY_B64,
    };
  }
  return null;
}

// ─── Production Environment Fail-Fast Verification ────────────────────────────
const isAwsCloud = Boolean(
  process.env.AWS_S3_BUCKET_NAME ||
  (process.env.AWS_REGION && !process.env.AWS_S3_ENDPOINT && !process.env.S3_ENDPOINT)
);

export function assertProductionStorageSafe(): void {
  if (process.env.NODE_ENV === "production") {
    // If running in AWS environment with bucket or region configured, native AWS S3 is used
    if (isAwsCloud) {
      return;
    }

    const ep = process.env.AWS_S3_ENDPOINT || process.env.S3_ENDPOINT || "";
    const key = process.env.AWS_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID || "";
    const secret = process.env.AWS_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY || "";

    if (ep.includes("localhost") || ep.includes("127.0.0.1") || ep.includes(":9000")) {
      throw new Error("FATAL: Production storage configured with insecure localhost/MinIO endpoint: " + ep);
    }
    if (key === "minioadmin" || secret === "minioadmin") {
      throw new Error("FATAL: Production storage configured with insecure default minioadmin credentials.");
    }
  }
}

function getRuntimeS3Config() {
  const cloud = Boolean(
    process.env.AWS_S3_BUCKET_NAME ||
    (process.env.AWS_REGION && !process.env.AWS_S3_ENDPOINT && !process.env.S3_ENDPOINT)
  );
  const endpoint = cloud
    ? (process.env.AWS_S3_ENDPOINT || "")
    : (process.env.AWS_S3_ENDPOINT || process.env.S3_ENDPOINT || "");
  const key = process.env.AWS_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID || "";
  const secret = process.env.AWS_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY || "";
  const region = process.env.AWS_REGION || process.env.S3_REGION || "ap-south-1";
  return { endpoint, key, secret, region };
}

export function getBucketName(): string {
  return (
    process.env.AWS_S3_BUCKET_NAME ||
    process.env.S3_BUCKET_DOCUMENTS ||
    process.env.S3_BUCKET ||
    process.env.S3_BUCKET_NAME ||
    "schoolmitra-documents"
  );
}

let cachedClientSig = "";
let cachedClient: S3Client | null = null;

export function getS3Client(): S3Client {
  const cfg = getRuntimeS3Config();
  const sig = `${cfg.region}|${cfg.endpoint}|${cfg.key}|${cfg.secret}`;
  if (!cachedClient || cachedClientSig !== sig) {
    cachedClient = new S3Client({
      region: cfg.region,
      ...(cfg.endpoint ? { endpoint: cfg.endpoint, forcePathStyle: true } : {}),
      credentials: {
        accessKeyId: cfg.key,
        secretAccessKey: cfg.secret,
      },
    });
    cachedClientSig = sig;
  }
  return cachedClient;
}

function hasS3Credentials(): boolean {
  const key = process.env.AWS_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID || "";
  const secret = process.env.AWS_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY || "";
  return Boolean(key && secret);
}

function getLocalStorageDir(): string {
  return path.resolve(process.env.LOCAL_STORAGE_DIR || path.join(os.tmpdir(), "schoolmitra-storage"));
}

function assertSafeStorageKey(key: string): void {
  if (!key || key.includes("..") || key.includes("\\") || key.startsWith("/") || key.includes("\0")) {
    throw new Error("Invalid storage key: path traversal sequences are disallowed.");
  }
}

function resolveLocalStoragePath(key: string): string {
  assertSafeStorageKey(key);
  const baseDir = getLocalStorageDir();
  const resolved = path.resolve(baseDir, key);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error("Invalid storage key: resolved path escapes storage root.");
  }
  return resolved;
}

const isBuildPhase =
  process.env.NEXT_PHASE === "phase-production-build" ||
  process.env.npm_lifecycle_event === "build";

if (process.env.NODE_ENV === "production" && !isBuildPhase) {
  assertProductionStorageSafe();
}

export const s3Client = getS3Client();

export const BUCKET_NAME = getBucketName();

export const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "application/zip",
  "application/x-zip-compressed",
];

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10MB (10485760 bytes)
export const MAX_ARCHIVE_SIZE_BYTES = 100 * 1024 * 1024; // 100MB for bulk export ZIP archives

/**
 * Validates upload MIME type and optional size payload against strict whitelist.
 */
export function validateUpload(mimeType: string, sizeBytes?: number): boolean {
  if (!ALLOWED_MIME_TYPES.includes(mimeType)) {
    throw new Error(
      `Invalid file type: ${mimeType}. Allowed: ${ALLOWED_MIME_TYPES.join(", ")}`,
    );
  }

  const limit =
    mimeType === "application/zip" || mimeType === "application/x-zip-compressed"
      ? MAX_ARCHIVE_SIZE_BYTES
      : MAX_FILE_SIZE_BYTES;

  if (sizeBytes !== undefined && sizeBytes > limit) {
    throw new Error(`File size exceeds allowed limit (${limit / (1024 * 1024)}MB).`);
  }

  return true;
}

/**
 * Validates that an S3 storage key starts with the tenant schoolId
 * and contains no path traversal sequences (../, \).
 */
export function validateSchoolScopedKey(key: string, schoolId: string): boolean {
  if (!key || !schoolId) return false;
  // Disallow any path traversal characters
  if (key.includes("..") || key.includes("\\")) return false;
  // Disallow leading slashes
  if (key.startsWith("/")) return false;
  // Must strictly be prefixed with `${schoolId}/` or `schools/${schoolId}/`
  return key.startsWith(`${schoolId}/`) || key.startsWith(`schools/${schoolId}/`);
}

/**
 * Generate a pre-signed URL for direct browser uploads to S3 (TTL: 300s / 5 minutes)
 */
export async function getPresignedUploadUrl(
  key: string,
  contentType: string,
  expiresIn = 300
): Promise<string> {
  // Reject traversal sequences before issuing presigned url
  if (key.includes("..") || key.includes("\\") || key.startsWith("/")) {
    throw new Error("Invalid storage key: path traversal sequences are disallowed.");
  }

  validateUpload(contentType);

  if (!hasS3Credentials()) {
    if (
      process.env.NODE_ENV === "production" &&
      process.env.ALLOW_LOCAL_STORAGE_FALLBACK !== "true"
    ) {
      throw new Error(
        "FATAL: S3 storage credentials are required in production (local upload fallback disabled).",
      );
    }
    // Local dev mode fallback: Direct upload endpoint
    return `/api/upload?key=${encodeURIComponent(key)}`;
  }

  const command = new PutObjectCommand({
    Bucket: getBucketName(),
    Key: key,
    ContentType: contentType,
  });

  return await getSignedUrl(getS3Client(), command, { expiresIn });
}

/**
 * Downloads an S3 object (or local dev storage object when S3 is unconfigured in non-prod)
 * and returns its content as a Buffer.
 * Enforces path traversal and optional tenant-prefix safety checks.
 */
export async function downloadBufferFromS3(key: string, schoolId?: string): Promise<Buffer> {
  assertSafeStorageKey(key);
  if (schoolId && !validateSchoolScopedKey(key, schoolId)) {
    throw new Error("Access Denied: Cannot access storage key outside tenant scope.");
  }

  if (!hasS3Credentials()) {
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_LOCAL_STORAGE_FALLBACK !== "true") {
      throw new Error("Storage service is not configured in production.");
    }
    const localPath = resolveLocalStoragePath(key);
    const bytes = await fs.readFile(localPath);
    try {
      const metaRaw = await fs.readFile(`${localPath}.pqc.json`, "utf8");
      const meta = JSON.parse(metaRaw) as Record<string, string>;
      const kemPriv = getConfiguredPqcKemPrivate();
      if (kemPriv && meta["pqc-version"] === "v1") {
        return decryptObjectPqc(bytes, meta, kemPriv, key);
      }
    } catch {}
    return bytes;
  }

  const command = new GetObjectCommand({
    Bucket: getBucketName(),
    Key: key,
  });

  const response = await getS3Client().send(command);
  if (!response.Body) {
    throw new Error(`S3 object "${key}" returned empty body.`);
  }

  // Compatible with AWS SDK v3 streaming body
  const chunks: Buffer[] = [];
  for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
    chunks.push(Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks);
  const meta = response.Metadata as Record<string, string | undefined> | undefined;
  const kemPriv = getConfiguredPqcKemPrivate();
  if (kemPriv && meta?.["pqc-version"] === "v1") {
    return decryptObjectPqc(raw, meta, kemPriv, key);
  }
  return raw;
}

/**
 * Backwards-compatible alias for generateUploadUrl
 */
export async function generateUploadUrl(
  key: string,
  bucket?: string,
  contentType = "application/pdf"
): Promise<string> {
  if (key.includes("..") || key.includes("\\") || key.startsWith("/")) {
    throw new Error("Invalid storage key: path traversal sequences are disallowed.");
  }

  validateUpload(contentType);

  const command = new PutObjectCommand({
    Bucket: bucket || getBucketName(),
    Key: key,
    ContentType: contentType,
  });

  return await getSignedUrl(getS3Client(), command, { expiresIn: 900 });
}

/**
 * Upload an in-memory buffer (such as generated PDF receipt) directly to S3
 */
export async function uploadBufferToS3(
  key: string,
  buffer: Buffer,
  contentType = "application/pdf"
): Promise<{ success: boolean; s3Key: string; error?: string }> {
  assertSafeStorageKey(key);

  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    throw new Error("File size exceeds 10MB limit.");
  }

  const kemPublic = getConfiguredPqcKemPublic(key);
  const payload = kemPublic ? encryptObjectPqc(buffer, kemPublic, key) : null;
  const bodyToWrite = payload ? payload.ciphertext : buffer;

  if (!hasS3Credentials()) {
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_LOCAL_STORAGE_FALLBACK !== "true") {
      return { success: false, s3Key: key, error: "Storage service is not configured in production" };
    }
    const localPath = resolveLocalStoragePath(key);
    await fs.mkdir(path.dirname(localPath), { recursive: true });
    await fs.writeFile(localPath, bodyToWrite);
    if (payload) {
      await fs.writeFile(`${localPath}.pqc.json`, JSON.stringify(payload.metadata), "utf8");
    }
    return { success: true, s3Key: key };
  }

  try {
    const command = new PutObjectCommand({
      Bucket: getBucketName(),
      Key: key,
      Body: bodyToWrite,
      ContentType: contentType,
      ...(payload ? { Metadata: payload.metadata } : {}),
    });
    await getS3Client().send(command);
    return { success: true, s3Key: key };
  } catch (err: any) {
    logger.error({ err, key }, "[Storage] Failed to upload buffer to S3");
    // Generic sanitized error message to prevent AWS metadata leakage
    return { success: false, s3Key: key, error: "Failed to upload file to storage" };
  }
}

/**
 * Generate pre-signed URL for downloading or viewing archived S3 objects (TTL: 900s / 15 minutes)
 */
export async function getPresignedDownloadUrl(
  key: string,
  expiresIn = 900
): Promise<string> {
  if (key.includes("..") || key.includes("\\") || key.startsWith("/")) {
    throw new Error("Invalid storage key: path traversal sequences are disallowed.");
  }

  if (!hasS3Credentials()) {
    return `/api/files?key=${encodeURIComponent(key)}`;
  }

  // Never hand browsers a raw S3 presigned URL for PQC-encrypted objects —
  // route them through Fastify's authenticated decrypting stream (/api/files).
  if (
    process.env.PQC_OBJECT_ENCRYPTION_ENABLED === "true" &&
    !isDirectPresignAvatarKey(key)
  ) {
    return `/api/files?key=${encodeURIComponent(key)}`;
  }

  const command = new GetObjectCommand({
    Bucket: getBucketName(),
    Key: key,
  });

  return await getSignedUrl(getS3Client(), command, { expiresIn });
}
export async function getSignedDownloadUrl(
  key: string,
  bucket?: string,
  expiresIn = 900,
  userSchoolId?: string
): Promise<string | null> {
  if (!key) return null;

  assertSafeStorageKey(key);

  if (userSchoolId) {
    if (key.startsWith("schools/")) {
      const parts = key.split("/");
      const keySchoolId = parts[1];
      if (keySchoolId && keySchoolId !== userSchoolId) {
        throw new Error(`Access Denied: Cannot access documents from school ${keySchoolId}`);
      }
    } else if (!validateSchoolScopedKey(key, userSchoolId)) {
      throw new Error(`Access Denied: Cannot access documents from school outside tenant scope`);
    }
  }

  if (!hasS3Credentials()) {
    return `/api/files?key=${encodeURIComponent(key)}`;
  }

  // Never hand browsers a raw S3 presigned URL for PQC-encrypted objects —
  // route them through Fastify's authenticated decrypting stream (/api/files).
  if (
    process.env.PQC_OBJECT_ENCRYPTION_ENABLED === "true" &&
    !isDirectPresignAvatarKey(key)
  ) {
    return `/api/files?key=${encodeURIComponent(key)}`;
  }

  const command = new GetObjectCommand({
    Bucket: bucket || getBucketName(),
    Key: key,
  });

  return await getSignedUrl(getS3Client(), command, { expiresIn });
}

export const MULTIPART_CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB

export async function startMultipartUpload(
  key: string,
  contentType = "application/zip",
): Promise<{ uploadId: string; isLocal: boolean }> {
  assertSafeStorageKey(key);
  if (!hasS3Credentials()) {
    const localPath = resolveLocalStoragePath(key);
    await fs.mkdir(path.dirname(localPath), { recursive: true });
    await fs.writeFile(localPath, Buffer.alloc(0));
    return { uploadId: `local-${Date.now()}`, isLocal: true };
  }

  const client = getS3Client();
  const bucket = getBucketName();
  const sendCreate = () =>
    client.send(
      new CreateMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        ContentType: contentType,
      }),
    );

  let res;
  try {
    res = await sendCreate();
  } catch (err: any) {
    const errCode = err?.Code || err?.name || "";
    const status = err?.$metadata?.httpStatusCode;
    const isNoBucket = errCode === "NoSuchBucket" || status === 404;
    const cfg = getRuntimeS3Config();
    if (isNoBucket && process.env.NODE_ENV !== "production" && cfg.endpoint) {
      await client
        .send(new CreateBucketCommand({ Bucket: bucket }))
        .catch(() => {});
      res = await sendCreate();
    } else {
      throw err;
    }
  }
  if (!res.UploadId) {
    throw new Error("S3 CreateMultipartUpload returned no UploadId");
  }
  return { uploadId: res.UploadId, isLocal: false };
}

export async function uploadMultipartPart(
  key: string,
  uploadId: string,
  partNumber: number,
  body: Buffer,
): Promise<{ PartNumber: number; ETag: string }> {
  assertSafeStorageKey(key);
  if (uploadId.startsWith("local-") || !hasS3Credentials()) {
    if (
      process.env.NODE_ENV === "production" &&
      process.env.ALLOW_LOCAL_STORAGE_FALLBACK !== "true"
    ) {
      throw new Error(
        "FATAL: S3 storage credentials are required for multipart upload in production.",
      );
    }
    const localPath = resolveLocalStoragePath(key);
    await fs.appendFile(localPath, body);
    return { PartNumber: partNumber, ETag: `"local-part-${partNumber}"` };
  }

  const res = await getS3Client().send(
    new UploadPartCommand({
      Bucket: getBucketName(),
      Key: key,
      UploadId: uploadId,
      PartNumber: partNumber,
      Body: body,
    }),
  );
  return {
    PartNumber: partNumber,
    ETag: res.ETag || `"part-${partNumber}"`,
  };
}

export async function finishMultipartUpload(
  key: string,
  uploadId: string,
  parts: Array<{ PartNumber: number; ETag: string }>,
): Promise<void> {
  assertSafeStorageKey(key);
  if (uploadId.startsWith("local-") || !hasS3Credentials()) {
    if (
      process.env.NODE_ENV === "production" &&
      process.env.ALLOW_LOCAL_STORAGE_FALLBACK !== "true"
    ) {
      throw new Error(
        "FATAL: S3 storage credentials are required to complete multipart upload in production.",
      );
    }
    return;
  }

  await getS3Client().send(
    new CompleteMultipartUploadCommand({
      Bucket: getBucketName(),
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: parts },
    }),
  );
}

export async function abortMultipartUploadSafe(
  key: string,
  uploadId: string,
): Promise<void> {
  assertSafeStorageKey(key);
  try {
    if (uploadId.startsWith("local-") || !hasS3Credentials()) {
      if (
        process.env.NODE_ENV === "production" &&
        process.env.ALLOW_LOCAL_STORAGE_FALLBACK !== "true"
      ) {
        throw new Error(
          "FATAL: S3 storage credentials are required to abort multipart upload in production.",
        );
      }
      const localPath = resolveLocalStoragePath(key);
      await fs.rm(localPath, { force: true });
      return;
    }
    await getS3Client().send(
      new AbortMultipartUploadCommand({
        Bucket: getBucketName(),
        Key: key,
        UploadId: uploadId,
      }),
    );
  } catch (err) {
    logger.warn({ err, key, uploadId }, "[Storage] Failed aborting multipart upload");
  }
}

export async function deleteStorageObject(key: string): Promise<void> {
  assertSafeStorageKey(key);
  if (!hasS3Credentials()) {
    if (
      process.env.NODE_ENV === "production" &&
      process.env.ALLOW_LOCAL_STORAGE_FALLBACK !== "true"
    ) {
      throw new Error(
        "FATAL: S3 storage credentials are required to delete objects in production.",
      );
    }
    const localPath = resolveLocalStoragePath(key);
    await fs.rm(localPath, { force: true });
    return;
  }
  await getS3Client().send(
    new DeleteObjectCommand({
      Bucket: getBucketName(),
      Key: key,
    }),
  );
}

export async function storageObjectExists(
  key: string,
  schoolId?: string,
  bucket?: string,
): Promise<boolean> {
  assertSafeStorageKey(key);
  if (schoolId && !validateSchoolScopedKey(key, schoolId)) {
    throw new Error("Access Denied: Cannot access storage key outside tenant scope.");
  }
  if (!hasS3Credentials()) {
    if (
      process.env.NODE_ENV === "production" &&
      process.env.ALLOW_LOCAL_STORAGE_FALLBACK !== "true"
    ) {
      throw new Error(
        "FATAL: S3 storage credentials are required to check object existence in production.",
      );
    }
    const localPath = resolveLocalStoragePath(key);
    try {
      await fs.access(localPath);
      return true;
    } catch {
      return false;
    }
  }
  try {
    await getS3Client().send(
      new HeadObjectCommand({
        Bucket: bucket || getBucketName(),
        Key: key,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export async function getStorageObjectStream(
  key: string,
  schoolId?: string,
  bucket?: string,
): Promise<{ stream: ReadableStream<Uint8Array>; contentLength?: number }> {
  assertSafeStorageKey(key);
  if (schoolId && !validateSchoolScopedKey(key, schoolId)) {
    throw new Error("Access Denied: Cannot access storage key outside tenant scope.");
  }

  if (!hasS3Credentials()) {
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_LOCAL_STORAGE_FALLBACK !== "true") {
      throw new Error("Storage service is not configured in production.");
    }
    const localPath = resolveLocalStoragePath(key);
    const stat = await fs.stat(localPath);
    const nodeStream = fsSync.createReadStream(localPath);
    return {
      stream: Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>,
      contentLength: stat.size,
    };
  }

  const res = await getS3Client().send(
    new GetObjectCommand({
      Bucket: bucket || getBucketName(),
      Key: key,
    }),
  );
  if (!res.Body) {
    throw new Error(`Storage object "${key}" returned empty body.`);
  }

  const webStream =
    typeof (res.Body as any).transformToWebStream === "function"
      ? ((res.Body as any).transformToWebStream() as ReadableStream<Uint8Array>)
      : (Readable.toWeb(res.Body as Readable) as ReadableStream<Uint8Array>);

  return {
    stream: webStream,
    ...(typeof res.ContentLength === "number" ? { contentLength: res.ContentLength } : {}),
  };
}
