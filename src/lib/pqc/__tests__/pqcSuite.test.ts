import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import {
  generateMlKem768Keypair,
  wrapDekHybridMlKem768,
  unwrapDekHybridMlKem768,
  generateMlDsa65Keypair,
  signDocumentHybrid,
  verifyDocumentHybrid,
  getPublicPqcManifest,
} from "../pqcSuite";
import { encryptObjectPqc, decryptObjectPqc } from "../pqcObjectCipher";
import { sealQueuePayload, openQueuePayload } from "../pqcQueueEnvelope";
import {
  buildAuditHashChain,
  verifyAuditHashChain,
  signAuditCheckpoint,
  verifyAuditCheckpoint,
} from "../auditIntegrity";
import { generateRandomTempPassword } from "../../tempPassword";
import { computeTcVerificationHash, verifyTcVerificationHash } from "../../studentExitService";
import { sanitizeWebPushPayload } from "../../webPushDispatcher";
import { buildSignedAuditExport } from "../../auditLogger";

describe("PQC Suite (FIPS 203 ML-KEM-768 + FIPS 204 ML-DSA-65)", () => {
  it("wraps and unwraps a 256-bit DEK with Hybrid X25519 + ML-KEM-768 and rejects AAD tampering", () => {
    const recipient = generateMlKem768Keypair("kem-test-1");
    const dek = crypto.randomBytes(32);

    const wrapped = wrapDekHybridMlKem768(dek, recipient, "tenant-a");
    const unwrapped = unwrapDekHybridMlKem768(wrapped, recipient, "tenant-a");
    expect(unwrapped.equals(dek)).toBe(true);

    expect(() => unwrapDekHybridMlKem768(wrapped, recipient, "tenant-b")).toThrow();
  });

  it("signs and verifies documents with Hybrid Ed25519 + ML-DSA-65 and rejects tampering", () => {
    const signer = generateMlDsa65Keypair("sig-test-1");
    const payload = JSON.stringify({ tcNumber: "TC-2026-001", schoolId: "school-a" });

    const bundle = signDocumentHybrid(payload, signer, "tc-proof");
    expect(verifyDocumentHybrid(payload, bundle, signer)).toBe(true);
    expect(verifyDocumentHybrid(payload + "!", bundle, signer)).toBe(false);
  });

  it("public manifest never leaks private key material and returns configured: false when unset", () => {
    const manifest = getPublicPqcManifest();
    const json = JSON.stringify(manifest);
    expect(json).not.toContain("Private");
    expect(json).not.toContain("Secret");
    expect(manifest.configured).toBe(false);
    expect(manifest.signingPublicKeys).toBeNull();
    expect(manifest.cbomSpecVersion).toBe("1.6");
    expect(manifest.suite.kem).toBe("X25519+ML-KEM-768");
    expect(manifest.suite.signature).toBe("Ed25519+ML-DSA-65");
  });

  it("encrypts/decrypts S3 objects with hybrid DEK metadata and passes legacy bytes through", () => {
    const recipient = generateMlKem768Keypair("s3-test-1");
    const data = Buffer.from("DPDP sensitive PDF bytes", "utf8");
    const enc = encryptObjectPqc(data, recipient, "school-a/docs/pan.pdf");
    expect(enc.ciphertext.equals(data)).toBe(false);

    const dec = decryptObjectPqc(enc.ciphertext, enc.metadata, recipient, "school-a/docs/pan.pdf");
    expect(dec.equals(data)).toBe(true);

    const legacy = decryptObjectPqc(data, undefined, recipient, "school-a/docs/old.pdf");
    expect(legacy.equals(data)).toBe(true);
  });

  it("seals and opens BullMQ payloads bound to queue+tenant+job AAD", () => {
    const ctx = { queueName: "payroll", schoolId: "school-a", jobId: "job-1" };
    const sealed = sealQueuePayload({ staffId: "s-1", amount: 50000 }, ctx);
    expect(openQueuePayload(sealed, ctx)).toEqual({ staffId: "s-1", amount: 50000 });
    expect(() =>
      openQueuePayload(sealed, { queueName: "payroll", schoolId: "school-b", jobId: "job-1" }),
    ).toThrow();
  });

  it("builds, verifies, and hybrid-signs SHA-512 audit chains", () => {
    const signer = generateMlDsa65Keypair("audit-test-1");
    const chain = buildAuditHashChain([
      { payload: { action: "LOGIN" }, timestamp: "2026-12-25T00:00:00.000Z" },
      { payload: { action: "EXPORT" }, timestamp: "2026-12-25T00:01:00.000Z" },
    ]);
    expect(verifyAuditHashChain(chain)).toBe(true);

    const checkpoint = signAuditCheckpoint(chain, signer);
    expect(verifyAuditCheckpoint(chain, checkpoint, signer)).toBe(true);

    const tampered = chain.map((e, i) =>
      i === 0 ? { ...e, payload: { action: "TAMPERED" } } : e,
    );
    expect(verifyAuditCheckpoint(tampered, checkpoint, signer)).toBe(false);
  });

  it("generates CSPRNG temp passwords with required classes and verifies full+legacy TC hashes", () => {
    const pw = generateRandomTempPassword();
    expect(pw.length).toBeGreaterThanOrEqual(8);
    expect(/[A-Z]/.test(pw)).toBe(true);
    expect(/[a-z]/.test(pw)).toBe(true);
    expect(/[0-9]/.test(pw)).toBe(true);

    const fullHash = computeTcVerificationHash("s1", "TC-1", "stu-1");
    expect(fullHash).toHaveLength(64);
    expect(verifyTcVerificationHash("s1", "TC-1", "stu-1", fullHash)).toBe(true);
    expect(verifyTcVerificationHash("s1", "TC-1", "stu-1", fullHash.slice(0, 32))).toBe(true);
    expect(verifyTcVerificationHash("s1", "TC-1", "stu-1", "0".repeat(64))).toBe(false);
  });

  it("redacts emails, phones, Aadhaar, and PAN from Web Push payloads", () => {
    const safe = sanitizeWebPushPayload({
      title: "Alert for parent@example.com",
      body: "Call 9876543210, Aadhaar 1234 5678 9012, PAN ABCDE1234F",
      data: { note: "sms +919876543210" },
    });
    expect(safe.title).toContain("[redacted-email]");
    expect(safe.body).toContain("[redacted-phone]");
    expect(safe.body).toContain("[redacted-id]");
    expect(safe.body).toContain("[redacted-pan]");
    expect(String(safe.data?.note)).toContain("[redacted-phone]");
  });

  it("produces valid SHA-512 hash-chained audit exports via auditLogger", () => {
    const exported = buildSignedAuditExport([
      { payload: { event: "CONSENT_GRANTED" }, timestamp: "2026-12-25T00:00:00.000Z" },
      { payload: { event: "EXPORT_REQUESTED" }, timestamp: "2026-12-25T00:02:00.000Z" },
    ]);
    expect(exported.chain).toHaveLength(2);
    expect(verifyAuditHashChain(exported.chain)).toBe(true);
    expect(exported.checkpoint).toBeNull(); // unconfigured env leaves checkpoint null
  });

  it("routes PQC-encrypted document keys through /api/files decrypt path (never raw S3 presign)", async () => {
    const prevFlag = process.env.PQC_OBJECT_ENCRYPTION_ENABLED;
    const prevKey = process.env.AWS_ACCESS_KEY_ID;
    const prevSec = process.env.AWS_SECRET_ACCESS_KEY;
    process.env.PQC_OBJECT_ENCRYPTION_ENABLED = "true";
    process.env.AWS_ACCESS_KEY_ID = "test-access-key";
    process.env.AWS_SECRET_ACCESS_KEY = "test-secret-key";
    try {
      const { getPresignedDownloadUrl } = await import("../../storage");
      const docUrl = await getPresignedDownloadUrl("school-a/staff/st-1/docs/pan.pdf");
      expect(docUrl).toBe("/api/files?key=school-a%2Fstaff%2Fst-1%2Fdocs%2Fpan.pdf");
    } finally {
      if (prevFlag === undefined) delete process.env.PQC_OBJECT_ENCRYPTION_ENABLED;
      else process.env.PQC_OBJECT_ENCRYPTION_ENABLED = prevFlag;
      if (prevKey === undefined) delete process.env.AWS_ACCESS_KEY_ID;
      else process.env.AWS_ACCESS_KEY_ID = prevKey;
      if (prevSec === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
      else process.env.AWS_SECRET_ACCESS_KEY = prevSec;
    }
  });
});
