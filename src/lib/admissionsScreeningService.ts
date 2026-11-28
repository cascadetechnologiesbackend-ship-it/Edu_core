import { withTenant } from "./tenant";
import { computeSearchHash } from "./encryption";
import {
  normalizeIndianPhone,
  PEN_NUMBER_REGEX,
} from "@schoolmitra/validators";
import {
  classes,
  sections,
  students,
  academicYears,
  admissionApplications,
  auditLogs,
} from "@schoolmitra/database";
import { and, asc, eq, inArray, isNull, notInArray } from "drizzle-orm";

export interface IntakeSectionSeatSummary {
  sectionId: string;
  sectionName: string;
  capacity: number;
  seatsUsed: number;
  seatsRemaining: number;
  /** Reserved hook until WP13 RTE 25% quota reservation lands cleanly */
  rteSeatsRemaining: number | null;
}

export interface IntakeGradeClassOption {
  classId: string;
  className: string;
  sections: IntakeSectionSeatSummary[];
}

export interface IntakeGradeSeatSummaryResult {
  academicYearId: string | null;
  gradeLevel: string;
  classes: IntakeGradeClassOption[];
}

export async function getIntakeGradeSectionsWithSeatCounts(
  schoolId: string,
  gradeLevel: string,
  academicYearId?: string | undefined,
): Promise<IntakeGradeSeatSummaryResult> {
  return withTenant(schoolId, async (tx) => {
    let resolvedYearId = academicYearId || null;
    if (!resolvedYearId) {
      const activeYear = await tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, schoolId),
          eq(academicYears.isActive, true),
        ),
        columns: { id: true },
      });
      resolvedYearId = activeYear?.id ?? null;
    }

    if (!resolvedYearId) {
      return { academicYearId: null, gradeLevel, classes: [] };
    }

    const gradeClasses = await tx.query.classes.findMany({
      where: and(
        eq(classes.schoolId, schoolId),
        eq(classes.academicYearId, resolvedYearId),
        eq(classes.gradeLevel, gradeLevel as any),
        eq(classes.isActive, true),
        isNull(classes.deletedAt),
      ),
      orderBy: [asc(classes.sortOrder), asc(classes.displayName)],
      columns: { id: true, displayName: true },
    });

    if (gradeClasses.length === 0) {
      return { academicYearId: resolvedYearId, gradeLevel, classes: [] };
    }

    const classIds = gradeClasses.map((c) => c.id);
    const [activeSections, activeStudents] = await Promise.all([
      tx.query.sections.findMany({
        where: and(
          eq(sections.schoolId, schoolId),
          inArray(sections.classId, classIds),
          eq(sections.isActive, true),
          isNull(sections.deletedAt),
        ),
        orderBy: [asc(sections.name)],
        columns: {
          id: true,
          classId: true,
          name: true,
          capacity: true,
          rteReservedSeats: true,
        },
      }),
      tx.query.students.findMany({
        where: and(
          eq(students.schoolId, schoolId),
          eq(students.academicYearId, resolvedYearId),
          inArray(students.currentClassId, classIds),
          eq(students.isActive, true),
          isNull(students.deletedAt),
        ),
        columns: { id: true, currentSectionId: true, rteApplicant: true },
      }),
    ]);

    const countBySection = new Map<string, number>();
    const rteCountBySection = new Map<string, number>();
    for (const stu of activeStudents) {
      if (!stu.currentSectionId) continue;
      countBySection.set(
        stu.currentSectionId,
        (countBySection.get(stu.currentSectionId) ?? 0) + 1,
      );
      if (stu.rteApplicant) {
        rteCountBySection.set(
          stu.currentSectionId,
          (rteCountBySection.get(stu.currentSectionId) ?? 0) + 1,
        );
      }
    }

    const sectionsByClass = new Map<string, IntakeSectionSeatSummary[]>();
    for (const sec of activeSections) {
      const cap = sec.capacity ?? 40;
      const rteReserved = Math.min(cap, sec.rteReservedSeats ?? 0);
      const used = countBySection.get(sec.id) ?? 0;
      const rteUsed = rteCountBySection.get(sec.id) ?? 0;
      const generalUsed = Math.max(0, used - rteUsed);
      const generalCap = Math.max(0, cap - rteReserved);
      const list = sectionsByClass.get(sec.classId) || [];
      list.push({
        sectionId: sec.id,
        sectionName: sec.name,
        capacity: cap,
        seatsUsed: used,
        seatsRemaining: Math.max(0, generalCap - generalUsed),
        rteSeatsRemaining: rteReserved > 0 ? Math.max(0, rteReserved - rteUsed) : null,
      });
      sectionsByClass.set(sec.classId, list);
    }

    return {
      academicYearId: resolvedYearId,
      gradeLevel,
      classes: gradeClasses.map((c) => ({
        classId: c.id,
        className: c.displayName,
        sections: sectionsByClass.get(c.id) || [],
      })),
    };
  });
}

export interface DuplicatePenMatchSummary {
  studentId: string;
  admissionNumber: string;
  penStatus: string;
  isActive: boolean;
}

export interface DuplicateApplicationPenSummary {
  applicationId: string;
  applicationNumber: string;
  status: string;
}

export interface DuplicateNameDobMatchSummary {
  studentId: string;
  admissionNumber: string;
  isActive: boolean;
  classId: string | null;
}

export interface ApplicantPenDuplicateCheckResult {
  hasDuplicateRisk: boolean;
  penMatches: DuplicatePenMatchSummary[];
  applicationPenMatches: DuplicateApplicationPenSummary[];
  nameDobMatches: DuplicateNameDobMatchSummary[];
  apaarMatches: DuplicatePenMatchSummary[];
  guardianMobileAppMatches: DuplicateApplicationPenSummary[];
}

/**
 * Search-before-create duplicate check per SDMS school-office practice:
 * Matches active + archived/alumni students inside the tenant by 11-digit PEN,
 * 12-digit APAAR, normalized guardianMobileHash, and/or indexed name_search_hash + exact dateOfBirth.
 */
export async function checkApplicantPenDuplicate(
  schoolId: string,
  input: {
    penNumber?: string | undefined;
    knownApaarId?: string | undefined;
    guardianMobile?: string | undefined;
    applicantName: string;
    dateOfBirth: string;
  },
): Promise<ApplicantPenDuplicateCheckResult> {
  const cleanPen = input.penNumber?.trim() || "";
  const hasValidPen = Boolean(cleanPen && PEN_NUMBER_REGEX.test(cleanPen));
  const cleanApaar = input.knownApaarId?.trim() || "";
  const hasValidApaar = /^\d{12}$/.test(cleanApaar);
  const normPhone = input.guardianMobile
    ? normalizeIndianPhone(input.guardianMobile)
    : "";
  const guardianMobileHash =
    normPhone.length === 10 ? computeSearchHash(normPhone) : null;

  const trimmedName = (input.applicantName || "").trim();
  const parts = trimmedName ? trimmedName.split(/\s+/) : [];
  const firstName = parts[0] || "";
  const lastName = parts.length > 1 ? parts.slice(1).join(" ") : "";
  const firstHash = firstName ? computeSearchHash(firstName) : null;
  const lastHash = lastName ? computeSearchHash(lastName) : computeSearchHash("");
  const targetDobIso = /^\d{4}-\d{2}-\d{2}$/.test(input.dateOfBirth.trim())
    ? input.dateOfBirth.trim()
    : "";

  return withTenant(schoolId, async (tx) => {
    const [penRows, appPenRows, nameHashCandidates, apaarRows, mobileAppRows] =
      await Promise.all([
        hasValidPen
          ? tx.query.students.findMany({
              where: and(
                eq(students.schoolId, schoolId),
                eq(students.penNumber, cleanPen),
              ),
              columns: {
                id: true,
                admissionNumber: true,
                penStatus: true,
                isActive: true,
              },
            })
          : Promise.resolve([]),
        hasValidPen
          ? tx.query.admissionApplications.findMany({
              where: and(
                eq(admissionApplications.schoolId, schoolId),
                eq(admissionApplications.knownPenNumber, cleanPen),
                notInArray(admissionApplications.status, [
                  "REJECTED",
                  "WITHDRAWN",
                ]),
              ),
              columns: {
                id: true,
                applicationNumber: true,
                status: true,
              },
            })
          : Promise.resolve([]),
        firstHash
          ? tx.query.students.findMany({
              where: and(
                eq(students.schoolId, schoolId),
                eq(students.firstNameSearchHash, firstHash),
                ...(lastHash ? [eq(students.lastNameSearchHash, lastHash)] : []),
              ),
              columns: {
                id: true,
                admissionNumber: true,
                dateOfBirth: true,
                isActive: true,
                currentClassId: true,
              },
            })
          : Promise.resolve([]),
        hasValidApaar
          ? tx.query.students.findMany({
              where: and(
                eq(students.schoolId, schoolId),
                eq(students.apaarId, cleanApaar),
              ),
              columns: {
                id: true,
                admissionNumber: true,
                penStatus: true,
                isActive: true,
              },
            })
          : Promise.resolve([]),
        guardianMobileHash
          ? tx.query.admissionApplications.findMany({
              where: and(
                eq(admissionApplications.schoolId, schoolId),
                eq(admissionApplications.guardianMobileHash, guardianMobileHash),
                notInArray(admissionApplications.status, [
                  "REJECTED",
                  "WITHDRAWN",
                ]),
              ),
              columns: {
                id: true,
                applicationNumber: true,
                status: true,
              },
            })
          : Promise.resolve([]),
      ]);

    const penMatches: DuplicatePenMatchSummary[] = penRows.map((s) => ({
      studentId: s.id,
      admissionNumber: s.admissionNumber,
      penStatus: s.penStatus,
      isActive: s.isActive,
    }));

    const applicationPenMatches: DuplicateApplicationPenSummary[] =
      appPenRows.map((a) => ({
        applicationId: a.id,
        applicationNumber: a.applicationNumber,
        status: a.status,
      }));

    const nameDobMatches: DuplicateNameDobMatchSummary[] = targetDobIso
      ? nameHashCandidates
          .filter((s) => {
            if (!s.dateOfBirth) return false;
            return (
              new Date(s.dateOfBirth).toISOString().slice(0, 10) === targetDobIso
            );
          })
          .map((s) => ({
            studentId: s.id,
            admissionNumber: s.admissionNumber,
            isActive: s.isActive,
            classId: s.currentClassId,
          }))
      : [];

    const apaarMatches: DuplicatePenMatchSummary[] = apaarRows.map((s) => ({
      studentId: s.id,
      admissionNumber: s.admissionNumber,
      penStatus: s.penStatus,
      isActive: s.isActive,
    }));

    const guardianMobileAppMatches: DuplicateApplicationPenSummary[] =
      mobileAppRows.map((a) => ({
        applicationId: a.id,
        applicationNumber: a.applicationNumber,
        status: a.status,
      }));

    const hasDuplicateRisk =
      penMatches.length > 0 ||
      applicationPenMatches.length > 0 ||
      nameDobMatches.length > 0 ||
      apaarMatches.length > 0 ||
      guardianMobileAppMatches.length > 0;

    return {
      hasDuplicateRisk,
      penMatches,
      applicationPenMatches,
      nameDobMatches,
      apaarMatches,
      guardianMobileAppMatches,
    };
  });
}

export async function overrideApplicationDuplicateFlag(
  schoolId: string,
  applicationId: string,
  reason: string,
  actor: { userId: string; email: string; role: string },
) {
  if (actor.role !== "PRINCIPAL" && actor.role !== "SUPER_ADMIN") {
    throw new Error(
      "FORBIDDEN: Only PRINCIPAL or SUPER_ADMIN can override duplicate admission flags.",
    );
  }
  const cleanReason = reason.trim();
  if (cleanReason.length < 5) {
    throw new Error("Audit reason of at least 5 characters is required.");
  }

  return withTenant(schoolId, async (tx) => {
    const [updated] = await tx
      .update(admissionApplications)
      .set({
        duplicateOverrideById: actor.userId,
        duplicateOverrideReason: cleanReason,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
      )
      .returning({
        id: admissionApplications.id,
        duplicateOverrideById: admissionApplications.duplicateOverrideById,
      });

    if (!updated) throw new Error("Admission application not found.");

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "admission_applications",
      recordId: applicationId,
      purposeId: "wp13_duplicate_override",
      ipAddress: "0.0.0.0",
      userAgent: "AdmissionsScreeningService",
      metadata: { reason: cleanReason },
    });

    return updated;
  });
}

export const AdmissionsScreeningService = {
  getIntakeGradeSectionsWithSeatCounts,
  checkApplicantPenDuplicate,
  overrideApplicationDuplicateFlag,
};
