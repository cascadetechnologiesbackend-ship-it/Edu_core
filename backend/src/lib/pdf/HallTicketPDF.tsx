import React from "react";
import {
  Document,
  Page,
  View,
  Text,
  Image,
  StyleSheet,
} from "@react-pdf/renderer";
import {
  PDF_FONT_FAMILIES,
  registerPdfFonts,
} from "./fonts/registerFonts";
import { Watermark } from "./WatermarkWrapper";
import { SchoolDocumentFooter } from "./components/SchoolDocumentFooter";

registerPdfFonts();

export interface HallTicketPaperRow {
  scheduleId: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  subjectName: string;
  subjectCode?: string | null;
  roomCode: string;
  roomName: string;
  seatNumber: string;
  hallTicketNumber: string;
  requiresGroundFloor: boolean;
  compensatoryMinutes: number;
  cwsnAccommodationNote?: string | null;
}

export interface HallTicketPDFData {
  school: {
    id: string;
    name: string;
    address?: string | null;
    city?: string | null;
    udiseCode?: string | null;
    board?: string | null;
    affiliationCode?: string | null;
    logoUrl?: string | null;
  };
  exam: {
    id: string;
    name: string;
    examTypeName: string;
    academicYearLabel: string;
    isBoardExam: boolean;
  };
  settings: {
    examCentre?: string | null;
    reportingTime?: string | null;
    instructions?: string | null;
    showPhoto: boolean;
    showSignature: boolean;
    signatories?: { title: string; name?: string }[];
  };
  student: {
    id: string;
    name: string;
    admissionNumber: string;
    studentIdentifier?: string | null;
    penNumber?: string | null;
    apaarId?: string | null; // Strict DPDP rule: populated ONLY if apaarConsentStatus === "GRANTED" & generated/override
    rollNumber?: string | null;
    boardRollNumber?: string | null;
    className: string;
    sectionName?: string | null;
    photoUrl?: string | null;
  };
  papers: HallTicketPaperRow[];
  watermarkText?: string | null;
  generatedAtIso: string;
}

/**
 * Formats student APAAR ID for public/student Hall Ticket output.
 * Strictly suppresses APAAR status/ID unless explicit consent was GRANTED and ID exists.
 * Never renders "REFUSED" or "OPTED_OUT" on student-facing PDFs.
 */
export function formatConsentedApaarForHallTicket(params: {
  apaarId?: string | null;
  apaarConsentStatus?: string | null;
  apaarIdStatus?: string | null;
}): string | null {
  if (params.apaarConsentStatus !== "GRANTED") {
    return null;
  }
  if (
    params.apaarIdStatus !== "GENERATED" &&
    params.apaarIdStatus !== "MANUAL_OVERRIDE"
  ) {
    return null;
  }
  const clean = params.apaarId?.trim();
  return clean ? clean : null;
}

const styles = StyleSheet.create({
  page: {
    paddingTop: 24,
    paddingBottom: 46,
    paddingHorizontal: 26,
    fontFamily: PDF_FONT_FAMILIES.SANS,
    fontSize: 9,
    color: "#111827",
    backgroundColor: "#FFFFFF",
  },
  hindiText: {
    fontFamily: PDF_FONT_FAMILIES.DEVANAGARI,
  },
  headerCard: {
    borderWidth: 1.5,
    borderColor: "#003E80",
    borderStyle: "solid",
    borderRadius: 4,
    padding: 10,
    marginBottom: 10,
    backgroundColor: "#F8FAFC",
  },
  headerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  schoolBrandRow: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
  },
  logo: {
    width: 40,
    height: 40,
    marginRight: 10,
    objectFit: "contain",
  },
  schoolName: {
    fontSize: 13,
    fontWeight: "bold",
    color: "#003E80",
  },
  schoolSub: {
    fontSize: 8,
    color: "#475569",
    marginTop: 2,
  },
  udiseBadge: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderStyle: "solid",
    borderRadius: 3,
    paddingVertical: 3,
    paddingHorizontal: 6,
    backgroundColor: "#FFFFFF",
    alignItems: "flex-end",
  },
  udiseText: {
    fontSize: 7.5,
    fontWeight: "bold",
    color: "#0F172A",
  },
  titleBanner: {
    marginTop: 8,
    paddingVertical: 5,
    paddingHorizontal: 8,
    backgroundColor: "#003E80",
    borderRadius: 3,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  titleText: {
    color: "#FFFFFF",
    fontSize: 10.5,
    fontWeight: "bold",
  },
  examMetaText: {
    color: "#DBEAFE",
    fontSize: 8,
  },
  studentSection: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderStyle: "solid",
    borderRadius: 4,
    padding: 8,
    marginBottom: 10,
  },
  studentDetailsCol: {
    flex: 1,
    paddingRight: 8,
  },
  detailRow: {
    flexDirection: "row",
    marginBottom: 4,
    borderBottomWidth: 0.5,
    borderBottomColor: "#E2E8F0",
    borderBottomStyle: "solid",
    paddingBottom: 2,
  },
  detailLabel: {
    width: "42%",
    fontSize: 8,
    color: "#475569",
  },
  detailValue: {
    width: "58%",
    fontSize: 8.5,
    fontWeight: "bold",
    color: "#0F172A",
  },
  photoBox: {
    width: 72,
    height: 88,
    borderWidth: 1,
    borderColor: "#94A3B8",
    borderStyle: "solid",
    borderRadius: 3,
    backgroundColor: "#F1F5F9",
    alignItems: "center",
    justifyContent: "center",
  },
  photoImage: {
    width: 70,
    height: 86,
    objectFit: "cover",
  },
  photoPlaceholder: {
    fontSize: 7,
    color: "#64748B",
    textAlign: "center",
  },
  table: {
    width: "100%",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderStyle: "solid",
    borderRadius: 3,
    marginBottom: 10,
  },
  tableHeader: {
    flexDirection: "row",
    backgroundColor: "#003E80",
    paddingVertical: 5,
    paddingHorizontal: 6,
  },
  th: {
    fontSize: 7.5,
    fontWeight: "bold",
    color: "#FFFFFF",
  },
  tableRow: {
    flexDirection: "row",
    paddingVertical: 5,
    paddingHorizontal: 6,
    borderTopWidth: 0.5,
    borderTopColor: "#E2E8F0",
    borderTopStyle: "solid",
  },
  tableRowAlt: {
    backgroundColor: "#F8FAFC",
  },
  td: {
    fontSize: 8,
    color: "#1E293B",
  },
  tdBold: {
    fontSize: 8,
    fontWeight: "bold",
    color: "#0F172A",
  },
  cwsnBox: {
    borderWidth: 1,
    borderColor: "#0284C7",
    borderStyle: "solid",
    backgroundColor: "#F0F9FF",
    borderRadius: 3,
    padding: 6,
    marginBottom: 8,
  },
  cwsnTitle: {
    fontSize: 8,
    fontWeight: "bold",
    color: "#0369A1",
    marginBottom: 2,
  },
  cwsnText: {
    fontSize: 8,
    color: "#0C4A6E",
  },
  instructionsBox: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderStyle: "solid",
    borderRadius: 3,
    padding: 7,
    marginBottom: 12,
    backgroundColor: "#FAFAFA",
  },
  instructionsHeader: {
    fontSize: 8,
    fontWeight: "bold",
    color: "#0F172A",
    marginBottom: 3,
  },
  instructionsText: {
    fontSize: 7.5,
    color: "#334155",
    lineHeight: 1.35,
  },
  signatureRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 14,
    paddingTop: 6,
  },
  signatureSlot: {
    width: "30%",
    alignItems: "center",
  },
  signatureLine: {
    width: "100%",
    borderTopWidth: 1,
    borderTopColor: "#64748B",
    borderTopStyle: "solid",
    paddingTop: 3,
    textAlign: "center",
    fontSize: 7.5,
    color: "#334155",
  },
});

function DetailRow({
  hindi,
  english,
  value,
}: {
  hindi: string;
  english: string;
  value: string;
}) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>
        <Text style={styles.hindiText}>{hindi}</Text>
        <Text> / {english}</Text>
      </Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

export function HallTicketPage({ data }: { data: HallTicketPDFData }) {
  const accommodationNotes = Array.from(
    new Set(
      data.papers
        .map((p) => p.cwsnAccommodationNote?.trim())
        .filter((n): n is string => Boolean(n)),
    ),
  );
  const maxCompMinutes = data.papers.reduce(
    (m, p) => Math.max(m, p.compensatoryMinutes),
    0,
  );
  const hasGroundFloor = data.papers.some((p) => p.requiresGroundFloor);

  return (
    <Page size="A4" style={styles.page}>
      {data.watermarkText ? (
        <Watermark
          studentName={data.watermarkText}
          date={data.generatedAtIso.slice(0, 10)}
        />
      ) : null}

      <View style={styles.headerCard}>
        <View style={styles.headerTop}>
          <View style={styles.schoolBrandRow}>
            {data.school.logoUrl ? (
              <Image src={data.school.logoUrl} style={styles.logo} />
            ) : null}
            <View>
              <Text style={styles.schoolName}>{data.school.name}</Text>
              <Text style={styles.schoolSub}>
                {[data.school.address, data.school.city]
                  .filter(Boolean)
                  .join(", ") || "Campus Address"}
              </Text>
              <Text style={styles.schoolSub}>
                Board: {data.school.board || "UNKNOWN"} | Affiliation Code:{" "}
                {data.school.affiliationCode || "UNKNOWN"}
              </Text>
            </View>
          </View>
          <View style={styles.udiseBadge}>
            <Text style={styles.udiseText}>
              UDISE: {data.school.udiseCode || "UNKNOWN"}
            </Text>
            <Text style={styles.schoolSub}>
              AY: {data.exam.academicYearLabel}
            </Text>
          </View>
        </View>

        <View style={styles.titleBanner}>
          <Text style={styles.titleText}>
            <Text style={styles.hindiText}>प्रवेश पत्र</Text>
            <Text> / HALL TICKET — {data.exam.name}</Text>
          </Text>
          <Text style={styles.examMetaText}>
            {data.exam.examTypeName}
            {data.exam.isBoardExam ? " (BOARD)" : ""}
          </Text>
        </View>
      </View>

      <View style={styles.studentSection}>
        <View style={styles.studentDetailsCol}>
          <DetailRow
            hindi="छात्र का नाम"
            english="Candidate Name"
            value={data.student.name}
          />
          <DetailRow
            hindi="कक्षा एवं वर्ग"
            english="Class & Section"
            value={
              data.student.sectionName
                ? `${data.student.className} - ${data.student.sectionName}`
                : data.student.className
            }
          />
          <DetailRow
            hindi="प्रवेश संख्या"
            english="Admission No."
            value={data.student.admissionNumber}
          />
          <DetailRow
            hindi="छात्र पहचान"
            english="Student ID"
            value={data.student.studentIdentifier || "PENDING"}
          />
          <DetailRow
            hindi="यूडाइस+ पेन"
            english="UDISE+ PEN"
            value={data.student.penNumber || "PENDING"}
          />
          {data.student.apaarId ? (
            <DetailRow
              hindi="अपार आईडी"
              english="APAAR ID"
              value={data.student.apaarId}
            />
          ) : null}
          <DetailRow
            hindi="अनुक्रमांक"
            english="Roll No."
            value={data.student.rollNumber || "—"}
          />
          {data.student.boardRollNumber ? (
            <DetailRow
              hindi="बोर्ड अनुक्रमांक"
              english="Board Roll No."
              value={data.student.boardRollNumber}
            />
          ) : null}
          <DetailRow
            hindi="परीक्षा केंद्र व समय"
            english="Centre / Reporting"
            value={`${data.settings.examCentre || data.school.name} (${data.settings.reportingTime || "08:30 AM"})`}
          />
        </View>

        {data.settings.showPhoto ? (
          <View style={styles.photoBox}>
            {data.student.photoUrl ? (
              <Image src={data.student.photoUrl} style={styles.photoImage} />
            ) : (
              <Text style={styles.photoPlaceholder}>
                Affix / Verify{"\n"}Student Photo
              </Text>
            )}
          </View>
        ) : null}
      </View>

      {hasGroundFloor || maxCompMinutes > 0 || accommodationNotes.length > 0 ? (
        <View style={styles.cwsnBox}>
          <Text style={styles.cwsnTitle}>
            Special Exam Provision / Operational Accommodation
          </Text>
          <Text style={styles.cwsnText}>
            {accommodationNotes.length > 0
              ? accommodationNotes.join(" | ")
              : [
                  hasGroundFloor ? "Ground-floor / Accessible Seating" : null,
                  maxCompMinutes > 0
                    ? `+${maxCompMinutes} mins compensatory time authorized`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" | ")}
          </Text>
        </View>
      ) : null}

      <View style={styles.table}>
        <View style={styles.tableHeader}>
          <Text style={[styles.th, { width: "20%" }]}>
            <Text style={styles.hindiText}>तिथि व समय</Text>
            <Text> / Date & Time</Text>
          </Text>
          <Text style={[styles.th, { width: "28%" }]}>
            <Text style={styles.hindiText}>विषय</Text>
            <Text> / Subject</Text>
          </Text>
          <Text style={[styles.th, { width: "16%" }]}>
            <Text style={styles.hindiText}>कक्ष</Text>
            <Text> / Room</Text>
          </Text>
          <Text style={[styles.th, { width: "14%" }]}>
            <Text style={styles.hindiText}>सीट</Text>
            <Text> / Seat</Text>
          </Text>
          <Text style={[styles.th, { width: "22%" }]}>
            <Text style={styles.hindiText}>प्रवेश पत्र क्र.</Text>
            <Text> / Hall Ticket No.</Text>
          </Text>
        </View>
        {data.papers.map((paper, idx) => (
          <View
            key={paper.scheduleId}
            style={
              idx % 2 === 1
                ? [styles.tableRow, styles.tableRowAlt]
                : styles.tableRow
            }
          >
            <View style={{ width: "20%" }}>
              <Text style={styles.tdBold}>{paper.examDate}</Text>
              <Text style={styles.td}>
                {paper.startTime} ({paper.durationMinutes}m
                {paper.compensatoryMinutes > 0
                  ? ` +${paper.compensatoryMinutes}m`
                  : ""}
                )
              </Text>
            </View>
            <Text style={[styles.tdBold, { width: "28%" }]}>
              {paper.subjectName}
              {paper.subjectCode ? ` (${paper.subjectCode})` : ""}
            </Text>
            <Text style={[styles.td, { width: "16%" }]}>
              {paper.roomCode} — {paper.roomName}
            </Text>
            <Text style={[styles.tdBold, { width: "14%" }]}>
              {paper.seatNumber}
            </Text>
            <Text style={[styles.tdBold, { width: "22%" }]}>
              {paper.hallTicketNumber}
            </Text>
          </View>
        ))}
      </View>

      <View style={styles.instructionsBox}>
        <Text style={styles.instructionsHeader}>
          <Text style={styles.hindiText}>महत्वपूर्ण निर्देश</Text>
          <Text> / Examination Day Instructions</Text>
        </Text>
        <Text style={styles.instructionsText}>
          {data.settings.instructions ||
            "1. Carry this Hall Ticket and valid School ID Card to the examination hall. 2. Report at least 30 minutes prior to the scheduled time. 3. Electronic gadgets and unauthorized material are strictly prohibited."}
        </Text>
      </View>

      {data.settings.showSignature ? (
        <View style={styles.signatureRow}>
          <View style={styles.signatureSlot}>
            <Text style={styles.signatureLine}>Candidate Signature</Text>
          </View>
          <View style={styles.signatureSlot}>
            <Text style={styles.signatureLine}>Exam Coordinator</Text>
          </View>
          <View style={styles.signatureSlot}>
            <Text style={styles.signatureLine}>
              {data.settings.signatories?.[0]?.title || "Principal / Seal"}
            </Text>
          </View>
        </View>
      ) : null}

      <SchoolDocumentFooter pageLabel={`Hall Ticket: ${data.student.admissionNumber}`} />
    </Page>
  );
}

export function HallTicketPDF({ data }: { data: HallTicketPDFData }) {
  return (
    <Document
      title={`Hall Ticket - ${data.exam.name} - ${data.student.admissionNumber}`}
      author={data.school.name}
    >
      <HallTicketPage data={data} />
    </Document>
  );
}
