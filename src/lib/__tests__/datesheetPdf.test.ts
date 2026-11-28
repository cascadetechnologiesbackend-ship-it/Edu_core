import { describe, it, expect } from "vitest";
import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import {
  DatesheetPDF,
  type DatesheetPDFData,
} from "../pdf/generators/DatesheetPDF";

describe("WP8 DatesheetPDF (Bilingual Devanagari + WP12a UNKNOWN fallback)", () => {
  it("renders a valid PDF buffer with UDISE code and UNKNOWN board fallback", async () => {
    const data: DatesheetPDFData = {
      school: {
        name: "Saraswati Vidya Mandir",
        address: "Lucknow, UP",
        udiseCode: "09270100101",
        board: "CBSE",
        boardAffiliationCode: "UNKNOWN",
      },
      exam: {
        id: "00000000-0000-4000-8000-000000000001",
        name: "Annual Board Rehearsal 2026",
        examSeriesType: "REGULAR_MAIN",
        academicYearLabel: "2026-27",
        approvalStatus: "PUBLISHED",
      },
      className: "Class 10",
      generatedAtIso: "2026-11-28T10:00:00.000Z",
      papers: [
        {
          examDate: "2026-12-10",
          dayName: "Thu",
          startTime: "09:00",
          durationMinutes: 180,
          subjectCode: "PHY",
          subjectName: "Physics",
          roomNumber: "HALL-1",
        },
      ],
    };

    const buffer = await renderToBuffer(
      React.createElement(DatesheetPDF, { data }) as any,
    );
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.byteLength).toBeGreaterThan(1000);
    expect(buffer.subarray(0, 4).toString("utf8")).toBe("%PDF");
  });
});
