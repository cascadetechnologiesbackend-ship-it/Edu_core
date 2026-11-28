import React from "react";
import { Document, Page, View, Text, StyleSheet } from "@react-pdf/renderer";
import { PDF_FONT_FAMILIES, registerPdfFonts } from "../fonts/registerFonts";

registerPdfFonts();

export interface ParakhHpcData {
  school: {
    name: string;
    udiseCode: string; // "UNKNOWN" when unconfigured
    board: string;
    affiliationCode: string; // "UNKNOWN" when unconfigured
  };
  student: {
    name: string;
    admissionNumber: string;
    className: string;
    penNumber?: string | null;
    boardRollNumber?: string | null;
    // Note: ONLY consented apaarId is passed; REFUSED/WITHDRAWN is NEVER printed on student-facing PDFs
    consentedApaarId?: string | null;
  };
  academicYearLabel: string;
  domains: Array<{
    domainName: string; // Foundational / Preparatory / Middle / Secondary domains
    competencyLevel: "BEGINNER" | "PROGRESSING" | "PROFICIENT";
    remarks: string;
  }>;
  selfAssessment?: string | null;
  peerFeedback?: string | null;
  teacherObservation?: string | null;
}

const styles = StyleSheet.create({
  page: {
    padding: 28,
    fontFamily: PDF_FONT_FAMILIES.DEVANAGARI,
    fontSize: 9.5,
    color: "#0f172a",
  },
  header: {
    borderBottomWidth: 1.5,
    borderBottomColor: "#334155",
    paddingBottom: 8,
    marginBottom: 12,
  },
  title: { fontSize: 14, fontWeight: "bold" },
  subtitle: { fontSize: 9, color: "#475569", marginTop: 2 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginBottom: 10,
    padding: 8,
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#cbd5e1",
  },
  cell: { width: "50%", marginBottom: 4 },
  tableRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    paddingVertical: 5,
  },
  col1: { width: "35%", fontWeight: "bold" },
  col2: { width: "22%" },
  col3: { width: "43%" },
  sectionTitle: { fontSize: 11, fontWeight: "bold", marginTop: 10, marginBottom: 4 },
});

export function ParakhHpcTemplate({ data }: { data: ParakhHpcData }) {
  // Privacy Guard: never render "REFUSED" even if caller accidentally passed it
  const safeApaar =
    data.student.consentedApaarId &&
    /^\d{12}$/.test(data.student.consentedApaarId.trim())
      ? data.student.consentedApaarId.trim()
      : null;

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.title}>
            {data.school.name} — PARAKH Holistic Progress Card (HPC)
          </Text>
          <Text style={styles.subtitle}>
            Board: {data.school.board || "UNKNOWN"} | Affiliation:{" "}
            {data.school.affiliationCode || "UNKNOWN"} | UDISE:{" "}
            {data.school.udiseCode || "UNKNOWN"} | AY: {data.academicYearLabel}
          </Text>
        </View>

        <View style={styles.grid}>
          <Text style={styles.cell}>Student: {data.student.name}</Text>
          <Text style={styles.cell}>Adm No: {data.student.admissionNumber}</Text>
          <Text style={styles.cell}>Class: {data.student.className}</Text>
          <Text style={styles.cell}>
            UDISE+ PEN: {data.student.penNumber || "N/A"}
          </Text>
          {data.student.boardRollNumber && (
            <Text style={styles.cell}>
              Board Roll: {data.student.boardRollNumber}
            </Text>
          )}
          {safeApaar && (
            <Text style={styles.cell}>APAAR ID: {safeApaar}</Text>
          )}
        </View>

        <Text style={styles.sectionTitle}>
          360° Competency &amp; Developmental Domains (समग्र प्रगति कार्ड)
        </Text>
        {data.domains.map((d, idx) => (
          <View key={idx} style={styles.tableRow}>
            <Text style={styles.col1}>{d.domainName}</Text>
            <Text style={styles.col2}>{d.competencyLevel}</Text>
            <Text style={styles.col3}>{d.remarks}</Text>
          </View>
        ))}

        {data.selfAssessment && (
          <View>
            <Text style={styles.sectionTitle}>Self Assessment</Text>
            <Text>{data.selfAssessment}</Text>
          </View>
        )}
        {data.peerFeedback && (
          <View>
            <Text style={styles.sectionTitle}>Peer Feedback</Text>
            <Text>{data.peerFeedback}</Text>
          </View>
        )}
        {data.teacherObservation && (
          <View>
            <Text style={styles.sectionTitle}>Teacher Observation</Text>
            <Text>{data.teacherObservation}</Text>
          </View>
        )}
      </Page>
    </Document>
  );
}
