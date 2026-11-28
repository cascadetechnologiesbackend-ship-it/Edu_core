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
} from "../fonts/registerFonts";
import { SchoolDocumentHeader } from "../components/SchoolDocumentHeader";
import { SchoolDocumentFooter } from "../components/SchoolDocumentFooter";
import { Watermark } from "../WatermarkWrapper";

registerPdfFonts();

export interface TransferCertificatePDFData {
  school: {
    id: string;
    name: string;
    slug?: string | null;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
    website?: string | null;
    board?: string | null;
    udiseCode: string; // "UNKNOWN" fallback per WP12a
    boardAffiliationCode: string; // "UNKNOWN" fallback per WP12a
    logoUrl?: string | null;
  };
  tc: {
    tcNumber: string;
    issueDate: string;
    academicYear: string;
    isDuplicate: boolean;
    isRevoked: boolean;
    verificationHash: string;
    verificationUrl: string;
    qrCodeDataUri?: string | null;
    duesCleared: boolean;
    tcDuesPolicyNote?: string | null;
    conductGrade?: string | null;
    promotionStatus?: string | null;
    feesPaidUpToDate?: string | null;
    attendanceWorkingDays?: number | null;
    attendancePresentDays?: number | null;
  };
  scholar: {
    serialNumber: number;
    admissionNumber: string;
    penNumber?: string | null;
    studentName: string;
    fatherName?: string | null;
    motherName?: string | null;
    dateOfBirth: string;
    gender: string;
    category?: string | null;
    nationality: string;
    admissionDate: string;
    classAtAdmission: string;
    lastClassAttended: string;
    leavingDate: string;
    leavingReason: string;
    leavingRemarks?: string | null;
    conductRemarks?: string | null;
  };
}

const styles = StyleSheet.create({
  page: {
    paddingTop: 26,
    paddingBottom: 42,
    paddingHorizontal: 30,
    fontFamily: PDF_FONT_FAMILIES.SANS,
    fontSize: 8.5,
    color: "#111827",
    backgroundColor: "#ffffff",
  },
  bannerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
    padding: 6,
    backgroundColor: "#F3F4F6",
    borderRadius: 3,
    borderWidth: 1,
    borderColor: "#D1D5DB",
  },
  bannerCol: {
    flexDirection: "column",
  },
  bannerLabel: {
    fontSize: 7.5,
    color: "#4B5563",
  },
  bannerValue: {
    fontSize: 9.5,
    fontWeight: "bold",
    color: "#003E80",
  },
  duplicateBadge: {
    fontSize: 8,
    fontWeight: "bold",
    color: "#B45309",
    backgroundColor: "#FEF3C7",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 2,
  },
  titleHindi: {
    fontFamily: PDF_FONT_FAMILIES.DEVANAGARI,
    fontSize: 10,
    fontWeight: "bold",
    color: "#003E80",
    textAlign: "center",
    marginBottom: 6,
  },
  table: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderStyle: "solid",
  },
  row: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
    borderBottomStyle: "solid",
    minHeight: 18,
  },
  cellNum: {
    width: "6%",
    padding: 3.5,
    borderRightWidth: 1,
    borderRightColor: "#E2E8F0",
    textAlign: "center",
    fontSize: 7.5,
    color: "#475569",
  },
  cellLabel: {
    width: "46%",
    padding: 3.5,
    borderRightWidth: 1,
    borderRightColor: "#E2E8F0",
    flexDirection: "column",
  },
  labelEn: {
    fontSize: 8,
    fontWeight: "bold",
    color: "#1E293B",
  },
  labelHi: {
    fontFamily: PDF_FONT_FAMILIES.DEVANAGARI,
    fontSize: 7.5,
    color: "#475569",
  },
  cellVal: {
    width: "48%",
    padding: 3.5,
    fontSize: 8.5,
    color: "#0F172A",
  },
  footerGrid: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    marginTop: 14,
  },
  qrBox: {
    flexDirection: "row",
    alignItems: "center",
    width: "52%",
  },
  qrImg: {
    width: 56,
    height: 56,
    marginRight: 8,
  },
  qrText: {
    fontSize: 7,
    color: "#475569",
    flex: 1,
  },
  sigBlock: {
    flexDirection: "row",
    justifyContent: "space-between",
    width: "46%",
  },
  sigItem: {
    alignItems: "center",
    width: "32%",
  },
  sigLine: {
    width: "100%",
    borderTopWidth: 1,
    borderTopColor: "#475569",
    marginBottom: 2,
  },
  sigLabel: {
    fontSize: 7,
    color: "#334155",
    textAlign: "center",
  },
});

export function buildTransferCertificateFields(data: TransferCertificatePDFData) {
  const { school, tc, scholar } = data;
  const attendanceStr =
    tc.attendanceWorkingDays != null && tc.attendancePresentDays != null
      ? `${tc.attendancePresentDays} / ${tc.attendanceWorkingDays} days`
      : "As per attendance register";

  return [
    { num: 1, en: "Scholar Register Serial No.", hi: "स्कॉलर रजिस्टर क्रमांक", val: String(scholar.serialNumber) },
    { num: 2, en: "Admission Number", hi: "प्रवेश संख्या", val: scholar.admissionNumber },
    { num: 3, en: "UDISE+ PEN Number", hi: "यूडाइस+ पेन संख्या", val: scholar.penNumber || "NOT_ASSIGNED" },
    { num: 4, en: "School UDISE Code", hi: "विद्यालय यूडाइस कोड", val: school.udiseCode || "UNKNOWN" },
    { num: 5, en: "Board Affiliation Code", hi: "बोर्ड संबद्धता कोड", val: school.boardAffiliationCode || "UNKNOWN" },
    { num: 6, en: "Name of Student", hi: "विद्यार्थी का नाम", val: scholar.studentName },
    { num: 7, en: "Father's / Guardian's Name", hi: "पिता / अभिभावक का नाम", val: scholar.fatherName || "—" },
    { num: 8, en: "Mother's Name", hi: "माता का नाम", val: scholar.motherName || "—" },
    { num: 9, en: "Date of Birth", hi: "जन्म तिथि", val: scholar.dateOfBirth },
    { num: 10, en: "Gender", hi: "लिंग", val: scholar.gender },
    { num: 11, en: "Nationality", hi: "राष्ट्रीयता", val: scholar.nationality || "Indian" },
    { num: 12, en: "Social Category (SC/ST/OBC/GEN/EWS)", hi: "सामाजिक वर्ग", val: scholar.category || "GENERAL" },
    { num: 13, en: "Date of First Admission", hi: "प्रथम प्रवेश की तिथि", val: scholar.admissionDate },
    { num: 14, en: "Class at Time of Admission", hi: "प्रवेश के समय कक्षा", val: scholar.classAtAdmission },
    { num: 15, en: "Class Last Studied", hi: "अंतिम अध्ययनरत कक्षा", val: scholar.lastClassAttended },
    { num: 16, en: "Promotion Status", hi: "पदोन्नति स्थिति", val: tc.promotionStatus || "PROMOTED" },
    { num: 17, en: "School Attendance (Present / Working Days)", hi: "उपस्थिति विवरण", val: attendanceStr },
    { num: 18, en: "Fee Dues Paid Up To", hi: "शुल्क भुगतान तिथि", val: tc.feesPaidUpToDate || scholar.leavingDate },
    { num: 19, en: "Dues Clearance Status", hi: "देय शुल्क स्थिति", val: tc.duesCleared ? "CLEARED" : "STATUTORY NON-BLOCKING" },
    { num: 20, en: "General Conduct & Character", hi: "सामान्य आचरण", val: `Grade ${tc.conductGrade || "A"}${scholar.conductRemarks ? ` (${scholar.conductRemarks})` : ""}` },
    { num: 21, en: "Date of Leaving School", hi: "विद्यालय छोड़ने की तिथि", val: scholar.leavingDate },
    { num: 22, en: "Reason for Leaving", hi: "विद्यालय छोड़ने का कारण", val: scholar.leavingReason },
    { num: 23, en: "General Remarks / Statutory Note", hi: "सामान्य टिप्पणी", val: tc.tcDuesPolicyNote || scholar.leavingRemarks || "None" },
  ];
}

export function TransferCertificatePDF({ data }: { data: TransferCertificatePDFData }) {
  const fields = buildTransferCertificateFields(data);

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <Watermark
          studentName={data.scholar.studentName}
          date={data.tc.issueDate}
        />

        <SchoolDocumentHeader
          school={{
            name: data.school.name,
            address: data.school.address ?? null,
            phone: data.school.phone ?? null,
            email: data.school.email ?? null,
            website: data.school.website ?? null,
            boardAffiliation:
              data.school.boardAffiliationCode !== "UNKNOWN"
                ? `${data.school.board || ""} (${data.school.boardAffiliationCode})`
                : data.school.board ?? null,
            logoUrl: data.school.logoUrl ?? null,
          }}
          reportTitle="TRANSFER CERTIFICATE"
          academicYear={data.tc.academicYear}
          generatedAt={data.tc.issueDate}
        />

        <Text style={styles.titleHindi}>स्थानांतरण प्रमाण-पत्र (23-बिंदु वैधानिक प्रारूप)</Text>

        <View style={styles.bannerRow}>
          <View style={styles.bannerCol}>
            <Text style={styles.bannerLabel}>TC Serial No.</Text>
            <Text style={styles.bannerValue}>{data.tc.tcNumber}</Text>
          </View>
          <View style={styles.bannerCol}>
            <Text style={styles.bannerLabel}>Issue Date</Text>
            <Text style={styles.bannerValue}>{data.tc.issueDate}</Text>
          </View>
          <View style={styles.bannerCol}>
            <Text style={styles.bannerLabel}>Verification Hash</Text>
            <Text style={styles.bannerValue}>{data.tc.verificationHash.slice(0, 12)}…</Text>
          </View>
          {data.tc.isDuplicate ? (
            <Text style={styles.duplicateBadge}>DUPLICATE COPY</Text>
          ) : null}
        </View>

        <View style={styles.table}>
          {fields.map((f) => (
            <View key={f.num} style={styles.row} wrap={false}>
              <Text style={styles.cellNum}>{f.num}</Text>
              <View style={styles.cellLabel}>
                <Text style={styles.labelEn}>{f.en}</Text>
                <Text style={styles.labelHi}>{f.hi}</Text>
              </View>
              <Text style={styles.cellVal}>{f.val}</Text>
            </View>
          ))}
        </View>

        <View style={styles.footerGrid} wrap={false}>
          <View style={styles.qrBox}>
            {data.tc.qrCodeDataUri ? (
              <Image src={data.tc.qrCodeDataUri} style={styles.qrImg} />
            ) : null}
            <Text style={styles.qrText}>
              Scan QR or verify online at {data.tc.verificationUrl}. Hash: {data.tc.verificationHash}
            </Text>
          </View>

          <View style={styles.sigBlock}>
            <View style={styles.sigItem}>
              <View style={styles.sigLine} />
              <Text style={styles.sigLabel}>Prepared By</Text>
            </View>
            <View style={styles.sigItem}>
              <View style={styles.sigLine} />
              <Text style={styles.sigLabel}>Checked By</Text>
            </View>
            <View style={styles.sigItem}>
              <View style={styles.sigLine} />
              <Text style={styles.sigLabel}>Principal Seal</Text>
            </View>
          </View>
        </View>

        <SchoolDocumentFooter pageLabel={`TC ${data.tc.tcNumber}`} />
      </Page>
    </Document>
  );
}
