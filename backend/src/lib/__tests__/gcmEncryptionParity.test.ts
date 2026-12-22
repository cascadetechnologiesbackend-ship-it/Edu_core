import { describe, it, expect } from "vitest";
import {
  encryptData as dbEncrypt,
  decryptData as dbDecrypt,
  computeSearchHash as dbSearchHash,
} from "../../../../database/src/crypto/gcmEncryption";
import {
  encryptData as beEncrypt,
  decryptData as beDecrypt,
  computeSearchHash as beSearchHash,
} from "../encryption";

describe("Phase 0 Crypto Parity: database/src/crypto/gcmEncryption <-> backend/src/lib/encryption", () => {
  it("encrypts in database module and decrypts identically in backend module", () => {
    const plaintext = "Aarav Sharma (+919876543210)";
    const cipher = dbEncrypt(plaintext);
    expect(cipher.startsWith("v2:")).toBe(true);
    expect(beDecrypt(cipher)).toBe(plaintext);
  });

  it("encrypts in backend module and decrypts identically in database module", () => {
    const plaintext = "priya.verma@schoolmitra.in";
    const cipher = beEncrypt(plaintext);
    expect(cipher.startsWith("v2:")).toBe(true);
    expect(dbDecrypt(cipher)).toBe(plaintext);
  });

  it("produces identical HKDF-derived search hashes", () => {
    const samples = ["Aarav", "  PRIYA.VERMA@SCHOOLMITRA.IN ", "9876543210"];
    for (const sample of samples) {
      expect(dbSearchHash(sample)).toBe(beSearchHash(sample));
    }
  });
});
