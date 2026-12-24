import crypto from "node:crypto";
import {
  wrapDekHybridMlKem768,
  unwrapDekHybridMlKem768,
  type HybridKemKeypair,
  type HybridWrappedDek,
} from "./pqcSuite";

export interface PqcEncryptedObjectResult {
  ciphertext: Buffer;
  metadata: Record<string, string>;
}

/**
 * Application-layer envelope encryption for S3/MinIO objects & export archives.
 * Encrypts bytes with a fresh 256-bit AES-256-GCM DEK and wraps the DEK once
 * using Hybrid X25519 + ML-KEM-768 (FIPS 203). Metadata is compact enough for
 * S3/MinIO object headers (`x-amz-meta-pqc-*`).
 */
export function encryptObjectPqc(
  plaintext: Buffer,
  recipient: Pick<HybridKemKeypair, "keyId" | "x25519PublicKeyB64" | "mlKem768PublicKeyB64">,
  objectKey: string,
): PqcEncryptedObjectResult {
  const dek = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const aad = Buffer.from(`s3-obj-pqc-v1:${objectKey}`, "utf-8");

  const cipher = crypto.createCipheriv("aes-256-gcm", dek, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  const wrapped = wrapDekHybridMlKem768(dek, recipient, objectKey);
  const digest = crypto.createHash("sha512").update(plaintext).digest("hex");

  return {
    ciphertext,
    metadata: {
      "pqc-version": "v1",
      "pqc-suite": wrapped.suite,
      "pqc-key-id": wrapped.keyId,
      "pqc-wrapped-dek": Buffer.from(JSON.stringify(wrapped), "utf8").toString("base64"),
      "pqc-iv": iv.toString("base64"),
      "pqc-tag": tag.toString("base64"),
      "pqc-sha512": digest,
    },
  };
}

/**
 * Transparently decrypts PQC-enveloped S3 objects; returns legacy bytes unchanged
 * when `pqc-version` metadata is absent.
 */
export function decryptObjectPqc(
  body: Buffer,
  metadata: Record<string, string | undefined> | undefined,
  recipient: Pick<HybridKemKeypair, "keyId" | "x25519PrivateKeyPem" | "mlKem768SecretKeyB64">,
  objectKey: string,
): Buffer {
  if (!metadata || metadata["pqc-version"] !== "v1") {
    return body; // Backward-compatible read for legacy objects
  }
  const wrappedB64 = metadata["pqc-wrapped-dek"];
  const ivB64 = metadata["pqc-iv"];
  const tagB64 = metadata["pqc-tag"];
  if (!wrappedB64 || !ivB64 || !tagB64) {
    throw new Error("Incomplete PQC object metadata.");
  }

  const wrapped = JSON.parse(
    Buffer.from(wrappedB64, "base64").toString("utf8"),
  ) as HybridWrappedDek;
  const dek = unwrapDekHybridMlKem768(wrapped, recipient, objectKey);

  const decipher = crypto.createDecipheriv("aes-256-gcm", dek, Buffer.from(ivB64, "base64"));
  decipher.setAAD(Buffer.from(`s3-obj-pqc-v1:${objectKey}`, "utf-8"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const plaintext = Buffer.concat([decipher.update(body), decipher.final()]);

  const expectedDigest = metadata["pqc-sha512"];
  if (expectedDigest) {
    const actualDigest = crypto.createHash("sha512").update(plaintext).digest("hex");
    if (
      actualDigest.length !== expectedDigest.length ||
      !crypto.timingSafeEqual(Buffer.from(actualDigest, "hex"), Buffer.from(expectedDigest, "hex"))
    ) {
      throw new Error("S3 object SHA-512 integrity check failed.");
    }
  }

  return plaintext;
}
