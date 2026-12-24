import { db } from "@schoolmitra/database";
import {
  schoolCounters,
  schools,
  staff,
  students,
  admissionApplications,
  transferCertificates,
  type EmployeeCodeConfig,
} from "@schoolmitra/database/schema";
import { sql, eq, and } from "drizzle-orm";
import { withTenant } from "./tenant";

export interface SequenceOptions {
  year?: number;
}

/**
 * Atomically increments and returns the next monotonic sequence value for a given school and counter key.
 * Enforces fail-closed RLS multi-tenant scoping.
 */
export async function getNextSequenceValue(
  schoolId: string,
  counterKey: string,
  tx?: any,
): Promise<number> {
  const executeFn = async (executor: any) => {
    // Ensure tenant RLS session context is set
    await executor.execute(sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`);

    const result = await executor.execute(sql`
      INSERT INTO "school_counters" (
        "id",
        "school_id",
        "counter_key",
        "last_value",
        "created_at",
        "updated_at"
      )
      VALUES (
        gen_random_uuid(),
        ${schoolId},
        ${counterKey},
        1,
        now(),
        now()
      )
      ON CONFLICT ("school_id", "counter_key")
      DO UPDATE SET
        "last_value" = "school_counters"."last_value" + 1,
        "updated_at" = now()
      RETURNING "last_value";
    `);

    const row = (result.rows || result)[0];
    if (!row || row.last_value === undefined) {
      throw new Error(`Failed to generate sequence for school ${schoolId} and key ${counterKey}`);
    }

    return Number(row.last_value);
  };

  if (tx) {
    return await executeFn(tx);
  }
  return await withTenant(schoolId, executeFn);
}

/**
 * Generates a collision-proof institutional admission number: ADM-YYYY-NNNN.
 * If concurrent execution triggers an index collision, retries up to maxRetries.
 */
export async function generateAdmissionNumber(
  schoolId: string,
  options: SequenceOptions = {},
  tx?: any,
  maxRetries = 5,
): Promise<string> {
  const executeFn = async (executor: any) => {
    await executor.execute(sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`);
    const year = options.year || new Date().getFullYear();
    const counterKey = `admission_${year}`;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const seq = await getNextSequenceValue(schoolId, counterKey, executor);
      const candidate = `ADM-${year}-${String(seq).padStart(4, "0")}`;

      const existing = await executor.query.students.findFirst({
        where: and(
          eq(students.schoolId, schoolId),
          eq(students.admissionNumber, candidate),
        ),
        columns: { id: true },
      });

      if (!existing) {
        return candidate;
      }
    }

    throw new Error(
      `Failed to generate unique admission number for school ${schoolId} after ${maxRetries} attempts`,
    );
  };

  if (tx) {
    return await executeFn(tx);
  }
  return await withTenant(schoolId, executeFn);
}

/**
 * Generates a collision-proof application number: APP/YYYY/NNNN.
 * If concurrent execution triggers an index collision, retries up to maxRetries.
 */
export async function generateApplicationNumber(
  schoolId: string,
  options: SequenceOptions = {},
  tx?: any,
  maxRetries = 5,
): Promise<string> {
  const executeFn = async (executor: any) => {
    await executor.execute(sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`);
    const year = options.year || new Date().getFullYear();
    const counterKey = `application_${year}`;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const seq = await getNextSequenceValue(schoolId, counterKey, executor);
      const candidate = `APP/${year}/${String(seq).padStart(4, "0")}`;

      const existing = await executor.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.schoolId, schoolId),
          eq(admissionApplications.applicationNumber, candidate),
        ),
        columns: { id: true },
      });

      if (!existing) {
        return candidate;
      }
    }

    throw new Error(
      `Failed to generate unique application number for school ${schoolId} after ${maxRetries} attempts`,
    );
  };

  if (tx) {
    return await executeFn(tx);
  }
  return await withTenant(schoolId, executeFn);
}

/**
 * Generates an atomic, collision-proof mid-year transfer application number: MID-YYYY-NNNN.
 * Uses school_counters key `mid_year_app:{year}` inside the caller transaction.
 */
export async function generateMidYearApplicationNumber(
  schoolId: string,
  options: SequenceOptions = {},
  tx?: any,
  maxRetries = 5,
): Promise<string> {
  const executeFn = async (executor: any) => {
    await executor.execute(sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`);
    const year = options.year || new Date().getFullYear();
    const counterKey = `mid_year_app:${year}`;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const seq = await getNextSequenceValue(schoolId, counterKey, executor);
      const candidate = `MID-${year}-${String(seq).padStart(4, "0")}`;

      const existing = await executor.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.schoolId, schoolId),
          eq(admissionApplications.applicationNumber, candidate),
        ),
        columns: { id: true },
      });

      if (!existing) {
        return candidate;
      }
    }

    throw new Error(
      `Failed to generate unique mid-year application number for school ${schoolId} after ${maxRetries} attempts`,
    );
  };

  if (tx) {
    return await executeFn(tx);
  }
  return await withTenant(schoolId, executeFn);
}

/**
 * Generates an atomic, collision-proof Transfer Certificate number: TC-YYYY-NNNN.
 * Uses school_counters key `tc:{year}` inside the caller transaction.
 * Duplicate TCs also call this to receive a fresh serial (never suffixing an old TC number).
 */
export async function generateTcNumber(
  schoolId: string,
  options: SequenceOptions = {},
  tx?: any,
  maxRetries = 5,
): Promise<string> {
  const executeFn = async (executor: any) => {
    await executor.execute(sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`);
    const year = options.year || new Date().getFullYear();
    const counterKey = `tc:${year}`;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const seq = await getNextSequenceValue(schoolId, counterKey, executor);
      const candidate = `TC-${year}-${String(seq).padStart(4, "0")}`;

      const existing = await executor.query.transferCertificates.findFirst({
        where: and(
          eq(transferCertificates.schoolId, schoolId),
          eq(transferCertificates.tcNumber, candidate),
        ),
        columns: { id: true },
      });

      if (!existing) {
        return candidate;
      }
    }

    throw new Error(
      `Failed to generate unique TC number for school ${schoolId} after ${maxRetries} attempts`,
    );
  };

  if (tx) {
    return await executeFn(tx);
  }
  return await withTenant(schoolId, executeFn);
}

// ─── Employee Code Generation & Preview ───────────────────────────────────────

export const DEFAULT_EMPLOYEE_ROLE_PREFIXES: Record<string, string> = {
  SUPER_ADMIN: "SUP",
  SCHOOL_ADMIN: "ADM",
  PRINCIPAL: "PRIN",
  HR_MANAGER: "HRM",
  EXAM_COORDINATOR: "EXM",
  TEACHER: "TCH",
  ACCOUNTANT: "ACC",
  LIBRARIAN: "LIB",
  TRANSPORT_MANAGER: "TRN",
  DRIVER: "DRV",
  STAFF: "STF",
};

const EXCLUDED_EMPLOYEE_CODE_ROLES = new Set(["PARENT", "STUDENT"]);

export function resolveEmployeeCodeConfig(
  rawConfig?: Partial<EmployeeCodeConfig> | null,
  schoolSlug?: string | null,
): EmployeeCodeConfig {
  const slugPrefix = (schoolSlug || "SM")
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase()
    .slice(0, 4) || "SM";

  const paddingRaw = Number(rawConfig?.sequencePadding ?? 4);
  const sequencePadding = Number.isFinite(paddingRaw)
    ? Math.min(6, Math.max(3, Math.trunc(paddingRaw)))
    : 4;

  const formatTemplate =
    rawConfig?.formatTemplate === "PREFIX_SEQ" ||
    rawConfig?.formatTemplate === "SCHOOL_PREFIX_SEQ"
      ? rawConfig.formatTemplate
      : "PREFIX_YEAR_SEQ";

  const schoolCodePrefix = (rawConfig?.schoolCodePrefix || slugPrefix)
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase()
    .slice(0, 6) || "SM";

  const mergedPrefixes: Record<string, string> = {
    ...DEFAULT_EMPLOYEE_ROLE_PREFIXES,
  };
  if (rawConfig?.rolePrefixes) {
    for (const [role, prefix] of Object.entries(rawConfig.rolePrefixes)) {
      const cleaned = String(prefix || "")
        .replace(/[^a-zA-Z0-9]/g, "")
        .toUpperCase()
        .slice(0, 6);
      if (cleaned) mergedPrefixes[role] = cleaned;
    }
  }

  return {
    formatTemplate,
    schoolCodePrefix,
    sequencePadding,
    yearlyReset: rawConfig?.yearlyReset ?? true,
    rolePrefixes: mergedPrefixes,
    allowManualOverride: rawConfig?.allowManualOverride ?? true,
  };
}

export function normalizeEmployeeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function getEmployeeRolePrefix(
  config: EmployeeCodeConfig,
  role?: string | null,
): string {
  const normalizedRole = (role || "STAFF").toUpperCase();
  if (EXCLUDED_EMPLOYEE_CODE_ROLES.has(normalizedRole)) {
    throw new Error(`Role ${normalizedRole} is excluded from employee code generation`);
  }
  return (
    config.rolePrefixes[normalizedRole] ||
    DEFAULT_EMPLOYEE_ROLE_PREFIXES[normalizedRole] ||
    config.rolePrefixes.STAFF ||
    "STF"
  );
}

export function formatEmployeeCodeCandidate(
  config: EmployeeCodeConfig,
  role: string,
  seq: number,
  year: number,
): string {
  const prefix = getEmployeeRolePrefix(config, role);
  const padded = String(seq).padStart(config.sequencePadding, "0");

  if (config.formatTemplate === "PREFIX_SEQ") {
    return `${prefix}-${padded}`;
  }
  if (config.formatTemplate === "SCHOOL_PREFIX_SEQ") {
    return `${config.schoolCodePrefix}-${prefix}-${padded}`;
  }
  return `${prefix}-${year}-${padded}`;
}

export function getEmployeeCounterKey(
  config: EmployeeCodeConfig,
  role: string,
  year: number,
): string {
  const prefix = getEmployeeRolePrefix(config, role);
  return config.yearlyReset ? `emp_code:${prefix}:${year}` : `emp_code:${prefix}`;
}

/**
 * Atomically generates a collision-proof employee code for any staff/internal role
 * (excluding PARENT and STUDENT), honoring the school's configured format and prefixes.
 */
export async function generateEmployeeCode(
  schoolId: string,
  role: string,
  options: SequenceOptions = {},
  tx?: any,
  maxRetries = 15,
): Promise<string> {
  const normalizedRole = (role || "STAFF").toUpperCase();
  if (EXCLUDED_EMPLOYEE_CODE_ROLES.has(normalizedRole)) {
    throw new Error(`Role ${normalizedRole} cannot be issued an employee code`);
  }

  const executeFn = async (executor: any) => {
    await executor.execute(sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`);
    const year = options.year || new Date().getFullYear();

    const schoolRow = await executor.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { slug: true, employeeCodeConfig: true },
    });

    const config = resolveEmployeeCodeConfig(
      schoolRow?.employeeCodeConfig,
      schoolRow?.slug,
    );
    const counterKey = getEmployeeCounterKey(config, normalizedRole, year);

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const seq = await getNextSequenceValue(schoolId, counterKey, executor);
      const candidate = formatEmployeeCodeCandidate(
        config,
        normalizedRole,
        seq,
        year,
      );

      const existing = await executor.query.staff.findFirst({
        where: and(
          eq(staff.schoolId, schoolId),
          sql`LOWER(${staff.employeeCode}) = LOWER(${candidate})`,
        ),
        columns: { id: true },
      });

      if (!existing) {
        return candidate;
      }
    }

    throw new Error(
      `Failed to generate unique employee code for school ${schoolId} and role ${normalizedRole} after ${maxRetries} attempts`,
    );
  };

  if (tx) {
    return await executeFn(tx);
  }
  return await withTenant(schoolId, executeFn);
}

/**
 * Non-mutating preview of the next employee code for UI display.
 * Does NOT increment school_counters.
 */
export async function previewNextEmployeeCode(
  schoolId: string,
  role: string,
  options: SequenceOptions = {},
  tx?: any,
): Promise<{
  previewCode: string;
  config: EmployeeCodeConfig;
  allowManualOverride: boolean;
}> {
  const normalizedRole = (role || "STAFF").toUpperCase();
  if (EXCLUDED_EMPLOYEE_CODE_ROLES.has(normalizedRole)) {
    throw new Error(`Role ${normalizedRole} is excluded from employee code preview`);
  }

  const executeFn = async (executor: any) => {
    await executor.execute(sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`);
    const year = options.year || new Date().getFullYear();

    const schoolRow = await executor.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { slug: true, employeeCodeConfig: true },
    });

    const config = resolveEmployeeCodeConfig(
      schoolRow?.employeeCodeConfig,
      schoolRow?.slug,
    );
    const counterKey = getEmployeeCounterKey(config, normalizedRole, year);

    const counter = await executor.query.schoolCounters.findFirst({
      where: and(
        eq(schoolCounters.schoolId, schoolId),
        eq(schoolCounters.counterKey, counterKey),
      ),
      columns: { lastValue: true },
    });

    let nextSeq = Number(counter?.lastValue ?? 0) + 1;
    let previewCode = formatEmployeeCodeCandidate(config, normalizedRole, nextSeq, year);

    // Advance preview past any manually-inserted collision up to 10 hops
    for (let i = 0; i < 10; i++) {
      const existing = await executor.query.staff.findFirst({
        where: and(
          eq(staff.schoolId, schoolId),
          sql`LOWER(${staff.employeeCode}) = LOWER(${previewCode})`,
        ),
        columns: { id: true },
      });
      if (!existing) break;
      nextSeq += 1;
      previewCode = formatEmployeeCodeCandidate(config, normalizedRole, nextSeq, year);
    }

    return {
      previewCode,
      config,
      allowManualOverride: config.allowManualOverride,
    };
  };

  if (tx) {
    return await executeFn(tx);
  }
  return await withTenant(schoolId, executeFn);
}
