import { createHash } from "node:crypto";

/**
 * Local IEEE 802.3 CRC32 lookup table (no dependency on Node's recent zlib.crc32).
 */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(buf: Buffer, seed = 0): number {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) {
    crc = (CRC32_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface StreamingPartUploader {
  uploadPart: (partNumber: number, chunk: Buffer) => Promise<{ PartNumber: number; ETag: string }>;
}

interface CentralDirEntry {
  nameBuf: Buffer;
  crc32: number;
  size: bigint;
  localHeaderOffset: bigint;
}

function toDosTimeDate(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getUTCFullYear());
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const mins = date.getUTCMinutes();
  const secs = Math.floor(date.getUTCSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((mins & 0x3f) << 5) | (secs & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Pure streaming ZIP64 writer using STORE (method 0) and a local CRC32 lookup table.
 * Buffers at most `partSizeBytes` (default 8 MB) in memory before flushing a multipart part.
 */
export class StreamingZip64Writer {
  private readonly partSizeBytes: number;
  private readonly uploader: StreamingPartUploader;
  private readonly archiveSha = createHash("sha256");
  private readonly entries: CentralDirEntry[] = [];
  private readonly fileChecksums: Array<{ path: string; sha256: string; bytes: number }> = [];

  private pendingChunks: Buffer[] = [];
  private pendingLength = 0;
  private partNumber = 0;
  private uploadedParts: Array<{ PartNumber: number; ETag: string }> = [];
  private offset = 0n;
  private totalBytes = 0n;
  private finalized = false;

  constructor(
    uploader: StreamingPartUploader,
    partSizeBytes = 8 * 1024 * 1024,
  ) {
    this.uploader = uploader;
    this.partSizeBytes = partSizeBytes;
  }

  private async writeBytes(chunk: Buffer): Promise<void> {
    if (chunk.length === 0) return;
    this.archiveSha.update(chunk);
    this.offset += BigInt(chunk.length);
    this.totalBytes += BigInt(chunk.length);

    this.pendingChunks.push(chunk);
    this.pendingLength += chunk.length;

    while (this.pendingLength >= this.partSizeBytes) {
      const combined = Buffer.concat(this.pendingChunks, this.pendingLength);
      const partBuf = combined.subarray(0, this.partSizeBytes);
      const remainder = combined.subarray(this.partSizeBytes);

      this.partNumber++;
      const uploaded = await this.uploader.uploadPart(this.partNumber, partBuf);
      this.uploadedParts.push(uploaded);

      this.pendingChunks = remainder.length > 0 ? [remainder] : [];
      this.pendingLength = remainder.length;
    }
  }

  async addFile(entryPath: string, content: string | Buffer): Promise<{ sha256: string; bytes: number }> {
    if (this.finalized) {
      throw new Error("Cannot add files after ZIP64 archive has been finalized.");
    }
    const cleanPath = entryPath.replace(/^\/+/, "");
    const data = typeof content === "string" ? Buffer.from(content, "utf8") : content;
    const sha256 = createHash("sha256").update(data).digest("hex");
    const crc = computeCrc32(data);
    const sizeBig = BigInt(data.length);
    const nameBuf = Buffer.from(cleanPath, "utf8");
    const { dosTime, dosDate } = toDosTimeDate();

    const localHeaderOffset = this.offset;

    // ZIP64 extra field (header ID 0x0001, data size 16 bytes: uncompressed + compressed)
    const extra = Buffer.alloc(20);
    extra.writeUInt16LE(0x0001, 0);
    extra.writeUInt16LE(16, 2);
    extra.writeBigUInt64LE(sizeBig, 4);
    extra.writeBigUInt64LE(sizeBig, 12);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(45, 4); // version needed: 4.5 (ZIP64)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(0, 8); // STORE
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(0xffffffff, 18); // ZIP64 sentinel
    localHeader.writeUInt32LE(0xffffffff, 22); // ZIP64 sentinel
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(extra.length, 28);

    await this.writeBytes(localHeader);
    await this.writeBytes(nameBuf);
    await this.writeBytes(extra);
    await this.writeBytes(data);

    this.entries.push({
      nameBuf,
      crc32: crc,
      size: sizeBig,
      localHeaderOffset,
    });
    this.fileChecksums.push({ path: cleanPath, sha256, bytes: data.length });
    return { sha256, bytes: data.length };
  }

  getFileChecksums(): Array<{ path: string; sha256: string; bytes: number }> {
    return [...this.fileChecksums];
  }

  async finalize(): Promise<{
    parts: Array<{ PartNumber: number; ETag: string }>;
    checksumSha256: string;
    totalBytes: number;
    entryCount: number;
  }> {
    if (this.finalized) {
      throw new Error("ZIP64 writer already finalized.");
    }
    this.finalized = true;

    const { dosTime, dosDate } = toDosTimeDate();
    const centralDirStart = this.offset;

    for (const entry of this.entries) {
      // ZIP64 extra: uncompressed (8) + compressed (8) + offset (8) = 24 bytes
      const cdExtra = Buffer.alloc(28);
      cdExtra.writeUInt16LE(0x0001, 0);
      cdExtra.writeUInt16LE(24, 2);
      cdExtra.writeBigUInt64LE(entry.size, 4);
      cdExtra.writeBigUInt64LE(entry.size, 12);
      cdExtra.writeBigUInt64LE(entry.localHeaderOffset, 20);

      const cdHeader = Buffer.alloc(46);
      cdHeader.writeUInt32LE(0x02014b50, 0);
      cdHeader.writeUInt16LE(45, 4); // version made by
      cdHeader.writeUInt16LE(45, 6); // version needed
      cdHeader.writeUInt16LE(0x0800, 8); // UTF-8
      cdHeader.writeUInt16LE(0, 10); // STORE
      cdHeader.writeUInt16LE(dosTime, 12);
      cdHeader.writeUInt16LE(dosDate, 14);
      cdHeader.writeUInt32LE(entry.crc32, 16);
      cdHeader.writeUInt32LE(0xffffffff, 20);
      cdHeader.writeUInt32LE(0xffffffff, 24);
      cdHeader.writeUInt16LE(entry.nameBuf.length, 28);
      cdHeader.writeUInt16LE(cdExtra.length, 30);
      cdHeader.writeUInt16LE(0, 32); // comment len
      cdHeader.writeUInt16LE(0, 34); // disk start
      cdHeader.writeUInt16LE(0, 36); // internal attrs
      cdHeader.writeUInt32LE(0, 38); // external attrs
      cdHeader.writeUInt32LE(0xffffffff, 42); // offset sentinel

      await this.writeBytes(cdHeader);
      await this.writeBytes(entry.nameBuf);
      await this.writeBytes(cdExtra);
    }

    const centralDirSize = this.offset - centralDirStart;
    const entryCountBig = BigInt(this.entries.length);

    // ZIP64 End of Central Directory Record (56 bytes)
    const zip64EocdOffset = this.offset;
    const zip64Eocd = Buffer.alloc(56);
    zip64Eocd.writeUInt32LE(0x06064b50, 0);
    zip64Eocd.writeBigUInt64LE(44n, 4);
    zip64Eocd.writeUInt16LE(45, 12);
    zip64Eocd.writeUInt16LE(45, 14);
    zip64Eocd.writeUInt32LE(0, 16);
    zip64Eocd.writeUInt32LE(0, 20);
    zip64Eocd.writeBigUInt64LE(entryCountBig, 24);
    zip64Eocd.writeBigUInt64LE(entryCountBig, 32);
    zip64Eocd.writeBigUInt64LE(centralDirSize, 40);
    zip64Eocd.writeBigUInt64LE(centralDirStart, 48);
    await this.writeBytes(zip64Eocd);

    // ZIP64 EOCD Locator (20 bytes)
    const zip64Locator = Buffer.alloc(20);
    zip64Locator.writeUInt32LE(0x07064b50, 0);
    zip64Locator.writeUInt32LE(0, 4);
    zip64Locator.writeBigUInt64LE(zip64EocdOffset, 8);
    zip64Locator.writeUInt32LE(1, 16);
    await this.writeBytes(zip64Locator);

    // Standard EOCD (22 bytes)
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(0xffff, 8);
    eocd.writeUInt16LE(0xffff, 10);
    eocd.writeUInt32LE(0xffffffff, 12);
    eocd.writeUInt32LE(0xffffffff, 16);
    eocd.writeUInt16LE(0, 20);
    await this.writeBytes(eocd);

    // Flush trailing part (< 8 MB)
    if (this.pendingLength > 0) {
      const tail = Buffer.concat(this.pendingChunks, this.pendingLength);
      this.partNumber++;
      const uploaded = await this.uploader.uploadPart(this.partNumber, tail);
      this.uploadedParts.push(uploaded);
      this.pendingChunks = [];
      this.pendingLength = 0;
    }

    return {
      parts: this.uploadedParts,
      checksumSha256: this.archiveSha.digest("hex"),
      totalBytes: Number(this.totalBytes),
      entryCount: this.entries.length,
    };
  }
}
