import { sql, eq, and, inArray } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import * as schema from "@schoolmitra/database/schema";
import { sanitizeForSpreadsheet } from "./exportService";
import { decryptData } from "./encryption";

export type DataExportMode = "SAFE" | "FULL";

/**
 * Hard-coded Never-Export blocklist (snake_case DB column names).
 * These columns are stripped unconditionally in BOTH SAFE and FULL modes.
 */
export const NEVER_EXPORT_COLUMNS = new Set([
  "password_hash",
  "totp_secret",
  "session_token",
  "refresh_token",
  "endpoint",
  "p256dh",
  "auth",
  "secret_value",
  "nonce",
  "token_hash",
  "reset_token_hash",
  "hmac_signature",
  "two_factor_secret",
]);

/**
 * Columns redacted/masked in SAFE mode and decrypted/unmasked in FULL mode (only with Principal approval).
 */
const SENSITIVE_MASKED_COLUMNS = new Set([
  "first_name",
  "last_name",
  "middle_name",
  "full_name",
  "parent_name",
  "father_name",
  "mother_name",
  "guardian_name",
  "phone",
  "mobile",
  "parent_phone",
  "email",
  "parent_email",
  "address",
  "permanent_address",
  "aadhaar_number",
  "aadhaar_last4",
  "bank_account_number",
]);

function maskValue(colName: string, value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  if (colName.includes("mobile") || colName.includes("phone")) {
    return s.length > 4 ? `${"*".repeat(s.length - 4)}${s.slice(-4)}` : "****";
  }
  if (colName.includes("email")) {
    const [, domain] = s.split("@");
    return domain ? `***@${domain}` : "***@***";
  }
  if (colName.includes("aadhaar") || colName.includes("bank_account")) {
    return "[REDACTED_SAFE_MODE]";
  }
  if (s.length <= 1) return "*";
  return `${s[0]}***`;
}

function tryDecryptSafe(val: unknown): string {
  if (typeof val !== "string" || !val) return "";
  try {
    return decryptData(val) ?? "";
  } catch {
    return "[UNDECRYPTABLE]";
  }
}

export interface ExportTableSpec {
  moduleGroup: string;
  folder: string;
  tableName: string;
  table: any;
  scopeType: "GLOBAL" | "ACADEMIC_YEAR" | "FINANCIAL_YEAR" | "EXAM";
}

/**
 * Verified full-school export module registry mapping 1:1 to real Drizzle schema tables.
 */
export const SCHOOL_EXPORT_REGISTRY: ExportTableSpec[] = [
  // 01_school_profile (Global & Core Config)
  { moduleGroup: "01_school_profile", folder: "01_school_profile", tableName: "schools", table: schema.schools, scopeType: "GLOBAL" },
  { moduleGroup: "01_school_profile", folder: "01_school_profile", tableName: "academic_years", table: schema.academicYears, scopeType: "GLOBAL" },
  { moduleGroup: "01_school_profile", folder: "01_school_profile", tableName: "board_profiles", table: schema.boardProfiles, scopeType: "GLOBAL" },
  { moduleGroup: "01_school_profile", folder: "01_school_profile", tableName: "rooms", table: schema.rooms, scopeType: "GLOBAL" },
  { moduleGroup: "01_school_profile", folder: "01_school_profile", tableName: "roles", table: schema.roles, scopeType: "GLOBAL" },
  { moduleGroup: "01_school_profile", folder: "01_school_profile", tableName: "role_permissions", table: schema.rolePermissions, scopeType: "GLOBAL" },
  { moduleGroup: "01_school_profile", folder: "01_school_profile", tableName: "users", table: schema.users, scopeType: "GLOBAL" },
  { moduleGroup: "01_school_profile", folder: "01_school_profile", tableName: "user_roles", table: schema.userRoles, scopeType: "GLOBAL" },
  { moduleGroup: "01_school_profile", folder: "01_school_profile", tableName: "school_counters", table: schema.schoolCounters, scopeType: "GLOBAL" },

  // 02_admissions
  { moduleGroup: "02_admissions", folder: "02_admissions", tableName: "admission_applications", table: schema.admissionApplications, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "02_admissions", folder: "02_admissions", tableName: "admission_documents", table: schema.admissionDocuments, scopeType: "GLOBAL" },
  { moduleGroup: "02_admissions", folder: "02_admissions", tableName: "admission_workflow_steps", table: schema.admissionWorkflowSteps, scopeType: "GLOBAL" },
  { moduleGroup: "02_admissions", folder: "02_admissions", tableName: "waitlist", table: schema.waitlist, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "02_admissions", folder: "02_admissions", tableName: "entrance_assessments", table: schema.entranceAssessments, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "02_admissions", folder: "02_admissions", tableName: "entrance_scores", table: schema.entranceScores, scopeType: "GLOBAL" },

  // 03_students
  { moduleGroup: "03_students", folder: "03_students", tableName: "students", table: schema.students, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "03_students", folder: "03_students", tableName: "student_class_history", table: schema.studentClassHistory, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "03_students", folder: "03_students", tableName: "student_family_members", table: schema.studentFamilyMembers, scopeType: "GLOBAL" },
  { moduleGroup: "03_students", folder: "03_students", tableName: "alumni", table: schema.alumni, scopeType: "GLOBAL" },
  { moduleGroup: "03_students", folder: "03_students", tableName: "student_exit_requests", table: schema.studentExitRequests, scopeType: "GLOBAL" },
  { moduleGroup: "03_students", folder: "03_students", tableName: "transfer_certificates", table: schema.transferCertificates, scopeType: "GLOBAL" },
  { moduleGroup: "03_students", folder: "03_students", tableName: "scholar_register_entries", table: schema.scholarRegisterEntries, scopeType: "GLOBAL" },

  // 04_attendance
  { moduleGroup: "04_attendance", folder: "04_attendance", tableName: "student_attendance", table: schema.studentAttendance, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "04_attendance", folder: "04_attendance", tableName: "staff_attendance", table: schema.staffAttendance, scopeType: "GLOBAL" },

  // 05_academics
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "classes", table: schema.classes, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "sections", table: schema.sections, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "subjects", table: schema.subjects, scopeType: "GLOBAL" },
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "class_subjects", table: schema.classSubjects, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "class_boards", table: schema.classBoards, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "streams", table: schema.streams, scopeType: "GLOBAL" },
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "bell_schedule", table: schema.bellSchedule, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "timetable_periods", table: schema.timetablePeriods, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "timetable_substitutions", table: schema.timetableSubstitutions, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "assignments", table: schema.assignments, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "05_academics", folder: "05_academics", tableName: "assignment_submissions", table: schema.assignmentSubmissions, scopeType: "GLOBAL" },

  // 06_examinations
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "exam_types", table: schema.examTypes, scopeType: "GLOBAL" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "exams", table: schema.exams, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "exam_components", table: schema.examComponents, scopeType: "EXAM" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "exam_schedules", table: schema.examSchedules, scopeType: "EXAM" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "exam_room_allocations", table: schema.examRoomAllocations, scopeType: "EXAM" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "exam_room_invigilators", table: schema.examRoomInvigilators, scopeType: "GLOBAL" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "exam_seatings", table: schema.examSeatings, scopeType: "EXAM" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "mark_entries", table: schema.markEntries, scopeType: "EXAM" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "report_cards", table: schema.reportCards, scopeType: "EXAM" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "result_snapshots", table: schema.resultSnapshots, scopeType: "GLOBAL" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "question_bank", table: schema.questionBank, scopeType: "GLOBAL" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "question_papers", table: schema.questionPapers, scopeType: "GLOBAL" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "question_paper_items", table: schema.questionPaperItems, scopeType: "GLOBAL" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "board_registrations", table: schema.boardRegistrations, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "06_examinations", folder: "06_examinations", tableName: "board_result_imports", table: schema.boardResultImports, scopeType: "ACADEMIC_YEAR" },

  // 07_fees
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_heads", table: schema.feeHeads, scopeType: "GLOBAL" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_groups", table: schema.feeGroups, scopeType: "GLOBAL" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_structures", table: schema.feeStructures, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_installment_plans", table: schema.feeInstallmentPlans, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_installment_items", table: schema.feeInstallmentItems, scopeType: "GLOBAL" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_invoices", table: schema.feeInvoices, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_payments", table: schema.feePayments, scopeType: "GLOBAL" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_challans", table: schema.feeChallans, scopeType: "ACADEMIC_YEAR" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_due_slips", table: schema.feeDueSlips, scopeType: "GLOBAL" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_carry_forwards", table: schema.feeCarryForwards, scopeType: "GLOBAL" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "student_fee_advances", table: schema.studentFeeAdvances, scopeType: "GLOBAL" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_concessions", table: schema.feeConcessions, scopeType: "GLOBAL" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_refunds", table: schema.feeRefunds, scopeType: "GLOBAL" },
  { moduleGroup: "07_fees", folder: "07_fees", tableName: "fee_audit_logs", table: schema.feeAuditLogs, scopeType: "GLOBAL" },

  // 08_accounts
  { moduleGroup: "08_accounts", folder: "08_accounts", tableName: "chart_of_accounts", table: schema.chartOfAccounts, scopeType: "GLOBAL" },
  { moduleGroup: "08_accounts", folder: "08_accounts", tableName: "bank_accounts", table: schema.bankAccounts, scopeType: "GLOBAL" },
  { moduleGroup: "08_accounts", folder: "08_accounts", tableName: "fiscal_periods", table: schema.fiscalPeriods, scopeType: "FINANCIAL_YEAR" },
  { moduleGroup: "08_accounts", folder: "08_accounts", tableName: "vouchers", table: schema.vouchers, scopeType: "FINANCIAL_YEAR" },
  { moduleGroup: "08_accounts", folder: "08_accounts", tableName: "voucher_lines", table: schema.voucherLines, scopeType: "GLOBAL" },
  { moduleGroup: "08_accounts", folder: "08_accounts", tableName: "account_ledger_transactions", table: schema.accountLedgerTransactions, scopeType: "FINANCIAL_YEAR" },
  { moduleGroup: "08_accounts", folder: "08_accounts", tableName: "bank_reconciliation_items", table: schema.bankReconciliationItems, scopeType: "GLOBAL" },

  // 09_hr_payroll
  { moduleGroup: "09_hr_payroll", folder: "09_hr_payroll", tableName: "departments", table: schema.departments, scopeType: "GLOBAL" },
  { moduleGroup: "09_hr_payroll", folder: "09_hr_payroll", tableName: "designations", table: schema.designations, scopeType: "GLOBAL" },
  { moduleGroup: "09_hr_payroll", folder: "09_hr_payroll", tableName: "staff", table: schema.staff, scopeType: "GLOBAL" },
  { moduleGroup: "09_hr_payroll", folder: "09_hr_payroll", tableName: "leave_types", table: schema.leaveTypes, scopeType: "GLOBAL" },
  { moduleGroup: "09_hr_payroll", folder: "09_hr_payroll", tableName: "leave_requests", table: schema.leaveRequests, scopeType: "GLOBAL" },
  { moduleGroup: "09_hr_payroll", folder: "09_hr_payroll", tableName: "salary_components", table: schema.salaryComponents, scopeType: "GLOBAL" },
  { moduleGroup: "09_hr_payroll", folder: "09_hr_payroll", tableName: "payroll_runs", table: schema.payrollRuns, scopeType: "GLOBAL" },
  { moduleGroup: "09_hr_payroll", folder: "09_hr_payroll", tableName: "payslips", table: schema.payslips, scopeType: "GLOBAL" },

  // 10_library
  { moduleGroup: "10_library", folder: "10_library", tableName: "books", table: schema.books, scopeType: "GLOBAL" },
  { moduleGroup: "10_library", folder: "10_library", tableName: "book_copies", table: schema.bookCopies, scopeType: "GLOBAL" },
  { moduleGroup: "10_library", folder: "10_library", tableName: "library_members", table: schema.libraryMembers, scopeType: "GLOBAL" },
  { moduleGroup: "10_library", folder: "10_library", tableName: "book_issues", table: schema.bookIssues, scopeType: "GLOBAL" },
  { moduleGroup: "10_library", folder: "10_library", tableName: "book_fines", table: schema.bookFines, scopeType: "GLOBAL" },

  // 11_transport
  { moduleGroup: "11_transport", folder: "11_transport", tableName: "vehicles", table: schema.vehicles, scopeType: "GLOBAL" },
  { moduleGroup: "11_transport", folder: "11_transport", tableName: "routes", table: schema.routes, scopeType: "GLOBAL" },
  { moduleGroup: "11_transport", folder: "11_transport", tableName: "route_stops", table: schema.routeStops, scopeType: "GLOBAL" },
  { moduleGroup: "11_transport", folder: "11_transport", tableName: "drivers", table: schema.drivers, scopeType: "GLOBAL" },
  { moduleGroup: "11_transport", folder: "11_transport", tableName: "student_bus_passes", table: schema.studentBusPasses, scopeType: "GLOBAL" },
  { moduleGroup: "11_transport", folder: "11_transport", tableName: "stop_change_requests", table: schema.stopChangeRequests, scopeType: "GLOBAL" },

  // 12_hostel_inventory
  { moduleGroup: "12_hostel_inventory", folder: "12_hostel_inventory", tableName: "hostel_rooms", table: schema.hostelRooms, scopeType: "GLOBAL" },
  { moduleGroup: "12_hostel_inventory", folder: "12_hostel_inventory", tableName: "hostel_allocations", table: schema.hostelAllocations, scopeType: "GLOBAL" },
  { moduleGroup: "12_hostel_inventory", folder: "12_hostel_inventory", tableName: "visitor_logs", table: schema.visitorLogs, scopeType: "GLOBAL" },
  { moduleGroup: "12_hostel_inventory", folder: "12_hostel_inventory", tableName: "assets", table: schema.assets, scopeType: "GLOBAL" },
  { moduleGroup: "12_hostel_inventory", folder: "12_hostel_inventory", tableName: "inventory_items", table: schema.inventoryItems, scopeType: "GLOBAL" },
  { moduleGroup: "12_hostel_inventory", folder: "12_hostel_inventory", tableName: "purchase_orders", table: schema.purchaseOrders, scopeType: "GLOBAL" },
  { moduleGroup: "12_hostel_inventory", folder: "12_hostel_inventory", tableName: "stock_movements", table: schema.stockMovements, scopeType: "GLOBAL" },

  // 13_communication (push tokens omitted)
  { moduleGroup: "13_communication", folder: "13_communication", tableName: "notices", table: schema.notices, scopeType: "GLOBAL" },
  { moduleGroup: "13_communication", folder: "13_communication", tableName: "notice_acknowledgments", table: schema.noticeAcknowledgments, scopeType: "GLOBAL" },
  { moduleGroup: "13_communication", folder: "13_communication", tableName: "events", table: schema.events, scopeType: "GLOBAL" },
  { moduleGroup: "13_communication", folder: "13_communication", tableName: "ptm_events", table: schema.ptmEvents, scopeType: "GLOBAL" },
  { moduleGroup: "13_communication", folder: "13_communication", tableName: "ptm_bookings", table: schema.ptmBookings, scopeType: "GLOBAL" },
  { moduleGroup: "13_communication", folder: "13_communication", tableName: "sms_logs", table: schema.smsLogs, scopeType: "GLOBAL" },
  { moduleGroup: "13_communication", folder: "13_communication", tableName: "email_logs", table: schema.emailLogs, scopeType: "GLOBAL" },

  // 14_dpdp_and_rollover
  { moduleGroup: "14_dpdp_and_rollover", folder: "14_dpdp_and_rollover", tableName: "consent_records", table: schema.consentRecords, scopeType: "GLOBAL" },
  { moduleGroup: "14_dpdp_and_rollover", folder: "14_dpdp_and_rollover", tableName: "rights_requests", table: schema.rightsRequests, scopeType: "GLOBAL" },
  { moduleGroup: "14_dpdp_and_rollover", folder: "14_dpdp_and_rollover", tableName: "dpdp_grievances", table: schema.dpdpGrievances, scopeType: "GLOBAL" },
  { moduleGroup: "14_dpdp_and_rollover", folder: "14_dpdp_and_rollover", tableName: "rollover_runs", table: schema.rolloverRuns, scopeType: "GLOBAL" },
  { moduleGroup: "14_dpdp_and_rollover", folder: "14_dpdp_and_rollover", tableName: "rollover_student_decisions", table: schema.rolloverStudentDecisions, scopeType: "GLOBAL" },
];

/**
 * Generates raw snake_case column metadata and enum definitions directly from Drizzle schema.
 */
export function buildDataDictionary(): {
  tables: Record<string, Array<{ column: string; dataType: string; notNull: boolean }>>;
  enums: Record<string, string[]>;
} {
  const tables: Record<string, Array<{ column: string; dataType: string; notNull: boolean }>> = {};
  for (const spec of SCHOOL_EXPORT_REGISTRY) {
    const cfg = getTableConfig(spec.table);
    tables[spec.tableName] = cfg.columns
      .filter((c) => !NEVER_EXPORT_COLUMNS.has(c.name))
      .map((c) => ({
        column: c.name,
        dataType: c.dataType,
        notNull: c.notNull,
      }));
  }

  const enums: Record<string, string[]> = {};
  for (const [expName, expVal] of Object.entries(schema)) {
    if (expVal && typeof expVal === "function" && "enumName" in expVal && "enumValues" in expVal) {
      enums[(expVal as any).enumName || expName] = [...((expVal as any).enumValues || [])];
    }
  }

  return { tables, enums };
}

/**
 * Transforms a raw database row (snake_case columns) according to Never-Export rules & SAFE/FULL PII mode.
 */
export function sanitizeExportRow(
  rawRow: Record<string, unknown>,
  mode: DataExportMode,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [colName, rawVal] of Object.entries(rawRow)) {
    if (NEVER_EXPORT_COLUMNS.has(colName)) continue;

    if (colName.endsWith("_search_hash")) {
      if (mode === "SAFE") continue;
      out[colName] = rawVal;
      continue;
    }

    if (colName.endsWith("_encrypted")) {
      if (mode === "SAFE") {
        out[colName] = "[REDACTED_SAFE_MODE]";
      } else {
        out[colName] = tryDecryptSafe(rawVal);
      }
      continue;
    }

    if (mode === "SAFE" && SENSITIVE_MASKED_COLUMNS.has(colName)) {
      out[colName] = maskValue(colName, rawVal);
      continue;
    }

    out[colName] = rawVal;
  }
  return out;
}

export function rowsToCsvWithRawHeaders(
  rows: Array<Record<string, unknown>>,
  columns: string[],
): string {
  const BOM = "\uFEFF";
  const headerLine = columns.map((c) => `"${sanitizeForSpreadsheet(c).replace(/"/g, '""')}"`).join(",");
  const lines = rows.map((row) =>
    columns
      .map((col) => {
        const val = row[col];
        const formatted =
          val instanceof Date
            ? val.toISOString()
            : typeof val === "object" && val !== null
              ? JSON.stringify(val)
              : val;
        const safe = sanitizeForSpreadsheet(formatted);
        return `"${safe.replace(/"/g, '""')}"`;
      })
      .join(","),
  );
  return BOM + [headerLine, ...lines].join("\r\n");
}

function buildSchoolFilterSql(
  tableName: string,
  hasSchoolId: boolean,
  schoolId: string,
  academicYearIds?: string[] | null,
  hasAcademicYearId?: boolean,
) {
  if (hasSchoolId && hasAcademicYearId && academicYearIds && academicYearIds.length > 0) {
    const idList = sql.join(academicYearIds.map((id) => sql`${id}::uuid`), sql`, `);
    return sql`${sql.identifier(tableName)}.school_id = ${schoolId}::uuid AND (${sql.identifier(tableName)}.academic_year_id IS NULL OR ${sql.identifier(tableName)}.academic_year_id IN (${idList}))`;
  }
  if (hasSchoolId) {
    return sql`${sql.identifier(tableName)}.school_id = ${schoolId}::uuid`;
  }
  if (tableName === "schools") {
    return sql`${sql.identifier(tableName)}.id = ${schoolId}::uuid`;
  }
  return sql`1 = 1`;
}

/**
 * Estimates per-table row counts inside withTenant before starting a job.
 */
export async function estimateExportCounts(
  tx: any,
  schoolId: string,
  scopeYears: "ALL" | string[],
): Promise<Record<string, number>> {
  const yearFilter = scopeYears === "ALL" ? null : scopeYears;
  const counts: Record<string, number> = {};

  for (const spec of SCHOOL_EXPORT_REGISTRY) {
    const cfg = getTableConfig(spec.table);
    const colNames = new Set(cfg.columns.map((c) => c.name));
    const whereClause = buildSchoolFilterSql(
      spec.tableName,
      colNames.has("school_id"),
      schoolId,
      yearFilter,
      colNames.has("academic_year_id"),
    );
    const res = await tx.execute(
      sql`SELECT count(*)::int AS cnt FROM ${sql.identifier(spec.tableName)} WHERE ${whereClause}`,
    );
    const rows = (res as any).rows ?? res;
    counts[spec.tableName] = Number(rows[0]?.cnt ?? 0);
  }
  return counts;
}

/**
 * Verifies post-export row counts against fresh DB COUNT(*) queries.
 */
export async function verifyExportCounts(
  tx: any,
  schoolId: string,
  scopeYears: "ALL" | string[],
  exportedCounts: Record<string, number>,
): Promise<{
  verifiedAt: string;
  discrepancies: Array<{
    module: string;
    table: string;
    expectedDbCount: number;
    exportedCount: number;
    delta: number;
  }>;
  totalDiscrepancies: number;
}> {
  const expectedCounts = await estimateExportCounts(tx, schoolId, scopeYears);
  const discrepancies: Array<{
    module: string;
    table: string;
    expectedDbCount: number;
    exportedCount: number;
    delta: number;
  }> = [];

  for (const spec of SCHOOL_EXPORT_REGISTRY) {
    const expectedDbCount = expectedCounts[spec.tableName] ?? 0;
    const exportedCount = exportedCounts[spec.tableName] ?? 0;
    const delta = expectedDbCount - exportedCount;
    if (delta !== 0) {
      discrepancies.push({
        module: spec.moduleGroup,
        table: spec.tableName,
        expectedDbCount,
        exportedCount,
        delta,
      });
    }
  }

  return {
    verifiedAt: new Date().toISOString(),
    discrepancies,
    totalDiscrepancies: discrepancies.length,
  };
}
