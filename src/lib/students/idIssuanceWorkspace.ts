import { and, desc, eq, isNull } from "drizzle-orm";
import {
  academicYears,
  apaarConsentRecords,
  classes,
  schools,
  sections,
  students,
} from "@schoolmitra/database/schema";
import type {
  RollBatchPolicy,
  SchoolIdentitySettings,
} from "@schoolmitra/validators";
import { withTenant } from "../tenant";
import { decryptData } from "../encryption";
import { getSchoolIdentitySettings } from "../schoolIdentitySettings";
import {
  RollNumberService,
  type SectionStudentIdentityRow,
  type StaleSectionSummary,
} from "../rollNumberService";
import { scoreSdmsReadiness } from "../penService";

export interface MissingIdQueueItem {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  classId: string | null;
  sectionId: string | null;
  className: string;
  sectionName: string;
  admissionDate: string;
}

export interface PenVerificationQueueItem {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  className: string;
  sectionName: string;
  gradeLevel: string;
  penNumber: string | null;
  penStatus: "MISSING" | "PENDING_SDMS_IMPORT" | "VERIFIED" | "DUPLICATE_FLAGGED";
  stateStudentCode: string | null;
  udiseEnrolledUnder: string | null;
}

export interface ConsentAndParityQueueItem {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  className: string;
  sectionName: string;
  dateOfBirth: string | null;
  aadhaarLast4: string | null;
  aadhaarNameMatch: boolean | null;
  aadhaarDobMatch: boolean | null;
  aadhaarGenderMatch: boolean | null;
  apaarConsentStatus: "NOT_COLLECTED" | "GRANTED" | "OPTED_OUT";
  apaarConsentChoice: "OPTION_A_CONSENT" | "OPTION_B_REFUSED" | "WITHDRAWN" | null;
  latestConsentChannel: "PARENT_PWA_OTP" | "PAPER" | null;
  hasParentMismatchFlag: boolean;
  apaarIdStatus: string;
  apaarNotes: string | null;
}

export interface ApaarPendingQueueItem {
  studentId: string;
  admissionNumber: string;
  studentIdentifier: string | null;
  studentName: string;
  classId: string | null;
  sectionId: string | null;
  className: string;
  sectionName: string;
  aadhaarLast4: string | null;
  penNumber: string | null;
  penStatus: "MISSING" | "PENDING_SDMS_IMPORT" | "VERIFIED" | "DUPLICATE_FLAGGED";
  aadhaarNameMatch: boolean | null;
  aadhaarDobMatch: boolean | null;
  aadhaarGenderMatch: boolean | null;
  apaarId: string | null;
  apaarIdStatus:
    | "NOT_REQUESTED"
    | "PENDING"
    | "CONSENT_PENDING"
    | "CONSENT_REFUSED"
    | "DEMOGRAPHIC_MISMATCH"
    | "PENDING_UDISE"
    | "GENERATED"
    | "MANUAL_OVERRIDE"
    | "NOGEN"
    | "WITHDRAWN"
    | "FAILED";
  apaarConsentStatus: "NOT_COLLECTED" | "GRANTED" | "OPTED_OUT";
  apaarNotes: string | null;
  sdmsReadinessPercent: number;
}

export interface ActiveBatchClientSummary {
  id: string;
  status: "DRAFT" | "APPROVED";
  policy: RollBatchPolicy;
  cutoffDate: string;
  previewHash: string;
  assignments: Array<{
    studentId: string;
    oldRollNumber: string | null;
    newRollNumber: string;
  }>;
}

export interface IdIssuanceWorkspaceData {
  schoolId: string;
  schoolName: string;
  schoolUdiseCode: string | null;
  hasAcademicYear: boolean;
  academicYear: { id: string; label: string } | null;
  settings: SchoolIdentitySettings;
  policy: "APPEND" | "RENUMBER";
  sections: StaleSectionSummary[];
  missingIdQueue: MissingIdQueueItem[];
  penVerificationQueue: PenVerificationQueueItem[];
  consentAndParityQueue: ConsentAndParityQueueItem[];
  apaarPendingQueue: ApaarPendingQueueItem[];
  optedOutCount: number;
  withdrawnCount: number;
  selectedSectionId: string | null;
  selectedRoster: {
    section: {
      id: string;
      name: string;
      classId: string;
      className: string;
      gradeLevel: string;
    } | null;
    activeBatch: ActiveBatchClientSummary | null;
    students: SectionStudentIdentityRow[];
  } | null;
}

function decryptDisplayName(firstEnc: string, lastEnc: string): string {
  const first = (decryptData(firstEnc) || "").trim();
  const rawLast = (decryptData(lastEnc) || "").trim();
  const last = rawLast === "." ? "" : rawLast;
  return `${first} ${last}`.trim() || "UNKNOWN";
}

export async function loadIdIssuanceWorkspace(
  schoolId: string,
  options?: {
    academicYearId?: string | undefined;
    sectionId?: string | undefined;
  },
): Promise<IdIssuanceWorkspaceData> {
  const baseData = await withTenant(schoolId, async (tx) => {
    const [schoolRow, yearRows] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
        columns: { id: true, name: true, udiseCode: true },
      }),
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, schoolId),
        orderBy: [desc(academicYears.startDate)],
        columns: { id: true, label: true, isActive: true },
      }),
    ]);

    const activeYear =
      (options?.academicYearId
        ? yearRows.find((y) => y.id === options.academicYearId)
        : undefined) ||
      yearRows.find((y) => y.isActive) ||
      yearRows[0] ||
      null;

    if (!activeYear) {
      return {
        schoolName: schoolRow?.name || "School",
        schoolUdiseCode: schoolRow?.udiseCode ?? null,
        activeYear: null as { id: string; label: string } | null,
        classMap: new Map<string, { displayName: string; gradeLevel: string }>(),
        sectionMap: new Map<string, string>(),
        consentMap: new Map<
          string,
          typeof apaarConsentRecords.$inferSelect
        >(),
        studentRows: [] as Array<any>,
      };
    }

    const [clsRows, secRows, stuRows, consentRows] = await Promise.all([
      tx.query.classes.findMany({
        where: and(
          eq(classes.schoolId, schoolId),
          eq(classes.academicYearId, activeYear.id),
          isNull(classes.deletedAt),
        ),
        columns: { id: true, displayName: true, gradeLevel: true },
      }),
      tx.query.sections.findMany({
        where: and(
          eq(sections.schoolId, schoolId),
          isNull(sections.deletedAt),
        ),
        columns: { id: true, name: true },
      }),
      tx.query.students.findMany({
        where: and(
          eq(students.schoolId, schoolId),
          eq(students.academicYearId, activeYear.id),
          eq(students.isActive, true),
          isNull(students.deletedAt),
        ),
        columns: {
          id: true,
          admissionNumber: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          dateOfBirth: true,
          gender: true,
          currentClassId: true,
          currentSectionId: true,
          studentIdentifier: true,
          rollNumber: true,
          aadhaarLast4: true,
          aadhaarNameMatch: true,
          aadhaarDobMatch: true,
          aadhaarGenderMatch: true,
          penNumber: true,
          penStatus: true,
          stateStudentCode: true,
          udiseEnrolledUnder: true,
          sdmsProfileSyncAt: true,
          optInTransport: true,
          optInHostel: true,
          rteApplicant: true,
          apaarId: true,
          apaarIdStatus: true,
          apaarConsentStatus: true,
          apaarNotes: true,
          admissionDate: true,
        },
      }),
      tx.query.apaarConsentRecords.findMany({
        where: eq(apaarConsentRecords.schoolId, schoolId),
        orderBy: [
          desc(apaarConsentRecords.createdAt),
          desc(apaarConsentRecords.id),
        ],
      }),
    ]);

    const consentMap = new Map<string, (typeof consentRows)[number]>();
    for (const row of consentRows) {
      if (!consentMap.has(row.studentId)) {
        consentMap.set(row.studentId, row);
      }
    }

    return {
      schoolName: schoolRow?.name || "School",
      schoolUdiseCode: schoolRow?.udiseCode ?? null,
      activeYear: { id: activeYear.id, label: activeYear.label },
      classMap: new Map(
        clsRows.map((c) => [
          c.id,
          { displayName: c.displayName, gradeLevel: c.gradeLevel },
        ]),
      ),
      sectionMap: new Map(secRows.map((s) => [s.id, s.name])),
      consentMap,
      studentRows: stuRows,
    };
  });

  const settings = await getSchoolIdentitySettings(schoolId);

  if (!baseData.activeYear) {
    return {
      schoolId,
      schoolName: baseData.schoolName,
      schoolUdiseCode: baseData.schoolUdiseCode,
      hasAcademicYear: false,
      academicYear: null,
      settings,
      policy: settings.lateAdmissionRollPolicy,
      sections: [],
      missingIdQueue: [],
      penVerificationQueue: [],
      consentAndParityQueue: [],
      apaarPendingQueue: [],
      optedOutCount: 0,
      withdrawnCount: 0,
      selectedSectionId: null,
      selectedRoster: null,
    };
  }

  const staleData = await RollNumberService.listStaleSections(
    schoolId,
    baseData.activeYear.id,
  );

  const missingIdQueue: MissingIdQueueItem[] = [];
  const penVerificationQueue: PenVerificationQueueItem[] = [];
  const consentAndParityQueue: ConsentAndParityQueueItem[] = [];
  const apaarPendingQueue: ApaarPendingQueueItem[] = [];
  let optedOutCount = 0;
  let withdrawnCount = 0;

  for (const stu of baseData.studentRows) {
    const clsMeta = stu.currentClassId
      ? baseData.classMap.get(stu.currentClassId)
      : undefined;
    const className = clsMeta?.displayName || "";
    const gradeLevel = clsMeta?.gradeLevel || "CLASS_1";
    const sectionName = stu.currentSectionId
      ? baseData.sectionMap.get(stu.currentSectionId) || ""
      : "";
    const studentName = decryptDisplayName(
      stu.firstNameEncrypted,
      stu.lastNameEncrypted,
    );
    const dobIso = stu.dateOfBirth
      ? new Date(stu.dateOfBirth).toISOString().slice(0, 10)
      : null;

    if (!stu.studentIdentifier) {
      missingIdQueue.push({
        studentId: stu.id,
        admissionNumber: stu.admissionNumber,
        studentName,
        classId: stu.currentClassId,
        sectionId: stu.currentSectionId,
        className,
        sectionName,
        admissionDate: stu.admissionDate
          ? new Date(stu.admissionDate).toISOString().slice(0, 10)
          : "",
      });
    }

    if (stu.penStatus !== "VERIFIED" || !stu.penNumber) {
      penVerificationQueue.push({
        studentId: stu.id,
        admissionNumber: stu.admissionNumber,
        studentName,
        className,
        sectionName,
        gradeLevel,
        penNumber: stu.penNumber ?? null,
        penStatus: stu.penStatus,
        stateStudentCode: stu.stateStudentCode ?? null,
        udiseEnrolledUnder: stu.udiseEnrolledUnder ?? null,
      });
    }

    const latestConsent = baseData.consentMap.get(stu.id) ?? null;
    const hasParityMismatch =
      stu.aadhaarNameMatch === false ||
      stu.aadhaarDobMatch === false ||
      stu.aadhaarGenderMatch === false;
    const isParityComplete =
      stu.aadhaarNameMatch === true &&
      stu.aadhaarDobMatch === true &&
      stu.aadhaarGenderMatch === true;

    if (
      latestConsent?.consentChoice === "WITHDRAWN" ||
      stu.apaarIdStatus === "WITHDRAWN"
    ) {
      withdrawnCount++;
    } else if (
      latestConsent?.consentChoice === "OPTION_B_REFUSED" ||
      stu.apaarConsentStatus === "OPTED_OUT" ||
      stu.apaarIdStatus === "CONSENT_REFUSED"
    ) {
      optedOutCount++;
    } else {
      const needsConsentOrParity =
        !latestConsent ||
        !isParityComplete ||
        hasParityMismatch ||
        stu.apaarIdStatus === "DEMOGRAPHIC_MISMATCH" ||
        stu.apaarConsentStatus === "NOT_COLLECTED";

      if (
        needsConsentOrParity &&
        stu.apaarIdStatus !== "GENERATED" &&
        stu.apaarIdStatus !== "MANUAL_OVERRIDE"
      ) {
        consentAndParityQueue.push({
          studentId: stu.id,
          admissionNumber: stu.admissionNumber,
          studentName,
          className,
          sectionName,
          dateOfBirth: dobIso,
          aadhaarLast4: stu.aadhaarLast4,
          aadhaarNameMatch: stu.aadhaarNameMatch ?? null,
          aadhaarDobMatch: stu.aadhaarDobMatch ?? null,
          aadhaarGenderMatch: stu.aadhaarGenderMatch ?? null,
          apaarConsentStatus: stu.apaarConsentStatus,
          apaarConsentChoice: latestConsent?.consentChoice ?? null,
          latestConsentChannel: latestConsent?.signedPlace?.startsWith("PARENT_PWA_OTP:")
            ? "PARENT_PWA_OTP"
            : latestConsent
              ? "PAPER"
              : null,
          hasParentMismatchFlag: Boolean(
            stu.apaarNotes?.includes("[PARENT_MISMATCH_FLAG]"),
          ),
          apaarIdStatus: stu.apaarIdStatus,
          apaarNotes: stu.apaarNotes,
        });
      }

      if (
        stu.apaarIdStatus !== "GENERATED" &&
        stu.apaarIdStatus !== "MANUAL_OVERRIDE"
      ) {
        const firstDec = (decryptData(stu.firstNameEncrypted) || "").trim();
        const rawLastDec = (decryptData(stu.lastNameEncrypted) || "").trim();
        const readiness = scoreSdmsReadiness({
          firstName: firstDec,
          lastName: rawLastDec === "." ? "" : rawLastDec,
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
          gradeLevel,
        });

        apaarPendingQueue.push({
          studentId: stu.id,
          admissionNumber: stu.admissionNumber,
          studentIdentifier: stu.studentIdentifier,
          studentName,
          classId: stu.currentClassId,
          sectionId: stu.currentSectionId,
          className,
          sectionName,
          aadhaarLast4: stu.aadhaarLast4,
          penNumber: stu.penNumber,
          penStatus: stu.penStatus,
          aadhaarNameMatch: stu.aadhaarNameMatch ?? null,
          aadhaarDobMatch: stu.aadhaarDobMatch ?? null,
          aadhaarGenderMatch: stu.aadhaarGenderMatch ?? null,
          apaarId: stu.apaarId,
          apaarIdStatus: stu.apaarIdStatus,
          apaarConsentStatus: stu.apaarConsentStatus,
          apaarNotes: stu.apaarNotes,
          sdmsReadinessPercent: readiness.scorePercent,
        });
      }
    }
  }

  const preferredSection =
    (options?.sectionId
      ? staleData.sections.find((s) => s.sectionId === options.sectionId)
      : undefined) ||
    staleData.sections.find((s) => s.isStale) ||
    staleData.sections.find((s) => s.studentCount > 0) ||
    staleData.sections[0] ||
    null;

  const selectedRoster = preferredSection
    ? await RollNumberService.getSectionIdentityRoster(
        schoolId,
        baseData.activeYear.id,
        preferredSection.sectionId,
      )
    : null;

  return {
    schoolId,
    schoolName: baseData.schoolName,
    schoolUdiseCode: baseData.schoolUdiseCode,
    hasAcademicYear: true,
    academicYear: baseData.activeYear,
    settings,
    policy: staleData.policy,
    sections: staleData.sections,
    missingIdQueue,
    penVerificationQueue,
    consentAndParityQueue,
    apaarPendingQueue,
    optedOutCount,
    withdrawnCount,
    selectedSectionId: preferredSection?.sectionId ?? null,
    selectedRoster,
  };
}
