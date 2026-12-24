import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, "docs", "security");
const OUT_FILE = path.join(OUT_DIR, "cbom.cdx.json");

const cbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.6",
  serialNumber: `urn:uuid:${crypto.randomUUID()}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    component: {
      type: "application",
      name: "schoolmitra-educore",
      version: "11.67.4",
      description: "SchoolMitra Edu_core — Decoupled Data, Backend & Frontend ERP",
    },
  },
  components: [
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:ml-kem-768",
      name: "ML-KEM-768 (FIPS 203)",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "kem",
          parameterSetIdentifier: "768",
          nistQuantumSecurityLevel: 3,
          executionEnvironment: "software-plain-ram",
        },
        oid: "2.16.840.1.101.3.4.4.2",
      },
      evidence: {
        occurrences: [
          { location: "backend/src/lib/pqc/pqcSuite.ts" },
          { location: "backend/src/lib/pqc/pqcObjectCipher.ts" },
          { location: "backend/src/lib/storage.ts" },
        ],
      },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:ml-dsa-65",
      name: "ML-DSA-65 (FIPS 204)",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "signature",
          parameterSetIdentifier: "65",
          nistQuantumSecurityLevel: 3,
          executionEnvironment: "software-plain-ram",
        },
        oid: "2.16.840.1.101.3.4.3.18",
      },
      evidence: {
        occurrences: [
          { location: "backend/src/lib/pqc/pqcSuite.ts" },
          { location: "backend/src/lib/pqc/auditIntegrity.ts" },
          { location: "backend/src/lib/auditLogger.ts" },
          { location: "backend/src/server/routes/checkpoint7Routes.ts" },
          { location: "backend/src/server/http.ts" },
        ],
      },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:x25519",
      name: "X25519 (Hybrid KEM Component)",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "key-agree",
          curve: "Curve25519",
          nistQuantumSecurityLevel: 0,
        },
        oid: "1.3.101.110",
      },
      evidence: { occurrences: [{ location: "backend/src/lib/pqc/pqcSuite.ts" }] },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:ed25519",
      name: "Ed25519 (Hybrid Signature Component)",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "signature",
          curve: "Edwards25519",
          nistQuantumSecurityLevel: 0,
        },
        oid: "1.3.101.112",
      },
      evidence: { occurrences: [{ location: "backend/src/lib/pqc/pqcSuite.ts" }] },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:aes-256-gcm",
      name: "AES-256-GCM",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "ae",
          mode: "gcm",
          parameterSetIdentifier: "256",
          nistQuantumSecurityLevel: 1,
        },
        oid: "2.16.840.1.101.3.4.1.46",
      },
      evidence: {
        occurrences: [
          { location: "database/src/crypto/gcmEncryption.ts" },
          { location: "backend/src/lib/encryption.ts" },
          { location: "backend/src/lib/pqc/pqcObjectCipher.ts" },
          { location: "backend/src/lib/pqc/pqcQueueEnvelope.ts" },
          { location: "backend/src/workers/importExportWorker.ts" },
        ],
      },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:aes-256-cbc-legacy",
      name: "AES-256-CBC (Legacy Read-Only Fallback)",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "block-cipher",
          mode: "cbc",
          parameterSetIdentifier: "256",
          nistQuantumSecurityLevel: 1,
        },
        oid: "2.16.840.1.101.3.4.1.42",
      },
      evidence: {
        occurrences: [
          { location: "database/src/crypto/gcmEncryption.ts" },
          { location: "backend/src/lib/encryption.ts" },
        ],
      },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:hkdf-sha3-256",
      name: "HKDF-SHA3-256 (Per-Tenant KDF & Hybrid KEM Combiner)",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "kdf",
          nistQuantumSecurityLevel: 1,
        },
        oid: "2.16.840.1.101.3.4.2.8",
      },
      evidence: {
        occurrences: [
          { location: "database/src/crypto/gcmEncryption.ts" },
          { location: "backend/src/lib/encryption.ts" },
          { location: "backend/src/lib/pqc/pqcSuite.ts" },
        ],
      },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:hmac-sha512",
      name: "HMAC-SHA512 (HS512 Session JWT & Audit)",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "mac",
          nistQuantumSecurityLevel: 3,
        },
        oid: "1.2.840.113549.2.11",
      },
      evidence: {
        occurrences: [
          { location: "backend/src/lib/auth/sessionToken.ts" },
          { location: "frontend/src/lib/authSessionEdge.ts" },
        ],
      },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:sha-512",
      name: "SHA-512 (Document Digests & Audit Chain)",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "hash",
          nistQuantumSecurityLevel: 3,
        },
        oid: "2.16.840.1.101.3.4.2.3",
      },
      evidence: {
        occurrences: [
          { location: "backend/src/lib/pqc/pqcSuite.ts" },
          { location: "backend/src/lib/pqc/auditIntegrity.ts" },
          { location: "backend/src/lib/pqc/pqcObjectCipher.ts" },
        ],
      },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:hmac-sha256",
      name: "HMAC-SHA256 (Webhooks, RLS Capability, TC QR)",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "mac",
          nistQuantumSecurityLevel: 1,
        },
        oid: "1.2.840.113549.2.9",
      },
      evidence: {
        occurrences: [
          { location: "backend/src/lib/fees/razorpayHttpService.ts" },
          { location: "backend/src/server/routes/checkpoint7Routes.ts" },
          { location: "backend/src/lib/studentExitService.ts" },
          { location: "database/src/tenant.ts" },
        ],
      },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:bcrypt-12",
      name: "bcrypt (cost 12)",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "pbe",
          nistQuantumSecurityLevel: 1,
        },
      },
      evidence: {
        occurrences: [
          { location: "backend/src/lib/account/accountService.ts" },
          { location: "backend/src/lib/importExportProcessor.ts" },
          { location: "backend/src/lib/transport/transportService.ts" },
        ],
      },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "alg:webpush-p256-exception",
      name: "ECDH/ECDSA P-256 (Web Push RFC 8291/8292 External Exception)",
      description:
        "Browser-mandated classical standard. Zero-PII opaque notification IDs enforced to eliminate HNDL exposure.",
      cryptoProperties: {
        assetType: "algorithm",
        algorithmProperties: {
          primitive: "key-agree",
          curve: "secp256r1",
          nistQuantumSecurityLevel: 0,
        },
        oid: "1.2.840.10045.3.1.7",
      },
      evidence: {
        occurrences: [{ location: "backend/src/lib/webPushDispatcher.ts" }],
      },
    },
    {
      type: "cryptographic-asset",
      "bom-ref": "proto:tls-1.3",
      name: "TLS 1.3 (X25519MLKEM768 Target)",
      cryptoProperties: {
        assetType: "protocol",
        protocolProperties: {
          type: "tls",
          version: "1.3",
        },
      },
      evidence: {
        occurrences: [
          { location: "backend/Dockerfile" },
          { location: "frontend/Dockerfile" },
          { location: "database/Dockerfile" },
        ],
      },
    },
  ],
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_FILE, JSON.stringify(cbom, null, 2) + "\n", "utf8");
console.log(`✅ CycloneDX 1.6 CBOM generated: ${path.relative(ROOT, OUT_FILE)} (${cbom.components.length} assets)`);
