import crypto from "node:crypto";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

export const PQC_KEM_SUITE = "X25519+ML-KEM-768" as const;
export const PQC_SIG_SUITE = "Ed25519+ML-DSA-65" as const;
export const PQC_DIGEST_ALG = "SHA-512" as const;
export const PQC_CBOM_SPEC_VERSION = "1.6" as const;

export interface HybridKemKeypair {
  keyId: string;
  suite: typeof PQC_KEM_SUITE;
  x25519PublicKeyB64: string;
  x25519PrivateKeyPem: string;
  mlKem768PublicKeyB64: string;
  mlKem768SecretKeyB64: string;
}

export interface HybridWrappedDek {
  v: "pqc-kem-v1";
  suite: typeof PQC_KEM_SUITE;
  keyId: string;
  ephemeralX25519PublicKeyB64: string;
  mlKemCiphertextB64: string;
  ivB64: string;
  tagB64: string;
  wrappedDekB64: string;
}

export interface HybridSigningKeypair {
  keyId: string;
  suite: typeof PQC_SIG_SUITE;
  ed25519PublicKeyPem: string;
  ed25519PrivateKeyPem: string;
  mlDsa65PublicKeyB64: string;
  mlDsa65SecretKeyB64: string;
}

export interface HybridSignatureBundle {
  v: "pqc-sig-v1";
  suite: typeof PQC_SIG_SUITE;
  keyId: string;
  digestAlg: typeof PQC_DIGEST_ALG;
  digestHex: string;
  domain: string;
  ed25519SignatureB64: string;
  mlDsa65SignatureB64: string;
  signedAt: string;
}

export interface PqcPublicManifest {
  configured: boolean;
  suite: {
    kem: typeof PQC_KEM_SUITE;
    signature: typeof PQC_SIG_SUITE;
    digest: typeof PQC_DIGEST_ALG;
    sessionJwt: "HS512";
    rowEncryption: "AES-256-GCM";
    tenantKdf: "HKDF-SHA3-256";
  };
  cbomSpecVersion: typeof PQC_CBOM_SPEC_VERSION;
  activeKeyId: string | null;
  signingPublicKeys: {
    ed25519PublicKeyPem: string;
    mlDsa65PublicKeyB64: string;
  } | null;
  mode: "hybrid-configured" | "unconfigured";
}

function sha512DomainDigest(payload: Buffer | Uint8Array | string, domain: string): Buffer {
  const h = crypto.createHash("sha512");
  h.update(`schoolmitra-pqc-v1:${domain}:`);
  h.update(payload);
  return h.digest();
}

function combineHybridSharedSecrets(x25519Secret: Buffer, mlKemSecret: Uint8Array, context: string): Buffer {
  const ikm = Buffer.concat([x25519Secret, Buffer.from(mlKemSecret)]);
  const salt = Buffer.from("schoolmitra-hybrid-kem-v1", "utf-8");
  const info = Buffer.from(`dek-wrap:${context}`, "utf-8");
  return Buffer.from(crypto.hkdfSync("sha3-256", ikm, salt, info, 32));
}

// ─── FIPS 203 Hybrid KEM: X25519 + ML-KEM-768 ───────────────────────────────

export function generateMlKem768Keypair(keyId = "kem-1"): HybridKemKeypair {
  const x25519 = crypto.generateKeyPairSync("x25519");
  const x25519PublicKeyDer = x25519.publicKey.export({ type: "spki", format: "der" });
  const x25519PrivateKeyPem = x25519.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

  const mlKem = ml_kem768.keygen();
  return {
    keyId,
    suite: PQC_KEM_SUITE,
    x25519PublicKeyB64: Buffer.from(x25519PublicKeyDer).toString("base64"),
    x25519PrivateKeyPem,
    mlKem768PublicKeyB64: Buffer.from(mlKem.publicKey).toString("base64"),
    mlKem768SecretKeyB64: Buffer.from(mlKem.secretKey).toString("base64"),
  };
}

export function wrapDekHybridMlKem768(
  dek: Buffer,
  recipient: Pick<HybridKemKeypair, "keyId" | "x25519PublicKeyB64" | "mlKem768PublicKeyB64">,
  aadContext = "default",
): HybridWrappedDek {
  if (dek.length !== 32) {
    throw new Error("DEK must be exactly 32 bytes (256 bits).");
  }

  const eph = crypto.generateKeyPairSync("x25519");
  const recipientX25519 = crypto.createPublicKey({
    key: Buffer.from(recipient.x25519PublicKeyB64, "base64"),
    format: "der",
    type: "spki",
  });
  const x25519Shared = crypto.diffieHellman({
    privateKey: eph.privateKey,
    publicKey: recipientX25519,
  });

  const mlKemPub = new Uint8Array(Buffer.from(recipient.mlKem768PublicKeyB64, "base64"));
  const { cipherText, sharedSecret: mlKemShared } = ml_kem768.encapsulate(mlKemPub);

  const kek = combineHybridSharedSecrets(x25519Shared, mlKemShared, `${recipient.keyId}:${aadContext}`);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", kek, iv);
  cipher.setAAD(Buffer.from(`pqc-kem-v1:${recipient.keyId}:${aadContext}`, "utf-8"));
  const wrapped = Buffer.concat([cipher.update(dek), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    v: "pqc-kem-v1",
    suite: PQC_KEM_SUITE,
    keyId: recipient.keyId,
    ephemeralX25519PublicKeyB64: Buffer.from(
      eph.publicKey.export({ type: "spki", format: "der" }),
    ).toString("base64"),
    mlKemCiphertextB64: Buffer.from(cipherText).toString("base64"),
    ivB64: iv.toString("base64"),
    tagB64: tag.toString("base64"),
    wrappedDekB64: wrapped.toString("base64"),
  };
}

export function unwrapDekHybridMlKem768(
  envelope: HybridWrappedDek,
  recipient: Pick<HybridKemKeypair, "keyId" | "x25519PrivateKeyPem" | "mlKem768SecretKeyB64">,
  aadContext = "default",
): Buffer {
  if (envelope.v !== "pqc-kem-v1" || envelope.suite !== PQC_KEM_SUITE) {
    throw new Error("Unsupported PQC KEM envelope suite.");
  }

  const ephPub = crypto.createPublicKey({
    key: Buffer.from(envelope.ephemeralX25519PublicKeyB64, "base64"),
    format: "der",
    type: "spki",
  });
  const privKey = crypto.createPrivateKey(recipient.x25519PrivateKeyPem);
  const x25519Shared = crypto.diffieHellman({ privateKey: privKey, publicKey: ephPub });

  const mlKemSec = new Uint8Array(Buffer.from(recipient.mlKem768SecretKeyB64, "base64"));
  const mlKemCt = new Uint8Array(Buffer.from(envelope.mlKemCiphertextB64, "base64"));
  const mlKemShared = ml_kem768.decapsulate(mlKemCt, mlKemSec);

  const kek = combineHybridSharedSecrets(x25519Shared, mlKemShared, `${envelope.keyId}:${aadContext}`);
  const decipher = crypto.createDecipheriv("aes-256-gcm", kek, Buffer.from(envelope.ivB64, "base64"));
  decipher.setAAD(Buffer.from(`pqc-kem-v1:${envelope.keyId}:${aadContext}`, "utf-8"));
  decipher.setAuthTag(Buffer.from(envelope.tagB64, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.wrappedDekB64, "base64")),
    decipher.final(),
  ]);
}

// ─── FIPS 204 Hybrid Signatures: Ed25519 + ML-DSA-65 ─────────────────────────

export function generateMlDsa65Keypair(keyId = "sig-1"): HybridSigningKeypair {
  const ed = crypto.generateKeyPairSync("ed25519");
  const mlDsa = ml_dsa65.keygen();
  return {
    keyId,
    suite: PQC_SIG_SUITE,
    ed25519PublicKeyPem: ed.publicKey.export({ type: "spki", format: "pem" }).toString(),
    ed25519PrivateKeyPem: ed.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    mlDsa65PublicKeyB64: Buffer.from(mlDsa.publicKey).toString("base64"),
    mlDsa65SecretKeyB64: Buffer.from(mlDsa.secretKey).toString("base64"),
  };
}

export function signDocumentHybrid(
  payload: Buffer | Uint8Array | string,
  signer: Pick<HybridSigningKeypair, "keyId" | "ed25519PrivateKeyPem" | "mlDsa65SecretKeyB64">,
  domain = "official-document",
): HybridSignatureBundle {
  const digest = sha512DomainDigest(payload, domain);
  const edSig = crypto.sign(null, digest, crypto.createPrivateKey(signer.ed25519PrivateKeyPem));
  const mlDsaSec = new Uint8Array(Buffer.from(signer.mlDsa65SecretKeyB64, "base64"));
  const mlDsaSig = ml_dsa65.sign(new Uint8Array(digest), mlDsaSec);

  return {
    v: "pqc-sig-v1",
    suite: PQC_SIG_SUITE,
    keyId: signer.keyId,
    digestAlg: PQC_DIGEST_ALG,
    digestHex: digest.toString("hex"),
    domain,
    ed25519SignatureB64: Buffer.from(edSig).toString("base64"),
    mlDsa65SignatureB64: Buffer.from(mlDsaSig).toString("base64"),
    signedAt: new Date().toISOString(),
  };
}

export function verifyDocumentHybrid(
  payload: Buffer | Uint8Array | string,
  bundle: HybridSignatureBundle,
  publicKeys: Pick<HybridSigningKeypair, "ed25519PublicKeyPem" | "mlDsa65PublicKeyB64">,
): boolean {
  try {
    if (bundle.v !== "pqc-sig-v1" || bundle.suite !== PQC_SIG_SUITE) return false;
    const digest = sha512DomainDigest(payload, bundle.domain);
    const expectedHex = digest.toString("hex");
    if (
      expectedHex.length !== bundle.digestHex.length ||
      !crypto.timingSafeEqual(Buffer.from(expectedHex, "hex"), Buffer.from(bundle.digestHex, "hex"))
    ) {
      return false;
    }

    const edOk = crypto.verify(
      null,
      digest,
      crypto.createPublicKey(publicKeys.ed25519PublicKeyPem),
      Buffer.from(bundle.ed25519SignatureB64, "base64"),
    );
    if (!edOk) return false;

    const mlDsaPub = new Uint8Array(Buffer.from(publicKeys.mlDsa65PublicKeyB64, "base64"));
    const mlDsaSig = new Uint8Array(Buffer.from(bundle.mlDsa65SignatureB64, "base64"));
    return ml_dsa65.verify(mlDsaSig, new Uint8Array(digest), mlDsaPub);
  } catch {
    return false;
  }
}

// ─── Active Runtime Signing Manifest (Public Only — Never Leaks Secrets) ─────

export function getActivePqcSigningKeypair(): {
  keypair: HybridSigningKeypair | null;
  mode: "hybrid-configured" | "unconfigured";
} {
  if (
    process.env.PQC_ED25519_PUBLIC_KEY_PEM &&
    process.env.PQC_ED25519_PRIVATE_KEY_PEM &&
    process.env.PQC_MLDSA65_PUBLIC_KEY_B64 &&
    process.env.PQC_MLDSA65_SECRET_KEY_B64
  ) {
    return {
      mode: "hybrid-configured",
      keypair: {
        keyId: process.env.PQC_SIGNING_KEY_ID || "sig-prod-1",
        suite: PQC_SIG_SUITE,
        ed25519PublicKeyPem: process.env.PQC_ED25519_PUBLIC_KEY_PEM,
        ed25519PrivateKeyPem: process.env.PQC_ED25519_PRIVATE_KEY_PEM,
        mlDsa65PublicKeyB64: process.env.PQC_MLDSA65_PUBLIC_KEY_B64,
        mlDsa65SecretKeyB64: process.env.PQC_MLDSA65_SECRET_KEY_B64,
      },
    };
  }
  if (
    process.env.NODE_ENV === "production" &&
    process.env.PQC_ENFORCE_SIGNING === "true"
  ) {
    throw new Error(
      "CRITICAL: PQC_ENFORCE_SIGNING=true in production but PQC signing keys are missing.",
    );
  }
  return { mode: "unconfigured", keypair: null };
}

export function getPublicPqcManifest(): PqcPublicManifest {
  const { keypair, mode } = getActivePqcSigningKeypair();
  return {
    configured: Boolean(keypair),
    suite: {
      kem: PQC_KEM_SUITE,
      signature: PQC_SIG_SUITE,
      digest: PQC_DIGEST_ALG,
      sessionJwt: "HS512",
      rowEncryption: "AES-256-GCM",
      tenantKdf: "HKDF-SHA3-256",
    },
    cbomSpecVersion: PQC_CBOM_SPEC_VERSION,
    activeKeyId: keypair ? keypair.keyId : null,
    signingPublicKeys: keypair
      ? {
          ed25519PublicKeyPem: keypair.ed25519PublicKeyPem,
          mlDsa65PublicKeyB64: keypair.mlDsa65PublicKeyB64,
        }
      : null,
    mode,
  };
}
