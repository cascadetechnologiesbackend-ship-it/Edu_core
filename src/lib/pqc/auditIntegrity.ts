import crypto from "node:crypto";
import {
  signDocumentHybrid,
  verifyDocumentHybrid,
  type HybridSignatureBundle,
  type HybridSigningKeypair,
} from "./pqcSuite";

export interface AuditChainEntry {
  index: number;
  prevHash: string;
  payload: unknown;
  entryHash: string;
  timestamp: string;
}

export interface SignedAuditCheckpoint {
  v: "audit-checkpoint-v1";
  count: number;
  headHash: string;
  proof: HybridSignatureBundle;
}

export const GENESIS_HASH = "0".repeat(128);

export function computeAuditEntryHash(
  prevHash: string,
  index: number,
  timestamp: string,
  payload: unknown,
): string {
  const h = crypto.createHash("sha512");
  h.update(`${prevHash}|${index}|${timestamp}|${JSON.stringify(payload)}`);
  return h.digest("hex");
}

export function buildAuditHashChain(
  items: Array<{ payload: unknown; timestamp?: string }>,
): AuditChainEntry[] {
  const chain: AuditChainEntry[] = [];
  let prevHash = GENESIS_HASH;
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const timestamp = item.timestamp || new Date().toISOString();
    const entryHash = computeAuditEntryHash(prevHash, i, timestamp, item.payload);
    chain.push({ index: i, prevHash, payload: item.payload, entryHash, timestamp });
    prevHash = entryHash;
  }
  return chain;
}

export function verifyAuditHashChain(chain: AuditChainEntry[]): boolean {
  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < chain.length; i++) {
    const entry = chain[i]!;
    if (entry.index !== i || entry.prevHash !== expectedPrev) return false;
    const recomputed = computeAuditEntryHash(
      entry.prevHash,
      entry.index,
      entry.timestamp,
      entry.payload,
    );
    if (
      recomputed.length !== entry.entryHash.length ||
      !crypto.timingSafeEqual(Buffer.from(recomputed, "hex"), Buffer.from(entry.entryHash, "hex"))
    ) {
      return false;
    }
    expectedPrev = entry.entryHash;
  }
  return true;
}

export function signAuditCheckpoint(
  chain: AuditChainEntry[],
  signer: Pick<HybridSigningKeypair, "keyId" | "ed25519PrivateKeyPem" | "mlDsa65SecretKeyB64">,
): SignedAuditCheckpoint {
  const headHash = chain.length > 0 ? chain[chain.length - 1]!.entryHash : GENESIS_HASH;
  const manifest = `${chain.length}:${headHash}`;
  const proof = signDocumentHybrid(manifest, signer, "audit-checkpoint");
  return {
    v: "audit-checkpoint-v1",
    count: chain.length,
    headHash,
    proof,
  };
}

export function verifyAuditCheckpoint(
  chain: AuditChainEntry[],
  checkpoint: SignedAuditCheckpoint,
  publicKeys: Pick<HybridSigningKeypair, "ed25519PublicKeyPem" | "mlDsa65PublicKeyB64">,
): boolean {
  if (!verifyAuditHashChain(chain)) return false;
  const headHash = chain.length > 0 ? chain[chain.length - 1]!.entryHash : GENESIS_HASH;
  if (chain.length !== checkpoint.count || headHash !== checkpoint.headHash) return false;
  return verifyDocumentHybrid(`${checkpoint.count}:${checkpoint.headHash}`, checkpoint.proof, publicKeys);
}
