import bcrypt from "bcryptjs";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import {
  withAuthContext,
  withPlatformContext,
  withTenant,
  type TenantTransaction,
} from "@schoolmitra/database/tenant";
import { db } from "@schoolmitra/database";
import {
  academicYears,
  auditLogs,
  bellSchedule,
  classSubjects,
  classTeacherAssignments,
  classes,
  departments,
  designations,
  drivers,
  feeHeads,
  feeInvoices,
  persons,
  publicResultLookups,
  reportCardSetups,
  resultHolds,
  resultSettings,
  resultSnapshots,
  roles,
  salaryTemplates,
  schools,
  sections,
  staff,
  staffDocuments,
  students,
  subjects,
  superAdminUsers,
  userRoles,
  users,
} from "@schoolmitra/database/schema";
import { getCachedSession, requireAuth } from "../serverAuth";
import { getClientRequestContext } from "../requestContext";
import { getRoleConfig } from "../roleConfig";
import { revokeAllUserSessions } from "../auth/refreshToken";
import { confirmTenantTotpSetup, initiateTenantTotpSetup } from "../auth/totp";
import { insertTenantAuditLogSafely } from "../auditLogger";
import { verifyAndClaimParentAccount } from "../parentLinkage";
import { verifyAndClaimStudentAccount } from "../studentAccess";
import { getCanonicalSortOrder } from "../academicOrdering";
import { computeSearchHash, decryptData, encryptData } from "../encryption";
import { seedExamBoardDefaults } from "../examSeeding";
import {
  buildDefaultBellScheduleRows,
  deriveClassGroupsFromClasses,
  type GradingScale,
  type SchoolBoard,
} from "../examBoardBlueprints";
import { normalizeProfessionalTaxState } from "../reference/indiaReferenceData";
import { recordJourneyCompletion } from "../northStarTelemetry";
import { checkRateLimit } from "../rateLimiter";
import { generateEmployeeCode } from "../sequenceGenerator";
import { getPresignedDownloadUrl, uploadBufferToS3 } from "../storage";
import {
  calculateUserProfileCompleteness,
  type CompletenessResult,
} from "../profileCompleteness";
import {
  selfProfileUpdateSchema,
  type SelfProfileUpdateInput,
} from "@schoolmitra/validators";

// ─── Force Password Change & Self TOTP ────────────────────────────────────────

export async function forceChangePasswordForActor(
  newPassword: string,
  confirmPassword: string,
) {
  try {
    const ctx = await requireAuth();

    if (!newPassword || newPassword.length < 8) {
      return { success: false, message: "Password must be at least 8 characters long." };
    }
    if (!/[A-Z]/.test(newPassword)) {
      return { success: false, message: "Password must contain at least one uppercase letter." };
    }
    if (!/[0-9]/.test(newPassword)) {
      return { success: false, message: "Password must contain at least one number." };
    }
    if (newPassword !== confirmPassword) {
      return { success: false, message: "Passwords do not match." };
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const runScoped = <T>(cb: (tx: any) => Promise<T>) =>
      ctx.schoolId ? withTenant(ctx.schoolId, cb) : withAuthContext(cb);

    const sameAsCurrent = await runScoped(async (tx) => {
      const [u] = await tx
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, ctx.userId))
        .limit(1);
      if (u?.passwordHash && (await bcrypt.compare(newPassword, u.passwordHash))) {
        return true;
      }
      await tx
        .update(users)
        .set({
          passwordHash,
          mustChangePassword: false,
          passwordChangedAt: new Date(),
          sessionVersion: sql`${users.sessionVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, ctx.userId));
      return false;
    });

    if (sameAsCurrent) {
      return {
        success: false,
        message: "New password cannot be the same as your temporary password.",
      };
    }

    await revokeAllUserSessions(ctx.userId).catch(() => {});
    if (ctx.schoolId) {
      await insertTenantAuditLogSafely({
        schoolId: ctx.schoolId,
        userId: ctx.userId,
        userEmail: ctx.email,
        userRole: ctx.role,
        action: "WRITE",
        tableName: "users",
        recordId: ctx.userId,
        metadata: { event: "FORCE_PASSWORD_CHANGED" },
      });
    }

    const roleConfig = getRoleConfig(ctx.role);
    const requiresTotpPrompt = [
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "HR_MANAGER",
      "ACCOUNTANT",
    ].includes(ctx.role);

    return {
      success: true,
      email: ctx.email,
      message: requiresTotpPrompt
        ? "Password updated! Next, protect your leadership seat with an Authenticator app."
        : "Password changed successfully! Redirecting to your workspace...",
      redirectUrl: roleConfig.defaultDashboard,
      requiresTotpPrompt,
    };
  } catch (err: any) {
    console.error("Failed to change password:", err);
    return {
      success: false,
      message: err?.message || "An unexpected error occurred while updating your password.",
    };
  }
}

export async function initiateMyTotpForActor() {
  const ctx = await requireAuth();
  if (!ctx.schoolId) {
    return { success: false as const, message: "Tenant context required." };
  }
  const setup = await initiateTenantTotpSetup(ctx.userId, ctx.schoolId);
  return { success: true as const, ...setup };
}

export async function confirmMyTotpForActor(code: string) {
  const ctx = await requireAuth();
  if (!ctx.schoolId) {
    return { success: false as const, message: "Tenant context required." };
  }
  const ok = await confirmTenantTotpSetup(ctx.userId, ctx.schoolId, code);
  if (!ok) {
    return {
      success: false as const,
      message: "Invalid 6-digit verification code. Please try again.",
    };
  }
  await insertTenantAuditLogSafely({
    schoolId: ctx.schoolId,
    userId: ctx.userId,
    userEmail: ctx.email,
    userRole: ctx.role,
    action: "WRITE",
    tableName: "users",
    recordId: ctx.userId,
    metadata: { event: "TENANT_TOTP_ENABLED" },
  });
  return {
    success: true as const,
    redirectUrl: getRoleConfig(ctx.role).defaultDashboard,
  };
}

// ─── Public Account Claim ─────────────────────────────────────────────────────

export async function claimParentAccountPublic(data: {
  token: string;
  newPassword: string;
  confirmPassword: string;
}) {
  try {
    const { token, newPassword, confirmPassword } = data;
    if (!token || !token.trim()) {
      return { success: false, message: "Claim token is missing. Please use the valid claim link." };
    }
    if (!newPassword || newPassword.length < 8) {
      return { success: false, message: "Password must be at least 8 characters long." };
    }
    if (!/[A-Z]/.test(newPassword)) {
      return { success: false, message: "Password must contain at least one uppercase letter." };
    }
    if (!/[0-9]/.test(newPassword)) {
      return { success: false, message: "Password must contain at least one number." };
    }
    if (newPassword !== confirmPassword) {
      return { success: false, message: "Passwords do not match." };
    }

    const reqCtx = getClientRequestContext();
    const result = await verifyAndClaimParentAccount({
      token: token.trim(),
      newPassword,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
    });

    return {
      success: true,
      email: result.email,
      userId: result.userId,
      message: result.message,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to verify and claim parent account.",
    };
  }
}

export async function claimStudentAccountPublic(data: {
  admissionNumber: string;
  dateOfBirth: string;
  token: string;
  newPassword: string;
  confirmPassword: string;
}) {
  try {
    const { admissionNumber, dateOfBirth, token, newPassword, confirmPassword } = data;
    if (!token || !token.trim()) {
      return { success: false, message: "Claim token is missing. Please use the valid claim link." };
    }
    if (!admissionNumber || !admissionNumber.trim()) {
      return { success: false, message: "Admission number is required." };
    }
    if (!dateOfBirth) {
      return { success: false, message: "Date of birth is required for verification." };
    }
    if (!newPassword || newPassword.length < 8) {
      return { success: false, message: "Password must be at least 8 characters long." };
    }
    if (!/[A-Z]/.test(newPassword)) {
      return { success: false, message: "Password must contain at least one uppercase letter." };
    }
    if (!/[0-9]/.test(newPassword)) {
      return { success: false, message: "Password must contain at least one number." };
    }
    if (newPassword !== confirmPassword) {
      return { success: false, message: "Passwords do not match." };
    }

    const reqCtx = getClientRequestContext();
    const result = await verifyAndClaimStudentAccount({
      admissionNumber: admissionNumber.trim(),
      dateOfBirth,
      claimToken: token.trim(),
      newPassword,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
    });

    return {
      success: true,
      userId: result.userId,
      email: result.email,
      message: result.message,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to verify and claim student account.",
    };
  }
}

// ─── Public School Onboarding ──────────────────────────────────────────────────

export interface ClassSetupItem {
  gradeLevel: string;
  displayName: string;
  sections: string[];
  subjectCodes?: string[] | undefined;
}

export interface SubjectSetupItem {
  name: string;
  code: string;
  subjectType: "THEORY" | "PRACTICAL" | "CO_SCHOLASTIC" | "LANGUAGE" | "ACTIVITY";
  applicableClassGroups?: string[] | undefined;
}

export interface FeeHeadSetupItem {
  name: string;
  code: string;
  category: "RECURRING" | "ONE_TIME" | "OPTIONAL";
  headType:
    | "TUITION"
    | "ADMISSION"
    | "TRANSPORT"
    | "HOSTEL"
    | "LAB"
    | "LIBRARY"
    | "EXAM"
    | "EXAMINATION"
    | "MISCELLANEOUS";
  isRefundable?: boolean | undefined;
}

export interface ComprehensiveOnboardPayload {
  academicYearLabel: string;
  startDate: string;
  endDate: string;
  schoolName: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  udiseCode: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
  principalName?: string | undefined;
  currencySymbol?: string | undefined;
  classesSetup: ClassSetupItem[];
  subjectsSetup: SubjectSetupItem[];
  feeHeadsSetup: FeeHeadSetupItem[];
  gradingScale?: "CBSE_9_POINT" | "PERCENTAGE" | "GPA" | undefined;
  loadExamDefaults?: boolean | undefined;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
}

export async function registerSchoolTenantPublic(payload: ComprehensiveOnboardPayload) {
  try {
    let clientIp = "test-or-cli";
    try {
      clientIp = getClientRequestContext().ipAddress || "unknown";
    } catch {
      // Ignore outside request context
    }
    if (clientIp !== "test-or-cli" && clientIp !== "unknown") {
      const allowed = await checkRateLimit(`rate:onboard:${clientIp}`, 10, 60_000);
      if (!allowed) {
        return {
          success: false,
          message: "Too many school registration attempts. Please wait a minute and try again.",
        };
      }
    }

    const {
      academicYearLabel = "2026-27",
      startDate = "2026-04-01",
      endDate = "2027-03-31",
      schoolName,
      board = "CBSE",
      udiseCode,
      address,
      city,
      state,
      pincode,
      phone,
      email,
      principalName,
      classesSetup = [],
      subjectsSetup = [],
      feeHeadsSetup = [],
      gradingScale,
      loadExamDefaults = true,
      adminName,
      adminEmail,
      adminPassword,
    } = payload;

    const validBoards: readonly SchoolBoard[] = ["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"];
    const resolvedBoard: SchoolBoard = validBoards.includes(board) ? board : "CBSE";
    const validScales: readonly GradingScale[] = ["CBSE_9_POINT", "PERCENTAGE", "GPA"];
    const resolvedScale: GradingScale | undefined =
      gradingScale && validScales.includes(gradingScale) ? gradingScale : undefined;

    if (!schoolName || !udiseCode || !adminEmail || !adminPassword) {
      return { success: false, message: "Required fields missing." };
    }

    const existingSchool = await withPlatformContext(async (tx) => {
      return await tx.query.schools.findFirst({
        where: eq(schools.udiseCode, udiseCode),
      });
    });
    if (existingSchool) {
      return {
        success: false,
        message: `School with UDISE code '${udiseCode}' is already registered.`,
      };
    }

    return await db.transaction(async (tx) => {
      const [newSchool] = await tx
        .insert(schools)
        .values({
          name: schoolName,
          board: board as any,
          udiseCode,
          address,
          city,
          state,
          pincode,
          phone,
          email,
          principalName: principalName || adminName,
          establishedYear: new Date().getFullYear(),
          isActive: true,
        })
        .returning();

      if (!newSchool) throw new Error("Failed to provision school record.");

      await tx.execute(sql`SELECT set_config('app.current_school_id', ${newSchool.id}, true)`);

      const [newYear] = await tx
        .insert(academicYears)
        .values({
          schoolId: newSchool.id,
          label: academicYearLabel,
          startDate: new Date(startDate),
          endDate: new Date(endDate),
          isActive: true,
        })
        .returning();

      if (!newYear) throw new Error("Failed to provision academic year.");

      const rawClasses: ClassSetupItem[] =
        classesSetup.length > 0
          ? classesSetup
          : [
              { gradeLevel: "NURSERY", displayName: "Nursery", sections: ["A"] },
              { gradeLevel: "LKG", displayName: "LKG", sections: ["A"] },
              { gradeLevel: "UKG", displayName: "UKG", sections: ["A"] },
              { gradeLevel: "CLASS_1", displayName: "Class 1", sections: ["A"] },
              { gradeLevel: "CLASS_2", displayName: "Class 2", sections: ["A"] },
              { gradeLevel: "CLASS_3", displayName: "Class 3", sections: ["A"] },
              { gradeLevel: "CLASS_4", displayName: "Class 4", sections: ["A"] },
              { gradeLevel: "CLASS_5", displayName: "Class 5", sections: ["A"] },
              { gradeLevel: "CLASS_6", displayName: "Class 6", sections: ["A"] },
              { gradeLevel: "CLASS_7", displayName: "Class 7", sections: ["A"] },
              { gradeLevel: "CLASS_8", displayName: "Class 8", sections: ["A"] },
              { gradeLevel: "CLASS_9", displayName: "Class 9", sections: ["A"] },
              { gradeLevel: "CLASS_10", displayName: "Class 10", sections: ["A"] },
            ];

      const sortedClasses = [...rawClasses].sort((a, b) => {
        const orderA = getCanonicalSortOrder(a.gradeLevel, a.displayName);
        const orderB = getCanonicalSortOrder(b.gradeLevel, b.displayName);
        return orderA - orderB;
      });

      const validGradeLevels = new Set([
        "NURSERY",
        "LKG",
        "UKG",
        "CLASS_1",
        "CLASS_2",
        "CLASS_3",
        "CLASS_4",
        "CLASS_5",
        "CLASS_6",
        "CLASS_7",
        "CLASS_8",
        "CLASS_9",
        "CLASS_10",
        "CLASS_11",
        "CLASS_12",
      ]);

      for (let i = 0; i < sortedClasses.length; i++) {
        const clsItem = sortedClasses[i]!;
        let resolvedGradeLevel = clsItem.gradeLevel.toUpperCase().trim();
        if (!validGradeLevels.has(resolvedGradeLevel)) {
          const numMatch = resolvedGradeLevel.match(/\d+/);
          if (numMatch && validGradeLevels.has(`CLASS_${numMatch[0]}`)) {
            resolvedGradeLevel = `CLASS_${numMatch[0]}`;
          } else if (resolvedGradeLevel.includes("NURS")) {
            resolvedGradeLevel = "NURSERY";
          } else if (resolvedGradeLevel.includes("LKG")) {
            resolvedGradeLevel = "LKG";
          } else if (resolvedGradeLevel.includes("UKG")) {
            resolvedGradeLevel = "UKG";
          } else {
            resolvedGradeLevel = "CLASS_1";
          }
        }

        const [cls] = await tx
          .insert(classes)
          .values({
            schoolId: newSchool.id,
            academicYearId: newYear.id,
            gradeLevel: resolvedGradeLevel as any,
            displayName: clsItem.displayName,
            sortOrder: i + 1,
            isActive: true,
          })
          .returning();

        if (cls) {
          const secList = clsItem.sections.length > 0 ? clsItem.sections : ["A"];
          for (const secName of secList) {
            await tx.insert(sections).values({
              schoolId: newSchool.id,
              classId: cls.id,
              name: secName,
              capacity: 40,
              isActive: true,
            });
          }
        }
      }

      let examSeedResult = {
        insertedExamTypes: 0,
        insertedGradeRules: 0,
        insertedCocurricular: 0,
        skipped: 0,
      };
      if (loadExamDefaults !== false) {
        const activeClassGroups = deriveClassGroupsFromClasses(sortedClasses);
        examSeedResult = await seedExamBoardDefaults(
          newSchool.id,
          resolvedBoard,
          resolvedScale,
          tx,
          { activeClassGroups },
        );
      }

      const defaultSubjects: SubjectSetupItem[] =
        subjectsSetup.length > 0
          ? subjectsSetup
          : [
              { name: "English Language & Literature", code: "ENG", subjectType: "LANGUAGE" },
              { name: "Hindi Course A", code: "HIN", subjectType: "LANGUAGE" },
              { name: "Mathematics", code: "MATH", subjectType: "THEORY" },
              { name: "General Science", code: "SCI", subjectType: "THEORY" },
              { name: "Social Science", code: "SST", subjectType: "THEORY" },
              { name: "Computer Science & IT", code: "CS", subjectType: "PRACTICAL" },
              { name: "Environmental Studies", code: "EVS", subjectType: "THEORY" },
              { name: "Physical Education", code: "PED", subjectType: "ACTIVITY" },
            ];

      for (const sub of defaultSubjects) {
        await tx
          .insert(subjects)
          .values({
            schoolId: newSchool.id,
            name: sub.name,
            code: sub.code || sub.name.substring(0, 4).toUpperCase(),
            subjectType: sub.subjectType || "THEORY",
            maxMarks: 100,
            passingMarks: 33,
            isActive: true,
          })
          .onConflictDoNothing();
      }

      const createdClassesList = await tx
        .select({ id: classes.id, displayName: classes.displayName, gradeLevel: classes.gradeLevel })
        .from(classes)
        .where(eq(classes.schoolId, newSchool.id));

      const bellRows = buildDefaultBellScheduleRows(
        newSchool.id,
        resolvedBoard,
        null,
        createdClassesList,
      );
      if (bellRows.length > 0) {
        await tx.insert(bellSchedule).values(bellRows).onConflictDoNothing();
      }

      const createdSubjectsList = await tx
        .select({ id: subjects.id, code: subjects.code })
        .from(subjects)
        .where(eq(subjects.schoolId, newSchool.id));

      if (createdClassesList.length > 0 && createdSubjectsList.length > 0) {
        const subjectCodeToId = new Map(createdSubjectsList.map((s) => [s.code, s.id]));
        const mappingsToInsert: Array<{
          schoolId: string;
          classId: string;
          subjectId: string;
          periodsPerWeek: number;
          isElective: boolean;
        }> = [];

        for (const cls of createdClassesList) {
          const matchingSetup = sortedClasses.find(
            (sc) => sc.displayName === cls.displayName || sc.gradeLevel === cls.gradeLevel,
          );

          if (matchingSetup?.subjectCodes && matchingSetup.subjectCodes.length > 0) {
            for (const code of matchingSetup.subjectCodes) {
              const subId = subjectCodeToId.get(code);
              if (subId) {
                mappingsToInsert.push({
                  schoolId: newSchool.id,
                  classId: cls.id,
                  subjectId: subId,
                  periodsPerWeek: 5,
                  isElective: false,
                });
              }
            }
          } else {
            for (const sub of createdSubjectsList) {
              mappingsToInsert.push({
                schoolId: newSchool.id,
                classId: cls.id,
                subjectId: sub.id,
                periodsPerWeek: 5,
                isElective: false,
              });
            }
          }
        }

        if (mappingsToInsert.length > 0) {
          await tx.insert(classSubjects).values(mappingsToInsert).onConflictDoNothing();
        }
      }

      const defaultFeeHeads: FeeHeadSetupItem[] =
        feeHeadsSetup.length > 0
          ? feeHeadsSetup
          : [
              { name: "Tuition Fee", code: "TUT", category: "RECURRING", headType: "TUITION" },
              { name: "Science & Computer Lab Fee", code: "LAB", category: "RECURRING", headType: "LAB" },
              { name: "Library & Resource Hub", code: "LIB", category: "RECURRING", headType: "LIBRARY" },
              { name: "Transport Fee (Opt-In)", code: "TRN", category: "OPTIONAL", headType: "TRANSPORT" },
              { name: "Admission Fee", code: "ADM", category: "ONE_TIME", headType: "ADMISSION" },
              {
                name: "Refundable Caution Deposit",
                code: "CAU",
                category: "ONE_TIME",
                headType: "MISCELLANEOUS",
                isRefundable: true,
              },
            ];

      for (let i = 0; i < defaultFeeHeads.length; i++) {
        const head = defaultFeeHeads[i]!;
        await tx.insert(feeHeads).values({
          schoolId: newSchool.id,
          name: head.name,
          code: head.code || `FH_${i + 1}`,
          priority: i + 1,
          category: head.category as any,
          headType: (head.headType === "EXAMINATION" ? "EXAM" : head.headType) as any,
          discountEligible: head.headType === "TUITION" || head.headType === "LAB",
          isRefundable: head.isRefundable || false,
          isActive: true,
        });
      }

      const standardDepartments = [
        { name: "School-Wide Administration", key: "ADMIN" },
        { name: "Pre-Primary Academic Department", key: "PRE_PRI" },
        { name: "Primary Academic Department", key: "PRI" },
        { name: "Middle School Academic Department", key: "MID" },
        { name: "High School Academic Department", key: "HIGH" },
        { name: "Finance & Accounts", key: "FIN" },
        { name: "Human Resources", key: "HR" },
        { name: "Library & Information Hub", key: "LIB" },
        { name: "Transport & Fleet Logistics", key: "TRN" },
        { name: "IT & Educational Technology", key: "IT" },
        { name: "Sports & Physical Education", key: "SPORTS" },
        { name: "Facilities & Campus Operations", key: "OPS" },
      ];

      const createdDepts = await tx
        .insert(departments)
        .values(
          standardDepartments.map((d) => ({
            schoolId: newSchool.id,
            name: d.name,
            isActive: true,
          })),
        )
        .returning();

      const deptMap: Record<string, string> = {};
      for (let i = 0; i < standardDepartments.length; i++) {
        const item = standardDepartments[i]!;
        const created = createdDepts[i];
        if (created) {
          deptMap[item.key] = created.id;
        }
      }

      const standardDesignations = [
        { name: "Principal", deptKey: "ADMIN", isTeaching: false, mappedRole: "PRINCIPAL" },
        { name: "Vice Principal", deptKey: "ADMIN", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Academic Coordinator", deptKey: "ADMIN", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Head of Department (HoD)", deptKey: "ADMIN", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Pre-Primary Teacher (PRT)", deptKey: "PRE_PRI", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Primary Teacher (PRT)", deptKey: "PRI", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Trained Graduate Teacher (TGT) - Science", deptKey: "MID", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Trained Graduate Teacher (TGT) - Mathematics", deptKey: "MID", isTeaching: true, mappedRole: "TEACHER" },
        { name: "High School Teacher (TGT) - Physics", deptKey: "HIGH", isTeaching: true, mappedRole: "TEACHER" },
        { name: "Chief Accountant / Bursar", deptKey: "FIN", isTeaching: false, mappedRole: "ACCOUNTANT" },
        { name: "HR Manager / Executive", deptKey: "HR", isTeaching: false, mappedRole: "HR_MANAGER" },
        { name: "Head Librarian", deptKey: "LIB", isTeaching: false, mappedRole: "LIBRARIAN" },
        { name: "Transport Operations Manager", deptKey: "TRN", isTeaching: false, mappedRole: "TRANSPORT_MANAGER" },
        { name: "System Administrator / IT Support", deptKey: "IT", isTeaching: false, mappedRole: "SCHOOL_ADMIN" },
      ];

      let adminDesigId: string | undefined;
      for (const des of standardDesignations) {
        const deptId = deptMap[des.deptKey] || createdDepts[0]?.id;
        if (deptId) {
          const [insertedDesig] = await tx
            .insert(designations)
            .values({
              schoolId: newSchool.id,
              departmentId: deptId,
              name: des.name,
              mappedRole: des.mappedRole,
              isTeaching: des.isTeaching,
              isActive: true,
            })
            .onConflictDoNothing()
            .returning({ id: designations.id });
          if (des.mappedRole === "SCHOOL_ADMIN" && insertedDesig) {
            adminDesigId = insertedDesig.id;
          }
        }
      }

      const defaultTaxState = (state && normalizeProfessionalTaxState(state)) || "DL";
      const defaultTemplates = [
        { name: "Standard Teaching Faculty", basicPercent: "50.00", daPercent: "10.00", hraPercent: "20.00", pfEmployeePercent: "12.00", pfEmployerPercent: "12.00", esiApplicable: false, professionalTaxState: defaultTaxState },
        { name: "Admin Cadre", basicPercent: "45.00", daPercent: "10.00", hraPercent: "25.00", pfEmployeePercent: "12.00", pfEmployerPercent: "12.00", esiApplicable: false, professionalTaxState: defaultTaxState },
        { name: "Support Staff", basicPercent: "60.00", daPercent: "15.00", hraPercent: "15.00", pfEmployeePercent: "12.00", pfEmployerPercent: "12.00", esiApplicable: true, professionalTaxState: defaultTaxState },
        { name: "Fixed Contract Staff", basicPercent: "100.00", daPercent: "0.00", hraPercent: "0.00", pfEmployeePercent: "0.00", pfEmployerPercent: "0.00", esiApplicable: false, professionalTaxState: defaultTaxState },
      ];

      for (const tpl of defaultTemplates) {
        await tx
          .insert(salaryTemplates)
          .values({
            schoolId: newSchool.id,
            name: tpl.name,
            basicPercent: tpl.basicPercent,
            daPercent: tpl.daPercent,
            hraPercent: tpl.hraPercent,
            pfEmployeePercent: tpl.pfEmployeePercent,
            pfEmployerPercent: tpl.pfEmployerPercent,
            esiApplicable: tpl.esiApplicable,
            professionalTaxState: tpl.professionalTaxState,
            isActive: true,
          })
          .onConflictDoNothing();
      }

      const systemRoles = [
        { name: "SCHOOL_ADMIN", displayName: "School Administrator", isSystemRole: true },
        { name: "PRINCIPAL", displayName: "Principal", isSystemRole: true },
        { name: "HR_MANAGER", displayName: "HR & Payroll Manager", isSystemRole: true },
        { name: "TEACHER", displayName: "Educator / Teacher", isSystemRole: true },
        { name: "ACCOUNTANT", displayName: "Accountant", isSystemRole: true },
        { name: "LIBRARIAN", displayName: "Librarian", isSystemRole: true },
        { name: "TRANSPORT_MANAGER", displayName: "Transport Operations Manager", isSystemRole: true },
        { name: "PARENT", displayName: "Parent / Guardian", isSystemRole: true },
        { name: "STUDENT", displayName: "Student", isSystemRole: true },
        { name: "DRIVER", displayName: "Bus Driver", isSystemRole: true },
      ];

      const createdRoles = await tx
        .insert(roles)
        .values(
          systemRoles.map((r) => ({
            schoolId: newSchool.id,
            name: r.name as any,
            displayName: r.displayName,
            isSystemRole: r.isSystemRole,
          })),
        )
        .returning();

      const schoolAdminRole = createdRoles.find((r) => r.name === "SCHOOL_ADMIN");

      const passwordHash = await bcrypt.hash(adminPassword, 12);
      const [adminUser] = await tx
        .insert(users)
        .values({
          schoolId: newSchool.id,
          email: adminEmail.toLowerCase().trim(),
          passwordHash,
          isActive: true,
          isEmailVerified: true,
        })
        .returning();

      if (adminUser) {
        const nameParts = adminName.trim().split(/\s+/);
        const adminFirstName = nameParts[0] || "School";
        const adminLastName = nameParts.slice(1).join(" ") || "Admin";

        await tx.insert(persons).values({
          schoolId: newSchool.id,
          userId: adminUser.id,
          primaryType: "STAFF",
          firstNameEncrypted: encryptData(adminFirstName),
          lastNameEncrypted: encryptData(adminLastName),
          firstNameSearchHash: computeSearchHash(adminFirstName),
          lastNameSearchHash: computeSearchHash(adminLastName),
          gender: "OTHER",
          primaryEmailEncrypted: encryptData(adminEmail.toLowerCase().trim()),
          primaryMobileEncrypted: phone ? encryptData(phone) : null,
          isActive: true,
        });

        if (schoolAdminRole) {
          await tx.insert(userRoles).values({
            userId: adminUser.id,
            roleId: schoolAdminRole.id,
            schoolId: newSchool.id,
          });
        }

        const adminDeptId = deptMap["ADMIN"] || deptMap["IT"] || createdDepts[0]?.id;
        if (adminDeptId && adminDesigId) {
          const adminEmpCode = await generateEmployeeCode(
            newSchool.id,
            "SCHOOL_ADMIN",
            {},
            tx,
          );
          await tx.insert(staff).values({
            schoolId: newSchool.id,
            userId: adminUser.id,
            employeeCode: adminEmpCode,
            departmentId: adminDeptId,
            designationId: adminDesigId,
            contractType: "PERMANENT",
            joiningDate: new Date(),
            firstNameEncrypted: encryptData(adminFirstName),
            lastNameEncrypted: encryptData(adminLastName),
            dateOfBirthEncrypted: encryptData("1985-01-01"),
            genderEncrypted: encryptData("OTHER"),
            mobileEncrypted: encryptData(phone || "0000000000"),
            emailEncrypted: encryptData(adminEmail.toLowerCase().trim()),
            isActive: true,
            legalHold: false,
          });
        }

        await recordJourneyCompletion(
          {
            schoolId: newSchool.id,
            userId: adminUser.id,
            role: "SUPER_ADMIN",
            journeyId: "J10_school_onboarding",
            durationMs: 0,
            completed: false,
          },
          tx,
        );
      }

      const examMsg =
        loadExamDefaults !== false
          ? `, and ${examSeedResult.insertedExamTypes} exam types (${examSeedResult.insertedGradeRules} grade rules)`
          : "";

      return {
        success: true,
        message: `School '${schoolName}' onboarded successfully! ${sortedClasses.length} classes, ${defaultSubjects.length} subjects, ${defaultFeeHeads.length} fee heads, ${standardDepartments.length} departments, 4 salary templates${examMsg} provisioned under tenant ${udiseCode}.`,
        schoolId: newSchool.id,
        adminEmail,
        examSeedResult,
      };
    });
  } catch (err: any) {
    console.error("Failed to onboard school tenant:", err);
    return { success: false, message: err?.message || "Onboarding failed." };
  }
}

// ─── Self Profile & Staff Onboarding Documents ───────────────────────────────

export interface DecryptedSelfProfile {
  id: string;
  personId: string;
  role: string;
  email: string;
  schoolId: string | null;
  firstName: string;
  middleName?: string | null | undefined;
  lastName: string;
  mobile: string;
  gender: string;
  dateOfBirth?: string | null | undefined;
  aadhaarLast4?: string | null | undefined;
  photoS3Key?: string | null | undefined;
  avatarUrl?: string | null | undefined;
  address?: string | null | undefined;
  emergencyContact?: string | null | undefined;
  bloodGroup?: string | null | undefined;
  preferredLanguage: string;
  prefersDarkMode: boolean;
  mustChangePassword: boolean;
  isEmailVerified: boolean;
  isMobileVerified: boolean;
}

export interface ReadOnlyProfileDetails {
  designationName?: string | undefined;
  departmentName?: string | undefined;
  employeeCode?: string | undefined;
  joiningDate?: string | undefined;
  contractType?: string | undefined;
  admissionNumber?: string | undefined;
  className?: string | undefined;
  sectionName?: string | undefined;
  rollNumber?: string | undefined;
  licenceNumber?: string | undefined;
  assignedVehicle?: string | undefined;
  classTeacherName?: string | undefined;
  classTeacherDesignation?: string | undefined;
}

export interface SelfProfileResult {
  success: boolean;
  profile?: DecryptedSelfProfile | undefined;
  completeness?: CompletenessResult | undefined;
  readOnlyDetails?: ReadOnlyProfileDetails | undefined;
  error?: string | undefined;
}

export async function getSelfProfileForActor(): Promise<SelfProfileResult> {
  try {
    const ctx = await requireAuth();
    const session = await getCachedSession();
    const userId = ctx.userId;
    const schoolId = ctx.schoolId;

    const runScoped = <T>(cb: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
      schoolId ? withTenant(schoolId, cb) : withPlatformContext(cb);

    let user = await runScoped((tx) =>
      tx.query.users.findFirst({ where: eq(users.id, userId) }),
    );

    if (!user && ctx.role === "SUPER_ADMIN") {
      const superAdminUser = await withPlatformContext((tx) =>
        tx.query.superAdminUsers.findFirst({
          where: eq(superAdminUsers.id, userId),
        }),
      );
      if (superAdminUser) {
        user = {
          id: superAdminUser.id,
          email: superAdminUser.email,
          schoolId: null,
          isActive: superAdminUser.isActive,
          isEmailVerified: true,
          isMobileVerified: true,
          mustChangePassword: false,
          prefersDarkMode: false,
          languagePreference: "en",
          mobileEncrypted: null,
          createdAt: superAdminUser.createdAt,
          updatedAt: superAdminUser.updatedAt,
          deletedAt: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: superAdminUser.lastLoginAt,
          passwordChangedAt: null,
          passwordHash: superAdminUser.passwordHash,
          totpEnabled: superAdminUser.totpEnabled,
          totpSecret: superAdminUser.totpSecret,
        } as any;
      }
    }

    if (!user) {
      return { success: false, error: "User account not found" };
    }

    let person = await runScoped((tx) =>
      tx.query.persons.findFirst({
        where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
      }),
    );

    if (!person) {
      const defaultType =
        ctx.role === "STUDENT"
          ? "STUDENT"
          : ctx.role === "PARENT"
            ? "PARENT"
            : ctx.role === "DRIVER"
              ? "DRIVER"
              : "STAFF";

      const nameParts = (session?.user?.name || "User").split(" ");
      const firstName = nameParts[0] || "User";
      const lastName = nameParts.slice(1).join(" ") || "Member";

      const personValues = {
        schoolId: schoolId || null,
        userId: user.id,
        primaryType: defaultType as any,
        firstNameEncrypted: encryptData(firstName),
        lastNameEncrypted: encryptData(lastName),
        firstNameSearchHash: computeSearchHash(firstName),
        lastNameSearchHash: computeSearchHash(lastName),
        gender: "OTHER" as const,
        primaryEmailEncrypted: encryptData(user.email),
        primaryMobileEncrypted: user.mobileEncrypted,
      };

      const createdRows = await runScoped((tx) =>
        tx.insert(persons).values(personValues).returning(),
      );
      person = createdRows[0];
    }

    const decryptedFirstName = person ? decryptData(person.firstNameEncrypted) || "" : "";
    const decryptedMiddleName = person?.middleNameEncrypted
      ? decryptData(person.middleNameEncrypted)
      : null;
    const decryptedLastName = person ? decryptData(person.lastNameEncrypted) || "" : "";
    const decryptedMobile =
      (person?.primaryMobileEncrypted && decryptData(person.primaryMobileEncrypted)) ||
      (user.mobileEncrypted && decryptData(user.mobileEncrypted)) ||
      "";

    let decryptedAddress: string | null = null;
    let decryptedEmergencyContact: string | null = null;
    let bloodGroup: string | null = null;
    const readOnlyDetails: ReadOnlyProfileDetails = {};

    const isStaffRole = [
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "HR_MANAGER",
      "TEACHER",
      "ACCOUNTANT",
      "LIBRARIAN",
      "TRANSPORT_MANAGER",
    ].includes(ctx.role);

    let staffRecord: any = null;
    let studentRecord: any = null;
    let driverRecord: any = null;

    if (isStaffRole && schoolId) {
      staffRecord = await withTenant(schoolId, (tx) =>
        tx.query.staff.findFirst({
          where: and(eq(staff.userId, userId), isNull(staff.deletedAt)),
          with: { department: true, designation: true },
        }),
      );

      if (staffRecord) {
        decryptedAddress = staffRecord.addressEncrypted
          ? decryptData(staffRecord.addressEncrypted)
          : null;
        decryptedEmergencyContact = staffRecord.emergencyContactEncrypted
          ? decryptData(staffRecord.emergencyContactEncrypted)
          : null;

        readOnlyDetails.departmentName = staffRecord.department?.name || undefined;
        readOnlyDetails.designationName =
          staffRecord.designation?.title || staffRecord.designation?.name || undefined;
        readOnlyDetails.employeeCode = staffRecord.employeeCode || undefined;
        readOnlyDetails.joiningDate = staffRecord.joiningDate
          ? new Date(staffRecord.joiningDate).toISOString().split("T")[0]
          : undefined;
        readOnlyDetails.contractType = staffRecord.contractType || undefined;
      }
    } else if (ctx.role === "STUDENT" && schoolId) {
      studentRecord = await withTenant(schoolId, async (tx) => {
        const rec = await tx.query.students.findFirst({
          where: and(eq(students.userId, userId), isNull(students.deletedAt)),
        });
        if (!rec) return null;

        bloodGroup = rec.bloodGroup || null;
        readOnlyDetails.admissionNumber = rec.admissionNumber || undefined;
        readOnlyDetails.rollNumber = rec.rollNumber || undefined;

        if (rec.currentClassId) {
          const cls = await tx.query.classes.findFirst({
            where: and(eq(classes.id, rec.currentClassId), eq(classes.schoolId, schoolId)),
          });
          if (cls) readOnlyDetails.className = cls.displayName || undefined;
        }

        if (rec.currentSectionId) {
          const sec = await tx.query.sections.findFirst({
            where: and(eq(sections.id, rec.currentSectionId), eq(sections.schoolId, schoolId)),
          });
          if (sec) readOnlyDetails.sectionName = sec.name || undefined;

          const cta = await tx.query.classTeacherAssignments.findFirst({
            where: and(
              eq(classTeacherAssignments.sectionId, rec.currentSectionId),
              eq(classTeacherAssignments.isActive, true),
              eq(classTeacherAssignments.schoolId, schoolId),
            ),
          });

          const teacherUserId = cta?.teacherId || sec?.classTeacherId;
          if (teacherUserId) {
            const teacherStaff = await tx.query.staff.findFirst({
              where: and(eq(staff.userId, teacherUserId), eq(staff.schoolId, schoolId)),
              with: { designation: true },
            });
            if (teacherStaff) {
              const fn = decryptData(teacherStaff.firstNameEncrypted) || "";
              const ln = decryptData(teacherStaff.lastNameEncrypted) || "";
              const fullName = `${fn} ${ln}`.trim();
              if (fullName) {
                readOnlyDetails.classTeacherName = fullName;
                readOnlyDetails.classTeacherDesignation =
                  teacherStaff.designation?.name || "Class Teacher";
              }
            }
          }
        }
        return rec;
      });
    } else if (ctx.role === "DRIVER" && schoolId) {
      driverRecord = await withTenant(schoolId, (tx) =>
        tx.query.drivers.findFirst({
          where: and(eq(drivers.userId, userId), isNull(drivers.deletedAt)),
          with: { vehicle: true },
        }),
      );

      if (driverRecord) {
        const decryptedLicence = driverRecord.licenceEncrypted
          ? decryptData(driverRecord.licenceEncrypted) || undefined
          : undefined;
        readOnlyDetails.licenceNumber = decryptedLicence;
        readOnlyDetails.assignedVehicle = driverRecord.vehicle
          ? `${driverRecord.vehicle.busNumber} (${driverRecord.vehicle.registrationNumber})`
          : "Not assigned";
      }
    }

    const photoKey =
      person?.photoS3Key || staffRecord?.photoS3Key || studentRecord?.photoS3Key || null;
    let avatarUrl: string | null = null;
    if (photoKey) {
      try {
        avatarUrl = await getPresignedDownloadUrl(photoKey, 900);
      } catch (err) {
        console.warn("Could not generate presigned avatar download URL", err);
      }
    }

    const completeness = calculateUserProfileCompleteness({
      role: ctx.role,
      hasName: Boolean(decryptedFirstName && decryptedLastName),
      hasMobile: Boolean(decryptedMobile),
      hasEmail: Boolean(user.email),
      hasPhoto: Boolean(photoKey),
      hasGender: Boolean(person?.gender),
      hasDob: Boolean(person?.dateOfBirth),
      hasDepartmentOrDesignation: Boolean(
        staffRecord?.departmentId || staffRecord?.designationId,
      ),
      hasAcademicDetails: Boolean(studentRecord?.admissionNumber),
      hasIdentityNumber: Boolean(person?.aadhaarLast4 || staffRecord?.aadhaarLast4),
      hasBloodGroupOrCategory: Boolean(bloodGroup),
      hasLicence: Boolean(driverRecord?.licenceEncrypted),
    });

    let safeDob: string | null = null;
    if (person?.dateOfBirth) {
      try {
        const d = new Date(person.dateOfBirth);
        if (!isNaN(d.getTime())) safeDob = d.toISOString().split("T")[0] ?? null;
      } catch {}
    }

    return {
      success: true,
      profile: {
        id: user.id,
        personId: person ? person.id : "",
        role: ctx.role,
        email: user.email,
        schoolId: user.schoolId || null,
        firstName: decryptedFirstName,
        middleName: decryptedMiddleName,
        lastName: decryptedLastName,
        mobile: decryptedMobile,
        gender: person?.gender || "OTHER",
        dateOfBirth: safeDob,
        aadhaarLast4: person?.aadhaarLast4 || null,
        photoS3Key: photoKey,
        avatarUrl,
        address: decryptedAddress,
        emergencyContact: decryptedEmergencyContact,
        bloodGroup,
        preferredLanguage: user.languagePreference || "en",
        prefersDarkMode: user.prefersDarkMode || false,
        mustChangePassword: user.mustChangePassword || false,
        isEmailVerified: user.isEmailVerified,
        isMobileVerified: user.isMobileVerified,
      },
      completeness,
      readOnlyDetails,
    };
  } catch (err: any) {
    console.error("[PROFILE SERVICE] getSelfProfileForActor error:", err);
    return { success: false, error: err?.message || "Failed to retrieve profile" };
  }
}

export async function updateSelfProfileForActor(
  data: SelfProfileUpdateInput,
): Promise<{ success: boolean; error?: string }> {
  const ctx = await requireAuth();
  const userId = ctx.userId;

  const rawInput = data as Record<string, any>;
  const prohibitedKeys = [
    "id",
    "role",
    "schoolId",
    "salary",
    "panEncrypted",
    "bankAccountEncrypted",
    "passwordHash",
    "mustChangePassword",
    "isActive",
  ];
  for (const key of prohibitedKeys) {
    if (rawInput[key] !== undefined) {
      return { success: false, error: `Forbidden field update: ${key}` };
    }
  }

  const validated = selfProfileUpdateSchema.parse(data);

  if (
    (validated.emergencyContact || validated.address || validated.bloodGroup) &&
    !validated.hasGivenDpdpConsent
  ) {
    return {
      success: false,
      error:
        "Explicit DPDP consent is required to process emergency contact, address, or blood group data.",
    };
  }

  const runScoped = <T>(cb: (tx: any) => Promise<T>) =>
    ctx.schoolId ? withTenant(ctx.schoolId, cb) : withAuthContext(cb);

  await runScoped(async (tx) => {
    const person = await tx.query.persons.findFirst({
      where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
    });

    const userUpdates: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (validated.themePreference) {
      userUpdates.prefersDarkMode = validated.themePreference === "dark";
    }
    if (validated.preferredLanguage) {
      userUpdates.languagePreference = validated.preferredLanguage;
    }
    if (validated.mobile) {
      userUpdates.mobileEncrypted = encryptData(validated.mobile);
    }

    await tx.update(users).set(userUpdates).where(eq(users.id, userId));

    if (person) {
      const personUpdates: Partial<typeof persons.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (validated.firstName) {
        personUpdates.firstNameEncrypted = encryptData(validated.firstName);
        personUpdates.firstNameSearchHash = computeSearchHash(validated.firstName);
      }
      if (validated.middleName !== undefined) {
        personUpdates.middleNameEncrypted = validated.middleName
          ? encryptData(validated.middleName)
          : null;
      }
      if (validated.lastName) {
        personUpdates.lastNameEncrypted = encryptData(validated.lastName);
        personUpdates.lastNameSearchHash = computeSearchHash(validated.lastName);
      }
      if (validated.mobile) {
        personUpdates.primaryMobileEncrypted = encryptData(validated.mobile);
      }
      if (validated.email) {
        personUpdates.primaryEmailEncrypted = encryptData(validated.email);
      }
      await tx.update(persons).set(personUpdates).where(eq(persons.id, person.id));
    }

    const staffRow = await tx.query.staff.findFirst({
      where: and(eq(staff.userId, userId), isNull(staff.deletedAt)),
    });
    if (staffRow) {
      const staffUpdates: Partial<typeof staff.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (validated.address !== undefined) {
        staffUpdates.addressEncrypted = validated.address
          ? encryptData(validated.address)
          : null;
      }
      if (validated.emergencyContact !== undefined) {
        staffUpdates.emergencyContactEncrypted = validated.emergencyContact
          ? encryptData(validated.emergencyContact)
          : null;
      }
      if (validated.mobile) {
        staffUpdates.mobileEncrypted = encryptData(validated.mobile);
      }
      if (validated.email) {
        staffUpdates.emailEncrypted = encryptData(validated.email);
      }
      await tx.update(staff).set(staffUpdates).where(eq(staff.id, staffRow.id));
    }

    const studentRow = await tx.query.students.findFirst({
      where: and(eq(students.userId, userId), isNull(students.deletedAt)),
    });
    if (studentRow) {
      const studentUpdates: Partial<typeof students.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (validated.bloodGroup !== undefined) {
        studentUpdates.bloodGroup = validated.bloodGroup as any;
      }
      await tx.update(students).set(studentUpdates).where(eq(students.id, studentRow.id));
    }

    const reqCtx = getClientRequestContext();
    if (ctx.schoolId) {
      await tx.insert(auditLogs).values({
        userId,
        userEmail: "[audit-redacted]",
        userRole: ctx.role as any,
        schoolId: ctx.schoolId,
        action: "WRITE",
        tableName: "persons",
        recordId: person?.id || userId,
        purposeId: "self_service_profile_update",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: {
          updatedKeys: Object.keys(validated).filter(
            (k) => k !== "hasGivenDpdpConsent" && validated[k as keyof typeof validated] !== undefined,
          ),
          dpdpConsentGranted: validated.hasGivenDpdpConsent ?? false,
        },
      });
    }
  });

  return { success: true };
}

export async function uploadAvatarBufferForActor(input: {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
}): Promise<{ success: boolean; avatarUrl?: string; s3Key?: string; error?: string }> {
  const ctx = await requireAuth();
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!allowedTypes.includes(input.mimeType)) {
    return { success: false, error: "Only JPEG, PNG, or WebP images are permitted." };
  }
  if (input.sizeBytes > 2 * 1024 * 1024) {
    return { success: false, error: "Image file exceeds the 2MB size limit." };
  }

  const userId = ctx.userId;
  const schoolId = ctx.schoolId || "platform";
  const ext = input.fileName.split(".").pop()?.toLowerCase() || "jpg";

  const runScoped = <T>(cb: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
    ctx.schoolId ? withTenant(ctx.schoolId, cb) : withPlatformContext(cb);

  const person = await runScoped((tx) =>
    tx.query.persons.findFirst({
      where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
    }),
  );

  const personId = person?.id || userId;
  const s3Key = `${schoolId}/persons/${personId}/avatar-${Date.now()}.${ext}`;

  const uploadResult = await uploadBufferToS3(s3Key, input.buffer, input.mimeType);
  if (!uploadResult.success) {
    return { success: false, error: uploadResult.error || "Failed to upload avatar to S3" };
  }

  await runScoped(async (tx) => {
    if (person) {
      await tx
        .update(persons)
        .set({ photoS3Key: s3Key, updatedAt: new Date() })
        .where(eq(persons.id, person.id));
    }

    const staffRow = await tx.query.staff.findFirst({
      where: and(eq(staff.userId, userId), isNull(staff.deletedAt)),
    });
    if (staffRow) {
      await tx
        .update(staff)
        .set({ photoS3Key: s3Key, updatedAt: new Date() })
        .where(eq(staff.id, staffRow.id));
    }
  });

  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId: ctx.schoolId || null,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "WRITE",
    tableName: "persons",
    recordId: personId,
    purposeId: "avatar_upload",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { s3Key, mimeType: input.mimeType, sizeBytes: input.sizeBytes },
  });

  const signedUrl = await getPresignedDownloadUrl(s3Key, 900);
  return { success: true, avatarUrl: signedUrl, s3Key };
}

const MANDATORY_ONBOARDING_DOC_TYPES = [
  "PAN_CARD",
  "AADHAAR_ID",
  "QUALIFICATION_CERT",
  "BANK_PROOF",
] as const;

export interface OnboardingDocRow {
  id: string;
  documentType: string;
  fileName: string;
  fileS3Key: string;
  createdAt: string;
}

export interface OnboardingDocumentsStatus {
  hasStaffRecord: boolean;
  staffId: string | null;
  schoolId: string | null;
  documents: OnboardingDocRow[];
  uploadedTypes: string[];
  missingMandatoryTypes: string[];
  isOnboardingComplete: boolean;
}

export async function getMyOnboardingDocumentsStatusForActor(): Promise<OnboardingDocumentsStatus> {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;

  if (!schoolId) {
    return {
      hasStaffRecord: false,
      staffId: null,
      schoolId: null,
      documents: [],
      uploadedTypes: [],
      missingMandatoryTypes: [],
      isOnboardingComplete: true,
    };
  }

  return withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt),
      ),
      columns: { id: true },
    });

    if (!staffRow) {
      return {
        hasStaffRecord: false,
        staffId: null,
        schoolId,
        documents: [],
        uploadedTypes: [],
        missingMandatoryTypes: [],
        isOnboardingComplete: true,
      };
    }

    const docs = await tx
      .select({
        id: staffDocuments.id,
        documentType: staffDocuments.documentType,
        fileName: staffDocuments.fileName,
        fileS3Key: staffDocuments.fileS3Key,
        createdAt: staffDocuments.createdAt,
      })
      .from(staffDocuments)
      .where(and(eq(staffDocuments.schoolId, schoolId), eq(staffDocuments.staffId, staffRow.id)))
      .orderBy(desc(staffDocuments.createdAt));

    const uploadedTypes = Array.from(new Set(docs.map((d) => d.documentType)));
    const missingMandatoryTypes = MANDATORY_ONBOARDING_DOC_TYPES.filter(
      (t) => !uploadedTypes.includes(t),
    );

    return {
      hasStaffRecord: true,
      staffId: staffRow.id,
      schoolId,
      documents: docs.map((d) => ({
        id: d.id,
        documentType: d.documentType,
        fileName: d.fileName,
        fileS3Key: d.fileS3Key,
        createdAt: d.createdAt.toISOString(),
      })),
      uploadedTypes,
      missingMandatoryTypes,
      isOnboardingComplete: missingMandatoryTypes.length === 0,
    };
  });
}

export async function saveMyStaffDocumentForActor(input: {
  documentType: string;
  fileName: string;
  fileS3Key: string;
}) {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return { success: false, error: "No school context found." };
  }

  const docType = input.documentType?.trim();
  const fileName = input.fileName?.trim();
  const fileS3Key = input.fileS3Key?.trim();
  if (!docType || !fileName || !fileS3Key) {
    return { success: false, error: "Document type, filename, and storage key are required." };
  }

  if (
    fileS3Key.includes("..") ||
    fileS3Key.includes("\\") ||
    fileS3Key.startsWith("/") ||
    !fileS3Key.startsWith(`${schoolId}/`)
  ) {
    return { success: false, error: "Invalid document storage key for this school." };
  }

  const result = await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt),
      ),
      columns: { id: true },
    });

    if (!staffRow) {
      return { success: false as const, error: "Staff profile not found for your account." };
    }

    await tx
      .delete(staffDocuments)
      .where(
        and(
          eq(staffDocuments.schoolId, schoolId),
          eq(staffDocuments.staffId, staffRow.id),
          eq(staffDocuments.documentType, docType),
        ),
      );

    const [inserted] = await tx
      .insert(staffDocuments)
      .values({
        schoolId,
        staffId: staffRow.id,
        documentType: docType,
        fileName,
        fileS3Key,
        uploadedById: userId,
      })
      .returning({
        id: staffDocuments.id,
        documentType: staffDocuments.documentType,
        fileName: staffDocuments.fileName,
        fileS3Key: staffDocuments.fileS3Key,
        createdAt: staffDocuments.createdAt,
      });

    if (!inserted) {
      return { success: false as const, error: "Failed to save document." };
    }

    return { success: true as const, staffId: staffRow.id, document: inserted };
  });

  if (!result.success) {
    return result;
  }

  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "WRITE",
    tableName: "staff_documents",
    recordId: result.document.id,
    purposeId: "staff_self_onboarding_doc_upload",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { documentType: docType, fileName, staffId: result.staffId },
  });

  return {
    success: true,
    staffId: result.staffId,
    document: {
      id: result.document.id,
      documentType: result.document.documentType,
      fileName: result.document.fileName,
      fileS3Key: result.document.fileS3Key,
      createdAt: result.document.createdAt.toISOString(),
    },
  };
}

export async function deleteMyStaffDocumentForActor(docId: string) {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return { success: false, error: "No school context found." };
  }

  const result = await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt),
      ),
      columns: { id: true },
    });

    if (!staffRow) {
      return { success: false as const, error: "Staff profile not found." };
    }

    const deleted = await tx
      .delete(staffDocuments)
      .where(
        and(
          eq(staffDocuments.id, docId),
          eq(staffDocuments.schoolId, schoolId),
          eq(staffDocuments.staffId, staffRow.id),
        ),
      )
      .returning({ id: staffDocuments.id, documentType: staffDocuments.documentType });

    const deletedDoc = deleted[0];
    if (!deletedDoc) {
      return { success: false as const, error: "Document not found or access denied." };
    }

    return { success: true as const, staffId: staffRow.id, deleted: deletedDoc };
  });

  if (!result.success) {
    return result;
  }

  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "DELETE",
    tableName: "staff_documents",
    recordId: docId,
    purposeId: "staff_self_onboarding_doc_delete",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { documentType: result.deleted.documentType, staffId: result.staffId },
  });

  return { success: true, staffId: result.staffId };
}

export async function getMyStaffDocumentPreviewUrlForActor(docId: string) {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return { success: false as const, error: "No school context found." };
  }

  const doc = await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt),
      ),
      columns: { id: true },
    });

    if (!staffRow) return null;

    return tx.query.staffDocuments.findFirst({
      where: and(
        eq(staffDocuments.id, docId),
        eq(staffDocuments.schoolId, schoolId),
        eq(staffDocuments.staffId, staffRow.id),
      ),
      columns: { fileS3Key: true, fileName: true },
    });
  });

  if (!doc) {
    return { success: false as const, error: "Document not found or access denied." };
  }

  const url = await getPresignedDownloadUrl(doc.fileS3Key, 900);

  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "READ",
    tableName: "staff_documents",
    recordId: docId,
    purposeId: "staff_self_onboarding_doc_preview",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { fileName: doc.fileName },
  });

  return { success: true as const, url, fileName: doc.fileName };
}

// ─── Public School Pages & Result Lookup ──────────────────────────────────────

export async function getPublicSchoolMetaPublic(schoolSlug: string) {
  return await withPlatformContext(async (tx) => {
    const school = await tx.query.schools.findFirst({
      where: eq(schools.slug, schoolSlug),
      columns: { id: true, name: true, slug: true, udiseCode: true, address: true },
    });
    return school ?? null;
  });
}

export async function getPublicResultsPageDataPublic(slug: string) {
  const school = await getPublicSchoolMetaPublic(slug);
  if (!school) return null;

  return await withTenant(school.id, async (tx) => {
    const rawSetups = await tx.query.reportCardSetups.findMany({
      where: eq(reportCardSetups.schoolId, school.id),
      orderBy: [desc(reportCardSetups.createdAt)],
    });

    const defaultSetup = rawSetups.find((s) => s.isActive) || rawSetups[0] || null;
    let isToppersEnabled = false;
    let top3Toppers: Array<{
      rank: number;
      studentName: string;
      className: string;
      percentage: number;
      overallGrade: string;
    }> = [];

    if (defaultSetup) {
      const settings = await tx.query.resultSettings.findFirst({
        where: and(
          eq(resultSettings.schoolId, school.id),
          eq(resultSettings.setupId, defaultSetup.id),
        ),
      });

      isToppersEnabled = Boolean(settings?.publicToppersEnabled);

      if (isToppersEnabled) {
        const [snapshots, allStudents, allClasses] = await Promise.all([
          tx.query.resultSnapshots.findMany({
            where: and(
              eq(resultSnapshots.schoolId, school.id),
              eq(resultSnapshots.setupId, defaultSetup.id),
              eq(resultSnapshots.isCurrent, true),
            ),
          }),
          tx.query.students.findMany({ where: eq(students.schoolId, school.id) }),
          tx.query.classes.findMany({ where: eq(classes.schoolId, school.id) }),
        ]);

        const studentMap = new Map(allStudents.map((s) => [s.id, s]));
        const classMap = new Map(allClasses.map((c) => [c.id, c.displayName]));

        const passedCandidates = snapshots
          .filter((snap) => {
            const payload = snap.payload as any;
            return payload?.summary?.resultStatus === "PASSED";
          })
          .map((snap) => {
            const payload = snap.payload as any;
            const st = studentMap.get(snap.studentId);
            const first = st ? decryptData(st.firstNameEncrypted) || "" : "";
            const last = st ? decryptData(st.lastNameEncrypted) || "" : "";
            const fullName = `${first} ${last}`.trim() || "Student";
            const className =
              st?.currentClassId && classMap.has(st.currentClassId)
                ? classMap.get(st.currentClassId)!
                : "Standard";

            return {
              rank: payload?.summary?.rank || 999,
              studentName: fullName,
              className,
              percentage: payload?.summary?.percentage || 0,
              overallGrade: payload?.summary?.overallGrade || "—",
            };
          });

        passedCandidates.sort((a, b) => a.rank - b.rank);
        top3Toppers = passedCandidates.slice(0, 3);
      }
    }

    return {
      school: {
        id: school.id,
        name: school.name,
        code: school.udiseCode ?? "",
        address: school.address ?? null,
      },
      setups: rawSetups.map((s) => ({
        id: s.id,
        name: s.name,
        isActive: s.isActive,
      })),
      defaultSetupId: defaultSetup?.id || "",
      toppers: top3Toppers,
      isToppersEnabled,
    };
  });
}

export async function lookupPublicResultsPublic(
  slug: string,
  clientIp: string,
  body: {
    setupId?: string | undefined;
    admissionNumber?: string | undefined;
    rollNumber?: string | undefined;
    dob?: string | undefined;
  },
): Promise<{ status: number; payload: Record<string, unknown> }> {
  const school = await getPublicSchoolMetaPublic(slug);
  if (!school) {
    return { status: 404, payload: { error: "School not found" } };
  }

  return await withTenant(school.id, async (tx) => {
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000);
    const recentLookups = await tx.query.publicResultLookups.findMany({
      where: and(
        eq(publicResultLookups.ipAddress, clientIp),
        gte(publicResultLookups.attemptedAt, oneMinuteAgo),
      ),
    });

    if (recentLookups.length >= 10) {
      return {
        status: 429,
        payload: {
          error: "Too many lookup attempts. Please wait 60 seconds before trying again.",
        },
      };
    }

    const identifier = (body.admissionNumber || body.rollNumber || "").trim();
    const dobInput = (body.dob || "").trim();

    if (!identifier || !dobInput) {
      return {
        status: 400,
        payload: {
          error: "Admission number (or Roll number) and Date of Birth are mandatory.",
        },
      };
    }

    let setupRecord = null;
    if (body.setupId) {
      setupRecord = await tx.query.reportCardSetups.findFirst({
        where: and(
          eq(reportCardSetups.id, body.setupId),
          eq(reportCardSetups.schoolId, school.id),
        ),
      });
    } else {
      setupRecord = await tx.query.reportCardSetups.findFirst({
        where: and(
          eq(reportCardSetups.schoolId, school.id),
          eq(reportCardSetups.isActive, true),
        ),
        orderBy: [desc(reportCardSetups.createdAt)],
      });

      if (!setupRecord) {
        setupRecord = await tx.query.reportCardSetups.findFirst({
          where: eq(reportCardSetups.schoolId, school.id),
          orderBy: [desc(reportCardSetups.createdAt)],
        });
      }
    }

    if (!setupRecord) {
      return {
        status: 404,
        payload: { error: "No published examination setups available for lookup." },
      };
    }

    const settings = await tx.query.resultSettings.findFirst({
      where: and(
        eq(resultSettings.schoolId, school.id),
        eq(resultSettings.setupId, setupRecord.id),
      ),
    });

    if (!settings || !settings.publicLookupEnabled) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 403,
        payload: {
          error: "Public result lookup has not been enabled for this examination term.",
        },
      };
    }

    if (settings.withholdAll) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 403,
        payload: {
          error:
            "Examination results are currently undergoing administrative verification and are withheld.",
        },
      };
    }

    if (settings.releaseAt && new Date(settings.releaseAt) > new Date()) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 403,
        payload: {
          error: `Results for this term will be released on ${new Date(
            settings.releaseAt,
          ).toLocaleString("en-IN")}.`,
        },
      };
    }

    const allStudents = await tx.query.students.findMany({
      where: and(eq(students.schoolId, school.id), eq(students.isActive, true)),
    });

    const targetStudent = allStudents.find((st) => {
      const matchAdm =
        st.admissionNumber && st.admissionNumber.toLowerCase() === identifier.toLowerCase();
      const matchRoll =
        st.rollNumber && st.rollNumber.toLowerCase() === identifier.toLowerCase();
      return matchAdm || matchRoll;
    });

    if (!targetStudent) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 404,
        payload: {
          error: "No candidate found matching the provided identification details.",
        },
      };
    }

    const studentDob = new Date(targetStudent.dateOfBirth);
    const parsedInputDob = new Date(dobInput);

    const isMatch =
      (parsedInputDob.getUTCFullYear() === studentDob.getUTCFullYear() &&
        parsedInputDob.getUTCMonth() === studentDob.getUTCMonth() &&
        parsedInputDob.getUTCDate() === studentDob.getUTCDate()) ||
      (parsedInputDob.getFullYear() === studentDob.getFullYear() &&
        parsedInputDob.getMonth() === studentDob.getMonth() &&
        parsedInputDob.getDate() === studentDob.getDate());

    if (!isMatch) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 401,
        payload: {
          error: "Date of Birth does not match institutional records for this student.",
        },
      };
    }

    const hold = await tx.query.resultHolds.findFirst({
      where: and(
        eq(resultHolds.schoolId, school.id),
        eq(resultHolds.setupId, setupRecord.id),
        eq(resultHolds.studentId, targetStudent.id),
      ),
    });

    if (hold) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 403,
        payload: {
          error: `Result is withheld by school administration: ${hold.reason}. Please contact the school office.`,
        },
      };
    }

    if (settings.feeLockMode === "HARD") {
      const invoices = await tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, school.id),
          eq(feeInvoices.studentId, targetStudent.id),
          isNull(feeInvoices.deletedAt),
        ),
        columns: { balanceAmount: true },
      });
      let dueAmount = 0;
      for (const inv of invoices) {
        const bal = parseFloat(inv.balanceAmount || "0");
        if (bal > 0) dueAmount += bal;
      }
      const threshold = parseFloat(settings.feeLockThresholdAmount || "0");
      if (dueAmount > threshold) {
        await tx.insert(publicResultLookups).values({
          schoolId: school.id,
          setupId: setupRecord.id,
          ipAddress: clientIp,
          success: false,
        });
        return {
          status: 403,
          payload: {
            error:
              "Result access locked due to pending tuition accounts clearance. Please contact school administration.",
          },
        };
      }
    }

    const snapshot = await tx.query.resultSnapshots.findFirst({
      where: and(
        eq(resultSnapshots.schoolId, school.id),
        eq(resultSnapshots.setupId, setupRecord.id),
        eq(resultSnapshots.studentId, targetStudent.id),
        eq(resultSnapshots.isCurrent, true),
      ),
      orderBy: [desc(resultSnapshots.version)],
    });

    if (!snapshot) {
      await tx.insert(publicResultLookups).values({
        schoolId: school.id,
        setupId: setupRecord.id,
        ipAddress: clientIp,
        success: false,
      });
      return {
        status: 404,
        payload: {
          error: "Result snapshot has not yet been compiled or published for this candidate.",
        },
      };
    }

    let className = "Standard";
    if (targetStudent.currentClassId) {
      const cls = await tx.query.classes.findFirst({
        where: eq(classes.id, targetStudent.currentClassId),
      });
      if (cls) className = cls.displayName;
    }

    const firstName = decryptData(targetStudent.firstNameEncrypted) || "";
    const lastName = decryptData(targetStudent.lastNameEncrypted) || "";
    const fullName = `${firstName} ${lastName}`.trim() || "Student";

    await tx.insert(publicResultLookups).values({
      schoolId: school.id,
      setupId: setupRecord.id,
      ipAddress: clientIp,
      success: true,
    });

    return {
      status: 200,
      payload: {
        success: true,
        school: {
          id: school.id,
          name: school.name,
          code: school.udiseCode,
        },
        setup: {
          id: setupRecord.id,
          name: setupRecord.name,
        },
        candidate: {
          name: fullName,
          admissionNumber: targetStudent.admissionNumber,
          rollNumber: targetStudent.rollNumber,
          className,
        },
        snapshotId: snapshot.id,
        version: snapshot.version,
        frozenAt: snapshot.frozenAt.toISOString(),
        payload: snapshot.payload,
      },
    };
  });
}
