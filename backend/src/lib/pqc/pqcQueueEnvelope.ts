import crypto from "node:crypto";
import { deriveTenantKey, ENCRYPTION_KEY_ID } from "../encryption";

export interface QueueEnvelopeContext {
  queueName: string;
  schoolId: string;
  jobId: string;
}

export interface EncryptedQueueEnvelope {
  __pqcEnvelope: "v3";
  alg: "aes256gcm";
  keyId: string;
  iv: string;
  tag: string;
  ct: string;
}

function buildAad(ctx: QueueEnvelopeContext): Buffer {
  return Buffer.from(`queue:${ctx.queueName}:${ctx.schoolId}:${ctx.jobId}`, "utf-8");
}

/**
 * Encrypts sensitive BullMQ job payloads or Redis PII cache values using
 * per-tenant HKDF-SHA3-256 derived AES-256-GCM with AAD bound to queue+tenant+job.
 */
export function sealQueuePayload<T>(payload: T, ctx: QueueEnvelopeContext): EncryptedQueueEnvelope {
  const key = deriveTenantKey(ctx.schoolId, `queue:${ctx.queueName}`);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(buildAad(ctx));
  const raw = Buffer.from(JSON.stringify(payload), "utf8");
  const ct = Buffer.concat([cipher.update(raw), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    __pqcEnvelope: "v3",
    alg: "aes256gcm",
    keyId: ENCRYPTION_KEY_ID,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: ct.toString("base64"),
  };
}

/**
 * Decrypts AAD-bound BullMQ/Redis envelopes. Throws if AAD (queue/tenant/job) mismatches.
 * Transparently passes through legacy unencrypted objects during rolling upgrades.
 */
export function openQueuePayload<T>(value: T | EncryptedQueueEnvelope, ctx: QueueEnvelopeContext): T {
  if (!value || typeof value !== "object" || (value as any).__pqcEnvelope !== "v3") {
    return value as T;
  }
  const env = value as EncryptedQueueEnvelope;
  const key = deriveTenantKey(ctx.schoolId, `queue:${ctx.queueName}`);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(env.iv, "base64"));
  decipher.setAAD(buildAad(ctx));
  decipher.setAuthTag(Buffer.from(env.tag, "base64"));
  const raw = Buffer.concat([decipher.update(Buffer.from(env.ct, "base64")), decipher.final()]);
  return JSON.parse(raw.toString("utf8")) as T;
}
