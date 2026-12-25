import { withTenant, withAuthContext } from "@schoolmitra/database";
import { computeMobileSearchHash } from "../auth/mobilePasswordResetService";
import {
  staff,
  salaryTemplates,
  staffDocuments,
  staffLoans,
  leaveBalances,
  leaveRequests,
  leaveTypes,
  salaryComponents,
  payrollRuns,
  payslips,
  users,
  userRoles,
  roles,
  academicYears,
  staffAttendance,
  designations,
  departments,
  classSubjects,
  sectionSubjectTeachers,
  classTeacherAssignments,
  timetablePeriods,
  sections,
  persons,
  domainEvents,
  schools,
  type EmployeeCodeConfig,
} from "@schoolmitra/database/schema";
import { eq, and, gte, lte, sql, asc } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { getClientRequestContext } from "@/lib/requestContext";
import { encryptData, decryptData, computeSearchHash } from "@/lib/encryption";
import { z } from "zod";
import {
  runPayrollCalculations,
  calculateStaffPayroll,
  generatePfEcrFile,
  type ProcessedPayrollRecord,
} from "@/lib/payrollEngine";
import bcrypt from "bcryptjs";
import {
  HR_DEPARTMENT_PRESET_MAP,
  isLoginEnabledStaffRole,
} from "@schoolmitra/validators";
import { dispatchRoleOnboardingCredentials } from "@/lib/notifications/roleOnboardingDispatch";
import { computeSalaryBreakdown } from "@/lib/salaryCalculator";
import {
  ROLE_CONFIGS,
  ROLE_ASSIGNMENT_AUTHORITY,
  type UserRole,
} from "@/lib/roleConfig";
import { generateRoleTempPassword } from "@/lib/tempPassword";
import { clearTeacherScopeCache } from "@/lib/teacherEventEngine/scopeResolver";
import {
  generateEmployeeCode,
  previewNextEmployeeCode,
  normalizeEmployeeCode,
  resolveEmployeeCodeConfig,
} from "@/lib/sequenceGenerator";
import { postPayrollApprovalVoucher } from "@/lib/erpAccountingPostingService";
import { insertTenantAuditLogSafely } from "@/lib/auditLogger";
import { invalidateTeachingStaffCache } from "./teachingStaffService";
import {
  upsertClassTeacherAssignmentCore,
  setClassSubjectLead,
} from "./teacherAllocationCore";

async function logHrAudit(
  ctx: { userId: string; schoolId: string | null; role: string },
  action: "READ" | "WRITE" | "DELETE",
  tableName: string,
  recordId: string,
  metadata?: any,
) {
  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId: ctx.schoolId,
    userId: ctx.userId,
    userEmail: "[audit-system]",
    userRole: ctx.role,
    action,
    tableName,
    recordId,
    purposeId: metadata?.purposeId || "hr_records",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: metadata || {},
  });
}

function maskEmail(raw: string | null | undefined): string {
  if (!raw) return "";
  const at = raw.indexOf("@");
  if (at <= 0) return "****";
  const local = raw.slice(0, at);
  const domain = raw.slice(at);
  return `${local[0]}***${domain}`;
}

// ─── Staff PII Reveal (DPDP Restricted & Tenant-Scoped) ──────────────────────
export async function revealStaffPii(
  staffId: string,
  field: "pan" | "bank" | "all" | string,
) {
  try {
    const ctx = await requireAuth([
      "HR_MANAGER",
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const staffRecord = await withTenant(school.id, async (tx) =>
      tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
      }),
    );

    if (!staffRecord)
      return { success: false, message: "Staff not found or access denied." };

    let decrypted = "";
    let data: any = undefined;

    if (field === "pan") {
      decrypted = decryptData(staffRecord.panEncrypted) ?? "—";
    } else if (field === "bank") {
      const acc = decryptData(staffRecord.bankAccountEncrypted) ?? "—";
      const ifsc = decryptData(staffRecord.bankIfscEncrypted) ?? "—";
      const bank = decryptData(staffRecord.bankNameEncrypted) ?? "—";
      decrypted = `${bank} | A/C: ${acc} | IFSC: ${ifsc}`;
    } else {
      const pan = decryptData(staffRecord.panEncrypted) ?? "—";
      const bankName = decryptData(staffRecord.bankNameEncrypted) ?? "—";
      const bankAccount = decryptData(staffRecord.bankAccountEncrypted) ?? "—";
      const bankIfsc = decryptData(staffRecord.bankIfscEncrypted) ?? "—";
      data = { pan, bankName, bankAccount, bankIfsc };
      decrypted = `PAN: ${pan} | Bank: ${bankName}`;
    }

    await logHrAudit(ctx, "READ", "staff", staffId, { revealedField: field });

    return { success: true, decrypted, data };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// ─── HR Dashboard SSR Data ────────────────────────────────────────────────────
export async function getHrDashboardData() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "HR_MANAGER",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  const data = await withTenant(schoolId, async (tx) => {
    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.isActive, true),
        eq(academicYears.schoolId, schoolId),
      ),
    });
    const schoolRow = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
    });
    const allStaff = await tx.query.staff.findMany({
      where: eq(staff.schoolId, schoolId),
      with: {
        user: true,
        department: true,
        designation: true,
      },
      orderBy: (t, { desc: descFn }) => [descFn(t.createdAt)],
    });
    const allDepartments = await tx.query.departments.findMany({
      where: eq(departments.schoolId, schoolId),
      with: {
        hod: true,
        staff: true,
        designations: true,
      },
      orderBy: (t, { asc: ascFn }) => [ascFn(t.name)],
    });
    const allDesignations = await tx.query.designations.findMany({
      where: eq(designations.schoolId, schoolId),
      with: {
        department: true,
        staff: true,
      },
      orderBy: (t, { asc: ascFn }) => [ascFn(t.name)],
    });
    const allLeaveTypes = await tx.query.leaveTypes.findMany({
      where: eq(leaveTypes.schoolId, schoolId),
    });
    const allLeaveRequests = await tx.query.leaveRequests.findMany({
      where: eq(leaveRequests.schoolId, schoolId),
      with: {
        staff: true,
        leaveType: true,
      },
      orderBy: (t, { desc: descFn }) => [descFn(t.createdAt)],
    });
    const allSalaryTemplates = await tx.query.salaryTemplates.findMany({
      where: eq(salaryTemplates.schoolId, schoolId),
      orderBy: (t, { desc: descFn }) => [descFn(t.createdAt)],
    });
    const allPayrollRuns = await tx.query.payrollRuns.findMany({
      where: eq(payrollRuns.schoolId, schoolId),
      orderBy: (t, { desc: descFn }) => [descFn(t.month)],
    });
    const classTeacherRows = await tx.query.classTeacherAssignments.findMany({
      where: and(
        eq(classTeacherAssignments.schoolId, schoolId),
        eq(classTeacherAssignments.isActive, true),
      ),
      with: {
        section: { with: { class: true } },
      },
    });
    const subjectTeacherRows = await tx.query.sectionSubjectTeachers.findMany({
      where: and(
        eq(sectionSubjectTeachers.schoolId, schoolId),
        eq(sectionSubjectTeachers.isActive, true),
      ),
    });
    const allSections = await tx.query.sections.findMany({
      where: and(eq(sections.schoolId, schoolId), eq(sections.isActive, true)),
    });

    return {
      activeYear,
      school: schoolRow,
      allStaff,
      allDepartments,
      allDesignations,
      allLeaveTypes,
      allLeaveRequests,
      allSalaryTemplates,
      allPayrollRuns,
      classTeacherRows,
      subjectTeacherRows,
      allSections,
    };
  });

  const decryptField = (
    val: string | null | undefined,
    recordId: string,
    fieldName: string,
  ) => {
    if (!val) return "";
    try {
      const out = decryptData(val);
      if (out === null || out === "") {
        const keyVer = val.split(":")[0] === "v2" ? val.split(":")[1] || "unknown" : "legacy";
        console.warn("[HR decryptField] Decryption returned empty", { recordId, fieldName, keyVer });
        return "";
      }
      return out;
    } catch (err: unknown) {
      const keyVer = val.split(":")[0] === "v2" ? val.split(":")[1] || "unknown" : "legacy";
      console.warn("[HR decryptField] Decryption failed", {
        recordId,
        fieldName,
        keyVer,
        code: (err as { code?: string })?.code || "DECRYPT_ERROR",
      });
      return "";
    }
  };

  const decryptedStaff = data.allStaff.map((s) => ({
    id: s.id,
    schoolId: s.schoolId,
    userId: s.userId,
    employeeCode: s.employeeCode,
    departmentId: s.departmentId,
    designationId: s.designationId,
    department: s.department,
    designation: s.designation,
    contractType: s.contractType,
    joiningDate: s.joiningDate,
    relievingDate: s.relievingDate,
    separationType: s.separationType,
    legalHold: s.legalHold,
    photoS3Key: s.photoS3Key,
    qualification: s.qualification,
    experience: s.experience,
    aadhaarLast4: s.aadhaarLast4,
    hasPan: Boolean(s.panEncrypted),
    hasBankDetails: Boolean(s.bankAccountEncrypted),
    isActive: s.user?.isActive ?? true,
    user: s.user ? { id: s.user.id, isActive: s.user.isActive } : null,
    firstName: decryptField(s.firstNameEncrypted, s.id, "firstName"),
    lastName: decryptField(s.lastNameEncrypted, s.id, "lastName"),
    mobile: decryptField(s.mobileEncrypted, s.id, "mobile"),
    email: maskEmail(decryptField(s.emailEncrypted, s.id, "email") || s.user?.email || null),
  }));

  const totalSections = data.allSections.length;
  const sectionsWithClassTeacher = new Set(
    data.classTeacherRows.map((r) => r.sectionId),
  ).size;
  const uniqueSubjectAllocatedTeachers = new Set(
    data.subjectTeacherRows.map((r) => r.teacherId),
  ).size;

  const teacherAllocSummary: Record<
    string,
    { classTeacherOf: string[]; subjectCount: number }
  > = {};
  for (const row of data.classTeacherRows) {
    const label = row.section
      ? `${row.section.class?.displayName ?? ""} ${row.section.name ?? ""}`.trim()
      : row.sectionId;
    if (!teacherAllocSummary[row.teacherId]) {
      teacherAllocSummary[row.teacherId] = {
        classTeacherOf: [],
        subjectCount: 0,
      };
    }
    teacherAllocSummary[row.teacherId]!.classTeacherOf.push(label);
  }
  for (const row of data.subjectTeacherRows) {
    if (!teacherAllocSummary[row.teacherId]) {
      teacherAllocSummary[row.teacherId] = {
        classTeacherOf: [],
        subjectCount: 0,
      };
    }
    teacherAllocSummary[row.teacherId]!.subjectCount += 1;
  }

  const allocStats = {
    totalSections,
    sectionsWithClassTeacher,
    sectionsWithoutClassTeacher: totalSections - sectionsWithClassTeacher,
    uniqueSubjectAllocatedTeachers,
  };

  const departmentsWithCounts = data.allDepartments.map((d) => ({
    ...d,
    staffCount: d.staff?.filter((s) => s.isActive).length ?? 0,
    totalStaffCount: d.staff?.length ?? 0,
    designationsCount: d.designations?.filter((des) => des.isActive).length ?? 0,
  }));

  const designationsWithCounts = data.allDesignations.map((d) => ({
    ...d,
    staffCount: d.staff?.filter((s) => s.isActive).length ?? 0,
  }));

  return {
    activeYear: data.activeYear ?? null,
    school: data.school ?? null,
    staffList: decryptedStaff,
    departments: departmentsWithCounts,
    designations: designationsWithCounts,
    leaveTypes: data.allLeaveTypes,
    leaveRequests: data.allLeaveRequests,
    salaryTemplates: data.allSalaryTemplates,
    payrollRuns: data.allPayrollRuns,
    allocStats,
    teacherAllocSummary,
  };
}

export async function getPayrollRunPageData() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "HR_MANAGER",
  ] as const);
  const school = await requireSchool(ctx);

  const { schoolTemplates, staffList, activeLoans } = await withTenant(
    school.id,
    async (tx) => {
      const t = await tx.query.salaryTemplates.findMany({
        where: and(
          eq(salaryTemplates.schoolId, school.id),
          eq(salaryTemplates.isActive, true),
        ),
      });
      const st = await tx.query.staff.findMany({
        where: and(eq(staff.schoolId, school.id), eq(staff.isActive, true)),
        with: {
          department: true,
          designation: true,
        },
        limit: 50,
      });
      const loans = await tx.query.staffLoans.findMany({
        where: and(
          eq(staffLoans.schoolId, school.id),
          eq(staffLoans.status, "ACTIVE"),
        ),
      });
      return { schoolTemplates: t, staffList: st, activeLoans: loans };
    },
  );

  const defaultTemplate = schoolTemplates[0]
    ? {
        basicPercent: Number(schoolTemplates[0].basicPercent),
        daPercent: Number(schoolTemplates[0].daPercent),
        hraPercent: Number(schoolTemplates[0].hraPercent),
        pfEmployeePercent: Number(schoolTemplates[0].pfEmployeePercent),
        pfEmployerPercent: Number(schoolTemplates[0].pfEmployerPercent),
        esiApplicable: schoolTemplates[0].esiApplicable,
        professionalTaxState: schoolTemplates[0].professionalTaxState,
      }
    : {
        basicPercent: 50,
        daPercent: 10,
        hraPercent: 20,
        pfEmployeePercent: 12,
        pfEmployerPercent: 12,
        esiApplicable: false,
        professionalTaxState: "DL",
      };

  const loanMap: Record<string, { balance: number; emi: number }> = {};
  activeLoans.forEach((loan) => {
    loanMap[loan.staffId] = {
      balance: Number(loan.remainingAmount),
      emi: Number(loan.emiAmount),
    };
  });

  const sampleStaffData =
    staffList.length > 0
      ? staffList.map((s, idx) => ({
          staffId: s.id,
          staffName: `Staff Member #${idx + 1}`,
          employeeCode: s.employeeCode,
          designationName: s.designation?.name || "Teacher",
          departmentName: s.department?.name || "Academics",
          grossSalary: 35000 + idx * 5000,
          lwpDays: idx % 4 === 0 ? 2 : 0,
          activeLoanBalance: loanMap[s.id]?.balance || (idx === 2 ? 25000 : 0),
          loanEmiAmount: loanMap[s.id]?.emi || (idx === 2 ? 2500 : 0),
        }))
      : [
          {
            staffId: "stf_1",
            staffName: "Dr. Ramesh Sharma",
            employeeCode: "EMP001",
            designationName: "Principal",
            departmentName: "Administration",
            grossSalary: 85000,
            lwpDays: 0,
            activeLoanBalance: 0,
            loanEmiAmount: 0,
          },
          {
            staffId: "stf_2",
            staffName: "Sunita Verma",
            employeeCode: "EMP002",
            designationName: "Trained Graduate Teacher (TGT)",
            departmentName: "Middle School Academic",
            grossSalary: 48000,
            lwpDays: 1,
            activeLoanBalance: 30000,
            loanEmiAmount: 3000,
          },
        ];

  const processedRecords: ProcessedPayrollRecord[] = sampleStaffData.map(
    (item) =>
      calculateStaffPayroll({
        staffId: item.staffId,
        staffName: item.staffName,
        employeeCode: item.employeeCode,
        designationName: item.designationName,
        departmentName: item.departmentName,
        grossSalary: item.grossSalary,
        template: defaultTemplate,
        lwpDays: item.lwpDays,
        totalDaysInMonth: 30,
        activeLoanBalance: item.activeLoanBalance,
        loanEmiAmount: item.loanEmiAmount,
      }),
  );

  const formattedTemplates = schoolTemplates.map((t) => ({
    id: t.id,
    name: t.name,
    basicPercent: Number(t.basicPercent),
    daPercent: Number(t.daPercent),
    hraPercent: Number(t.hraPercent),
    pfEmployeePercent: Number(t.pfEmployeePercent),
    pfEmployerPercent: Number(t.pfEmployerPercent),
    esiApplicable: t.esiApplicable,
    professionalTaxState: t.professionalTaxState,
  }));

  return {
    initialRecords: processedRecords,
    templates: formattedTemplates,
    monthLabel: "June 2026",
  };
}

// ─── MASTER DATA: Departments Management ─────────────────────────────────────
export async function getDepartments() {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "HR_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);

    const depts = await withTenant(school.id, async (tx) =>
      tx.query.departments.findMany({
        where: eq(departments.schoolId, school.id),
        with: {
          hod: true,
          designations: true,
          staff: true,
        },
        orderBy: [asc(departments.name)],
      }),
    );

    return {
      success: true,
      departments: depts.map((d) => ({
        id: d.id,
        name: d.name,
        hodUserId: d.hodUserId,
        hodEmail: d.hod?.email || null,
        isActive: d.isActive,
        staffCount: d.staff.filter((s) => s.isActive).length,
        totalStaffCount: d.staff.length,
        designationsCount: d.designations.filter((des) => des.isActive).length,
        createdAt: d.createdAt,
      })),
    };
  } catch (error: any) {
    return { success: false, message: error.message, departments: [] };
  }
}

// ─── Department & Role Preset Seeding (Idempotent, Tenant-Scoped, Non-Escalating) ──
const PRIVILEGED_ROLES_BLOCKED_IN_HR = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "HR_MANAGER",
]);

export async function seedDepartmentRolePresets(packKeys: string[]): Promise<{
  success: boolean;
  message?: string;
  createdDepartments: number;
  createdDesignations: number;
  skippedDepartments: number;
  skippedDesignations: number;
}> {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "HR_MANAGER"]);
  const school = await requireSchool(ctx);

  const uniqueKeys = Array.from(
    new Set(packKeys.map((k) => k.trim().toUpperCase()).filter(Boolean)),
  );
  if (uniqueKeys.length === 0) {
    return {
      success: false,
      message: "Select at least one department pack to add.",
      createdDepartments: 0,
      createdDesignations: 0,
      skippedDepartments: 0,
      skippedDesignations: 0,
    };
  }

  const packsToApply = uniqueKeys
    .map((key) => HR_DEPARTMENT_PRESET_MAP[key])
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  if (packsToApply.length === 0) {
    return {
      success: false,
      message: "No valid department packs matched your selection.",
      createdDepartments: 0,
      createdDesignations: 0,
      skippedDepartments: 0,
      skippedDesignations: 0,
    };
  }

  let createdDepartments = 0;
  let createdDesignations = 0;
  let skippedDepartments = 0;
  let skippedDesignations = 0;

  await withTenant(school.id, async (tx) => {
    const existingDepts = await tx
      .select({ id: departments.id, name: departments.name })
      .from(departments)
      .where(eq(departments.schoolId, school.id));

    const deptByLowerName = new Map<string, string>();
    for (const d of existingDepts) {
      deptByLowerName.set(d.name.trim().toLowerCase(), d.id);
    }

    const existingDesigs = await tx
      .select({
        id: designations.id,
        name: designations.name,
        departmentId: designations.departmentId,
      })
      .from(designations)
      .where(eq(designations.schoolId, school.id));

    const desigKeySet = new Set(
      existingDesigs.map(
        (d) => `${d.departmentId}::${d.name.trim().toLowerCase()}`,
      ),
    );

    for (const pack of packsToApply) {
      const deptLower = pack.name.trim().toLowerCase();
      let deptId = deptByLowerName.get(deptLower);

      if (!deptId) {
        const [insertedDept] = await tx
          .insert(departments)
          .values({
            schoolId: school.id,
            name: pack.name,
            isActive: true,
          })
          .returning({ id: departments.id });
        if (insertedDept?.id) {
          deptId = insertedDept.id;
          deptByLowerName.set(deptLower, deptId);
          createdDepartments++;
        }
      } else {
        skippedDepartments++;
      }

      if (!deptId) continue;

      for (const desig of pack.designations) {
        // Hard block: HR department presets can never mint privileged governance roles
        if (PRIVILEGED_ROLES_BLOCKED_IN_HR.has(desig.mappedRole.toUpperCase())) {
          throw new Error(
            `Security violation: privileged role '${desig.mappedRole}' cannot be seeded via HR presets.`,
          );
        }

        const key = `${deptId}::${desig.name.trim().toLowerCase()}`;
        if (desigKeySet.has(key)) {
          skippedDesignations++;
          continue;
        }

        await tx.insert(designations).values({
          schoolId: school.id,
          departmentId: deptId,
          name: desig.name,
          isTeaching: desig.isTeaching,
          mappedRole: desig.mappedRole,
          isActive: true,
        });
        desigKeySet.add(key);
        createdDesignations++;
      }
    }
  });

  await logHrAudit(ctx, "WRITE", "departments", school.id, {
    action: "SEED_DEPARTMENT_ROLE_PRESETS",
    packKeys: uniqueKeys,
    createdDepartments,
    createdDesignations,
    skippedDepartments,
    skippedDesignations,
  });

  return {
    success: true,
    createdDepartments,
    createdDesignations,
    skippedDepartments,
    skippedDesignations,
    message: `Added ${createdDepartments} department(s) and ${createdDesignations} role(s).`,
  };
}

export async function createDepartment(
  input: { name: string; hodUserId?: string | undefined } | string,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const payload = typeof input === "string" ? { name: input } : input;
    const name = payload.name?.trim();
    if (!name || name.length < 2) {
      return {
        success: false,
        message: "Department name must be at least 2 characters.",
      };
    }

    const res = await withTenant(school.id, async (tx) => {
      const existing = await tx.query.departments.findFirst({
        where: and(
          eq(departments.schoolId, school.id),
          sql`LOWER(${departments.name}) = LOWER(${name})`,
        ),
      });

      if (existing) {
        return {
          success: false as const,
          message: `Department "${name}" already exists in this school.`,
        };
      }

      let hodId: string | null = null;
      if (payload.hodUserId) {
        const user = await tx.query.users.findFirst({
          where: and(
            eq(users.id, payload.hodUserId),
            eq(users.schoolId, school.id),
          ),
        });
        if (!user) {
          return {
            success: false as const,
            message: "Selected HOD user does not belong to this school.",
          };
        }
        hodId = user.id;
      }

      const [dept] = await tx
        .insert(departments)
        .values({
          schoolId: school.id,
          name,
          hodUserId: hodId,
          isActive: true,
        })
        .returning();

      if (!dept) {
        return {
          success: false as const,
          message: "Failed to create department record.",
        };
      }

      return { success: true as const, department: dept };
    });

    if (!res.success) return res;

    await logHrAudit(ctx, "WRITE", "departments", res.department.id, {
      action: "CREATE_DEPARTMENT",
      name,
    });
    return { success: true, department: res.department };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function updateDepartment(
  departmentId: string,
  input:
    | {
        name?: string | undefined;
        hodUserId?: string | null | undefined;
        isActive?: boolean | undefined;
      }
    | string,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const payload = typeof input === "string" ? { name: input } : input;

    const res = await withTenant(school.id, async (tx) => {
      const dept = await tx.query.departments.findFirst({
        where: and(
          eq(departments.id, departmentId),
          eq(departments.schoolId, school.id),
        ),
      });

      if (!dept) {
        return {
          success: false as const,
          message: "Department not found or unauthorized.",
        };
      }

      const updates: Record<string, any> = { updatedAt: new Date() };

      if (payload.name !== undefined) {
        const name = payload.name.trim();
        if (!name || name.length < 2) {
          return {
            success: false as const,
            message: "Department name must be at least 2 characters.",
          };
        }

        const duplicate = await tx.query.departments.findFirst({
          where: and(
            eq(departments.schoolId, school.id),
            sql`LOWER(${departments.name}) = LOWER(${name})`,
            sql`${departments.id} != ${departmentId}`,
          ),
        });

        if (duplicate) {
          return {
            success: false as const,
            message: `Another department with name "${name}" already exists.`,
          };
        }
        updates.name = name;
      }

      if (payload.hodUserId !== undefined) {
        if (payload.hodUserId === null || payload.hodUserId === "") {
          updates.hodUserId = null;
        } else {
          const user = await tx.query.users.findFirst({
            where: and(
              eq(users.id, payload.hodUserId),
              eq(users.schoolId, school.id),
            ),
          });
          if (!user) {
            return {
              success: false as const,
              message: "Selected HOD user does not belong to this school.",
            };
          }
          updates.hodUserId = user.id;
        }
      }

      if (payload.isActive !== undefined) {
        updates.isActive = Boolean(payload.isActive);
      }

      const [updated] = await tx
        .update(departments)
        .set(updates)
        .where(
          and(
            eq(departments.id, departmentId),
            eq(departments.schoolId, school.id),
          ),
        )
        .returning();

      return { success: true as const, department: updated, updates };
    });

    if (!res.success) return { success: false, message: res.message };

    await logHrAudit(ctx, "WRITE", "departments", departmentId, {
      action: "UPDATE_DEPARTMENT",
      updates: res.updates,
    });
    return { success: true, department: res.department };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function archiveDepartment(
  departmentId: string,
  isActive?: boolean,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const found = await withTenant(school.id, async (tx) => {
      const dept = await tx.query.departments.findFirst({
        where: and(
          eq(departments.id, departmentId),
          eq(departments.schoolId, school.id),
        ),
      });

      if (!dept) return false;

      const nextActive = isActive !== undefined ? isActive : !dept.isActive;
      await tx
        .update(departments)
        .set({ isActive: nextActive, updatedAt: new Date() })
        .where(
          and(
            eq(departments.id, departmentId),
            eq(departments.schoolId, school.id),
          ),
        );
      return true;
    });

    if (!found) {
      return {
        success: false,
        message: "Department not found or unauthorized.",
      };
    }

    await logHrAudit(ctx, "WRITE", "departments", departmentId, {
      action: "ARCHIVE_DEPARTMENT",
    });
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function deleteDepartment(departmentId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const res = await withTenant(school.id, async (tx) => {
      const dept = await tx.query.departments.findFirst({
        where: and(
          eq(departments.id, departmentId),
          eq(departments.schoolId, school.id),
        ),
        with: {
          staff: true,
          designations: true,
        },
      });

      if (!dept) {
        return {
          success: false as const,
          message: "Department not found or unauthorized.",
        };
      }

      if (dept.staff.length > 0 || dept.designations.length > 0) {
        return {
          success: false as const,
          message: `Cannot delete department "${dept.name}" because it is referenced by ${dept.staff.length} staff member(s) and ${dept.designations.length} designation(s). Please archive it instead.`,
        };
      }

      await tx
        .delete(departments)
        .where(
          and(
            eq(departments.id, departmentId),
            eq(departments.schoolId, school.id),
          ),
        );
      return { success: true as const };
    });

    if (!res.success) return res;

    await logHrAudit(ctx, "DELETE", "departments", departmentId, {
      action: "DELETE_DEPARTMENT",
    });
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// ─── MASTER DATA: Designations Management ────────────────────────────────────
export async function getDesignations(departmentId?: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "HR_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);

    const conditions = [eq(designations.schoolId, school.id)];
    if (departmentId) {
      conditions.push(eq(designations.departmentId, departmentId));
    }

    const desigs = await withTenant(school.id, async (tx) =>
      tx.query.designations.findMany({
        where: and(...conditions),
        with: {
          department: true,
          staff: true,
        },
        orderBy: [asc(designations.name)],
      }),
    );

    return {
      success: true,
      designations: desigs.map((d) => ({
        id: d.id,
        name: d.name,
        departmentId: d.departmentId,
        departmentName: d.department?.name || "—",
        mappedRole: d.mappedRole,
        isTeaching: d.isTeaching,
        isActive: d.isActive,
        staffCount: d.staff.filter((s) => s.isActive).length,
        totalStaffCount: d.staff.length,
        createdAt: d.createdAt,
      })),
    };
  } catch (error: any) {
    return { success: false, message: error.message, designations: [] };
  }
}

export async function createDesignation(
  input:
    | {
        name: string;
        departmentId?: string | undefined;
        isTeaching?: boolean | undefined;
        mappedRole?: string | undefined;
      }
    | string,
  departmentId?: string | undefined,
  isTeaching?: boolean | undefined,
  mappedRole?: string | undefined,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const payload =
      typeof input === "string"
        ? {
            name: input,
            departmentId: departmentId || undefined,
            isTeaching: Boolean(isTeaching),
            mappedRole: mappedRole || undefined,
          }
        : input;

    const name = payload.name?.trim();
    if (!name || name.length < 2) {
      return {
        success: false,
        message: "Designation name must be at least 2 characters.",
      };
    }

    const TENANT_ASSIGNABLE_ROLES = [
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "EXAM_COORDINATOR",
      "HR_MANAGER",
      "HOD",
      "TEACHER",
      "ACCOUNTANT",
      "LIBRARIAN",
      "TRANSPORT_MANAGER",
      "PARENT",
      "STUDENT",
      "DRIVER",
    ] as const;

    const requestedMappedRole = payload.mappedRole?.trim().toUpperCase();
    if (!payload.isTeaching && requestedMappedRole) {
      if (
        !(TENANT_ASSIGNABLE_ROLES as readonly string[]).includes(
          requestedMappedRole,
        )
      ) {
        return {
          success: false,
          message: `Role "${requestedMappedRole}" cannot be assigned through school designations.`,
        };
      }
    }

    const finalMappedRole = payload.isTeaching
      ? "TEACHER"
      : requestedMappedRole || null;

    const res = await withTenant(school.id, async (tx) => {
      let targetDeptId = payload.departmentId;
      if (!targetDeptId) {
        const defaultDept = await tx.query.departments.findFirst({
          where: and(
            eq(departments.schoolId, school.id),
            eq(departments.isActive, true),
          ),
        });
        if (!defaultDept) {
          return {
            success: false as const,
            message:
              "A department is required to create a designation. Please create a department first.",
          };
        }
        targetDeptId = defaultDept.id;
      } else {
        const dept = await tx.query.departments.findFirst({
          where: and(
            eq(departments.id, targetDeptId),
            eq(departments.schoolId, school.id),
          ),
        });
        if (!dept) {
          return {
            success: false as const,
            message: "Specified department does not belong to this school.",
          };
        }
      }

      const existing = await tx.query.designations.findFirst({
        where: and(
          eq(designations.schoolId, school.id),
          sql`LOWER(${designations.name}) = LOWER(${name})`,
        ),
      });

      if (existing) {
        return {
          success: false as const,
          message: `Designation "${name}" already exists in this school.`,
        };
      }

      const [desig] = await tx
        .insert(designations)
        .values({
          schoolId: school.id,
          departmentId: targetDeptId,
          name,
          mappedRole: finalMappedRole,
          isTeaching: Boolean(payload.isTeaching),
          isActive: true,
        })
        .returning();

      if (!desig) {
        return {
          success: false as const,
          message: "Failed to create designation record.",
        };
      }

      return { success: true as const, designation: desig, targetDeptId };
    });

    if (!res.success) return { success: false, message: res.message };

    await logHrAudit(ctx, "WRITE", "designations", res.designation.id, {
      action: "CREATE_DESIGNATION",
      name,
      departmentId: res.targetDeptId,
      isTeaching: payload.isTeaching,
      mappedRole: finalMappedRole,
    });
    await invalidateTeachingStaffCache(school.id);
    return { success: true, designation: res.designation };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function updateDesignation(
  designationId: string,
  input: {
    name?: string | undefined;
    departmentId?: string | undefined;
    isTeaching?: boolean | undefined;
    mappedRole?: string | undefined;
    isActive?: boolean | undefined;
  },
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const res = await withTenant(school.id, async (tx) => {
      const desig = await tx.query.designations.findFirst({
        where: and(
          eq(designations.id, designationId),
          eq(designations.schoolId, school.id),
        ),
      });

      if (!desig) {
        return {
          success: false as const,
          message: "Designation not found or unauthorized.",
        };
      }

      const updates: Record<string, any> = { updatedAt: new Date() };

      if (input.name !== undefined) {
        const name = input.name.trim();
        if (!name || name.length < 2) {
          return {
            success: false as const,
            message: "Designation name must be at least 2 characters.",
          };
        }

        const duplicate = await tx.query.designations.findFirst({
          where: and(
            eq(designations.schoolId, school.id),
            sql`LOWER(${designations.name}) = LOWER(${name})`,
            sql`${designations.id} != ${designationId}`,
          ),
        });

        if (duplicate) {
          return {
            success: false as const,
            message: `Another designation with name "${name}" already exists.`,
          };
        }
        updates.name = name;
      }

      if (input.departmentId !== undefined) {
        const dept = await tx.query.departments.findFirst({
          where: and(
            eq(departments.id, input.departmentId),
            eq(departments.schoolId, school.id),
          ),
        });
        if (!dept) {
          return {
            success: false as const,
            message: "Selected department does not belong to this school.",
          };
        }
        updates.departmentId = input.departmentId;
      }

      if (input.isTeaching !== undefined) {
        updates.isTeaching = Boolean(input.isTeaching);
        if (updates.isTeaching) {
          updates.mappedRole = "TEACHER";
        }
      }

      if (
        input.mappedRole !== undefined &&
        !updates.isTeaching &&
        !desig.isTeaching
      ) {
        updates.mappedRole = input.mappedRole;
      }

      if (input.isActive !== undefined) {
        updates.isActive = Boolean(input.isActive);
      }

      const [updated] = await tx
        .update(designations)
        .set(updates)
        .where(
          and(
            eq(designations.id, designationId),
            eq(designations.schoolId, school.id),
          ),
        )
        .returning();

      return { success: true as const, designation: updated, updates };
    });

    if (!res.success) return { success: false, message: res.message };

    await logHrAudit(ctx, "WRITE", "designations", designationId, {
      action: "UPDATE_DESIGNATION",
      updates: res.updates,
    });
    await invalidateTeachingStaffCache(school.id);
    return { success: true, designation: res.designation };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function archiveDesignation(
  designationId: string,
  isActive?: boolean,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const nextActive = await withTenant(school.id, async (tx) => {
      const desig = await tx.query.designations.findFirst({
        where: and(
          eq(designations.id, designationId),
          eq(designations.schoolId, school.id),
        ),
      });

      if (!desig) return null;

      const resolved = isActive !== undefined ? isActive : !desig.isActive;
      await tx
        .update(designations)
        .set({ isActive: resolved, updatedAt: new Date() })
        .where(
          and(
            eq(designations.id, designationId),
            eq(designations.schoolId, school.id),
          ),
        );
      return resolved;
    });

    if (nextActive === null) {
      return {
        success: false,
        message: "Designation not found or unauthorized.",
      };
    }

    await logHrAudit(ctx, "WRITE", "designations", designationId, {
      action: "ARCHIVE_DESIGNATION",
      isActive: nextActive,
    });
    await invalidateTeachingStaffCache(school.id);
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function deleteDesignation(designationId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const res = await withTenant(school.id, async (tx) => {
      const desig = await tx.query.designations.findFirst({
        where: and(
          eq(designations.id, designationId),
          eq(designations.schoolId, school.id),
        ),
        with: { staff: true },
      });

      if (!desig) {
        return {
          success: false as const,
          message: "Designation not found or unauthorized.",
        };
      }

      if (desig.staff.length > 0) {
        return {
          success: false as const,
          message: `Cannot delete designation "${desig.name}" because it is currently assigned to ${desig.staff.length} staff member(s). Please archive it instead.`,
        };
      }

      await tx
        .delete(designations)
        .where(
          and(
            eq(designations.id, designationId),
            eq(designations.schoolId, school.id),
          ),
        );
      return { success: true as const };
    });

    if (!res.success) return res;

    await logHrAudit(ctx, "DELETE", "designations", designationId, {
      action: "DELETE_DESIGNATION",
    });
    await invalidateTeachingStaffCache(school.id);
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// ─── STAFF ONBOARDING ─────────────────────────────────────────────────────────
export const CreateStaffSchema = z.object({
  firstName: z.string().min(2, "First name must be at least 2 characters"),
  lastName: z.string().min(1, "Last name is required"),
  dateOfBirth: z.string().optional().default("1990-01-01"),
  gender: z.string().optional().default("MALE"),
  mobile: z.string().min(10, "Mobile must be at least 10 digits"),
  email: z.string().email("Invalid email address"),
  address: z.string().optional(),
  state: z.string().optional(),
  district: z.string().optional(),
  pincode: z.string().optional(),
  emergencyContact: z.string().optional(),
  employeeCode: z.string().optional(),
  departmentId: z.string().uuid("Invalid department selected"),
  designationId: z.string().uuid("Invalid designation selected"),
  contractType: z
    .enum([
      "PERMANENT",
      "PROBATION",
      "CONTRACTUAL",
      "PART_TIME",
      "GUEST_FACULTY",
    ])
    .default("PROBATION"),
  joiningDate: z
    .string()
    .optional()
    .default(() => new Date().toISOString().slice(0, 10)),
  aadhaarLast4: z.string().optional().or(z.literal("")),
  pan: z.string().optional(),
  bankName: z.string().optional(),
  bankAccount: z.string().optional(),
  bankIfsc: z.string().optional(),
  qualification: z.string().optional(),
  experience: z.string().optional(),
});

export async function createStaff(input: z.input<typeof CreateStaffSchema>) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = CreateStaffSchema.parse(input);

    const emailNormalized = parsed.email.trim().toLowerCase();
    const cleanMobile = parsed.mobile.replace(/\D/g, "").slice(-10);
    if (cleanMobile.length < 10) {
      return {
        success: false,
        message: "Mobile number must contain at least 10 digits.",
      };
    }

    const VALID_SYSTEM_ROLES = [
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "EXAM_COORDINATOR",
      "HR_MANAGER",
      "HOD",
      "TEACHER",
      "ACCOUNTANT",
      "LIBRARIAN",
      "TRANSPORT_MANAGER",
      "PARENT",
      "STUDENT",
      "DRIVER",
    ] as const;

    const validJoiningDate =
      parsed.joiningDate && !isNaN(new Date(parsed.joiningDate).getTime())
        ? new Date(parsed.joiningDate)
        : new Date();
    const validDob =
      parsed.dateOfBirth && !isNaN(new Date(parsed.dateOfBirth).getTime())
        ? new Date(parsed.dateOfBirth)
        : new Date("1990-01-01");
    const dobString = parsed.dateOfBirth || "1990-01-01";
    const genderVal = parsed.gender || "MALE";

    const tenantResult = await withTenant(school.id, async (tx: any) => {
      const dept = await tx.query.departments.findFirst({
        where: and(
          eq(departments.id, parsed.departmentId),
          eq(departments.schoolId, school.id),
        ),
      });
      if (!dept || !dept.isActive) {
        return {
          success: false,
          message: "Selected department is invalid or archived.",
        };
      }

      const desig = await tx.query.designations.findFirst({
        where: and(
          eq(designations.id, parsed.designationId),
          eq(designations.schoolId, school.id),
        ),
      });
      if (!desig || !desig.isActive) {
        return {
          success: false,
          message: "Selected designation is invalid or archived.",
        };
      }

      const existingUser = await tx.query.users.findFirst({
        where: and(
          eq(users.schoolId, school.id),
          eq(users.email, emailNormalized),
        ),
      });
      if (existingUser) {
        return {
          success: false,
          message: `A user account with email "${parsed.email}" already exists.`,
        };
      }

      let authoritativeRole: UserRole = "TEACHER";
      if (desig.isTeaching) {
        authoritativeRole = "TEACHER";
      } else if (
        desig.mappedRole &&
        (VALID_SYSTEM_ROLES as readonly string[]).includes(desig.mappedRole)
      ) {
        authoritativeRole = desig.mappedRole as UserRole;
      } else {
        return {
          success: false,
          message:
            "Selected designation has no valid system role mapping. Update the designation first.",
        };
      }

      const manualCode = parsed.employeeCode?.trim()
        ? normalizeEmployeeCode(parsed.employeeCode)
        : "";
      const generationMode: "AUTO" | "MANUAL" = manualCode ? "MANUAL" : "AUTO";

      let resolvedEmployeeCode = manualCode;
      if (resolvedEmployeeCode) {
        if (resolvedEmployeeCode.length < 2) {
          return {
            success: false,
            message: "Employee code must be at least 2 characters.",
          };
        }
        const existingCode = await tx.query.staff.findFirst({
          where: and(
            eq(staff.schoolId, school.id),
            sql`LOWER(${staff.employeeCode}) = LOWER(${resolvedEmployeeCode})`,
          ),
        });
        if (existingCode) {
          return {
            success: false,
            message: `Staff member with employee code "${resolvedEmployeeCode}" already exists.`,
          };
        }
      } else {
        resolvedEmployeeCode = await generateEmployeeCode(
          school.id,
          authoritativeRole,
          { year: validJoiningDate.getFullYear() },
          tx,
        );
      }

      const permittedRoles =
        ROLE_ASSIGNMENT_AUTHORITY[ctx.role as UserRole] ?? [];
      if (!permittedRoles.includes(authoritativeRole)) {
        return {
          success: false,
          message: `Privilege Guard: Your role (${ctx.role}) cannot onboard staff with role ${authoritativeRole}. Use Institutional Leadership under Settings → Roles.`,
        };
      }
      const defaultPassword = generateRoleTempPassword(
        authoritativeRole,
        cleanMobile,
      );
      const passwordHash = await bcrypt.hash(defaultPassword, 12);

      const [u] = await tx
        .insert(users)
        .values({
          schoolId: school.id,
          email: emailNormalized,
          mobileEncrypted: encryptData(cleanMobile),
          mobileSearchHash: computeMobileSearchHash(cleanMobile),
          passwordHash,
          mustChangePassword: true,
          isActive: true,
          isEmailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning();

      if (!u) {
        throw new Error("Failed to create user login credential.");
      }

      await tx.insert(persons).values({
        schoolId: school.id,
        userId: u.id,
        primaryType: "STAFF",
        firstNameEncrypted: encryptData(parsed.firstName.trim()),
        lastNameEncrypted: encryptData(parsed.lastName.trim()),
        firstNameSearchHash: computeSearchHash(parsed.firstName.trim()),
        lastNameSearchHash: computeSearchHash(parsed.lastName.trim()),
        gender: genderVal,
        dateOfBirth: validDob,
        primaryEmailEncrypted: encryptData(emailNormalized),
        primaryMobileEncrypted: encryptData(cleanMobile),
        aadhaarLast4: parsed.aadhaarLast4?.trim()
          ? parsed.aadhaarLast4.trim()
          : null,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      let targetRole = await tx.query.roles.findFirst({
        where: and(
          eq(roles.schoolId, school.id),
          eq(roles.name, authoritativeRole as any),
        ),
      });
      if (!targetRole) {
        const [createdRole] = await tx
          .insert(roles)
          .values({
            schoolId: school.id,
            name: authoritativeRole as any,
            displayName:
              ROLE_CONFIGS[authoritativeRole]?.displayName ||
              String(authoritativeRole),
            description: `System role for ${authoritativeRole}`,
            isSystemRole: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .returning();
        targetRole = createdRole;
      }

      if (targetRole) {
        await tx.insert(userRoles).values({
          userId: u.id,
          roleId: targetRole.id,
          schoolId: school.id,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }

      const [s] = await tx
        .insert(staff)
        .values({
          schoolId: school.id,
          userId: u.id,
          employeeCode: resolvedEmployeeCode,
          departmentId: parsed.departmentId,
          designationId: parsed.designationId,
          contractType: parsed.contractType,
          joiningDate: validJoiningDate,
          firstNameEncrypted: encryptData(parsed.firstName.trim()),
          lastNameEncrypted: encryptData(parsed.lastName.trim()),
          dateOfBirthEncrypted: encryptData(dobString),
          genderEncrypted: encryptData(genderVal),
          mobileEncrypted: encryptData(cleanMobile),
          emailEncrypted: encryptData(emailNormalized),
          addressEncrypted: parsed.address?.trim()
            ? encryptData(parsed.address.trim())
            : null,
          state: parsed.state?.trim() || null,
          district: parsed.district?.trim() || null,
          pincode: parsed.pincode?.trim() || null,
          emergencyContactEncrypted: parsed.emergencyContact?.trim()
            ? encryptData(parsed.emergencyContact.trim())
            : null,
          aadhaarLast4: parsed.aadhaarLast4?.trim()
            ? parsed.aadhaarLast4.trim()
            : null,
          panEncrypted: parsed.pan?.trim()
            ? encryptData(parsed.pan.trim().toUpperCase())
            : null,
          bankNameEncrypted: parsed.bankName?.trim()
            ? encryptData(parsed.bankName.trim())
            : null,
          bankAccountEncrypted: parsed.bankAccount?.trim()
            ? encryptData(parsed.bankAccount.trim())
            : null,
          bankIfscEncrypted: parsed.bankIfsc?.trim()
            ? encryptData(parsed.bankIfsc.trim().toUpperCase())
            : null,
          qualification: parsed.qualification?.trim() || null,
          experience: parsed.experience?.trim() || null,
          isActive: true,
          legalHold: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning();

      if (!s) {
        throw new Error("Failed to create staff record.");
      }

      return {
        success: true,
        newStaff: s,
        isTeaching: desig.isTeaching,
        authoritativeRole,
        defaultPassword,
        resolvedEmployeeCode,
        generationMode,
      };
    });

    if (!tenantResult.success || !tenantResult.newStaff) {
      return {
        success: false,
        message: tenantResult.message || "Failed to create staff member.",
      };
    }

    const {
      newStaff,
      isTeaching,
      authoritativeRole,
      defaultPassword,
      resolvedEmployeeCode,
      generationMode,
    } = tenantResult;

    await logHrAudit(ctx, "WRITE", "staff", newStaff.id, {
      action: "CREATE_STAFF",
      employeeCode: resolvedEmployeeCode,
      generationMode,
      isTeaching,
      assignedRole: authoritativeRole,
    });

    const defaultDashboard =
      (authoritativeRole && ROLE_CONFIGS[authoritativeRole]?.defaultDashboard) ||
      "/dashboard";
    const roleDisplayName =
      (authoritativeRole && ROLE_CONFIGS[authoritativeRole]?.displayName) ||
      authoritativeRole ||
      "Staff";

    const loginEnabled = isLoginEnabledStaffRole(authoritativeRole);
    const dispatchResult =
      loginEnabled && authoritativeRole && defaultPassword
        ? await dispatchRoleOnboardingCredentials({
            schoolName: school.name,
            recipientName: `${parsed.firstName.trim()} ${parsed.lastName.trim()}`.trim(),
            role: authoritativeRole,
            roleTitle: roleDisplayName,
            loginId: emailNormalized,
            tempPassword: defaultPassword,
            mobile: cleanMobile,
          })
        : {
            sms: "skipped" as const,
            whatsapp: "skipped" as const,
            installUrl: "",
            maskedMobile: null,
          };

    await invalidateTeachingStaffCache(school.id);

    const anyDelivered =
      dispatchResult.sms === "sent" || dispatchResult.whatsapp === "sent";

    if (loginEnabled && !anyDelivered) {
      return {
        success: true,
        staffId: newStaff.id,
        assignedRole: authoritativeRole,
        delivery: dispatchResult,
        warning:
          "SMS/WhatsApp not delivered — share login & app install link manually",
        credentials: {
          email: emailNormalized,
          tempPassword: defaultPassword,
          dashboardUrl: defaultDashboard,
          installUrl: dispatchResult.installUrl,
          roleDisplayName,
        },
      };
    }

    return {
      success: true,
      staffId: newStaff.id,
      assignedRole: authoritativeRole,
      delivery: dispatchResult,
      ...(loginEnabled
        ? {
            credentials: {
              email: emailNormalized,
              tempPassword: defaultPassword,
              dashboardUrl: defaultDashboard,
              installUrl: dispatchResult.installUrl,
              roleDisplayName,
            },
          }
        : {}),
    };
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      const msg = error.errors.map((e) => e.message).join("; ");
      return { success: false, message: msg || "Validation failed." };
    }
    console.error("createStaff error:", error);

    if (error?.code === "23505") {
      const detail = String(error?.detail || error?.message || "").toLowerCase();
      if (detail.includes("email") || error?.constraint?.includes("email")) {
        return {
          success: false,
          message: "A user account with this email already exists.",
        };
      }
      if (
        detail.includes("employee_code") ||
        error?.constraint?.includes("employee_code")
      ) {
        return {
          success: false,
          message: "A staff member with this employee code already exists.",
        };
      }
      return {
        success: false,
        message: "A record with these unique details already exists.",
      };
    }

    return {
      success: false,
      message: error?.message || "Failed to create staff member.",
    };
  }
}

export async function updateStaff(
  staffId: string,
  input: {
    firstName?: string | undefined;
    lastName?: string | undefined;
    mobile?: string | undefined;
    email?: string | undefined;
    address?: string | undefined;
    state?: string | undefined;
    district?: string | undefined;
    pincode?: string | undefined;
    emergencyContact?: string | undefined;
    departmentId?: string | undefined;
    designationId?: string | undefined;
    contractType?: any;
    joiningDate?: string | undefined;
    qualification?: string | undefined;
    experience?: string | undefined;
    bankName?: string | undefined;
    bankAccount?: string | undefined;
    bankIfsc?: string | undefined;
    pan?: string | undefined;
    photoS3Key?: string | null | undefined;
  },
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);

    const staffRecord = await withTenant(school.id, async (tx) =>
      tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
        with: { designation: true },
      }),
    );

    if (!staffRecord) {
      return {
        success: false,
        message: "Staff record not found or unauthorized.",
      };
    }

    const updates: Record<string, any> = { updatedAt: new Date() };

    if (input.firstName)
      updates.firstNameEncrypted = encryptData(input.firstName.trim());
    if (input.lastName)
      updates.lastNameEncrypted = encryptData(input.lastName.trim());
    if (input.mobile)
      updates.mobileEncrypted = encryptData(input.mobile.trim());
    if (input.address !== undefined) {
      updates.addressEncrypted = input.address
        ? encryptData(input.address.trim())
        : null;
    }
    if (input.state !== undefined) updates.state = input.state;
    if (input.district !== undefined) updates.district = input.district;
    if (input.pincode !== undefined) updates.pincode = input.pincode;
    if (input.emergencyContact !== undefined) {
      updates.emergencyContactEncrypted = input.emergencyContact
        ? encryptData(input.emergencyContact.trim())
        : null;
    }
    if (input.qualification !== undefined)
      updates.qualification = input.qualification;
    if (input.experience !== undefined) updates.experience = input.experience;
    if (input.photoS3Key !== undefined) updates.photoS3Key = input.photoS3Key;
    if (input.contractType) updates.contractType = input.contractType;
    if (input.joiningDate) updates.joiningDate = new Date(input.joiningDate);

    if (input.bankName !== undefined) {
      updates.bankNameEncrypted = input.bankName
        ? encryptData(input.bankName.trim())
        : null;
    }
    if (input.bankAccount !== undefined) {
      updates.bankAccountEncrypted = input.bankAccount
        ? encryptData(input.bankAccount.trim())
        : null;
    }
    if (input.bankIfsc !== undefined) {
      updates.bankIfscEncrypted = input.bankIfsc
        ? encryptData(input.bankIfsc.trim().toUpperCase())
        : null;
    }
    if (input.pan !== undefined) {
      updates.panEncrypted = input.pan
        ? encryptData(input.pan.trim().toUpperCase())
        : null;
    }

    const emailNorm = input.email ? input.email.trim().toLowerCase() : null;
    if (emailNorm && staffRecord.userId) {
      const emailConflict = await withAuthContext(async (authTx) =>
        authTx.query.users.findFirst({
          where: and(
            eq(users.email, emailNorm),
            sql`${users.id} != ${staffRecord.userId}`,
          ),
        }),
      );
      if (emailConflict) {
        return {
          success: false,
          message: "Another user account already uses this email.",
        };
      }
    }
    if (emailNorm) {
      updates.emailEncrypted = encryptData(emailNorm);
    }

    await withTenant(school.id, async (tx) => {
      if (emailNorm && staffRecord.userId) {
        await tx
          .update(users)
          .set({ email: emailNorm, updatedAt: new Date() })
          .where(
            and(
              eq(users.id, staffRecord.userId),
              eq(users.schoolId, school.id),
            ),
          );
      }

      if (input.departmentId) {
        const dept = await tx.query.departments.findFirst({
          where: and(
            eq(departments.id, input.departmentId),
            eq(departments.schoolId, school.id),
          ),
        });
        if (!dept || !dept.isActive) {
          throw new Error("Selected department is invalid or archived.");
        }
        updates.departmentId = input.departmentId;
      }

      if (
        input.designationId &&
        input.designationId !== staffRecord.designationId
      ) {
        const newDesig = await tx.query.designations.findFirst({
          where: and(
            eq(designations.id, input.designationId),
            eq(designations.schoolId, school.id),
          ),
        });
        if (!newDesig || !newDesig.isActive) {
          throw new Error("Selected designation is invalid or archived.");
        }
        updates.designationId = input.designationId;

        const oldRoleName = staffRecord.designation.isTeaching
          ? "TEACHER"
          : staffRecord.designation.mappedRole;
        const newRoleName = newDesig.isTeaching
          ? "TEACHER"
          : newDesig.mappedRole;

        const permittedRoles =
          ROLE_ASSIGNMENT_AUTHORITY[ctx.role as UserRole] ?? [];
        if (newRoleName && !permittedRoles.includes(newRoleName as UserRole)) {
          throw new Error(
            `Privilege Guard: Your role (${ctx.role}) cannot promote or assign staff to ${newRoleName}.`,
          );
        }

        if (
          staffRecord.designation.isTeaching &&
          !newDesig.isTeaching &&
          staffRecord.userId
        ) {
          const [csCount, sstCount, tpCount, secCount] = await Promise.all([
            tx.query.classSubjects.findMany({
              where: and(
                eq(classSubjects.assignedTeacherId, staffRecord.userId),
                eq(classSubjects.schoolId, school.id),
              ),
            }),
            tx.query.sectionSubjectTeachers.findMany({
              where: and(
                eq(sectionSubjectTeachers.teacherId, staffRecord.userId),
                eq(sectionSubjectTeachers.schoolId, school.id),
              ),
            }),
            tx.query.timetablePeriods.findMany({
              where: and(
                eq(timetablePeriods.teacherId, staffRecord.userId),
                eq(timetablePeriods.schoolId, school.id),
              ),
            }),
            tx.query.sections.findMany({
              where: and(
                eq(sections.classTeacherId, staffRecord.userId),
                eq(sections.schoolId, school.id),
              ),
            }),
          ]);

          const totalActive =
            csCount.length + sstCount.length + tpCount.length + secCount.length;
          if (totalActive > 0) {
            throw new Error(
              `Cannot change staff to non-teaching. This teacher has ${totalActive} active academic allocation(s). Reassign classes and timetable periods first.`,
            );
          }
        }

        if (staffRecord.userId && oldRoleName !== newRoleName && newRoleName) {
          if (oldRoleName) {
            const oldRole = await tx.query.roles.findFirst({
              where: and(
                eq(roles.schoolId, school.id),
                eq(roles.name, oldRoleName as any),
              ),
            });
            if (oldRole) {
              await tx
                .delete(userRoles)
                .where(
                  and(
                    eq(userRoles.userId, staffRecord.userId),
                    eq(userRoles.roleId, oldRole.id),
                    eq(userRoles.schoolId, school.id),
                  ),
                );
            }
          }

          let targetRole = await tx.query.roles.findFirst({
            where: and(
              eq(roles.schoolId, school.id),
              eq(roles.name, newRoleName as any),
            ),
          });
          if (!targetRole) {
            const [created] = await tx
              .insert(roles)
              .values({
                schoolId: school.id,
                name: newRoleName as any,
                displayName:
                  ROLE_CONFIGS[newRoleName as UserRole]?.displayName ||
                  newRoleName,
                description: `System role for ${newRoleName}`,
                isSystemRole: true,
                createdAt: new Date(),
                updatedAt: new Date(),
              })
              .returning();
            targetRole = created;
          }

          if (targetRole) {
            const existingUserRole = await tx.query.userRoles.findFirst({
              where: and(
                eq(userRoles.userId, staffRecord.userId),
                eq(userRoles.roleId, targetRole.id),
                eq(userRoles.schoolId, school.id),
              ),
            });
            if (!existingUserRole) {
              await tx.insert(userRoles).values({
                userId: staffRecord.userId,
                roleId: targetRole.id,
                schoolId: school.id,
                createdAt: new Date(),
                updatedAt: new Date(),
              });
            }
          }
        }
      }

      await tx
        .update(staff)
        .set(updates)
        .where(and(eq(staff.id, staffId), eq(staff.schoolId, school.id)));
    });
    await logHrAudit(ctx, "WRITE", "staff", staffId, { action: "UPDATE_STAFF" });
    await invalidateTeachingStaffCache(school.id);
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function updateStaffPhotoAction(
  staffId: string,
  photoS3Key: string | null,
): Promise<{ success: boolean; message?: string }> {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);

    const updated = await withTenant(school.id, async (tx) => {
      const staffRecord = await tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
      });

      if (!staffRecord) return false;

      await tx
        .update(staff)
        .set({ photoS3Key, updatedAt: new Date() })
        .where(and(eq(staff.id, staffId), eq(staff.schoolId, school.id)));
      return true;
    });

    if (!updated) {
      return {
        success: false,
        message: "Staff record not found or unauthorized.",
      };
    }

    await logHrAudit(ctx, "WRITE", "staff", staffId, {
      action: "UPDATE_STAFF_PHOTO",
      photoS3Key,
    });
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function confirmStaffProbation(staffId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const res = await withTenant(school.id, async (tx) => {
      const staffRecord = await tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
      });

      if (!staffRecord) {
        return {
          success: false as const,
          message: "Staff not found or unauthorized.",
        };
      }

      if (staffRecord.contractType === "PERMANENT") {
        return {
          success: true as const,
          alreadyPermanent: true,
          message: "Staff member is already permanent.",
        };
      }

      await tx
        .update(staff)
        .set({
          contractType: "PERMANENT",
          confirmationDate: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(staff.id, staffId), eq(staff.schoolId, school.id)));
      return { success: true as const, alreadyPermanent: false };
    });

    if (!res.success) return res;
    if (res.alreadyPermanent) return { success: true, message: res.message };

    await logHrAudit(ctx, "WRITE", "staff", staffId, {
      action: "CONFIRM_PROBATION",
    });
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function offboardStaff(
  staffId: string,
  input: {
    separationType: "RESIGNATION" | "TERMINATION" | "RETIREMENT" | "OTHER";
    relievingDate?: string | undefined;
    separationReason?: string | undefined;
    forceReassign?: boolean | undefined;
  },
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const staffRecord = await withTenant(school.id, async (tx) =>
      tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
        with: { designation: true },
      }),
    );

    if (!staffRecord)
      return { success: false, message: "Staff not found or unauthorized." };

    const targetRole = staffRecord.designation?.isTeaching
      ? "TEACHER"
      : staffRecord.designation?.mappedRole;
    const permittedRoles =
      ROLE_ASSIGNMENT_AUTHORITY[ctx.role as UserRole] ?? [];
    if (targetRole && !permittedRoles.includes(targetRole as UserRole)) {
      return {
        success: false,
        message: `Privilege Guard: Your role (${ctx.role}) cannot offboard a ${targetRole}.`,
      };
    }

    if (staffRecord.legalHold) {
      return {
        success: false,
        message:
          "Cannot offboard staff member under Legal Hold. Legal hold must be removed before separation.",
      };
    }

    if (!staffRecord.isActive) {
      return { success: true, message: "Staff member is already offboarded." };
    }

    const todayStr = new Date().toISOString().split("T")[0]!;
    const relieving = input.relievingDate
      ? new Date(input.relievingDate)
      : new Date();
    const closedSummary = {
      classSubjectsCleared: 0,
      sectionSubjectTeachersClosed: 0,
      classTeacherAssignmentsClosed: 0,
      timetablePeriodsCleared: 0,
      sectionsCleared: 0,
    };

    const outcome = await withTenant(school.id, async (tx) => {
      if (staffRecord.userId && staffRecord.designation?.isTeaching) {
        const [csList, sstList, tpList, secList, ctaList] = await Promise.all([
          tx.query.classSubjects.findMany({
            where: and(
              eq(classSubjects.assignedTeacherId, staffRecord.userId),
              eq(classSubjects.schoolId, school.id),
            ),
          }),
          tx.query.sectionSubjectTeachers.findMany({
            where: and(
              eq(sectionSubjectTeachers.teacherId, staffRecord.userId),
              eq(sectionSubjectTeachers.schoolId, school.id),
              eq(sectionSubjectTeachers.isActive, true),
            ),
          }),
          tx.query.timetablePeriods.findMany({
            where: and(
              eq(timetablePeriods.teacherId, staffRecord.userId),
              eq(timetablePeriods.schoolId, school.id),
              eq(timetablePeriods.isActive, true),
            ),
          }),
          tx.query.sections.findMany({
            where: and(
              eq(sections.classTeacherId, staffRecord.userId),
              eq(sections.schoolId, school.id),
              eq(sections.isActive, true),
            ),
          }),
          tx.query.classTeacherAssignments.findMany({
            where: and(
              eq(classTeacherAssignments.teacherId, staffRecord.userId),
              eq(classTeacherAssignments.schoolId, school.id),
              eq(classTeacherAssignments.isActive, true),
            ),
          }),
        ]);

        const homeroomCount = Math.max(secList.length, ctaList.length);
        const totalAllocations =
          csList.length + sstList.length + tpList.length + homeroomCount;

        if (totalAllocations > 0 && !input.forceReassign) {
          return {
            blocked: true as const,
            response: {
              success: false,
              requiresReassignment: true,
              message: `This teacher has ${csList.length} assigned class subject(s), ${sstList.length} section allocation(s), ${tpList.length} timetable period(s), and is class teacher for ${homeroomCount} section(s). Please confirm re-allocation before offboarding.`,
              activeAllocations: {
                classSubjects: csList.length,
                sectionTeachers: sstList.length,
                timetablePeriods: tpList.length,
                classTeacherSections: homeroomCount,
              },
            },
          };
        }

        if (input.forceReassign) {
          if (csList.length > 0) {
            await tx
              .update(classSubjects)
              .set({ assignedTeacherId: null, updatedAt: new Date() })
              .where(
                and(
                  eq(classSubjects.assignedTeacherId, staffRecord.userId),
                  eq(classSubjects.schoolId, school.id),
                ),
              );
            closedSummary.classSubjectsCleared = csList.length;
          }
          if (sstList.length > 0) {
            await tx
              .update(sectionSubjectTeachers)
              .set({
                isActive: false,
                effectiveTo: todayStr,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(sectionSubjectTeachers.teacherId, staffRecord.userId),
                  eq(sectionSubjectTeachers.schoolId, school.id),
                  eq(sectionSubjectTeachers.isActive, true),
                ),
              );
            closedSummary.sectionSubjectTeachersClosed = sstList.length;
          }
          if (ctaList.length > 0) {
            await tx
              .update(classTeacherAssignments)
              .set({
                isActive: false,
                effectiveTo: todayStr,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(classTeacherAssignments.teacherId, staffRecord.userId),
                  eq(classTeacherAssignments.schoolId, school.id),
                  eq(classTeacherAssignments.isActive, true),
                ),
              );
            closedSummary.classTeacherAssignmentsClosed = ctaList.length;
          }
          if (tpList.length > 0) {
            await tx
              .update(timetablePeriods)
              .set({ teacherId: null, updatedAt: new Date() })
              .where(
                and(
                  eq(timetablePeriods.teacherId, staffRecord.userId),
                  eq(timetablePeriods.schoolId, school.id),
                ),
              );
            closedSummary.timetablePeriodsCleared = tpList.length;
          }
          if (secList.length > 0) {
            await tx
              .update(sections)
              .set({ classTeacherId: null, updatedAt: new Date() })
              .where(
                and(
                  eq(sections.classTeacherId, staffRecord.userId),
                  eq(sections.schoolId, school.id),
                ),
              );
            closedSummary.sectionsCleared = secList.length;
          }
        }
      }

      await tx
        .update(staff)
        .set({
          isActive: false,
          relievingDate: relieving,
          separationType: input.separationType,
          separationReason: input.separationReason?.trim() || null,
          updatedAt: new Date(),
        })
        .where(and(eq(staff.id, staffId), eq(staff.schoolId, school.id)));

      if (staffRecord.userId) {
        await tx
          .update(users)
          .set({
            isActive: false,
            sessionVersion: sql`${users.sessionVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(eq(users.id, staffRecord.userId), eq(users.schoolId, school.id)),
          );
      }

      try {
        await tx.insert(domainEvents).values({
          schoolId: school.id,
          aggregateId: staffId,
          eventType: "StaffDeactivatedEvent",
          payload: {
            staffId,
            userId: staffRecord.userId ?? null,
            separationType: input.separationType,
            relievingDate: relieving.toISOString(),
            effectiveTo: todayStr,
            forceReassign: Boolean(input.forceReassign),
            closedSummary,
            deactivatedByUserId: ctx.userId,
          },
          status: "PENDING",
        });
      } catch (evErr) {
        console.error("Failed to emit StaffDeactivatedEvent:", evErr);
      }

      return { blocked: false as const };
    });

    if (outcome.blocked) {
      return outcome.response;
    }

    if (staffRecord.userId) {
      const { revokeAllUserSessions } = await import("@/lib/auth/refreshToken");
      await revokeAllUserSessions(staffRecord.userId).catch(() => {});
      clearTeacherScopeCache(staffRecord.userId);
    }

    await logHrAudit(ctx, "WRITE", "staff", staffId, {
      action: "OFFBOARD_STAFF",
      separationType: input.separationType,
      relievingDate: relieving.toISOString(),
      effectiveTo: todayStr,
      closedSummary,
    });

    await invalidateTeachingStaffCache(school.id);
    clearTeacherScopeCache();
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function reactivateStaff(staffId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);

    const found = await withTenant(school.id, async (tx) => {
      const staffRecord = await tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
      });

      if (!staffRecord) return false;

      await tx
        .update(staff)
        .set({
          isActive: true,
          relievingDate: null,
          separationType: null,
          separationReason: null,
          updatedAt: new Date(),
        })
        .where(and(eq(staff.id, staffId), eq(staff.schoolId, school.id)));

      if (staffRecord.userId) {
        await tx
          .update(users)
          .set({ isActive: true, updatedAt: new Date() })
          .where(
            and(
              eq(users.id, staffRecord.userId),
              eq(users.schoolId, school.id),
            ),
          );
      }
      return true;
    });

    if (!found) {
      return { success: false, message: "Staff not found or unauthorized." };
    }

    await logHrAudit(ctx, "WRITE", "staff", staffId, {
      action: "REACTIVATE_STAFF",
    });
    await invalidateTeachingStaffCache(school.id);
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function toggleStaffLegalHold(
  staffId: string,
  legalHold: boolean,
) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const found = await withTenant(school.id, async (tx) => {
      const staffRecord = await tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
      });
      if (!staffRecord) return false;

      await tx
        .update(staff)
        .set({ legalHold: Boolean(legalHold), updatedAt: new Date() })
        .where(and(eq(staff.id, staffId), eq(staff.schoolId, school.id)));
      return true;
    });

    if (!found) {
      return { success: false, message: "Staff not found or unauthorized." };
    }

    await logHrAudit(ctx, "WRITE", "staff", staffId, {
      action: "TOGGLE_LEGAL_HOLD",
      legalHold: Boolean(legalHold),
    });
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// ─── STAFF 360 PROFILED DATA FETCHER ──────────────────────────────────────────
export async function getStaff360(staffId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const { s, academicAllocations } = await withTenant(school.id, async (tx) => {
      const staffRow = await tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
        with: {
          department: true,
          designation: true,
          user: true,
          salaryComponents: true,
          loans: true,
          documents: true,
          leaveBalances: true,
        },
      });

      if (!staffRow) {
        return { s: null, academicAllocations: null };
      }

      let allocs: any = null;
      let isTeachingFaculty = Boolean(staffRow.designation?.isTeaching);
      if (!isTeachingFaculty && staffRow.userId) {
        const teacherRole = await tx.query.roles.findFirst({
          where: and(eq(roles.schoolId, school.id), eq(roles.name, "TEACHER")),
          columns: { id: true },
        });
        if (teacherRole) {
          const ur = await tx.query.userRoles.findFirst({
            where: and(
              eq(userRoles.schoolId, school.id),
              eq(userRoles.userId, staffRow.userId),
              eq(userRoles.roleId, teacherRole.id),
            ),
          });
          if (ur) isTeachingFaculty = true;
        }
      }

      if (staffRow.userId && isTeachingFaculty) {
        const [classSubjs, secTeachers, classTeacherSecs, periods] =
          await Promise.all([
            tx.query.classSubjects.findMany({
              where: and(
                eq(classSubjects.schoolId, school.id),
                eq(classSubjects.assignedTeacherId, staffRow.userId),
              ),
              with: { class: true, subject: true },
            }),
            tx.query.sectionSubjectTeachers.findMany({
              where: and(
                eq(sectionSubjectTeachers.schoolId, school.id),
                eq(sectionSubjectTeachers.teacherId, staffRow.userId),
              ),
              with: { section: true, classSubject: { with: { subject: true } } },
            }),
            tx.query.sections.findMany({
              where: and(
                eq(sections.schoolId, school.id),
                eq(sections.classTeacherId, staffRow.userId),
              ),
              with: { class: true },
            }),
            tx.query.timetablePeriods.findMany({
              where: and(
                eq(timetablePeriods.schoolId, school.id),
                eq(timetablePeriods.teacherId, staffRow.userId),
              ),
            }),
          ]);

        allocs = {
          classSubjects: classSubjs.map((cs) => ({
            id: cs.id,
            className: cs.class.displayName,
            subjectName: cs.subject.name,
          })),
          sectionAllocations: secTeachers.map((st) => ({
            id: st.id,
            sectionName: st.section.name,
            subjectName: st.classSubject.subject.name,
          })),
          classTeacherOf: classTeacherSecs.map(
            (sec) => `${sec.class.displayName} - ${sec.name}`,
          ),
          weeklyPeriodsCount: periods.length,
        };
      }

      return { s: staffRow, academicAllocations: allocs };
    });

    if (!s)
      return { success: false, message: "Staff not found or unauthorized." };

    const firstName = decryptData(s.firstNameEncrypted) || "";
    const lastName = decryptData(s.lastNameEncrypted) || "";
    const mobile = decryptData(s.mobileEncrypted) || "";
    const email = decryptData(s.emailEncrypted) || s.user?.email || "";
    const address = decryptData(s.addressEncrypted) || "";
    const emergencyContact = decryptData(s.emergencyContactEncrypted) || "";
    const dateOfBirth = decryptData(s.dateOfBirthEncrypted) || "";
    const gender = decryptData(s.genderEncrypted) || "";
    const rawPan = s.panEncrypted ? decryptData(s.panEncrypted) || "" : "";
    const rawBankName = s.bankNameEncrypted
      ? decryptData(s.bankNameEncrypted) || ""
      : "";
    const rawBankAcc = s.bankAccountEncrypted
      ? decryptData(s.bankAccountEncrypted) || ""
      : "";
    const rawBankIfsc = s.bankIfscEncrypted
      ? decryptData(s.bankIfscEncrypted) || ""
      : "";

    const panMasked =
      rawPan.length >= 6
        ? `${rawPan.slice(0, 3)}${"•".repeat(Math.max(2, rawPan.length - 4))}${rawPan.slice(-1)}`
        : rawPan
          ? "••••"
          : null;
    const bankAccountLast4 =
      rawBankAcc.length >= 4 ? rawBankAcc.slice(-4) : rawBankAcc || null;
    const bankIfscMasked =
      rawBankIfsc.length >= 6
        ? `${rawBankIfsc.slice(0, 4)}${"•".repeat(Math.max(2, rawBankIfsc.length - 6))}${rawBankIfsc.slice(-2)}`
        : rawBankIfsc || null;

    return {
      success: true,
      profile: {
        id: s.id,
        employeeCode: s.employeeCode,
        photoS3Key: s.photoS3Key,
        firstName,
        lastName,
        fullName: `${firstName} ${lastName}`.trim(),
        email,
        mobile,
        address,
        state: s.state || "",
        district: s.district || "",
        pincode: s.pincode || "",
        emergencyContact,
        dateOfBirth,
        gender,
        aadhaarLast4: s.aadhaarLast4,
        hasPan: Boolean(rawPan),
        panMasked,
        hasBankDetails: Boolean(rawBankName || rawBankAcc || rawBankIfsc),
        bankName: rawBankName || null,
        bankAccountLast4,
        bankIfscMasked,
        departmentId: s.departmentId,
        departmentName: s.department?.name || "—",
        designationId: s.designationId,
        designationName: s.designation?.name || "—",
        isTeaching: s.designation?.isTeaching || false,
        contractType: s.contractType,
        joiningDate: s.joiningDate,
        confirmationDate: s.confirmationDate,
        relievingDate: s.relievingDate,
        separationType: s.separationType,
        separationReason: s.separationReason,
        isActive: s.isActive,
        legalHold: s.legalHold,
        qualification: s.qualification,
        experience: s.experience,
        academicAllocations,
        salaryConfigured: s.salaryComponents.length > 0,
        salaryComponents: s.salaryComponents[0] || null,
        salaryBreakdown:
          s.salaryComponents.length > 0
            ? computeSalaryBreakdown(s.salaryComponents[0])
            : null,
        activeLoansCount: s.loans.filter((l) => l.status === "ACTIVE").length,
        documentsCount: s.documents.length,
        documents: s.documents.map((d) => ({
          id: d.id,
          documentType: d.documentType,
          fileName: d.fileName,
          fileS3Key: d.fileS3Key,
          createdAt: d.createdAt,
        })),
        leaveBalances: s.leaveBalances,
        createdAt: s.createdAt,
      },
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function getStaff360PageData(staffId: string) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "HR_MANAGER",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const [res, deptRes, desigRes] = await Promise.all([
    getStaff360(staffId),
    getDepartments(),
    getDesignations(),
  ]);

  if (!res.success || !res.profile) {
    return { found: false as const };
  }

  const { getSignedDownloadUrl } = await import("@/lib/s3");
  const photoUrl = res.profile.photoS3Key
    ? await getSignedDownloadUrl(res.profile.photoS3Key).catch(() => null)
    : null;

  return {
    found: true as const,
    profile: { ...res.profile, photoUrl },
    departments: deptRes.departments || [],
    designations: desigRes.designations || [],
    userRole: ctx.role,
    schoolName: school.name,
  };
}

// ─── Leave Request Actions ────────────────────────────────────────────────────
export async function createLeaveRequest(input: {
  staffId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "HR_MANAGER",
      "TEACHER",
    ] as const);
    const school = await requireSchool(ctx);

    const res = await withTenant(school.id, async (tx) => {
      const staffRecord = await tx.query.staff.findFirst({
        where: and(
          eq(staff.id, input.staffId),
          eq(staff.schoolId, school.id),
        ),
      });

      if (!staffRecord) {
        return { success: false as const, message: "Staff member not found" };
      }

      if (ctx.role === "TEACHER" && staffRecord.userId && staffRecord.userId !== ctx.userId) {
        return {
          success: false as const,
          message: "Forbidden: Teachers can only submit leave requests for themselves.",
        };
      }

      await tx.insert(leaveRequests).values({
        schoolId: school.id,
        staffId: input.staffId,
        leaveTypeId: input.leaveTypeId,
        startDate: new Date(input.startDate),
        endDate: new Date(input.endDate),
        totalDays: input.totalDays.toFixed(1),
        reason: input.reason,
        status: "PENDING",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      return { success: true as const };
    });

    return res;
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function approveLeaveRequest(
  id: string,
  step: "HOD" | "HR" | "PRINCIPAL",
  approve: boolean,
  rejectionReason?: string,
) {
  try {
    const allowed =
      step === "HOD"
        ? ([
            "SUPER_ADMIN",
            "SCHOOL_ADMIN",
            "PRINCIPAL",
            "HR_MANAGER",
            "TEACHER",
          ] as const)
        : (["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "HR_MANAGER"] as const);

    const ctx = await requireAuth(allowed);
    const school = await requireSchool(ctx);

    const res = await withTenant(school.id, async (tx) => {
      const request = await tx.query.leaveRequests.findFirst({
        where: and(
          eq(leaveRequests.id, id),
          eq(leaveRequests.schoolId, school.id),
        ),
      });

      if (!request) {
        return { success: false as const, message: "Leave request not found" };
      }

      const updateValues: Record<string, any> = {
        updatedAt: new Date(),
      };

      if (!approve) {
        updateValues.status = "REJECTED";
        updateValues.rejectionReason = rejectionReason || "Rejected by reviewer";
      } else {
        if (step === "HOD") {
          updateValues.status = "HOD_APPROVED";
          updateValues.hodApprovedById = ctx.userId;
          updateValues.hodApprovedAt = new Date();
        } else if (step === "HR" || step === "PRINCIPAL") {
          updateValues.status = "HR_APPROVED";
          updateValues.hrApprovedById = ctx.userId;
          updateValues.hrApprovedAt = new Date();

          const leaveTypeRecord = await tx.query.leaveTypes.findFirst({
            where: and(
              eq(leaveTypes.id, request.leaveTypeId),
              eq(leaveTypes.schoolId, school.id),
            ),
          });

          if (leaveTypeRecord) {
            const activeYear = await tx.query.academicYears.findFirst({
              where: and(
                eq(academicYears.isActive, true),
                eq(academicYears.schoolId, school.id),
              ),
            });

            if (activeYear) {
              const balance = await tx.query.leaveBalances.findFirst({
                where: and(
                  eq(leaveBalances.staffId, request.staffId),
                  eq(leaveBalances.leaveType, leaveTypeRecord.code),
                  eq(leaveBalances.academicYearId, activeYear.id),
                  eq(leaveBalances.schoolId, school.id),
                ),
              });

              if (balance) {
                const currentUsed = parseFloat(balance.usedDays);
                const requestedDays = parseFloat(request.totalDays);
                await tx
                  .update(leaveBalances)
                  .set({
                    usedDays: (currentUsed + requestedDays).toFixed(1),
                    updatedAt: new Date(),
                  })
                  .where(
                    and(
                      eq(leaveBalances.id, balance.id),
                      eq(leaveBalances.schoolId, school.id),
                    ),
                  );
              }
            }
          }
        }
      }

      await tx
        .update(leaveRequests)
        .set(updateValues)
        .where(
          and(eq(leaveRequests.id, id), eq(leaveRequests.schoolId, school.id)),
        );

      return { success: true as const };
    });

    return res;
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// ─── Salary Templates & Loans ─────────────────────────────────────────────────
export async function createSalaryTemplate(input: {
  name: string;
  basicPercent: number;
  daPercent: number;
  hraPercent: number;
  pfEmployeePercent: number;
  pfEmployerPercent: number;
  esiApplicable: boolean;
  professionalTaxState: string;
  otherAllowances: Array<{ name: string; amount: number }>;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);

    await withTenant(school.id, (tx) =>
      tx.insert(salaryTemplates).values({
        schoolId: school.id,
        name: input.name,
        basicPercent: input.basicPercent.toFixed(2),
        daPercent: input.daPercent.toFixed(2),
        hraPercent: input.hraPercent.toFixed(2),
        pfEmployeePercent: input.pfEmployeePercent.toFixed(2),
        pfEmployerPercent: input.pfEmployerPercent.toFixed(2),
        esiApplicable: input.esiApplicable,
        professionalTaxState: input.professionalTaxState,
        otherAllowances: input.otherAllowances,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    );

    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function associateSalaryTemplate(
  staffId: string,
  templateId: string,
  baseGrossSalary: number,
  monthlyTds = 0,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);

    const res = await withTenant(school.id, async (tx) => {
      const template = await tx.query.salaryTemplates.findFirst({
        where: and(
          eq(salaryTemplates.id, templateId),
          eq(salaryTemplates.schoolId, school.id),
        ),
      });

      if (!template)
        return { success: false as const, message: "Template not found" };

      const staffMember = await tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
      });
      if (!staffMember)
        return { success: false as const, message: "Staff member not found" };

      const basicSalary =
        (baseGrossSalary * parseFloat(template.basicPercent)) / 100;

      await tx
        .delete(salaryComponents)
        .where(
          and(
            eq(salaryComponents.staffId, staffId),
            eq(salaryComponents.schoolId, school.id),
          ),
        );

      await tx.insert(salaryComponents).values({
        schoolId: school.id,
        staffId,
        basicSalary: basicSalary.toFixed(2),
        daPercent: template.daPercent,
        hraPercent: template.hraPercent,
        pfEmployeePercent: template.pfEmployeePercent,
        pfEmployerPercent: template.pfEmployerPercent,
        esiApplicable: template.esiApplicable,
        professionalTaxState: template.professionalTaxState,
        monthlyTdsAmount: monthlyTds.toFixed(2),
        otherAllowances: template.otherAllowances as any[],
        effectiveFrom: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      return { success: true as const };
    });

    return res;
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function createStaffLoan(input: {
  staffId: string;
  principalAmount: number;
  emiAmount: number;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);

    const res = await withTenant(school.id, async (tx) => {
      const staffRecord = await tx.query.staff.findFirst({
        where: and(
          eq(staff.id, input.staffId),
          eq(staff.schoolId, school.id),
        ),
      });

      if (!staffRecord)
        return { success: false as const, message: "Staff not found" };

      await tx.insert(staffLoans).values({
        schoolId: school.id,
        staffId: input.staffId,
        principalAmount: input.principalAmount.toFixed(2),
        emiAmount: input.emiAmount.toFixed(2),
        remainingAmount: input.principalAmount.toFixed(2),
        status: "ACTIVE",
        approvedById: ctx.userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      return { success: true as const };
    });

    return res;
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// ─── Document Vault ───────────────────────────────────────────────────────────
export async function uploadStaffDocument(input: {
  staffId: string;
  documentType: string;
  fileName: string;
  fileS3Key: string;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
      "PRINCIPAL",
      "TEACHER",
    ] as const);
    const school = await requireSchool(ctx);

    const saved = await withTenant(school.id, async (tx) => {
      const staffRecord = await tx.query.staff.findFirst({
        where: and(
          eq(staff.id, input.staffId),
          eq(staff.schoolId, school.id),
        ),
      });
      if (!staffRecord) return null;
      if (ctx.role === "TEACHER" && staffRecord.userId !== ctx.userId) {
        throw new Error(
          "Unauthorized to upload documents for another staff member.",
        );
      }

      await tx.insert(staffDocuments).values({
        schoolId: school.id,
        staffId: input.staffId,
        documentType: input.documentType,
        fileName: input.fileName,
        fileS3Key: input.fileS3Key,
        uploadedById: ctx.userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return true;
    });

    if (!saved) return { success: false, message: "Staff not found" };

    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// ─── Payroll Run Actions ──────────────────────────────────────────────────────
export async function runPayrollForMonth(
  month: string,
): Promise<{ success: boolean; runId?: string; message?: string }> {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);

    const result = await withTenant(school.id, async (tx) => {
      const activeYear = await tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.isActive, true),
          eq(academicYears.schoolId, school.id),
        ),
      });

      if (!activeYear) {
        return {
          success: false as const,
          message: "Active Academic Year not found",
        };
      }

      const allStaff = await tx.query.staff.findMany({
        where: and(eq(staff.schoolId, school.id), eq(staff.isActive, true)),
        with: { salaryComponents: true, loans: true, leaveRequests: true },
      });

      const [run] = await tx
        .insert(payrollRuns)
        .values({
          schoolId: school.id,
          month,
          status: "DRAFT",
          processedById: ctx.userId,
          processedAt: new Date(),
          totalGross: "0.00",
          totalNetPay: "0.00",
          totalDeductions: "0.00",
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning();

      if (!run) {
        return {
          success: false as const,
          message: "Failed to create payroll run",
        };
      }

      let totalGrossSum = 0;
      let totalDeductionsSum = 0;
      let totalNetSum = 0;
      const daysInMonth = 30;

      for (const s of allStaff) {
        const activeSalary = s.salaryComponents[0];
        if (!activeSalary) continue;

        const lwpLeaves = s.leaveRequests.filter((lr) => {
          const start = new Date(lr.startDate);
          const matchMonth = start.toISOString().slice(0, 7);
          return lr.status === "HR_APPROVED" && matchMonth === month;
        });

        const approvedLwpDays = lwpLeaves.reduce(
          (acc, curr) => acc + parseFloat(curr.totalDays),
          0,
        );

        const [yearStr, monthStr] = month.split("-");
        const year = parseInt(yearStr || "2025");
        const monthNum = parseInt(monthStr || "06");
        const startDate = new Date(year, monthNum - 1, 1);
        const endDate = new Date(year, monthNum, 0, 23, 59, 59, 999);

        const attendanceRecords = await tx.query.staffAttendance.findMany({
          where: and(
            eq(staffAttendance.staffId, s.id),
            eq(staffAttendance.schoolId, school.id),
            gte(staffAttendance.attendanceDate, startDate),
            lte(staffAttendance.attendanceDate, endDate),
          ),
        });

        const absentDays = attendanceRecords.filter(
          (r) => r.status === "ABSENT",
        ).length;
        const totalDeductibleDays = approvedLwpDays + absentDays;

        const activeLoan = s.loans.find((l) => l.status === "ACTIVE");

        const deductionsInput = {
          lwpDays: totalDeductibleDays,
          daysInMonth,
          monthlyTdsAmount: parseFloat(activeSalary.monthlyTdsAmount),
          activeLoanEmi: activeLoan ? parseFloat(activeLoan.emiAmount) : 0,
          activeLoanRemaining: activeLoan
            ? parseFloat(activeLoan.remainingAmount)
            : 0,
        };

        const salaryInput = {
          basicSalary: parseFloat(activeSalary.basicSalary),
          daPercent: parseFloat(activeSalary.daPercent),
          hraPercent: parseFloat(activeSalary.hraPercent),
          otherAllowances: (activeSalary.otherAllowances as any[]) || [],
          pfEmployeePercent: parseFloat(activeSalary.pfEmployeePercent),
          pfEmployerPercent: parseFloat(activeSalary.pfEmployerPercent),
          esiApplicable: activeSalary.esiApplicable,
          professionalTaxState: activeSalary.professionalTaxState ?? "DL",
        };

        const calc = runPayrollCalculations(
          salaryInput,
          deductionsInput,
          month.endsWith("-02"),
        );

        await tx.insert(payslips).values({
          schoolId: school.id,
          payrollRunId: run.id,
          staffId: s.id,
          month,
          workingDays: daysInMonth,
          presentDays: daysInMonth - totalDeductibleDays,
          basicSalary: activeSalary.basicSalary,
          da: calc.daAmount.toFixed(2),
          hra: calc.hraAmount.toFixed(2),
          otherAllowances: calc.allowancesAmount.toFixed(2),
          grossSalary: calc.actualGrossSalary.toFixed(2),
          pfEmployee: calc.pfEmployee.toFixed(2),
          pfEmployer: calc.pfEmployer.toFixed(2),
          esi: calc.esiEmployee.toFixed(2),
          professionalTax: calc.professionalTax.toFixed(2),
          tds: calc.tds.toFixed(2),
          loanDeduction: calc.loanEmiApplied.toFixed(2),
          totalDeductions: calc.totalDeductions.toFixed(2),
          netPay: calc.netPay.toFixed(2),
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        totalGrossSum += calc.actualGrossSalary;
        totalDeductionsSum += calc.totalDeductions;
        totalNetSum += calc.netPay;
      }

      await tx
        .update(payrollRuns)
        .set({
          totalGross: totalGrossSum.toFixed(2),
          totalDeductions: totalDeductionsSum.toFixed(2),
          totalNetPay: totalNetSum.toFixed(2),
          status: "PROCESSED",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(payrollRuns.id, run.id),
            eq(payrollRuns.schoolId, school.id),
          ),
        );

      return { success: true as const, runId: run.id };
    });

    return result;
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function approveAndLockPayroll(runId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "PRINCIPAL",
      "SCHOOL_ADMIN",
    ] as const);
    const school = await requireSchool(ctx);

    const run = await withTenant(school.id, async (tx) => {
      return await tx.query.payrollRuns.findFirst({
        where: and(
          eq(payrollRuns.id, runId),
          eq(payrollRuns.schoolId, school.id),
        ),
        with: { payslips: true },
      });
    });

    if (!run) return { success: false, message: "Payroll run not found" };

    if (run.processedById && run.processedById === ctx.userId) {
      return {
        success: false,
        message:
          "Separation of Duties: The user who processed payroll cannot approve and lock the same payroll run.",
      };
    }

    await withTenant(school.id, async (tx) => {
      await tx
        .update(payrollRuns)
        .set({
          status: "APPROVED",
          approvedById: ctx.userId,
          approvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(eq(payrollRuns.id, runId), eq(payrollRuns.schoolId, school.id)),
        );

      for (const slip of run.payslips) {
        const loanDed = parseFloat(slip.loanDeduction);
        if (loanDed > 0) {
          const activeLoan = await tx.query.staffLoans.findFirst({
            where: and(
              eq(staffLoans.staffId, slip.staffId),
              eq(staffLoans.schoolId, school.id),
              eq(staffLoans.status, "ACTIVE"),
            ),
          });

          if (activeLoan) {
            const currentRem = parseFloat(activeLoan.remainingAmount);
            const newRem = Math.max(0, currentRem - loanDed);
            await tx
              .update(staffLoans)
              .set({
                remainingAmount: newRem.toFixed(2),
                status: newRem <= 0 ? "PAID_OFF" : "ACTIVE",
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(staffLoans.id, activeLoan.id),
                  eq(staffLoans.schoolId, school.id),
                ),
              );
          }
        }
      }
    });

    await withTenant(school.id, async (tx) => {
      await postPayrollApprovalVoucher(school.id, runId, ctx.userId, tx);
    });

    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function exportPfEcrText(runId: string): Promise<
  | { success: true; content: string; month: string }
  | { success: false; status: number; message: string }
> {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "HR_MANAGER",
  ] as const);
  const school = await requireSchool(ctx);

  const run = await withTenant(school.id, (tx) =>
    tx.query.payrollRuns.findFirst({
      where: and(eq(payrollRuns.id, runId), eq(payrollRuns.schoolId, school.id)),
      with: {
        payslips: {
          with: {
            staff: true,
          },
        },
      },
    }),
  );

  if (!run) {
    return { success: false, status: 404, message: "Payroll run not found" };
  }

  if (run.status !== "APPROVED") {
    return {
      success: false,
      status: 400,
      message: "Payroll run must be locked and approved to export ECR",
    };
  }

  const ecrRecords = run.payslips.map((slip) => {
    const decryptedName = () => {
      try {
        const first = decryptData(slip.staff.firstNameEncrypted) || "";
        const last = decryptData(slip.staff.lastNameEncrypted) || "";
        return `${first} ${last}`.trim();
      } catch {
        return "Staff Member";
      }
    };

    const basic = parseFloat(slip.basicSalary);
    const da = parseFloat(slip.da);

    return {
      memberId: slip.staff.employeeCode,
      memberName: decryptedName(),
      grossWages: parseFloat(slip.grossSalary),
      epfWages: basic + da,
      ncpDays: slip.workingDays - slip.presentDays,
    };
  });

  return {
    success: true,
    content: generatePfEcrFile(ecrRecords),
    month: run.month,
  };
}

// ─── Teaching Staff Diagnostics & Allocations ────────────────────────────────
export interface TeachingStaffDiagnostics {
  activeStaffCount: number;
  isTeachingCount: number;
  teacherRoleCount: number;
  conflictCount: number;
  conflicts: Array<{
    staffId: string;
    userId: string;
    employeeCode: string;
    designationId: string;
    designationName: string;
  }>;
}

export async function getTeachingStaffDiagnostics(schoolId?: string): Promise<{
  success: boolean;
  diagnostics?: TeachingStaffDiagnostics;
  message?: string;
}> {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "HR_MANAGER",
    ] as const);
    const targetSchoolId = ctx.schoolId || schoolId;
    if (!targetSchoolId) {
      return { success: false, message: "Missing tenant school context" };
    }

    const { activeStaffList, teacherRole, teacherRoleUserIds } =
      await withTenant(targetSchoolId, async (tx) => {
        const [staffRows, roleRow] = await Promise.all([
          tx.query.staff.findMany({
            where: and(
              eq(staff.schoolId, targetSchoolId),
              eq(staff.isActive, true),
            ),
            with: { designation: true, user: true },
          }),
          tx.query.roles.findFirst({
            where: and(
              eq(roles.schoolId, targetSchoolId),
              eq(roles.name, "TEACHER"),
            ),
          }),
        ]);

        let roleUserIds = new Set<string>();
        if (roleRow) {
          const assignedUserRoles = await tx.query.userRoles.findMany({
            where: and(
              eq(userRoles.schoolId, targetSchoolId),
              eq(userRoles.roleId, roleRow.id),
            ),
            columns: { userId: true },
          });
          roleUserIds = new Set(assignedUserRoles.map((ur) => ur.userId));
        }

        return {
          activeStaffList: staffRows,
          teacherRole: roleRow,
          teacherRoleUserIds: roleUserIds,
        };
      });

    void teacherRole;

    const activeStaffCount = activeStaffList.length;
    const isTeachingCount = activeStaffList.filter(
      (s) => s.designation?.isTeaching,
    ).length;

    const conflicts: Array<{
      staffId: string;
      userId: string;
      employeeCode: string;
      designationId: string;
      designationName: string;
    }> = [];

    for (const s of activeStaffList) {
      if (
        s.userId &&
        teacherRoleUserIds.has(s.userId) &&
        !s.designation?.isTeaching
      ) {
        conflicts.push({
          staffId: s.id,
          userId: s.userId,
          employeeCode: s.employeeCode,
          designationId: s.designationId || "",
          designationName: s.designation?.name || "Unknown",
        });
      }
    }

    return {
      success: true,
      diagnostics: {
        activeStaffCount,
        isTeachingCount,
        teacherRoleCount: teacherRoleUserIds.size,
        conflictCount: conflicts.length,
        conflicts,
      },
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function revealStaffEmail(staffId: string) {
  try {
    const ctx = await requireAuth([
      "HR_MANAGER",
      "SCHOOL_ADMIN",
      "SUPER_ADMIN",
    ] as const);
    const school = await requireSchool(ctx);

    const staffRecord = await withTenant(school.id, async (tx) =>
      tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
        with: { user: true },
      }),
    );
    if (!staffRecord) return { success: false, message: "Staff not found." };

    const raw =
      decryptData(staffRecord.emailEncrypted) || staffRecord.user?.email || "";
    await logHrAudit(ctx, "READ", "staff", staffId, { revealedField: "email" });
    return { success: true, email: raw };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getStaffAllocationOverview() {
  try {
    const ctx = await requireAuth([
      "HR_MANAGER",
      "SCHOOL_ADMIN",
      "SUPER_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const schoolId = school.id;

    return await withTenant(schoolId, async (tx) => {
      // Sequential queries inside single withTenant transaction client
      const ctaRows = await tx.query.classTeacherAssignments.findMany({
        where: and(
          eq(classTeacherAssignments.schoolId, schoolId),
          eq(classTeacherAssignments.isActive, true),
        ),
        with: { section: { with: { class: true } } },
      });
      const sstRows = await tx.query.sectionSubjectTeachers.findMany({
        where: and(
          eq(sectionSubjectTeachers.schoolId, schoolId),
          eq(sectionSubjectTeachers.isActive, true),
        ),
        with: { classSubject: { with: { subject: true } } },
      });
      const sectionList = await tx.query.sections.findMany({
        where: and(
          eq(sections.schoolId, schoolId),
          eq(sections.isActive, true),
        ),
        with: { class: true },
      });

      return { success: true, ctaRows, sstRows, sectionList };
    });
  } catch (err: any) {
    return {
      success: false,
      message: err.message,
      ctaRows: [],
      sstRows: [],
      sectionList: [],
    };
  }
}

export async function hrAssignClassTeacher(params: {
  sectionId: string;
  teacherId: string | null;
  role?: "PRIMARY" | "DEPUTY" | undefined;
  effectiveFrom?: string | undefined;
  forceTransfer?: boolean | undefined;
  notes?: string | undefined;
}) {
  try {
    const ctx = await requireAuth([
      "HR_MANAGER",
      "SCHOOL_ADMIN",
      "SUPER_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const schoolId = school.id;

    const result = await upsertClassTeacherAssignmentCore(
      {
        userId: ctx.userId,
        schoolId,
        role: ctx.role,
        email:
          (ctx as any).email ||
          (ctx as any).session?.user?.email ||
          "[audit-system]",
      },
      {
        sectionId: params.sectionId,
        teacherId: params.teacherId,
        role: params.role,
        effectiveFrom: params.effectiveFrom,
        forceTransfer: params.forceTransfer,
        notes: params.notes,
        checkSectionConflict: true,
        auditPurposeId: "hr_records",
        source: "hr_hub",
      },
    );

    if (!result.success) {
      if (result.conflict) {
        return {
          success: false,
          conflict: {
            type: (result.conflict.type || "teacher_already_assigned") as
              | "teacher_already_assigned"
              | "section_has_teacher",
            existingSectionId: result.conflict.existingSectionId,
            existingSectionName: result.conflict.existingSectionName,
            existingClassName: result.conflict.existingClassName,
            existingTeacherId: result.conflict.existingTeacherId,
            message: result.conflict.message,
          },
        };
      }
      return { success: false, error: result.error };
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function hrAssignSubjectTeacher(data: {
  classSubjectId: string;
  teacherId: string | null;
}) {
  try {
    const ctx = await requireAuth([
      "HR_MANAGER",
      "SCHOOL_ADMIN",
      "SUPER_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const schoolId = school.id;

    const result = await setClassSubjectLead({
      schoolId,
      classSubjectId: data.classSubjectId,
      teacherId: data.teacherId,
    });

    if (!result.success) {
      return { success: false, error: result.error };
    }

    await logHrAudit(ctx, "WRITE", "class_subjects", data.classSubjectId, {
      teacherId: data.teacherId,
      oldTeacherId: result.oldTeacherId,
      source: "hr_hub",
    });

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

// ─── Employee Code Config & PDFs ──────────────────────────────────────────────
export async function getEmployeeCodeConfigAction() {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const schoolRow = await withTenant(school.id, (tx) =>
      tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
        columns: { slug: true, employeeCodeConfig: true },
      }),
    );

    const config = resolveEmployeeCodeConfig(
      schoolRow?.employeeCodeConfig,
      schoolRow?.slug,
    );

    return { success: true as const, config };
  } catch (err: any) {
    return { success: false as const, message: err.message };
  }
}

export async function updateEmployeeCodeConfigAction(
  input: Partial<EmployeeCodeConfig>,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);

    const schoolRow = await withTenant(school.id, (tx) =>
      tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
        columns: { slug: true, employeeCodeConfig: true },
      }),
    );

    const beforeConfig = resolveEmployeeCodeConfig(
      schoolRow?.employeeCodeConfig,
      schoolRow?.slug,
    );
    const nextConfig = resolveEmployeeCodeConfig(input, schoolRow?.slug);

    await withTenant(school.id, async (tx) => {
      await tx
        .update(schools)
        .set({
          employeeCodeConfig: nextConfig,
          updatedAt: new Date(),
        })
        .where(eq(schools.id, school.id));
    });

    await logHrAudit(ctx, "WRITE", "schools", school.id, {
      action: "UPDATE_EMPLOYEE_CODE_CONFIG",
      before: beforeConfig,
      after: nextConfig,
    });

    return { success: true as const, config: nextConfig };
  } catch (err: any) {
    return { success: false as const, message: err.message };
  }
}

export async function previewEmployeeCodeAction(role: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
      "PRINCIPAL",
      "TRANSPORT_MANAGER",
    ] as const);
    const school = await requireSchool(ctx);
    const preview = await previewNextEmployeeCode(school.id, role || "STAFF");
    return { success: true as const, ...preview };
  } catch (err: any) {
    return { success: false as const, message: err.message };
  }
}

export async function exportStaffIdCardPdfAction(staffId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "HR_MANAGER",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const staffRow = await withTenant(school.id, async (tx) =>
      tx.query.staff.findFirst({
        where: and(eq(staff.id, staffId), eq(staff.schoolId, school.id)),
        with: {
          department: { columns: { name: true } },
          designation: { columns: { name: true } },
        },
      }),
    );

    if (!staffRow) {
      return { success: false, message: "Staff member not found." };
    }

    const fullName = `${decryptData(staffRow.firstNameEncrypted) || ""} ${
      decryptData(staffRow.lastNameEncrypted) || ""
    }`.trim();
    const phone = decryptData(staffRow.mobileEncrypted) || null;

    const [{ renderToBuffer }, { StaffIdCardPDF }] = await Promise.all([
      import("@react-pdf/renderer"),
      import("@/lib/pdf/generators/StaffIdCardPDF"),
    ]);

    const React = await import("react");
    const doc = React.createElement(StaffIdCardPDF, {
      school: {
        name: school.name,
        address: [school.address, school.city, school.state]
          .filter(Boolean)
          .join(", "),
        phone: school.phone || undefined,
        email: school.email || undefined,
      },
      staff: [
        {
          staffId: staffRow.id,
          name: fullName || staffRow.employeeCode,
          employeeId: staffRow.employeeCode,
          designation: staffRow.designation?.name || "Staff Member",
          department: staffRow.department?.name || null,
          phone,
          validUntil: `31 Mar ${new Date().getFullYear() + 1}`,
        },
      ],
      includeBack: true,
    });

    const buffer = Buffer.from(await renderToBuffer(doc as any));
    await logHrAudit(ctx, "READ", "staff", staffId, {
      action: "EXPORT_STAFF_ID_CARD_PDF",
      employeeCode: staffRow.employeeCode,
    });

    return {
      success: true,
      pdfBase64: buffer.toString("base64"),
      filename: `id-card-${staffRow.employeeCode}.pdf`,
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function downloadPayslipPdfAction(payslipId: string) {
  try {
    const ctx = await requireAuth();
    const school = await requireSchool(ctx);

    const slip = await withTenant(school.id, async (tx) =>
      tx.query.payslips.findFirst({
        where: and(
          eq(payslips.id, payslipId),
          eq(payslips.schoolId, school.id),
        ),
        with: {
          payrollRun: true,
          staff: {
            with: {
              department: { columns: { name: true } },
            },
          },
        },
      }),
    );

    if (!slip || !slip.staff) {
      return { success: false, message: "Payslip not found." };
    }

    const isHrOrAdmin =
      ctx.role === "SUPER_ADMIN" ||
      ctx.role === "SCHOOL_ADMIN" ||
      ctx.role === "HR_MANAGER" ||
      ctx.role === "ACCOUNTANT";

    if (!isHrOrAdmin && slip.staff.userId !== ctx.userId) {
      return {
        success: false,
        message: "Forbidden: cannot download another staff member's payslip.",
      };
    }

    const fullName = `${decryptData(slip.staff.firstNameEncrypted) || ""} ${
      decryptData(slip.staff.lastNameEncrypted) || ""
    }`.trim();

    const formatInr = (paiseOrRupees: number | string | null | undefined) => {
      const val = Number(paiseOrRupees || 0);
      return new Intl.NumberFormat("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(val);
    };

    const totalDeductions = Number(slip.totalDeductions || 0);
    const monthLabel = slip.month || slip.payrollRun?.month || "Payslip";

    const [{ renderToBuffer }, { PayrollStatementPDF }] = await Promise.all([
      import("@react-pdf/renderer"),
      import("@/lib/pdf/generators/PayrollStatementPDF"),
    ]);

    const React = await import("react");
    const doc = React.createElement(PayrollStatementPDF, {
      school: {
        name: school.name,
        address: [school.address, school.city, school.state]
          .filter(Boolean)
          .join(", "),
        phone: school.phone || undefined,
        email: school.email || undefined,
      },
      monthLabel,
      totalNetPayFormatted: formatInr(slip.netPay),
      rows: [
        {
          employeeCode: slip.staff.employeeCode,
          staffName: fullName || slip.staff.employeeCode,
          department: slip.staff.department?.name || "General",
          grossPayFormatted: formatInr(slip.grossSalary),
          deductionsFormatted: formatInr(totalDeductions),
          netPayFormatted: formatInr(slip.netPay),
          status: slip.payrollRun?.status || "PAID",
        },
      ],
    });

    const buffer = Buffer.from(await renderToBuffer(doc as any));
    return {
      success: true,
      pdfBase64: buffer.toString("base64"),
      filename: `payslip-${slip.staff.employeeCode}-${monthLabel.replace("/", "-")}.pdf`,
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getStaffDocumentPreviewUrl(
  staffId: string,
  docId: string,
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "HR_MANAGER"]);
  const school = await requireSchool(ctx);

  const doc = await withTenant(school.id, async (tx) => {
    return tx.query.staffDocuments.findFirst({
      where: and(
        eq(staffDocuments.id, docId),
        eq(staffDocuments.staffId, staffId),
        eq(staffDocuments.schoolId, school.id),
      ),
      columns: { fileS3Key: true, fileName: true },
    });
  });

  if (!doc) {
    return { success: false as const, error: "Document not found." };
  }

  const { getPresignedDownloadUrl } = await import("@/lib/storage");
  const url = await getPresignedDownloadUrl(doc.fileS3Key, 900);

  await logHrAudit(ctx, "READ", "staff_documents", docId, {
    purposeId: "hr_staff_document_preview",
    staffId,
    fileName: doc.fileName,
  });

  return { success: true as const, url, fileName: doc.fileName };
}
