import { withTenant, type TenantTransaction } from "./tenant";
import { decryptData } from "./encryption";
import type { IdentityActor, IdentityAuditContext } from "./schoolIdentitySettings";
import {
  PEN_NUMBER_REGEX,
  type PenStatusValue,
} from "@schoolmitra/validators";
import {
  students,
  classes,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database";
import { and, eq, ne, isNull } from "drizzle-orm";

const ADMIN_OR_PRINCIPAL = new Set(["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"]);

export function isPenUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as Record<string, any>;
  const cause = (e.cause && typeof e.cause === "object" ? e.cause : {}) as Record<
    string,
    any
  >;
  const code = e.code || cause.code;
  if (code !== "23505") return false;
  const constraint = String(e.constraint || cause.constraint || "").toLowerCase();
  const detail = String(
    e.detail || cause.detail || e.message || cause.message || "",
  ).toLowerCase();
  return (
    constraint === "students_school_pen_unique" ||
    constraint.includes("pen_number") ||
    detail.includes("pen_number")
  );
}

export const PEN_EXISTS_MESSAGE =
  "PEN_EXISTS: This 11-digit PEN is already assigned to another student (active or archived) in this school.";

export function isClass2OrHigherGrade(gradeLevel: string | null | undefined): boolean {
  if (!gradeLevel) return false;
  const match = gradeLevel.trim().toUpperCase().match(/^CLASS_(\d+)$/);
  if (!match?.[1]) return false;
  return Number.parseInt(match[1], 10) >= 2;
}

export function isVocationalApplicableGrade(gradeLevel: string | null | undefined): boolean {
  if (!gradeLevel) return false;
  const match = gradeLevel.trim().toUpperCase().match(/^CLASS_(\d+)$/);
  if (!match?.[1]) return false;
  const n = Number.parseInt(match[1], 10);
  return n >= 9 && n <= 12;
}

export function resolveInitialPenStatus(
  penNumber: string | null | undefined,
  gradeLevel: string | null | undefined,
): PenStatusValue {
  if (penNumber && PEN_NUMBER_REGEX.test(penNumber.trim())) {
    return "VERIFIED";
  }
  return isClass2OrHigherGrade(gradeLevel) ? "PENDING_SDMS_IMPORT" : "MISSING";
}

export interface SdmsSectionReadiness {
  key: "GENERAL" | "ENROLMENT" | "FACILITY" | "VOCATIONAL";
  label: string;
  applicable: boolean;
  ready: boolean;
  missingFields: string[];
}

export interface SdmsReadinessScore {
  scorePercent: number;
  completedSections: number;
  totalApplicableSections: number;
  sections: SdmsSectionReadiness[];
}

export interface SdmsReadinessInput {
  firstName?: string | null;
  lastName?: string | null;
  dateOfBirth?: Date | string | null;
  gender?: string | null;
  aadhaarLast4?: string | null;
  hasAlternateGovtId?: boolean;
  penNumber?: string | null;
  penStatus?: PenStatusValue | null;
  stateStudentCode?: string | null;
  admissionNumber?: string | null;
  admissionDate?: Date | string | null;
  currentClassId?: string | null;
  rollNumber?: string | null;
  udiseEnrolledUnder?: string | null;
  optInTransport?: boolean | null;
  optInHostel?: boolean | null;
  rteApplicant?: boolean | null;
  sdmsProfileSyncAt?: Date | string | null;
  gradeLevel?: string | null;
}

export function scoreSdmsReadiness(row: SdmsReadinessInput): SdmsReadinessScore {
  const generalMissing: string[] = [];
  if (!(row.firstName || "").trim()) generalMissing.push("firstName");
  if (!row.dateOfBirth) generalMissing.push("dateOfBirth");
  if (!(row.gender || "").trim()) generalMissing.push("gender");
  const hasAadhaarLast4 = Boolean(row.aadhaarLast4 && /^\d{4}$/.test(row.aadhaarLast4));
  if (!hasAadhaarLast4 && !row.hasAlternateGovtId) {
    generalMissing.push("aadhaarLast4OrAltId");
  }
  const hasVerifiedPen = Boolean(
    row.penNumber && PEN_NUMBER_REGEX.test(row.penNumber.trim()) && row.penStatus === "VERIFIED",
  );
  if (!hasVerifiedPen && !(row.stateStudentCode || "").trim()) {
    generalMissing.push("penOrStateCode");
  }

  const enrolmentMissing: string[] = [];
  if (!(row.admissionNumber || "").trim()) enrolmentMissing.push("admissionNumber");
  if (!row.admissionDate) enrolmentMissing.push("admissionDate");
  if (!row.currentClassId) enrolmentMissing.push("currentClassId");
  if (!(row.rollNumber || "").trim()) enrolmentMissing.push("rollNumber");
  if (!(row.udiseEnrolledUnder || "").trim()) enrolmentMissing.push("udiseEnrolledUnder");

  const facilityMissing: string[] = [];
  if (typeof row.optInTransport !== "boolean") facilityMissing.push("optInTransport");
  if (typeof row.optInHostel !== "boolean") facilityMissing.push("optInHostel");
  if (typeof row.rteApplicant !== "boolean") facilityMissing.push("rteApplicant");

  const vocationalApplicable = isVocationalApplicableGrade(row.gradeLevel);
  const vocationalMissing: string[] = [];
  if (vocationalApplicable && !row.sdmsProfileSyncAt) {
    vocationalMissing.push("sdmsProfileSyncAt");
  }

  const sections: SdmsSectionReadiness[] = [
    {
      key: "GENERAL",
      label: "General Profile",
      applicable: true,
      ready: generalMissing.length === 0,
      missingFields: generalMissing,
    },
    {
      key: "ENROLMENT",
      label: "Enrolment Profile",
      applicable: true,
      ready: enrolmentMissing.length === 0,
      missingFields: enrolmentMissing,
    },
    {
      key: "FACILITY",
      label: "Facility Profile",
      applicable: true,
      ready: facilityMissing.length === 0,
      missingFields: facilityMissing,
    },
    {
      key: "VOCATIONAL",
      label: "Vocational Education Details",
      applicable: vocationalApplicable,
      ready: !vocationalApplicable || vocationalMissing.length === 0,
      missingFields: vocationalMissing,
    },
  ];

  const applicableSections = sections.filter((s) => s.applicable);
  const completedSections = applicableSections.filter((s) => s.ready).length;
  const totalApplicableSections = applicableSections.length;
  const scorePercent =
    totalApplicableSections > 0
      ? Math.round((completedSections / totalApplicableSections) * 100)
      : 100;

  return {
    scorePercent,
    completedSections,
    totalApplicableSections,
    sections,
  };
}

export async function checkTenantPenUnique(
  schoolId: string,
  penNumber: string,
  excludeStudentId: string | null,
  tx: TenantTransaction,
): Promise<{
  unique: boolean;
  conflictingStudentId?: string;
  conflictingArchived?: boolean;
}> {
  const cleanPen = penNumber.trim();
  const existing = await tx.query.students.findFirst({
    where: excludeStudentId
      ? and(
          eq(students.schoolId, schoolId),
          eq(students.penNumber, cleanPen),
          ne(students.id, excludeStudentId),
        )
      : and(
          eq(students.schoolId, schoolId),
          eq(students.penNumber, cleanPen),
        ),
    columns: {
      id: true,
      isActive: true,
      deletedAt: true,
    },
  });

  if (!existing) {
    return { unique: true };
  }

  return {
    unique: false,
    conflictingStudentId: existing.id,
    conflictingArchived: !existing.isActive || Boolean(existing.deletedAt),
  };
}

export type RecordPenResult =
  | {
      success: true;
      studentId: string;
      penNumber: string;
      penStatus: "VERIFIED" | "PENDING_SDMS_IMPORT";
      udiseTransferStatus?:
        | "NOT_APPLICABLE"
        | "WAITING_PREVIOUS_SCHOOL_DROPBOX"
        | "READY_FOR_IMPORT"
        | "IMPORTED_IN_UDISE";
    }
  | {
      success: false;
      errorCode:
        | "FORBIDDEN"
        | "INVALID_PEN"
        | "STUDENT_NOT_FOUND"
        | "VERIFIED_PEN_LOCKED"
        | "PEN_EXISTS";
      error: string;
      conflictingArchived?: boolean | undefined;
    };

export async function recordPen(
  schoolId: string,
  input: {
    studentId: string;
    penNumber: string;
    stateStudentCode?: string | undefined;
    udiseEnrolledUnder?: string | undefined;
    udiseTransferStatus?:
      | "NOT_APPLICABLE"
      | "WAITING_PREVIOUS_SCHOOL_DROPBOX"
      | "READY_FOR_IMPORT"
      | "IMPORTED_IN_UDISE"
      | undefined;
    notes?: string | undefined;
  },
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<RecordPenResult> {
  if (!ADMIN_OR_PRINCIPAL.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Role is not authorized to verify or update student PEN.",
    };
  }

  const cleanPen = input.penNumber.trim();
  if (!PEN_NUMBER_REGEX.test(cleanPen)) {
    return {
      success: false,
      errorCode: "INVALID_PEN",
      error: "UDISE+ PEN must be exactly 11 numeric digits.",
    };
  }

  try {
    return await withTenant(schoolId, async (tx) => {
      const stu = await tx.query.students.findFirst({
        where: and(
          eq(students.id, input.studentId),
          eq(students.schoolId, schoolId),
          isNull(students.deletedAt),
        ),
        columns: {
          id: true,
          penNumber: true,
          penStatus: true,
          apaarConsentStatus: true,
          apaarIdStatus: true,
          aadhaarNameMatch: true,
          aadhaarDobMatch: true,
          aadhaarGenderMatch: true,
        },
      });

      if (!stu) {
        return {
          success: false,
          errorCode: "STUDENT_NOT_FOUND",
          error: "Student not found in this school.",
        };
      }

      if (stu.penStatus === "VERIFIED" && stu.penNumber && stu.penNumber !== cleanPen) {
        return {
          success: false,
          errorCode: "VERIFIED_PEN_LOCKED",
          error:
            "This student already has a VERIFIED 11-digit PEN. Only the Principal may override a verified PEN.",
        };
      }

      const uniqueCheck = await checkTenantPenUnique(
        schoolId,
        cleanPen,
        stu.id,
        tx,
      );
      if (!uniqueCheck.unique) {
        await tx
          .update(students)
          .set({
            penStatus: "DUPLICATE_FLAGGED",
            updatedAt: new Date(),
          })
          .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

        return {
          success: false,
          errorCode: "PEN_EXISTS",
          error: PEN_EXISTS_MESSAGE,
          conflictingArchived: uniqueCheck.conflictingArchived,
        };
      }

      const now = new Date();
      const hasParity =
        stu.aadhaarNameMatch === true &&
        stu.aadhaarDobMatch === true &&
        stu.aadhaarGenderMatch === true;
      const shouldAdvanceToPendingUdise =
        stu.apaarConsentStatus === "GRANTED" &&
        (stu.apaarIdStatus === "CONSENT_PENDING" || stu.apaarIdStatus === "NOT_REQUESTED") &&
        hasParity;

      const nextPenStatus: "VERIFIED" | "PENDING_SDMS_IMPORT" =
        input.udiseTransferStatus === "WAITING_PREVIOUS_SCHOOL_DROPBOX" ||
        input.udiseTransferStatus === "READY_FOR_IMPORT"
          ? "PENDING_SDMS_IMPORT"
          : "VERIFIED";

      await tx
        .update(students)
        .set({
          penNumber: cleanPen,
          penStatus: nextPenStatus,
          ...(input.udiseTransferStatus !== undefined
            ? { udiseTransferStatus: input.udiseTransferStatus }
            : {}),
          ...(input.stateStudentCode !== undefined
            ? { stateStudentCode: input.stateStudentCode.trim() || null }
            : {}),
          ...(input.udiseEnrolledUnder !== undefined
            ? { udiseEnrolledUnder: input.udiseEnrolledUnder.trim() || null }
            : {}),
          ...(shouldAdvanceToPendingUdise && nextPenStatus === "VERIFIED"
            ? { apaarIdStatus: "PENDING_UDISE" }
            : {}),
          updatedAt: now,
        })
        .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

      await tx.insert(auditLogs).values({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "system@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "students",
        recordId: stu.id,
        purposeId: "apaar_identity",
        ipAddress: auditCtx?.ipAddress || "0.0.0.0",
        userAgent: auditCtx?.userAgent || "PenService",
        metadata: {
          action: "PEN_VERIFIED",
          hadPreviousPen: Boolean(stu.penNumber),
          notes: input.notes?.trim() || null,
        },
      });

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: stu.id,
        eventType: "StudentPenVerifiedEvent",
        payload: {
          studentId: stu.id,
          verifiedByUserId: actor.userId,
          penStatus: "VERIFIED",
        },
        status: "PENDING",
      });

      return {
        success: true,
        studentId: stu.id,
        penNumber: cleanPen,
        penStatus: nextPenStatus,
        ...(input.udiseTransferStatus !== undefined
          ? { udiseTransferStatus: input.udiseTransferStatus }
          : {}),
      };
    });
  } catch (err) {
    if (isPenUniqueViolation(err)) {
      return {
        success: false,
        errorCode: "PEN_EXISTS",
        error: PEN_EXISTS_MESSAGE,
      };
    }
    throw err;
  }
}

export async function overridePen(
  schoolId: string,
  input: { studentId: string; penNumber: string; reason: string },
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<
  | { success: true; studentId: string; penNumber: string; penStatus: "VERIFIED" }
  | {
      success: false;
      errorCode:
        | "FORBIDDEN"
        | "INVALID_PEN"
        | "REASON_REQUIRED"
        | "STUDENT_NOT_FOUND"
        | "PEN_EXISTS";
      error: string;
    }
> {
  if (actor.role !== "PRINCIPAL") {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Only the Principal may override a verified student PEN.",
    };
  }

  const cleanPen = input.penNumber.trim();
  if (!PEN_NUMBER_REGEX.test(cleanPen)) {
    return {
      success: false,
      errorCode: "INVALID_PEN",
      error: "UDISE+ PEN must be exactly 11 numeric digits.",
    };
  }

  const reason = (input.reason || "").trim();
  if (reason.length < 5) {
    return {
      success: false,
      errorCode: "REASON_REQUIRED",
      error: "Audit reason (at least 5 characters) is required to override a verified PEN.",
    };
  }

  try {
    return await withTenant(schoolId, async (tx) => {
      const stu = await tx.query.students.findFirst({
        where: and(
          eq(students.id, input.studentId),
          eq(students.schoolId, schoolId),
          isNull(students.deletedAt),
        ),
        columns: { id: true, penNumber: true, penStatus: true },
      });

      if (!stu) {
        return {
          success: false,
          errorCode: "STUDENT_NOT_FOUND",
          error: "Student not found in this school.",
        };
      }

      const uniqueCheck = await checkTenantPenUnique(
        schoolId,
        cleanPen,
        stu.id,
        tx,
      );
      if (!uniqueCheck.unique) {
        return {
          success: false,
          errorCode: "PEN_EXISTS",
          error: PEN_EXISTS_MESSAGE,
        };
      }

      const now = new Date();
      await tx
        .update(students)
        .set({
          penNumber: cleanPen,
          penStatus: "VERIFIED",
          apaarNotes: `[PEN OVERRIDE] ${reason}`,
          updatedAt: now,
        })
        .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

      await tx.insert(auditLogs).values({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "principal@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "students",
        recordId: stu.id,
        purposeId: "apaar_identity",
        ipAddress: auditCtx?.ipAddress || "0.0.0.0",
        userAgent: auditCtx?.userAgent || "PenService",
        metadata: {
          action: "PEN_PRINCIPAL_OVERRIDE",
          previousPenLast4: stu.penNumber ? stu.penNumber.slice(-4) : null,
          newPenLast4: cleanPen.slice(-4),
          reason,
        },
      });

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: stu.id,
        eventType: "StudentPenOverriddenEvent",
        payload: {
          studentId: stu.id,
          overriddenByUserId: actor.userId,
          reason,
        },
        status: "PENDING",
      });

      return {
        success: true,
        studentId: stu.id,
        penNumber: cleanPen,
        penStatus: "VERIFIED",
      };
    });
  } catch (err) {
    if (isPenUniqueViolation(err)) {
      return {
        success: false,
        errorCode: "PEN_EXISTS",
        error: PEN_EXISTS_MESSAGE,
      };
    }
    throw err;
  }
}

export async function getStudentSdmsReadiness(
  schoolId: string,
  studentId: string,
): Promise<SdmsReadinessScore | null> {
  return withTenant(schoolId, async (tx) => {
    const stu = await tx.query.students.findFirst({
      where: and(
        eq(students.id, studentId),
        eq(students.schoolId, schoolId),
        isNull(students.deletedAt),
      ),
      columns: {
        firstNameEncrypted: true,
        lastNameEncrypted: true,
        dateOfBirth: true,
        gender: true,
        aadhaarLast4: true,
        penNumber: true,
        penStatus: true,
        stateStudentCode: true,
        admissionNumber: true,
        admissionDate: true,
        currentClassId: true,
        rollNumber: true,
        udiseEnrolledUnder: true,
        optInTransport: true,
        optInHostel: true,
        rteApplicant: true,
        sdmsProfileSyncAt: true,
      },
    });
    if (!stu) return null;

    const cls = stu.currentClassId
      ? await tx.query.classes.findFirst({
          where: and(eq(classes.id, stu.currentClassId), eq(classes.schoolId, schoolId)),
          columns: { gradeLevel: true },
        })
      : null;

    const firstName = (decryptData(stu.firstNameEncrypted) || "").trim();
    const rawLast = (decryptData(stu.lastNameEncrypted) || "").trim();

    return scoreSdmsReadiness({
      firstName,
      lastName: rawLast === "." ? "" : rawLast,
      dateOfBirth: stu.dateOfBirth,
      gender: stu.gender,
      aadhaarLast4: stu.aadhaarLast4,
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
  });
}

export const PenService = {
  isPenUniqueViolation,
  PEN_EXISTS_MESSAGE,
  isClass2OrHigherGrade,
  isVocationalApplicableGrade,
  resolveInitialPenStatus,
  scoreSdmsReadiness,
  checkTenantPenUnique,
  recordPen,
  overridePen,
  getStudentSdmsReadiness,
};
