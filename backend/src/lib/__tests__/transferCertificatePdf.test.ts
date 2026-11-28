import { describe, it, expect } from "vitest";
import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import {
  TransferCertificatePDF,
  buildTransferCertificateFields,
  type TransferCertificatePDFData,
} from "../pdf/generators/TransferCertificatePDF";

describe("WP6 TransferCertificatePDF (23-Field Bilingual Format)", () => {
  const sampleData: TransferCertificatePDFData = {
    school: {
      id: "00000000-0000-0000-0000-000000000001",
      name: "Vidya Mandir Senior Secondary School",
      slug: "vidya-mandir",
      address: "Sector 12, Dwarka, New Delhi",
      udiseCode: "UNKNOWN",
      boardAffiliationCode: "UNKNOWN",
      board: "CBSE",
    },
    tc: {
      tcNumber: "TC-2026-0001",
      issueDate: "2026-11-28",
      academicYear: "2026-27",
      isDuplicate: false,
      isRevoked: false,
      verificationHash: "abcdef0123456789abcdef0123456789",
      verificationUrl: "https://schoolmitra.in/verify-tc/vidya-mandir?h=abcdef0123456789abcdef0123456789",
      duesCleared: true,
      conductGrade: "A",
      promotionStatus: "PROMOTED",
    },
    scholar: {
      serialNumber: 42,
      admissionNumber: "ADM-2022-0042",
      penNumber: "12345678901",
      studentName: "Aarav Sharma",
      fatherName: "Rajesh Sharma",
      motherName: "Sunita Sharma",
      dateOfBirth: "2012-05-15",
      gender: "MALE",
      category: "GENERAL",
      nationality: "Indian",
      admissionDate: "2022-04-01",
      classAtAdmission: "Class 5",
      lastClassAttended: "Class 9",
      leavingDate: "2026-11-28",
      leavingReason: "Parent relocation",
    },
  };

  it("builds all 23 statutory fields and preserves WP12a UNKNOWN defaults", () => {
    const fields = buildTransferCertificateFields(sampleData);
    expect(fields).toHaveLength(23);
    expect(fields.find((f) => f.num === 4)?.val).toBe("UNKNOWN");
    expect(fields.find((f) => f.num === 5)?.val).toBe("UNKNOWN");
    expect(fields.every((f) => f.hi.length > 0 && f.en.length > 0)).toBe(true);
  });

  it("renders a valid PDF buffer using bundled NotoSansDevanagari fonts", async () => {
    const buffer = await renderToBuffer(
      React.createElement(TransferCertificatePDF, { data: sampleData }) as any,
    );
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.byteLength).toBeGreaterThan(1000);
    expect(buffer.subarray(0, 4).toString("utf8")).toBe("%PDF");
  });
});
