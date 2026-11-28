import React from "react";
import ExcelJS from "exceljs";
import { renderToBuffer } from "@react-pdf/renderer";
import { withTenant } from "./tenant";
import { decryptData } from "./encryption";
import {
  getSchoolIdentitySettings,
  type IdentityActor,
  type IdentityAuditContext,
} from "./schoolIdentitySettings";
import {
  checkTenantPenUnique,
  isPenUniqueViolation,
  isVocationalApplicableGrade,
  PEN_EXISTS_MESSAGE,
  scoreSdmsReadiness,
} from "./penService";
import { getLatestApaarConsentRecord } from "./apaarConsentService";
import { sanitizeForSpreadsheet } from "./xlsx/xlsxHelper";
import {
  StudentIdCardPDF,
  type StudentIdCardData,
} from "./pdf/generators/StudentIdCardPDF";
import type { SchoolInfo } from "./pdf/components/SchoolDocumentHeader";
import {
  PEN_NUMBER_REGEX,
  normalizeCsvHeader,
  parseCsvText,
  toCsvCell,
  validateApaarFormat,
} from "@schoolmitra/validators";
import {
  students,
  schools,
  classes,
  sections,
  academicYears,
  apaarConsentRecords,
  studentSdmsFacilities,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database";
import { and, desc, eq, isNull, sql } from "drizzle-orm";

const ADMIN_OR_PRINCIPAL = new Set(["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"]);
const IMPORT_ROLES = new Set(["SCHOOL_ADMIN", "PRINCIPAL"]);

interface WorkbookColumn {
  key: string;
  header: string;
  width: number;
}

function addStyledSheet(
  wb: ExcelJS.Workbook,
  sheetName: string,
  columns: WorkbookColumn[],
  rows: Record<string, unknown>[],
): void {
  const sheet = wb.addWorksheet(sheetName, {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.columns = columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width,
  }));

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF003E80" },
  };
  headerRow.alignment = { vertical: "middle", horizontal: "center" };
  headerRow.height = 24;

  for (let i = 0; i < rows.length; i++) {
    const src = rows[i]!;
    const cleanRow: Record<string, string | number> = {};
    for (const col of columns) {
      const rawVal = src[col.key];
      cleanRow[col.key] =
        rawVal === null || rawVal === undefined
          ? ""
          : sanitizeForSpreadsheet(String(rawVal));
    }
    const added = sheet.addRow(cleanRow);
    added.height = 20;
    if (i % 2 === 1) {
      added.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFF7FAFC" },
      };
    }
  }
}

function normalizeDobIso(raw: string): string | null {
  const clean = raw.trim();
  if (!clean) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const dmy = clean.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  }
  const dt = new Date(clean);
  if (!Number.isNaN(dt.getTime())) {
    return dt.toISOString().slice(0, 10);
  }
  return null;
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === "object" && "text" in (val as any)) {
    return String((val as any).text || "").trim();
  }
  if (typeof val === "object" && "result" in (val as any)) {
    return String((val as any).result || "").trim();
  }
  return String(val).trim();
}

async function loadConsentChoiceMap(
  schoolId: string,
  tx: Parameters<Parameters<typeof withTenant>[1]>[0],
): Promise<Map<string, typeof apaarConsentRecords.$inferSelect>> {
  const rows = await tx.query.apaarConsentRecords.findMany({
    where: eq(apaarConsentRecords.schoolId, schoolId),
    orderBy: [
      desc(apaarConsentRecords.createdAt),
      desc(apaarConsentRecords.id),
    ],
  });
  const map = new Map<string, typeof apaarConsentRecords.$inferSelect>();
  for (const r of rows) {
    if (!map.has(r.studentId)) {
      map.set(r.studentId, r);
    }
  }
  return map;
}

function shouldRedactApaarForStudent(
  stu: {
    apaarIdStatus: string;
    apaarConsentStatus: string;
  },
  latestConsent?: typeof apaarConsentRecords.$inferSelect,
): boolean {
  if (
    latestConsent?.consentChoice === "OPTION_B_REFUSED" ||
    latestConsent?.consentChoice === "WITHDRAWN"
  ) {
    return true;
  }
  if (
    stu.apaarIdStatus === "CONSENT_REFUSED" ||
    stu.apaarIdStatus === "WITHDRAWN" ||
    stu.apaarConsentStatus === "OPTED_OUT"
  ) {
    return true;
  }
  return false;
}

/**
 * Exports the 4-section UDISE+ SDMS Workbook (XLSX via ExcelJS):
 * 1. General Profile
 * 2. Enrolment Profile
 * 3. Facility Profile
 * 4. Vocational Education & Sync Readiness
 * Excludes APAAR IDs & APAAR payload fields for students with CONSENT_REFUSED / WITHDRAWN.
 */
export async function exportSdmsWorkbookBuffer(
  schoolId: string,
  filters?: { sectionId?: string | undefined; academicYearId?: string | undefined },
): Promise<Buffer> {
  return withTenant(schoolId, async (tx) => {
    const conditions = [
      eq(students.schoolId, schoolId),
      eq(students.isActive, true),
      isNull(students.deletedAt),
    ];
    if (filters?.sectionId) {
      conditions.push(eq(students.currentSectionId, filters.sectionId));
    }
    if (filters?.academicYearId) {
      conditions.push(eq(students.academicYearId, filters.academicYearId));
    }

    const [rows, clsRows, secRows, latestConsents, facilityProfiles] = await Promise.all([
      tx.query.students.findMany({
        where: and(...conditions),
        columns: {
          id: true,
          admissionNumber: true,
          studentIdentifier: true,
          rollNumber: true,
          rollNumberStatus: true,
          currentClassId: true,
          currentSectionId: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          dateOfBirth: true,
          gender: true,
          category: true,
          aadhaarLast4: true,
          aadhaarNameMatch: true,
          aadhaarDobMatch: true,
          aadhaarGenderMatch: true,
          penNumber: true,
          penStatus: true,
          stateStudentCode: true,
          udiseEnrolledUnder: true,
          admissionDate: true,
          rteApplicant: true,
          optInTransport: true,
          optInHostel: true,
          sdmsProfileSyncAt: true,
          apaarId: true,
          apaarIdStatus: true,
          apaarConsentStatus: true,
          apaarNotes: true,
        },
      }),
      tx.query.classes.findMany({
        where: eq(classes.schoolId, schoolId),
        columns: { id: true, displayName: true, gradeLevel: true },
      }),
      tx.query.sections.findMany({
        where: eq(sections.schoolId, schoolId),
        columns: { id: true, name: true },
      }),
      loadConsentChoiceMap(schoolId, tx),
      tx.query.studentSdmsFacilities.findMany({
        where: eq(studentSdmsFacilities.schoolId, schoolId),
        columns: {
          studentId: true,
          vocationalTradeSector: true,
          vocationalJobRole: true,
        },
      }),
    ]);

    const classMap = new Map(clsRows.map((c) => [c.id, c]));
    const secMap = new Map(secRows.map((s) => [s.id, s.name]));
    const facilityMap = new Map(
      facilityProfiles.map((f) => [f.studentId, f]),
    );

    const generalRows: Record<string, unknown>[] = [];
    const enrolmentRows: Record<string, unknown>[] = [];
    const facilityRows: Record<string, unknown>[] = [];
    const vocationalRows: Record<string, unknown>[] = [];

    for (const stu of rows) {
      const firstName = (decryptData(stu.firstNameEncrypted) || "").trim();
      const rawLast = (decryptData(stu.lastNameEncrypted) || "").trim();
      const lastName = rawLast === "." ? "" : rawLast;
      const dob = stu.dateOfBirth
        ? new Date(stu.dateOfBirth).toISOString().slice(0, 10)
        : "";
      const admDate = stu.admissionDate
        ? new Date(stu.admissionDate).toISOString().slice(0, 10)
        : "";
      const cls = stu.currentClassId ? classMap.get(stu.currentClassId) : undefined;
      const secName = stu.currentSectionId
        ? secMap.get(stu.currentSectionId) || ""
        : "";

      const latestConsent = latestConsents.get(stu.id);
      const redactedApaar = shouldRedactApaarForStudent(stu, latestConsent);

      const readiness = scoreSdmsReadiness({
        firstName,
        lastName,
        dateOfBirth: stu.dateOfBirth,
        gender: stu.gender,
        aadhaarLast4: stu.aadhaarLast4,
        hasAlternateGovtId: Boolean(
          latestConsent && latestConsent.guardianIdType !== "AADHAAR_MASKED",
        ),
        penNumber: stu.penNumber,
        penStatus: stu.penStatus,
        stateStudentCode: stu.stateStudentCode,
        admissionNumber: stu.admissionNumber,
        admissionDate: stu.admissionDate,
        currentClassId: stu.currentClassId,
        rollNumber: stu.rollNumber,
        udiseEnrolledUnder: stu.udiseEnrolledUnder,
        optInTransport: stu.optInTransport,
        optInHostel: stu.optInHostel,
        rteApplicant: stu.rteApplicant,
        sdmsProfileSyncAt: stu.sdmsProfileSyncAt,
        gradeLevel: cls?.gradeLevel ?? null,
      });

      const paritySummary =
        stu.aadhaarNameMatch === true &&
        stu.aadhaarDobMatch === true &&
        stu.aadhaarGenderMatch === true
          ? "MATCHED"
          : stu.aadhaarNameMatch === false ||
              stu.aadhaarDobMatch === false ||
              stu.aadhaarGenderMatch === false
            ? "MISMATCH"
            : "UNVERIFIED";

      generalRows.push({
        admissionNumber: stu.admissionNumber,
        studentIdentifier: stu.studentIdentifier || "",
        penNumber: stu.penNumber || "",
        penStatus: stu.penStatus,
        stateStudentCode: stu.stateStudentCode || "",
        firstName,
        lastName,
        dateOfBirth: dob,
        gender: stu.gender,
        category: stu.category,
        aadhaarLast4: stu.aadhaarLast4 || "",
        aadhaarParity: paritySummary,
        apaarConsentStatus: stu.apaarConsentStatus,
        apaarIdStatus: stu.apaarIdStatus,
        apaarId: redactedApaar ? "" : stu.apaarId || "",
        apaarNotes: redactedApaar ? "CONSENT_RESTRICTED" : stu.apaarNotes || "",
      });

      enrolmentRows.push({
        admissionNumber: stu.admissionNumber,
        admissionDate: admDate,
        className: cls?.displayName || "",
        sectionName: secName,
        rollNumber: stu.rollNumber || "",
        rollNumberStatus: stu.rollNumberStatus,
        udiseEnrolledUnder: stu.udiseEnrolledUnder || "",
        stateStudentCode: stu.stateStudentCode || "",
      });

      facilityRows.push({
        admissionNumber: stu.admissionNumber,
        className: cls?.displayName || "",
        rteApplicant: stu.rteApplicant ? "YES" : "NO",
        optInTransport: stu.optInTransport ? "YES" : "NO",
        optInHostel: stu.optInHostel ? "YES" : "NO",
      });

      const vocationalApplicable = isVocationalApplicableGrade(
        cls?.gradeLevel ?? null,
      );
      const missingList = readiness.sections
        .filter((s) => s.applicable && !s.ready)
        .map((s) => `${s.label}(${s.missingFields.join("|")})`)
        .join("; ");

      const fac = facilityMap.get(stu.id);
      vocationalRows.push({
        admissionNumber: stu.admissionNumber,
        className: cls?.displayName || "",
        vocationalApplicable: vocationalApplicable ? "YES (Class 9-12)" : "N/A",
        vocationalTradeSector: sanitizeForSpreadsheet(fac?.vocationalTradeSector || ""),
        vocationalJobRole: sanitizeForSpreadsheet(fac?.vocationalJobRole || ""),
        readinessPercent: `${readiness.scorePercent}%`,
        missingSections: missingList || "COMPLETE",
        sdmsProfileSyncAt: stu.sdmsProfileSyncAt
          ? new Date(stu.sdmsProfileSyncAt).toISOString()
          : "",
      });
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = "SchoolMitra SDMS Reconciliation Engine";
    wb.created = new Date();

    addStyledSheet(
      wb,
      "1. General Profile",
      [
        { key: "admissionNumber", header: "Admission Number", width: 18 },
        { key: "studentIdentifier", header: "Student ID", width: 18 },
        { key: "penNumber", header: "Student PEN", width: 16 },
        { key: "penStatus", header: "PEN Status", width: 20 },
        { key: "stateStudentCode", header: "State Student Code", width: 18 },
        { key: "firstName", header: "First Name", width: 18 },
        { key: "lastName", header: "Last Name", width: 18 },
        { key: "dateOfBirth", header: "Date of Birth", width: 14 },
        { key: "gender", header: "Gender", width: 10 },
        { key: "category", header: "Social Category", width: 14 },
        { key: "aadhaarLast4", header: "Aadhaar Last 4", width: 14 },
        { key: "aadhaarParity", header: "Aadhaar Parity", width: 16 },
        { key: "apaarConsentStatus", header: "APAAR Consent", width: 16 },
        { key: "apaarIdStatus", header: "APAAR Status", width: 20 },
        { key: "apaarId", header: "APAAR ID", width: 16 },
        { key: "apaarNotes", header: "Remarks", width: 28 },
      ],
      generalRows,
    );

    addStyledSheet(
      wb,
      "2. Enrolment Profile",
      [
        { key: "admissionNumber", header: "Admission Number", width: 18 },
        { key: "admissionDate", header: "Admission Date", width: 14 },
        { key: "className", header: "Class", width: 14 },
        { key: "sectionName", header: "Section", width: 12 },
        { key: "rollNumber", header: "Roll Number", width: 14 },
        { key: "rollNumberStatus", header: "Roll Status", width: 14 },
        { key: "udiseEnrolledUnder", header: "UDISE Enrolled Under", width: 20 },
        { key: "stateStudentCode", header: "State Student Code", width: 18 },
      ],
      enrolmentRows,
    );

    addStyledSheet(
      wb,
      "3. Facility Profile",
      [
        { key: "admissionNumber", header: "Admission Number", width: 18 },
        { key: "className", header: "Class", width: 14 },
        { key: "rteApplicant", header: "RTE Free Seat", width: 14 },
        { key: "optInTransport", header: "Transport Facility", width: 18 },
        { key: "optInHostel", header: "Hostel Facility", width: 16 },
      ],
      facilityRows,
    );

    addStyledSheet(
      wb,
      "4. Vocational & Sync",
      [
        { key: "admissionNumber", header: "Admission Number", width: 18 },
        { key: "className", header: "Class", width: 14 },
        { key: "vocationalApplicable", header: "Vocational Applicable", width: 22 },
        { key: "vocationalTradeSector", header: "Vocational Trade/Sector", width: 24 },
        { key: "vocationalJobRole", header: "Vocational Job Role", width: 24 },
        { key: "readinessPercent", header: "SDMS Readiness", width: 16 },
        { key: "missingSections", header: "Missing Details", width: 34 },
        { key: "sdmsProfileSyncAt", header: "Last SDMS Sync", width: 24 },
      ],
      vocationalRows,
    );

    const out = await wb.xlsx.writeBuffer();
    return Buffer.from(out);
  });
}

/**
 * Exports formula-injection-safe CSV aligned with SDMS columns (using penNumber, omitting refused/withdrawn APAAR).
 */
export async function exportSdmsCsv(
  schoolId: string,
  filters?: { sectionId?: string | undefined; academicYearId?: string | undefined },
): Promise<string> {
  return withTenant(schoolId, async (tx) => {
    const conditions = [
      eq(students.schoolId, schoolId),
      eq(students.isActive, true),
      isNull(students.deletedAt),
    ];
    if (filters?.sectionId) {
      conditions.push(eq(students.currentSectionId, filters.sectionId));
    }
    if (filters?.academicYearId) {
      conditions.push(eq(students.academicYearId, filters.academicYearId));
    }

    const [rows, clsRows, secRows, latestConsents] = await Promise.all([
      tx.query.students.findMany({
        where: and(...conditions),
        columns: {
          id: true,
          admissionNumber: true,
          studentIdentifier: true,
          rollNumber: true,
          rollNumberStatus: true,
          currentClassId: true,
          currentSectionId: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          dateOfBirth: true,
          gender: true,
          aadhaarLast4: true,
          penNumber: true,
          penStatus: true,
          stateStudentCode: true,
          udiseEnrolledUnder: true,
          apaarId: true,
          apaarIdStatus: true,
          apaarConsentStatus: true,
          apaarNotes: true,
        },
      }),
      tx.query.classes.findMany({
        where: eq(classes.schoolId, schoolId),
        columns: { id: true, displayName: true },
      }),
      tx.query.sections.findMany({
        where: eq(sections.schoolId, schoolId),
        columns: { id: true, name: true },
      }),
      loadConsentChoiceMap(schoolId, tx),
    ]);

    const classMap = new Map(clsRows.map((c) => [c.id, c.displayName]));
    const secMap = new Map(secRows.map((s) => [s.id, s.name]));

    const headerCols = [
      "admissionNumber",
      "studentIdentifier",
      "rollNumber",
      "rollNumberStatus",
      "className",
      "sectionName",
      "firstName",
      "lastName",
      "dateOfBirth",
      "gender",
      "aadhaarLast4",
      "penNumber",
      "penStatus",
      "stateStudentCode",
      "udiseEnrolledUnder",
      "apaarId",
      "apaarIdStatus",
      "apaarConsentStatus",
      "apaarNotes",
    ];

    const lines = [headerCols.map((h) => toCsvCell(h)).join(",")];

    for (const row of rows) {
      const firstName = (decryptData(row.firstNameEncrypted) || "").trim();
      const rawLast = (decryptData(row.lastNameEncrypted) || "").trim();
      const lastName = rawLast === "." ? "" : rawLast;
      const dob = row.dateOfBirth
        ? new Date(row.dateOfBirth).toISOString().slice(0, 10)
        : "";
      const redactedApaar = shouldRedactApaarForStudent(
        row,
        latestConsents.get(row.id),
      );

      const cells = [
        row.admissionNumber,
        row.studentIdentifier || "",
        row.rollNumber || "",
        row.rollNumberStatus,
        row.currentClassId ? classMap.get(row.currentClassId) || "" : "",
        row.currentSectionId ? secMap.get(row.currentSectionId) || "" : "",
        firstName,
        lastName,
        dob,
        row.gender,
        row.aadhaarLast4 || "",
        row.penNumber || "",
        row.penStatus,
        row.stateStudentCode || "",
        row.udiseEnrolledUnder || "",
        redactedApaar ? "" : row.apaarId || "",
        row.apaarIdStatus,
        row.apaarConsentStatus,
        redactedApaar ? "" : row.apaarNotes || "",
      ];

      lines.push(cells.map((v) => toCsvCell(v)).join(","));
    }

    return `${lines.join("\n")}\n`;
  });
}

export interface SdmsImportRowError {
  rowNumber: number;
  identifier: string;
  error: string;
}

export interface ImportSdmsReconciliationResult {
  success: boolean;
  totalRows: number;
  updatedCount: number;
  skippedCount: number;
  errors: SdmsImportRowError[];
  errorCode?: "FORBIDDEN" | "EMPTY_FILE" | "INVALID_XLSX";
  error?: string;
}

async function parseXlsxToNormalizedRows(
  base64Content: string,
): Promise<Record<string, string>[]> {
  const wb = new ExcelJS.Workbook();
  const buf = Buffer.from(base64Content, "base64");
  await wb.xlsx.load(buf as any);
  const sheet = wb.getWorksheet("1. General Profile") || wb.worksheets[0];
  if (!sheet || sheet.rowCount < 2) return [];

  const headerRow = sheet.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: true }, (cell, colIdx) => {
    headers[colIdx] = normalizeCsvHeader(cellToString(cell.value));
  });

  const rows: Record<string, string>[] = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const obj: Record<string, string> = {};
    let hasValue = false;
    row.eachCell({ includeEmpty: true }, (cell, colIdx) => {
      const hdr = headers[colIdx];
      if (!hdr) return;
      const val = cellToString(cell.value);
      if (val) hasValue = true;
      obj[hdr] = val;
    });
    if (hasValue) rows.push(obj);
  }
  return rows;
}

/**
 * Bulk UDISE+ SDMS XLSX/CSV reconciliation import.
 * Supports multi-header normalization, per-school PEN uniqueness across active & archived students,
 * consent-refusal/withdrawal redaction guardrails, ReDoS-safe APAAR validation, and per-row SQL SAVEPOINTs.
 */
export async function importSdmsReconciliation(
  schoolId: string,
  input: {
    fileType: "XLSX" | "CSV";
    fileContentBase64?: string | undefined;
    csvText?: string | undefined;
  },
  actor: IdentityActor,
  options?: { allowOverrideGenerated?: boolean | undefined },
  auditCtx?: IdentityAuditContext,
): Promise<ImportSdmsReconciliationResult> {
  if (!IMPORT_ROLES.has(actor.role)) {
    return {
      success: false,
      totalRows: 0,
      updatedCount: 0,
      skippedCount: 0,
      errors: [],
      errorCode: "FORBIDDEN",
      error:
        "Forbidden: Only School Admin or Principal may import UDISE+ SDMS reconciliation sheets.",
    };
  }

  let normalizedRows: Record<string, string>[] = [];
  if (input.fileType === "XLSX") {
    if (!input.fileContentBase64) {
      return {
        success: false,
        totalRows: 0,
        updatedCount: 0,
        skippedCount: 0,
        errors: [],
        errorCode: "EMPTY_FILE",
        error: "Uploaded XLSX file is empty.",
      };
    }
    try {
      normalizedRows = await parseXlsxToNormalizedRows(input.fileContentBase64);
    } catch {
      return {
        success: false,
        totalRows: 0,
        updatedCount: 0,
        skippedCount: 0,
        errors: [],
        errorCode: "INVALID_XLSX",
        error: "Could not parse uploaded XLSX workbook.",
      };
    }
  } else {
    const parsed = parseCsvText(input.csvText || "");
    normalizedRows = parsed.rows.map((raw) => {
      const map: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        map[normalizeCsvHeader(k)] = (v || "").trim();
      }
      return map;
    });
  }

  if (normalizedRows.length === 0) {
    return {
      success: false,
      totalRows: 0,
      updatedCount: 0,
      skippedCount: 0,
      errors: [],
      errorCode: "EMPTY_FILE",
      error: "No data rows found in reconciliation sheet.",
    };
  }

  return withTenant(schoolId, async (tx) => {
    const [settings, schoolStudents, latestConsents] = await Promise.all([
      getSchoolIdentitySettings(schoolId, tx),
      tx.query.students.findMany({
        where: eq(students.schoolId, schoolId),
        columns: {
          id: true,
          isActive: true,
          deletedAt: true,
          admissionNumber: true,
          dateOfBirth: true,
          penNumber: true,
          penStatus: true,
          stateStudentCode: true,
          udiseEnrolledUnder: true,
          apaarId: true,
          apaarIdStatus: true,
          apaarConsentStatus: true,
        },
      }),
      loadConsentChoiceMap(schoolId, tx),
    ]);

    const activeByPen = new Map<string, (typeof schoolStudents)[0]>();
    const activeByAdm = new Map<string, (typeof schoolStudents)[0]>();
    for (const s of schoolStudents) {
      if (s.deletedAt) continue;
      if (s.penNumber) activeByPen.set(s.penNumber.trim(), s);
      activeByAdm.set(s.admissionNumber.trim().toLowerCase(), s);
    }

    let updatedCount = 0;
    let skippedCount = 0;
    const errors: SdmsImportRowError[] = [];
    const now = new Date();
    const canOverride =
      Boolean(options?.allowOverrideGenerated) && actor.role === "PRINCIPAL";

    for (let idx = 0; idx < normalizedRows.length; idx++) {
      const r = normalizedRows[idx]!;
      const rowNumber = idx + 2;

      const rawPen = r.pennumber || r.studentpen || r.pen || "";
      const rawApaar = r.apaarid || r.abcapaarid || r.apaar || "";
      const rawAdm = r.admissionnumber || r.admissionno || r.admno || "";
      const rawDob = r.dateofbirth || r.dob || "";
      const rawStateCode = r.statestudentcode || r.statecode || "";
      const rawEnrolledUnder = r.udiseenrolledunder || r.enrolledunder || "";
      const rawStatus = (
        r.apaarstatus ||
        r.apaaridstatus ||
        r.status ||
        ""
      ).toUpperCase();
      const rawNotes = r.apaarnotes || r.notes || r.remarks || "";

      const rowIdentifier = rawPen || rawAdm || `Row ${rowNumber}`;

      if (rawPen && !PEN_NUMBER_REGEX.test(rawPen)) {
        skippedCount++;
        errors.push({
          rowNumber,
          identifier: rowIdentifier,
          error: `Invalid PEN '${rawPen}' (expected 11 digits).`,
        });
        continue;
      }

      if (rawApaar) {
        const fmt = validateApaarFormat(rawApaar, settings.apaarPrefixRegex);
        if (!fmt.valid) {
          skippedCount++;
          errors.push({
            rowNumber,
            identifier: rowIdentifier,
            error: fmt.error,
          });
          continue;
        }
      }

      let target: (typeof schoolStudents)[0] | undefined;
      if (rawAdm) {
        const admCandidate = activeByAdm.get(rawAdm.toLowerCase());
        if (admCandidate) {
          const parsedRowDob = normalizeDobIso(rawDob);
          const candidateDob = admCandidate.dateOfBirth
            ? new Date(admCandidate.dateOfBirth).toISOString().slice(0, 10)
            : null;
          if (!parsedRowDob || !candidateDob || parsedRowDob !== candidateDob) {
            skippedCount++;
            errors.push({
              rowNumber,
              identifier: rowIdentifier,
              error:
                "Admission number match requires matching Date of Birth (YYYY-MM-DD).",
            });
            continue;
          }
          target = admCandidate;
        } else if (rawPen) {
          target = activeByPen.get(rawPen);
        }
      } else if (rawPen) {
        target = activeByPen.get(rawPen);
      }

      if (!target) {
        skippedCount++;
        errors.push({
          rowNumber,
          identifier: rowIdentifier,
          error:
            "Student could not be matched by PEN or Admission # + Date of Birth.",
        });
        continue;
      }

      const latestConsent = latestConsents.get(target.id);
      const isConsentBlocked = shouldRedactApaarForStudent(target, latestConsent);
      if (isConsentBlocked && (rawApaar || rawStatus === "NOGEN" || rawStatus === "GENERATED")) {
        skippedCount++;
        errors.push({
          rowNumber,
          identifier: rowIdentifier,
          error:
            "Student consent is OPTION_B_REFUSED / WITHDRAWN; skipped APAAR update.",
        });
        continue;
      }

      const alreadyVerified =
        target.apaarIdStatus === "GENERATED" ||
        target.apaarIdStatus === "MANUAL_OVERRIDE";

      if (
        rawApaar &&
        alreadyVerified &&
        target.apaarId &&
        target.apaarId !== rawApaar &&
        !canOverride
      ) {
        skippedCount++;
        errors.push({
          rowNumber,
          identifier: rowIdentifier,
          error:
            "APAAR ID is already GENERATED; Principal override is required to overwrite.",
        });
        continue;
      }

      if (rawPen && target.penNumber !== rawPen) {
        const uniq = await checkTenantPenUnique(
          schoolId,
          rawPen,
          target.id,
          tx,
        );
        if (!uniq.unique) {
          skippedCount++;
          errors.push({
            rowNumber,
            identifier: rowIdentifier,
            error: PEN_EXISTS_MESSAGE,
          });
          continue;
        }
      }

      const updateFields: Record<string, unknown> = {
        updatedAt: now,
        sdmsProfileSyncAt: now,
      };
      let hasChange = false;

      if (rawPen && (target.penNumber !== rawPen || target.penStatus !== "VERIFIED")) {
        updateFields.penNumber = rawPen;
        updateFields.penStatus = "VERIFIED";
        hasChange = true;
      }
      if (rawStateCode && target.stateStudentCode !== rawStateCode) {
        updateFields.stateStudentCode = rawStateCode;
        hasChange = true;
      }
      if (rawEnrolledUnder && target.udiseEnrolledUnder !== rawEnrolledUnder) {
        updateFields.udiseEnrolledUnder = rawEnrolledUnder;
        hasChange = true;
      }
      if (rawApaar) {
        if (target.apaarId !== rawApaar || !alreadyVerified) {
          updateFields.apaarId = rawApaar;
          updateFields.apaarIdStatus =
            alreadyVerified && canOverride ? "MANUAL_OVERRIDE" : "GENERATED";
          updateFields.apaarVerifiedById = actor.userId;
          if (rawNotes) updateFields.apaarNotes = rawNotes;
          hasChange = true;
        }
      } else if (rawStatus === "NOGEN" && !isConsentBlocked) {
        updateFields.apaarIdStatus = "NOGEN";
        if (rawNotes) updateFields.apaarNotes = rawNotes;
        hasChange = true;
      } else if (rawStatus === "FAILED" && !isConsentBlocked) {
        updateFields.apaarIdStatus = "FAILED";
        if (rawNotes) updateFields.apaarNotes = rawNotes;
        hasChange = true;
      } else if (hasChange) {
        // Metadata/PEN synced cleanly
      }

      if (!hasChange) {
        skippedCount++;
        continue;
      }

      const spName = `sp_sdms_row_${idx}`;
      try {
        await tx.execute(sql.raw(`SAVEPOINT ${spName}`));
        await tx
          .update(students)
          .set(updateFields as any)
          .where(and(eq(students.id, target.id), eq(students.schoolId, schoolId)));
        await tx.execute(sql.raw(`RELEASE SAVEPOINT ${spName}`));

        if (rawPen) {
          activeByPen.set(rawPen, {
            ...target,
            penNumber: rawPen,
            penStatus: "VERIFIED",
          });
        }
        updatedCount++;
      } catch (rowErr) {
        await tx.execute(sql.raw(`ROLLBACK TO SAVEPOINT ${spName}`));
        skippedCount++;
        if (isPenUniqueViolation(rowErr)) {
          errors.push({
            rowNumber,
            identifier: rowIdentifier,
            error: PEN_EXISTS_MESSAGE,
          });
        } else {
          errors.push({
            rowNumber,
            identifier: rowIdentifier,
            error: "Failed to persist row due to database constraint.",
          });
        }
      }
    }

    if (updatedCount > 0) {
      await tx.insert(auditLogs).values({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "system@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "students",
        recordId: schoolId,
        purposeId: "apaar_identity",
        ipAddress: auditCtx?.ipAddress || "0.0.0.0",
        userAgent: auditCtx?.userAgent || "SdmsReconciliationService",
        metadata: {
          action: "SDMS_RECONCILIATION_IMPORTED",
          fileType: input.fileType,
          totalRows: normalizedRows.length,
          updatedCount,
          skippedCount,
          errorCount: errors.length,
        },
      });

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: schoolId,
        eventType: "SdmsReconciliationImportedEvent",
        payload: {
          schoolId,
          fileType: input.fileType,
          updatedCount,
          skippedCount,
          errorCount: errors.length,
          importedByUserId: actor.userId,
        },
        status: "PENDING",
      });
    }

    return {
      success: true,
      totalRows: normalizedRows.length,
      updatedCount,
      skippedCount,
      errors,
    };
  });
}

export interface ExportIdCardsResult {
  school: SchoolInfo & { udiseCode: string | null };
  cards: StudentIdCardData[];
}

/**
 * CBSE Circular 24.01.2025 ID Card dataset builder.
 * Guardrail: APAAR ID appears ONLY when verified AND consent GRANTED.
 * Consent refusal or withdrawal status is NEVER surfaced on student ID cards.
 */
export async function exportIdCardsData(
  schoolId: string,
  filters?: { sectionId?: string | undefined; academicYearId?: string | undefined },
): Promise<ExportIdCardsResult | null> {
  return withTenant(schoolId, async (tx) => {
    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: {
        name: true,
        address: true,
        city: true,
        state: true,
        phone: true,
        email: true,
        board: true,
        logoS3Key: true,
        udiseCode: true,
      },
    });
    if (!school) return null;

    const conditions = [
      eq(students.schoolId, schoolId),
      eq(students.isActive, true),
      isNull(students.deletedAt),
    ];
    if (filters?.sectionId) {
      conditions.push(eq(students.currentSectionId, filters.sectionId));
    }
    if (filters?.academicYearId) {
      conditions.push(eq(students.academicYearId, filters.academicYearId));
    }

    const [stuRows, clsRows, secRows, yearRows, latestConsents] = await Promise.all([
      tx.query.students.findMany({
        where: and(...conditions),
        columns: {
          id: true,
          academicYearId: true,
          admissionNumber: true,
          studentIdentifier: true,
          rollNumber: true,
          currentClassId: true,
          currentSectionId: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          dateOfBirth: true,
          bloodGroup: true,
          penNumber: true,
          apaarId: true,
          apaarIdStatus: true,
          apaarConsentStatus: true,
        },
      }),
      tx.query.classes.findMany({
        where: eq(classes.schoolId, schoolId),
        columns: { id: true, displayName: true },
      }),
      tx.query.sections.findMany({
        where: eq(sections.schoolId, schoolId),
        columns: { id: true, name: true },
      }),
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, schoolId),
        columns: { id: true, label: true },
      }),
      loadConsentChoiceMap(schoolId, tx),
    ]);

    const clsMap = new Map(clsRows.map((c) => [c.id, c.displayName]));
    const secMap = new Map(secRows.map((s) => [s.id, s.name]));
    const yearMap = new Map(yearRows.map((y) => [y.id, y.label]));

    const cards: StudentIdCardData[] = stuRows.map((s) => {
      const first = (decryptData(s.firstNameEncrypted) || "").trim();
      const rawLast = (decryptData(s.lastNameEncrypted) || "").trim();
      const name = `${first}${rawLast && rawLast !== "." ? ` ${rawLast}` : ""}`.trim();
      const latestConsent = latestConsents.get(s.id);
      const isApaarVerifiedAndConsented =
        !shouldRedactApaarForStudent(s, latestConsent) &&
        s.apaarConsentStatus === "GRANTED" &&
        (s.apaarIdStatus === "GENERATED" ||
          s.apaarIdStatus === "MANUAL_OVERRIDE") &&
        Boolean(s.apaarId);

      const ayName = yearMap.get(s.academicYearId) || "Active Year";
      const clsName = s.currentClassId ? clsMap.get(s.currentClassId) || "" : "";
      const secName = s.currentSectionId ? secMap.get(s.currentSectionId) || "" : "";

      return {
        studentId: s.id,
        name: name || s.admissionNumber,
        admissionNo: s.admissionNumber,
        studentIdentifier: s.studentIdentifier,
        penNumber: s.penNumber,
        apaarId: isApaarVerifiedAndConsented ? s.apaarId : null,
        rollNumber: s.rollNumber,
        className: clsName,
        section: secName || null,
        academicYear: ayName,
        bloodGroup: s.bloodGroup,
        dateOfBirth: s.dateOfBirth
          ? new Date(s.dateOfBirth).toISOString().slice(0, 10)
          : null,
        qrPayload: `SM-STU:${s.admissionNumber}:${ayName}${s.studentIdentifier ? `:${s.studentIdentifier}` : ""}`,
      };
    });

    const addressParts = [school.address, school.city, school.state].filter(Boolean);
    return {
      school: {
        name: school.name,
        address: addressParts.join(", ") || null,
        phone: school.phone,
        email: school.email,
        boardAffiliation: school.board,
        logoS3Key: school.logoS3Key,
        udiseCode: school.udiseCode ?? null,
      },
      cards,
    };
  });
}

export async function generateIdCardsPdfBuffer(
  schoolId: string,
  filters?: { sectionId?: string | undefined; academicYearId?: string | undefined },
): Promise<{
  pdfBase64: string;
  totalCards: number;
  cards: StudentIdCardData[];
} | null> {
  const data = await exportIdCardsData(schoolId, filters);
  if (!data) return null;
  if (data.cards.length === 0) {
    return { pdfBase64: "", totalCards: 0, cards: [] };
  }

  const doc = React.createElement(StudentIdCardPDF, {
    school: data.school,
    students: data.cards,
    includeBack: true,
  });
  const pdfBuffer = Buffer.from(await renderToBuffer(doc as any));
  return {
    pdfBase64: pdfBuffer.toString("base64"),
    totalCards: data.cards.length,
    cards: data.cards,
  };
}

export const SdmsReconciliationService = {
  exportSdmsWorkbookBuffer,
  exportSdmsCsv,
  importSdmsReconciliation,
  exportIdCardsData,
  generateIdCardsPdfBuffer,
};
