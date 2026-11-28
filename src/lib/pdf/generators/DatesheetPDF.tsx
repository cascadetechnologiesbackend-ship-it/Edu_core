import React from "react";
import {
  Document,
  Page,
  View,
  Text,
  StyleSheet,
} from "@react-pdf/renderer";
import {
  PDF_FONT_FAMILIES,
  registerPdfFonts,
} from "../fonts/registerFonts";
import { SchoolDocumentHeader } from "../components/SchoolDocumentHeader";
import { SchoolDocumentFooter } from "../components/SchoolDocumentFooter";
import { Watermark } from "../WatermarkWrapper";

registerPdfFonts();

export interface DatesheetPaperRow {
  examDate: string;
  dayName: string;
  startTime: string;
  durationMinutes: number;
  subjectCode: string;
  subjectName: string;
  roomNumber?: string | null;
}

export interface DatesheetPDFData {
  school: {
    name: string;
    address?: string | null;
    udiseCode: string;
    board?: string | null;
    boardAffiliationCode: string; // "UNKNOWN" fallback per WP12a
    logoUrl?: string | null;
  };
  exam: {
    id: string;
    name: string;
    examSeriesType: string;
    academicYearLabel: string;
    approvalStatus: string;
  };
  className: string;
  generatedAtIso: string;
  papers: DatesheetPaperRow[];
}

const styles = StyleSheet.create({
  page: {
    paddingTop: 28,
    paddingBottom: 42,
    paddingHorizontal: 32,
    fontFamily: PDF_FONT_FAMILIES.SANS,
    fontSize: 9,
    color: "#111827",
    backgroundColor: "#ffffff",
  },
  titleHindi: {
    fontFamily: PDF_FONT_FAMILIES.DEVANAGARI,
    fontSize: 10.5,
    fontWeight: "bold",
    color: "#003E80",
    textAlign: "center",
    marginBottom: 8,
  },
  metaBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: "#F3F4F6",
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 3,
    padding: 7,
    marginBottom: 10,
  },
  metaItem: {
    fontSize: 8.5,
    color: "#1E293B",
  },
  table: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
  },
  headerRow: {
    flexDirection: "row",
    backgroundColor: "#003E80",
    color: "#ffffff",
    paddingVertical: 5,
    paddingHorizontal: 4,
    fontWeight: "bold",
    fontSize: 8,
  },
  row: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: "#E2E8F0",
    paddingVertical: 5,
    paddingHorizontal: 4,
    fontSize: 8.5,
  },
  colDate: { width: "16%" },
  colDay: { width: "14%" },
  colTime: { width: "18%" },
  colCode: { width: "14%" },
  colSubj: { width: "24%" },
  colRoom: { width: "14%" },
});

export function DatesheetPDF({ data }: { data: DatesheetPDFData }) {
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <Watermark
          studentName={data.className}
          date={data.generatedAtIso.slice(0, 10)}
        />

        <SchoolDocumentHeader
          school={{
            name: data.school.name,
            address: data.school.address ?? null,
            boardAffiliation:
              data.school.boardAffiliationCode !== "UNKNOWN"
                ? `${data.school.board || ""} (${data.school.boardAffiliationCode})`
                : `${data.school.board || ""} (Affiliation: UNKNOWN)`,
            logoUrl: data.school.logoUrl ?? null,
          }}
          reportTitle={`EXAMINATION DATESHEET — ${data.className}`}
          subtitle={`${data.exam.name} (${data.exam.examSeriesType})`}
          academicYear={data.exam.academicYearLabel}
          generatedAt={data.generatedAtIso.slice(0, 10)}
        />

        <Text style={styles.titleHindi}>
          परीक्षा समय-सारणी (Examination Datesheet) — {data.className}
        </Text>

        <View style={styles.metaBar}>
          <Text style={styles.metaItem}>
            School UDISE: {data.school.udiseCode || "UNKNOWN"}
          </Text>
          <Text style={styles.metaItem}>
            Board Code: {data.school.boardAffiliationCode || "UNKNOWN"}
          </Text>
          <Text style={styles.metaItem}>
            Status: {data.exam.approvalStatus}
          </Text>
        </View>

        <View style={styles.table}>
          <View style={styles.headerRow}>
            <Text style={styles.colDate}>Date</Text>
            <Text style={styles.colDay}>Day</Text>
            <Text style={styles.colTime}>Time &amp; Duration</Text>
            <Text style={styles.colCode}>Code</Text>
            <Text style={styles.colSubj}>Subject</Text>
            <Text style={styles.colRoom}>Room</Text>
          </View>

          {data.papers.map((p, idx) => (
            <View key={idx} style={styles.row} wrap={false}>
              <Text style={styles.colDate}>{p.examDate}</Text>
              <Text style={styles.colDay}>{p.dayName}</Text>
              <Text style={styles.colTime}>
                {p.startTime} ({p.durationMinutes}m)
              </Text>
              <Text style={styles.colCode}>{p.subjectCode}</Text>
              <Text style={styles.colSubj}>{p.subjectName}</Text>
              <Text style={styles.colRoom}>{p.roomNumber || "Assigned"}</Text>
            </View>
          ))}
        </View>

        <SchoolDocumentFooter pageLabel={`${data.exam.name} — ${data.className}`} />
      </Page>
    </Document>
  );
}
