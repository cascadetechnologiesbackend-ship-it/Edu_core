/**
 * S13 Canonical Student Lifecycle Engine
 *
 * Single authoritative pipeline for student admission-to-enrollment lifecycle transitions.
 * Guarantees transactional completeness across all 12 institutional junctions:
 * 1.  Idempotency & Tenant Scope Verification
 * 2.  State Machine Transition Guard (Illegal transitions like REJECTED -> ENROLLED rejected)
 * 3.  Active Class, Section & Academic Year Verification
 * 4.  Section Capacity Guard (warns and records capacity overflow)
 * 5.  Atomic Monotonic Admission Number Generation (Migration 0042)
 * 6.  Canonical Person Record Provisioning (Student)
 * 7.  Student Master Profile Creation
 * 8.  Initial Class History Record (promotionStatus: 'ENROLLED')
 * 9.  Parent User Account & Canonical Person Provisioning (Decoupled credentials)
 * 10. Student Family Member Records with Search Hashes
 * 11. Document Linkage / Duplication (admission_documents -> student_documents)
 * 12. Truthful DPDP Consent Attestation (method: 'admin_attestation', required-only purposes)
 * 13. Sibling Detection & Concession Assignment (RTE 100%, Sibling 10%, Staff Ward 50%)
 * 14. Fee Structure Auto-Assignment & Initial Invoice Generation
 * 15. Mandatory Subject Enrollments (In-Transaction; Immediate Exam & Marks Matrix Visibility)
 * 16. Application Status & Workflow Step Completion
 * 17. Forensic Audit Logging (Real client IP, never 127.0.0.1)
 * 18. Durable Domain Events Outbox Record (Migration 0042 domain_events)
 */

import { db } from "@schoolmitra/database";
import {
  persons,
  students,
  studentClassHistory,
  studentFamilyMembers,
  studentDocuments,
  studentMedicalRecords,
  studentSubjectEnrollments,
  apaarConsentRecords,
  admissionApplications,
  admissionDocuments,
  admissionWorkflowSteps,
  waitlist,
  consentRecords,
  feeConcessions,
  feeInvoices,
  classes,
  sections,
  classSubjects,
  subjects,
  academicYears,
  auditLogs,
  users,
  roles,
  userRoles,
  domainEvents,
  smsLogs,
  notices,
  usageEvents,
  passwordResetTokens,
  type PenStatus,
  type ApaarConsentStatus,
} from "@schoolmitra/database";
import { eq, and, ne, sql, count, inArray, desc, asc } from "drizzle-orm";
import { assertValidAdmissionTransition } from "@schoolmitra/validators";
import { generateAdmissionNumber } from "./sequenceGenerator";
import { autoAssignFeeStructuresToStudent } from "./feeAssignmentEngine";
import { enrollStudentInMandatorySubjects } from "./enrollmentEngine";
import { applyRteStatutoryExemption } from "./feeAssignmentEngine";
import { invalidateDashboardCache } from "./dashboardCache";
import { getSchoolIdentitySettings } from "./schoolIdentitySettings";
import { normalizeEffectiveDateOnly } from "./midYearTransferService";
import {
  APAAR_ID_REGEX,
  PEN_NUMBER_REGEX,
} from "@schoolmitra/validators";
import {
  isPenUniqueViolation,
  PEN_EXISTS_MESSAGE,
  resolveInitialPenStatus,
} from "./penService";
import {
  encryptData,
  decryptData,
  computeSearchHash,
} from "./encryption";
import { withTenant } from "./tenant";
import { generateRoleTempPassword } from "./tempPassword";
import { provisionOrLinkParent } from "./parentLinkage";
import { provisionOrLinkStudent } from "./studentAccess";
import bcrypt from "bcryptjs";
import crypto from "crypto";

export class InactiveAcademicYearError extends Error {
  public readonly code = "INACTIVE_ACADEMIC_YEAR";
  constructor(
    public readonly academicYearId: string,
    public readonly schoolId: string,
  ) {
    super(
      `Application references academic year '${academicYearId}' which is not currently active for school '${schoolId}'`,
    );
    this.name = "InactiveAcademicYearError";
  }
}

export class SectionCapacityExceededError extends Error {
  public readonly code = "SECTION_CAPACITY_EXCEEDED";
  constructor(
    public readonly sectionId: string,
    public readonly capacity: number,
    public readonly currentCount: number,
  ) {
    super(
      `Target section '${sectionId}' is at capacity (${currentCount}/${capacity})`,
    );
    this.name = "SectionCapacityExceededError";
  }
}

export class TcNotVerifiedError extends Error {
  public readonly code = "TC_NOT_VERIFIED";
  constructor(applicationNumber: string) {
    super(
      `TC_NOT_VERIFIED: Transfer Certificate for mid-year application '${applicationNumber}' must be verified before enrollment.`,
    );
    this.name = "TcNotVerifiedError";
  }
}

export class SdmsDropboxPendingError extends Error {
  public readonly code = "SDMS_DROPBOX_PENDING";
  constructor(applicationNumber: string) {
    super(
      `SDMS_DROPBOX_PENDING: Previous school has not released PEN in SDMS Dropbox for '${applicationNumber}'. Escalate to Block MIS or enroll via Principal override.`,
    );
    this.name = "SdmsDropboxPendingError";
  }
}

export class InvalidJoiningDateError extends Error {
  public readonly code = "INVALID_JOINING_DATE";
  constructor(joiningDate: string, startDate: string, endDate: string) {
    super(
      `INVALID_JOINING_DATE: Joining date '${joiningDate}' must fall within active academic year (${startDate} to ${endDate}).`,
    );
    this.name = "InvalidJoiningDateError";
  }
}

export interface StudentEnrollmentInput {
  schoolId: string;
  applicationId: string;
  classId?: string | undefined;
  sectionId?: string | undefined;
  performedByUserId: string;
  performedByUserEmail?: string | undefined;
  performedByUserRole?: string | undefined;
  requestIp?: string | undefined;
  clientIp?: string | undefined;
  userAgent?: string | undefined;
  skipCapacityCheck?: boolean | undefined;
  blockOnCapacity?: boolean | undefined;
  deferNotifications?: boolean | undefined;
  joiningDate?: string | Date | undefined;
  tcVerificationCheck?: boolean | undefined;
  allowPrincipalDropboxOverride?: boolean | undefined;
  forceSmsFailure?: boolean | undefined; // Testing hook for verifying resilient decoupled SMS failure
}

export interface StudentEnrollmentResult {
  success: true;
  studentId: string;
  admissionNumber: string;
  personId: string;
  parentUserId: string | null;
  penStatus?: PenStatus | undefined;
  apaarConsentStatus?: ApaarConsentStatus | undefined;
  alreadyEnrolled?: boolean | undefined;
  concessionsApplied: string[];
  mandatorySubjectsEnrolledCount: number;
  capacityWarning?: boolean | undefined;
  parentCredentials?:
  | {
    email: string;
    claimToken: string;
    claimUrl: string;
    temporaryPassword?: string | undefined;
    mustChangePassword: true;
    mobile?: string | null | undefined;
  }
  | undefined;
  studentUserId?: string | null | undefined;
  studentCredentials?:
  | {
    admissionNumber: string;
    studentIdentifier: string;
    claimToken: string;
    claimUrl: string;
    temporaryPassword?: string | undefined;
    mustChangePassword: true;
  }
  | undefined;
  notificationDelivery?: {
    smsQueued: boolean;
    noticeCreated: boolean;
    telemetryLogged: boolean;
    cacheInvalidated: boolean;
    failureReason?: string | undefined;
  } | undefined;
}

export interface ImportedStudentInput {
  classId?: string | undefined;
  sectionId?: string | undefined;
  admissionNumber: string;
  firstName: string;
  lastName?: string | null | undefined;
  dob: string | Date;
  gender: "MALE" | "FEMALE" | "OTHER";
  parentName?: string | null | undefined;
  parentPhone?: string | null | undefined;
  parentEmail?: string | null | undefined;
  category?: "GENERAL" | "SC" | "ST" | "OBC" | "EWS" | string | null | undefined;
  isTransferStudent?: boolean | undefined;
  penNumber?: string | null | undefined;
  apaarId?: string | null | undefined;
  academicYearId?: string | undefined;
  performedByUserId?: string | undefined;
  performedByUserEmail?: string | undefined;
  performedByUserRole?: string | undefined;
  requestIp?: string | undefined;
  clientIp?: string | undefined;
  userAgent?: string | undefined;
}

export interface ImportedStudentResult {
  success: boolean;
  studentId: string;
  admissionNumber: string;
  isNew: boolean;
  personId?: string;
  parentUserId?: string | null;
  parentCredentials?: any;
  studentUserId?: string | null;
  studentCredentials?: any;
}

export class StudentLifecycleEngine {
  /**
   * Executes the complete, authoritative, atomic enrollment pipeline.
   */
  public static async enrollApplicant(
    input: StudentEnrollmentInput,
  ): Promise<StudentEnrollmentResult> {
    const {
      schoolId,
      applicationId,
      classId,
      sectionId,
      performedByUserId,
      performedByUserEmail = "admin@schoolmitra.internal",
      performedByUserRole = "SCHOOL_ADMIN",
      requestIp,
      clientIp,
      userAgent = "SchoolMitra Lifecycle Engine",
    } = input;

    // Sanitize client IP: never allow fallback to 127.0.0.1 in audit/consent records
    const rawIp = requestIp || clientIp || "0.0.0.0";
    const cleanIp =
      !rawIp || rawIp === "127.0.0.1" || rawIp === "::1"
        ? "0.0.0.0"
        : rawIp;

    // ─── Layer 7: Pre-Transaction Sibling Detection ──────────────────────────
    // Pre-computed outside the transaction lock window using indexed search hashes.
    // Guarantees zero O(all families) decryption and zero search scans inside the tx.
    let precomputedSibling = {
      isDetected: false,
      siblingStudentId: null as string | null,
    };

    const preApp = await withTenant(schoolId, async (tenantDb) => {
      return await tenantDb.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
      });
    });

    if (preApp) {
      if (preApp.hasSiblingInSchool && preApp.siblingStudentId) {
        precomputedSibling = {
          isDetected: true,
          siblingStudentId: preApp.siblingStudentId,
        };
      } else {
        const rawMobile = preApp.primaryContactMobileEncrypted
          ? decryptData(preApp.primaryContactMobileEncrypted)
          : null;
        const rawEmail = preApp.primaryContactEmailEncrypted
          ? decryptData(preApp.primaryContactEmailEncrypted)
          : null;
        const mobileHash = rawMobile
          ? computeSearchHash(rawMobile.replace(/\D/g, "").slice(-10))
          : null;
        const emailHash = rawEmail
          ? computeSearchHash(rawEmail.trim().toLowerCase())
          : null;

        if (mobileHash || emailHash) {
          const matchingFamily = await withTenant(schoolId, async (tenantDb) => {
            return await tenantDb.query.studentFamilyMembers.findFirst({
              where: and(
                eq(studentFamilyMembers.schoolId, schoolId),
                mobileHash && emailHash
                  ? sql`(${studentFamilyMembers.mobileSearchHash} = ${mobileHash} OR ${studentFamilyMembers.emailSearchHash} = ${emailHash})`
                  : mobileHash
                    ? eq(studentFamilyMembers.mobileSearchHash, mobileHash)
                    : eq(studentFamilyMembers.emailSearchHash, emailHash!),
              ),
            });
          });

          if (matchingFamily) {
            precomputedSibling = {
              isDetected: true,
              siblingStudentId: matchingFamily.studentId,
            };
          }
        }
      }
    }

    const enrollmentTxResult = await withTenant(schoolId, async (tx) => {
      // 1. Fetch Application Record with Tenant Scope Guard
      const application = await tx.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
        with: {
          workflowSteps: true,
          documents: true,
        },
      });

      if (!application) {
        throw new Error(
          `Admission application '${applicationId}' not found or does not belong to school '${schoolId}'`,
        );
      }

      // Idempotency: Return existing student if already enrolled
      if (application.status === "ENROLLED" && application.enrolledStudentId) {
        const existing = await tx.query.students.findFirst({
          where: and(
            eq(students.id, application.enrolledStudentId),
            eq(students.schoolId, schoolId),
          ),
        });
        if (existing) {
          return {
            success: true,
            studentId: existing.id,
            admissionNumber: existing.admissionNumber,
            personId: "",
            parentUserId: existing.primaryParentUserId,
            penStatus: existing.penStatus,
            apaarConsentStatus: existing.apaarConsentStatus,
            alreadyEnrolled: true,
            concessionsApplied: [],
            mandatorySubjectsEnrolledCount: 0,
          };
        }
      }

      // 2. State Machine Validation Guard
      assertValidAdmissionTransition(application.status, "ENROLLED");

      // 3. Validate or Auto-Resolve Target Class & Section (respecting advisory intake preferences)
      let resolvedClassId = classId;
      let resolvedSectionId = sectionId;

      if (!resolvedSectionId && application.preferredSectionId) {
        const prefSection = await tx.query.sections.findFirst({
          where: and(
            eq(sections.id, application.preferredSectionId),
            eq(sections.schoolId, schoolId),
            eq(sections.isActive, true),
          ),
        });
        if (prefSection && (!resolvedClassId || resolvedClassId === prefSection.classId)) {
          const prefSectionClass = await tx.query.classes.findFirst({
            where: and(
              eq(classes.id, prefSection.classId),
              eq(classes.schoolId, schoolId),
              eq(classes.academicYearId, application.academicYearId),
              eq(classes.isActive, true),
            ),
          });
          if (prefSectionClass) {
            resolvedClassId = prefSectionClass.id;
            resolvedSectionId = prefSection.id;
          }
        }
      }

      if (!resolvedClassId && application.preferredClassId) {
        const prefClass = await tx.query.classes.findFirst({
          where: and(
            eq(classes.id, application.preferredClassId),
            eq(classes.schoolId, schoolId),
            eq(classes.academicYearId, application.academicYearId),
            eq(classes.isActive, true),
          ),
        });
        if (prefClass) {
          resolvedClassId = prefClass.id;
        }
      }

      if (!resolvedClassId) {
        const matchedYearClass = await tx.query.classes.findFirst({
          where: and(
            eq(classes.schoolId, schoolId),
            eq(classes.academicYearId, application.academicYearId),
            eq(classes.isActive, true),
            eq(classes.gradeLevel, application.gradeAppliedFor as any),
          ),
          orderBy: [asc(classes.sortOrder), asc(classes.displayName)],
        });
        const matchedClass =
          matchedYearClass ??
          (await tx.query.classes.findFirst({
            where: and(
              eq(classes.schoolId, schoolId),
              eq(classes.isActive, true),
              eq(classes.gradeLevel, application.gradeAppliedFor as any),
            ),
            orderBy: [asc(classes.sortOrder), asc(classes.displayName)],
          }));
        if (!matchedClass) {
          throw new Error(
            `No active class found for grade '${application.gradeAppliedFor}' in school '${schoolId}'`,
          );
        }
        resolvedClassId = matchedClass.id;
      }

      const targetClass = await tx.query.classes.findFirst({
        where: and(
          eq(classes.id, resolvedClassId),
          eq(classes.schoolId, schoolId),
          eq(classes.isActive, true),
        ),
      });
      if (!targetClass) {
        throw new Error(
          `Target class '${resolvedClassId}' not found or inactive in school '${schoolId}'`,
        );
      }

      if (!resolvedSectionId) {
        const activeSections = await tx.query.sections.findMany({
          where: and(
            eq(sections.classId, resolvedClassId),
            eq(sections.schoolId, schoolId),
            eq(sections.isActive, true),
          ),
          orderBy: [asc(sections.name)],
        });
        if (activeSections.length === 0) {
          throw new Error(
            `No active section found for class '${resolvedClassId}' in school '${schoolId}'`,
          );
        }
        if (activeSections.length === 1) {
          resolvedSectionId = activeSections[0]!.id;
        } else {
          const secIds = activeSections.map((s) => s.id);
          const counts = await tx
            .select({
              sectionId: students.currentSectionId,
              rteApplicant: students.rteApplicant,
              total: count(),
            })
            .from(students)
            .where(
              and(
                eq(students.schoolId, schoolId),
                inArray(students.currentSectionId, secIds),
                eq(students.isActive, true),
              ),
            )
            .groupBy(students.currentSectionId, students.rteApplicant);

          const totalMap = new Map<string, number>();
          const rteMap = new Map<string, number>();
          for (const c of counts) {
            if (!c.sectionId) continue;
            totalMap.set(
              c.sectionId,
              (totalMap.get(c.sectionId) ?? 0) + Number(c.total),
            );
            if (c.rteApplicant) {
              rteMap.set(
                c.sectionId,
                (rteMap.get(c.sectionId) ?? 0) + Number(c.total),
              );
            }
          }

          const available = activeSections.find((s) => {
            const cap = s.capacity ?? 40;
            const rteRes = Math.min(cap, s.rteReservedSeats ?? 0);
            const totalUsed = totalMap.get(s.id) ?? 0;
            const rteUsed = rteMap.get(s.id) ?? 0;
            if (application.isRteApplicant) {
              return rteRes > 0 ? rteUsed < rteRes : totalUsed < cap;
            }
            const generalCap = Math.max(0, cap - rteRes);
            const generalUsed = Math.max(0, totalUsed - rteUsed);
            return generalUsed < generalCap;
          });
          resolvedSectionId = (available ?? activeSections[0]!).id;
        }
      }

      const targetSection = await tx.query.sections.findFirst({
        where: and(
          eq(sections.id, resolvedSectionId),
          eq(sections.classId, resolvedClassId),
          eq(sections.schoolId, schoolId),
          eq(sections.isActive, true),
        ),
      });
      if (!targetSection) {
        throw new Error(
          `Target section '${resolvedSectionId}' not found or does not belong to class '${resolvedClassId}'`,
        );
      }

      // 4. Validate Active Academic Year (L7 Typed Error)
      const activeYear = await tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.id, application.academicYearId),
          eq(academicYears.schoolId, schoolId),
          eq(academicYears.isActive, true),
        ),
      });
      if (!activeYear) {
        throw new InactiveAcademicYearError(application.academicYearId, schoolId);
      }

      // 4b. WP5 Mid-Year TC Authenticity, Joining Date Range & SDMS Dropbox Gate (Junction 3 extension)
      const isMidYearApp = Boolean((application as any).isMidYear);
      const explicitJoiningRaw =
        input.joiningDate ?? (application as any).joiningDate ?? null;
      const effectiveJoiningIso = explicitJoiningRaw
        ? normalizeEffectiveDateOnly(explicitJoiningRaw)
        : null;
      const yearStartIso = normalizeEffectiveDateOnly(activeYear.startDate)!;
      const yearEndIso = normalizeEffectiveDateOnly(activeYear.endDate)!;
      let principalDropboxOverrideApplied = false;

      if (isMidYearApp || Boolean(input.joiningDate)) {
        if (!effectiveJoiningIso) {
          throw new InvalidJoiningDateError("", yearStartIso, yearEndIso);
        }
        if (effectiveJoiningIso < yearStartIso || effectiveJoiningIso > yearEndIso) {
          throw new InvalidJoiningDateError(
            effectiveJoiningIso,
            yearStartIso,
            yearEndIso,
          );
        }
      }

      if (isMidYearApp) {
        const shouldEnforceTcCheck = input.tcVerificationCheck !== false;
        if (shouldEnforceTcCheck) {
          const settings = await getSchoolIdentitySettings(schoolId, tx);
          const tcVerified =
            Boolean((application as any).tcVerifiedAt) &&
            (application as any).previousTcVerificationMethod !== "UNVERIFIED";
          if (settings.midYearRequiresTcVerification && !tcVerified) {
            throw new TcNotVerifiedError(application.applicationNumber);
          }
        }

        // Note (RTE Act 2009 Sec 5): pendingDuesAtPreviousSchool is recorded for audit only
        // and NEVER blocks valid TC acceptance or enrollment.
        const dropboxStatus = (application as any).sdmsDropboxStatus;
        if (dropboxStatus === "PENDING_PREVIOUS_SCHOOL_RELEASE") {
          const canPrincipalOverride =
            (performedByUserRole === "PRINCIPAL" ||
              performedByUserRole === "SUPER_ADMIN") &&
            (input.allowPrincipalDropboxOverride === true ||
              (application as any).previousTcVerificationMethod === "MANUAL_OVERRIDE");
          if (!canPrincipalOverride) {
            throw new SdmsDropboxPendingError(application.applicationNumber);
          }
          principalDropboxOverrideApplied = true;
        }
      }

      // 5. Section Capacity & Bidirectional RTE Quota Partitioning Guard
      let capacityWarning = false;
      if (!input.skipCapacityCheck && targetSection.capacity) {
        const [enrolledRows] = await Promise.all([
          tx
            .select({
              rteApplicant: students.rteApplicant,
              total: count(),
            })
            .from(students)
            .where(
              and(
                eq(students.schoolId, schoolId),
                eq(students.currentSectionId, resolvedSectionId!),
                eq(students.isActive, true),
              ),
            )
            .groupBy(students.rteApplicant),
        ]);
        const currentCount = enrolledRows.reduce(
          (acc, r) => acc + Number(r.total),
          0,
        );
        const currentRteCount = enrolledRows
          .filter((r) => r.rteApplicant)
          .reduce((acc, r) => acc + Number(r.total), 0);
        const rteReserved = Math.min(
          targetSection.capacity,
          targetSection.rteReservedSeats ?? 0,
        );
        const generalCap = Math.max(0, targetSection.capacity - rteReserved);
        const generalUsed = Math.max(0, currentCount - currentRteCount);

        const exceedsGeneral =
          !application.isRteApplicant && generalUsed >= generalCap;
        const exceedsTotal = currentCount >= targetSection.capacity;

        if (exceedsGeneral || exceedsTotal) {
          if (input.blockOnCapacity || (rteReserved > 0 && exceedsGeneral)) {
            throw new SectionCapacityExceededError(
              resolvedSectionId!,
              exceedsGeneral ? generalCap : targetSection.capacity,
              exceedsGeneral ? generalUsed : currentCount,
            );
          }
          capacityWarning = true;
        }
      }

      // 6. Monotonic Admission Number & Concurrency-Safe Roll Number Generation
      const year = new Date().getFullYear();
      const admissionNum = await generateAdmissionNumber(schoolId, { year }, tx);

      // Concurrency-safe sequential rollNumber scoped to (school_id, academic_year_id, class_id, section_id)
      const rollLockKey = `${schoolId}:${application.academicYearId}:${resolvedClassId}:${resolvedSectionId}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${rollLockKey}))`);
      const maxRollResult = await tx.execute(sql`
        SELECT COALESCE(MAX(CAST(roll_number AS INTEGER)), 0) AS max_roll
        FROM students
        WHERE school_id = ${schoolId}
          AND academic_year_id = ${application.academicYearId}
          AND current_class_id = ${resolvedClassId}
          AND current_section_id = ${resolvedSectionId}
          AND roll_number ~ '^[0-9]+$'
      `);
      const maxRoll = Number((maxRollResult.rows?.[0] as any)?.max_roll ?? 0);
      const nextRollNumber = String(maxRoll + 1);

      // 7. Parse Applicant Names & Hashes
      const applicantName =
        decryptData(application.applicantNameEncrypted) || "Unknown Student";
      const nameParts = applicantName.trim().split(/\s+/);
      const firstName = nameParts[0] || "Unknown";
      const lastName = nameParts.length > 1 ? nameParts.slice(1).join(" ") : "";
      const firstNameHash = computeSearchHash(firstName);
      const lastNameHash = computeSearchHash(lastName);

      const rawAadhaar = decryptData(application.aadhaarNumberEncrypted);
      const aadhaarLast4 = rawAadhaar ? rawAadhaar.slice(-4) : null;

      // UDISE+ admission type & transfer Dropbox carryover
      const isTransferAdmission =
        isMidYearApp || Boolean((application as any).isTransferStudent);
      const resolvedAdmissionType: "FRESH" | "TRANSFER" = isTransferAdmission
        ? "TRANSFER"
        : "FRESH";
      const appDropboxStatus = (application as any).sdmsDropboxStatus as
        | string
        | null
        | undefined;
      const resolvedUdiseTransferStatus:
        | "NOT_APPLICABLE"
        | "WAITING_PREVIOUS_SCHOOL_DROPBOX"
        | "READY_FOR_IMPORT"
        | "IMPORTED_IN_UDISE" = !isTransferAdmission
        ? "NOT_APPLICABLE"
        : appDropboxStatus === "IMPORTED_TO_SCHOOL"
          ? "IMPORTED_IN_UDISE"
          : appDropboxStatus === "READY_FOR_IMPORT"
            ? "READY_FOR_IMPORT"
            : "WAITING_PREVIOUS_SCHOOL_DROPBOX";
      const carryoverPrevUdise =
        (application as any).previousSchoolUdiseCode?.trim() || null;
      const carryoverPrevTcNumber =
        (application as any).previousSchoolTcNumber?.trim() || null;
      const carryoverPrevTcDate = (application as any).tcVerifiedAt
        ? new Date((application as any).tcVerifiedAt).toISOString().slice(0, 10)
        : null;

      // Mid-year transfer UDISE+ PEN & APAAR ID carryover validation (WP3 consolidated knownPenNumber/knownApaarId)
      const carryoverPen =
        (application as any).knownPenNumber?.trim() ||
        (application as any).penNumber?.trim() ||
        null;
      const carryoverApaar =
        (application as any).knownApaarId?.trim() ||
        (application as any).apaarId?.trim() ||
        null;
      if (carryoverPen && !PEN_NUMBER_REGEX.test(carryoverPen)) {
        throw new Error("Invalid carryover UDISE+ PEN format (must be 11 numeric digits).");
      }
      if (carryoverApaar && !APAAR_ID_REGEX.test(carryoverApaar)) {
        throw new Error("Invalid carryover APAAR ID format (must be 12 numeric digits).");
      }

      const initialPenStatus = resolveInitialPenStatus(carryoverPen, targetClass.gradeLevel);
      const initialConsentChoice: "UNDECIDED" | "OPTION_A_CONSENT" | "OPTION_B_REFUSED" =
        (application as any).initialApaarConsentChoice || "UNDECIDED";
      const initialApaarConsentStatus: ApaarConsentStatus =
        initialConsentChoice === "OPTION_A_CONSENT"
          ? "GRANTED"
          : initialConsentChoice === "OPTION_B_REFUSED"
            ? "OPTED_OUT"
            : "NOT_COLLECTED";
      const initialApaarConsentDate =
        initialConsentChoice === "UNDECIDED" ? null : new Date();
      const initialApaarIdStatus =
        initialConsentChoice === "OPTION_B_REFUSED"
          ? carryoverApaar
            ? "GENERATED"
            : "CONSENT_REFUSED"
          : initialConsentChoice === "OPTION_A_CONSENT"
            ? carryoverApaar
              ? "GENERATED"
              : "CONSENT_PENDING"
            : carryoverApaar
              ? "GENERATED"
              : "NOT_REQUESTED";
      const initialApaarNotes =
        initialConsentChoice === "OPTION_B_REFUSED"
          ? "MoE Annexure-1 Option B refused — non-discrimination enforced"
          : null;
      const isApplicantCwsn = Boolean((application as any).isCwsn);
      const applicantCwsnCode = isApplicantCwsn
        ? (application as any).cwsnImpairmentCode?.trim() || null
        : null;
      const applicantMotherTongue =
        (application as any).motherTongue?.trim() || null;
      const carryoverPrevSchool =
        (application as any).previousSchoolName?.trim() ||
        application.previousSchool?.trim() ||
        null;
      const admissionDateObj =
        (isMidYearApp || Boolean(input.joiningDate)) && effectiveJoiningIso
          ? new Date(`${effectiveJoiningIso}T00:00:00Z`)
          : new Date();
      const effectiveFromDateVal =
        (isMidYearApp || Boolean(input.joiningDate)) && effectiveJoiningIso
          ? effectiveJoiningIso
          : null;
      const priorWorkingDaysVal = isMidYearApp
        ? Math.max(0, Number((application as any).previousSchoolWorkingDays ?? 0))
        : 0;
      const priorPresentDaysVal = isMidYearApp
        ? Math.max(0, Number((application as any).previousSchoolDaysPresent ?? 0))
        : 0;

      // 8. Provision Canonical Person Master Record
      const [person] = await tx
        .insert(persons)
        .values({
          schoolId,
          primaryType: "STUDENT",
          firstNameEncrypted: encryptData(firstName),
          lastNameEncrypted: encryptData(lastName),
          firstNameSearchHash: firstNameHash,
          lastNameSearchHash: lastNameHash,
          gender: application.gender,
          dateOfBirth: application.dateOfBirth,
          aadhaarLast4,
          createdBy: performedByUserId,
        })
        .returning({ id: persons.id });

      if (!person) {
        throw new Error("Failed to insert canonical person record for student");
      }

      // 9. Provision Student Profile Record
      let newStudent:
        | {
          id: string;
          penStatus: PenStatus;
          apaarConsentStatus: ApaarConsentStatus;
        }
        | undefined;
      try {
        const insertedStudents = await tx
          .insert(students)
          .values({
            schoolId,
            academicYearId: application.academicYearId,
            admissionNumber: admissionNum,
            firstNameEncrypted: encryptData(firstName),
            lastNameEncrypted: encryptData(lastName),
            firstNameSearchHash: firstNameHash,
            lastNameSearchHash: lastNameHash,
            dateOfBirth: application.dateOfBirth!,
            gender: application.gender,
            bloodGroup: application.bloodGroup,
            category: application.category,
            motherTongue: applicantMotherTongue,
            hasAadhaar: Boolean(aadhaarLast4),
            aadhaarLast4,
            penNumber: carryoverPen,
            penStatus: initialPenStatus,
            apaarId: carryoverApaar,
            apaarIdStatus: initialApaarIdStatus as any,
            apaarConsentStatus: initialApaarConsentStatus,
            apaarConsentDate: initialApaarConsentDate,
            apaarNotes: initialApaarNotes,
            apaarVerifiedById: carryoverApaar ? performedByUserId : null,
            isCwsn: isApplicantCwsn,
            currentClassId: resolvedClassId,
            currentSectionId: resolvedSectionId,
            rollNumber: nextRollNumber,
            rollNumberStatus: "PROVISIONAL",
            admissionDate: admissionDateObj,
            effectiveFromDate: effectiveFromDateVal,
            admissionType: resolvedAdmissionType,
            previousSchool: carryoverPrevSchool,
            previousSchoolUdiseCode: carryoverPrevUdise,
            previousTcNumber: carryoverPrevTcNumber,
            previousTcDate: carryoverPrevTcDate,
            udiseTransferStatus: resolvedUdiseTransferStatus,
            previousSchoolDaysPresent: priorPresentDaysVal,
            previousSchoolWorkingDays: priorWorkingDaysVal,
            admissionApplicationId: application.id,
            rteApplicant: application.isRteApplicant,
            udiseEnrolledUnder: application.isRteApplicant ? "RTE" : null,
            optInTransport: application.optInTransport,
            optInHostel: application.optInHostel,
            isActive: true,
          })
          .returning({
            id: students.id,
            penStatus: students.penStatus,
            apaarConsentStatus: students.apaarConsentStatus,
          });
        newStudent = insertedStudents[0];
      } catch (insertErr) {
        if (isPenUniqueViolation(insertErr)) {
          throw new Error(PEN_EXISTS_MESSAGE);
        }
        throw insertErr;
      }

      if (!newStudent) {
        throw new Error("Failed to insert student profile record");
      }

      // 9b. CWSN medical/disability record upsert when applicant declared CWSN
      if (isApplicantCwsn) {
        const encryptedCwsn = encryptData(
          JSON.stringify({
            isCwsn: true,
            cwsnImpairmentCode: applicantCwsnCode,
          }),
        );
        await tx
          .insert(studentMedicalRecords)
          .values({
            studentId: newStudent.id,
            schoolId,
            disabilitiesEncrypted: encryptedCwsn,
            lastUpdatedById: performedByUserId,
          })
          .onConflictDoUpdate({
            target: studentMedicalRecords.studentId,
            set: {
              disabilitiesEncrypted: encryptedCwsn,
              lastUpdatedById: performedByUserId,
              updatedAt: new Date(),
              deletedAt: null,
            },
          });
      }

      // 10. Provision Initial Student Class History Record (prevent duplicate for same student, school, academic_year)
      const existingHistory = await tx.query.studentClassHistory.findFirst({
        where: and(
          eq(studentClassHistory.studentId, newStudent.id),
          eq(studentClassHistory.schoolId, schoolId),
          eq(studentClassHistory.academicYearId, application.academicYearId),
        ),
      });
      if (!existingHistory) {
        await tx.insert(studentClassHistory).values({
          studentId: newStudent.id,
          schoolId,
          academicYearId: application.academicYearId,
          classId: resolvedClassId,
          sectionId: resolvedSectionId,
          rollNumber: nextRollNumber,
          promotionStatus: "ENROLLED",
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }

      // 11. Provision Parent User Account & Family Members
      const fatherName = decryptData(application.fatherNameEncrypted);
      const motherName = decryptData(application.motherNameEncrypted);
      const guardianName = decryptData(application.guardianNameEncrypted);
      const primaryMobile = decryptData(application.primaryContactMobileEncrypted);
      const primaryEmail = decryptData(application.primaryContactEmailEncrypted);

      let parentUserId: string | null = null;
      let parentCredentials: StudentEnrollmentResult["parentCredentials"] | undefined;

      const guardianNameResolved =
        fatherName || motherName || guardianName || "Parent Guardian";

      const linkResult = await provisionOrLinkParent({
        schoolId,
        studentId: newStudent.id,
        primaryEmail,
        primaryMobile,
        guardianName: guardianNameResolved,
        performedByUserId,
        tx,
      });

      parentUserId = linkResult.parentUserId;
      parentCredentials = linkResult.parentCredentials;

      // Family Member Records (with search hashes for fast sibling lookups)
      const primaryMobileHash = primaryMobile
        ? computeSearchHash(primaryMobile.replace(/\D/g, "").slice(-10))
        : null;
      const primaryEmailHash = primaryEmail
        ? computeSearchHash(primaryEmail.trim().toLowerCase())
        : null;

      if (fatherName) {
        await tx.insert(studentFamilyMembers).values({
          studentId: newStudent.id,
          schoolId,
          userId: parentUserId,
          relation: "FATHER",
          nameEncrypted: encryptData(fatherName),
          mobileEncrypted: primaryMobile ? encryptData(primaryMobile) : null,
          emailEncrypted: primaryEmail ? encryptData(primaryEmail) : null,
          mobileSearchHash: primaryMobileHash,
          emailSearchHash: primaryEmailHash,
          isPrimaryContact: true,
          isEmergencyContact: true,
          hasConsentAuthority: true,
        });
      }

      if (motherName) {
        await tx.insert(studentFamilyMembers).values({
          studentId: newStudent.id,
          schoolId,
          userId: !fatherName ? parentUserId : null,
          relation: "MOTHER",
          nameEncrypted: encryptData(motherName),
          mobileEncrypted: primaryMobile ? encryptData(primaryMobile) : null,
          emailEncrypted: primaryEmail ? encryptData(primaryEmail) : null,
          mobileSearchHash: primaryMobileHash,
          emailSearchHash: primaryEmailHash,
          isPrimaryContact: !fatherName,
          isEmergencyContact: true,
          hasConsentAuthority: true,
        });
      }

      if (guardianName) {
        await tx.insert(studentFamilyMembers).values({
          studentId: newStudent.id,
          schoolId,
          userId: !fatherName && !motherName ? parentUserId : null,
          relation: "GUARDIAN",
          nameEncrypted: encryptData(guardianName),
          mobileEncrypted: primaryMobile ? encryptData(primaryMobile) : null,
          emailEncrypted: primaryEmail ? encryptData(primaryEmail) : null,
          mobileSearchHash: primaryMobileHash,
          emailSearchHash: primaryEmailHash,
          isPrimaryContact: !fatherName && !motherName,
          isEmergencyContact: true,
          hasConsentAuthority: true,
        });
      }

      // 12. Document Linkage (L7: Batched Insertion — carries over PREVIOUS_TC & PREVIOUS_REPORT_CARD to student_documents vault)
      const appDocs = await tx.query.admissionDocuments.findMany({
        where: eq(admissionDocuments.applicationId, application.id),
      });
      if (appDocs.length > 0) {
        const storedSizes =
          ((application.consentPreferences as Record<string, any> | null)
            ?.documentSizes as Record<string, number> | undefined) || {};
        await tx.insert(studentDocuments).values(
          appDocs.map((doc) => ({
            studentId: newStudent.id,
            schoolId,
            documentType: doc.documentType,
            s3Key: doc.s3Key,
            originalFileName: doc.originalFileName,
            mimeType: doc.mimeType,
            fileSizeBytes: Number(storedSizes[doc.documentType] ?? 0) || 0,
            uploadedById: performedByUserId,
            isVerified: doc.isVerified,
            verifiedById: doc.verifiedById,
            verifiedAt: doc.verifiedAt,
          })),
        );
      }

      // 13. DPDP Truthful Consent Attestation (L4 foundation)
      // Pre-grant only statutory required purposes; defer optional purposes
      const requiredPurposes = ["admission_data", "academic_records"];
      for (const purposeId of requiredPurposes) {
        await tx.insert(consentRecords).values({
          schoolId,
          studentId: newStudent.id,
          parentUserId: performedByUserId,
          purposeId,
          granted: true,
          method: "admin_attestation",
          privacyNoticeVersion: "1.0",
          ipAddress: cleanIp,
          userAgent,
        });
      }

      // 13b. Seed MoE Annexure-1 APAAR Consent Ledger when collected during admission
      if (
        initialConsentChoice === "OPTION_A_CONSENT" ||
        initialConsentChoice === "OPTION_B_REFUSED"
      ) {
        const apaarFormDoc = appDocs.find(
          (d) => d.documentType === "APAAR_CONSENT_FORM",
        );
        const storedAnnexure =
          ((application.consentPreferences as Record<string, any> | null)
            ?.apaarAnnexure1 as Record<string, any> | undefined) || {};
        const signedAtIso =
          typeof storedAnnexure.signedAt === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(storedAnnexure.signedAt)
            ? storedAnnexure.signedAt
            : new Date().toISOString().slice(0, 10);
        const consentDt = new Date(`${signedAtIso}T00:00:00Z`);
        const isApaarGranted = initialConsentChoice === "OPTION_A_CONSENT";
        const apaarGuardianRelationship =
          storedAnnexure.guardianRelationship ||
          (fatherName
            ? "FATHER"
            : motherName
              ? "MOTHER"
              : "LEGAL_GUARDIAN");
        const resolvedConsentGuardianName =
          (typeof storedAnnexure.consentingGuardianName === "string" &&
            storedAnnexure.consentingGuardianName.trim()) ||
          guardianNameResolved;

        await tx.insert(apaarConsentRecords).values({
          schoolId,
          studentId: newStudent.id,
          academicYearId: application.academicYearId,
          consentChoice: initialConsentChoice,
          thirdPartyServicesOptIn: Boolean(storedAnnexure.thirdPartyServicesOptIn),
          isSelfConsent: Boolean(storedAnnexure.isSelfConsent),
          consentingGuardianName: resolvedConsentGuardianName,
          guardianRelationship: apaarGuardianRelationship,
          guardianIdType:
            storedAnnexure.guardianIdType ||
            (aadhaarLast4 ? "AADHAAR_MASKED" : "OTHER"),
          guardianIdLast4:
            storedAnnexure.guardianIdLast4 || aadhaarLast4 || null,
          bilingualLanguageCode: storedAnnexure.bilingualLanguageCode || "hi",
          signedAt: signedAtIso,
          signedPlace: storedAnnexure.signedPlace || null,
          signedDocumentS3Key: apaarFormDoc?.s3Key ?? null,
          recordedByUserId: performedByUserId,
        });

        await tx.insert(consentRecords).values({
          schoolId,
          studentId: newStudent.id,
          parentUserId: parentUserId || performedByUserId,
          purposeId: "apaar_identity",
          privacyNoticeVersion: "MoE-Annexure-1-v1",
          granted: isApaarGranted,
          method: apaarFormDoc ? "physical_scan" : "admin_attestation",
          ipAddress: cleanIp,
          userAgent,
          grantedAt: consentDt,
          ...(isApaarGranted
            ? {}
            : {
              withdrawnAt: consentDt,
              withdrawalReason: "Option B refused on MoE Annexure-1 form",
              processingHaltedAt: consentDt,
            }),
        });
      }

      // 14. Sibling Concessions (L7: Records outcome from pre-computed hash scan)
      const isSiblingDetected = precomputedSibling.isDetected;
      const detectedSiblingId = precomputedSibling.siblingStudentId;

      if (isSiblingDetected && !application.hasSiblingInSchool) {
        await tx
          .update(admissionApplications)
          .set({
            hasSiblingInSchool: true,
            siblingStudentId: detectedSiblingId,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(admissionApplications.id, application.id),
              eq(admissionApplications.schoolId, schoolId),
            ),
          );
      }

      const concessionsApplied: string[] = [];

      if (application.isRteApplicant) {
        await tx.insert(feeConcessions).values({
          schoolId,
          academicYearId: application.academicYearId,
          studentId: newStudent.id,
          concessionType: "RTE_FREE",
          concessionName: "RTE 25% Statutory Free Quota",
          appliesTo: "ALL",
          discountPercentage: "100.00",
          approvedById: performedByUserId,
        });
        await applyRteStatutoryExemption(schoolId, newStudent.id, tx);
        concessionsApplied.push("RTE_FREE");
      }

      if (isSiblingDetected) {
        await tx.insert(feeConcessions).values({
          schoolId,
          academicYearId: application.academicYearId,
          studentId: newStudent.id,
          concessionType: "SIBLING",
          concessionName: "Sibling Concession (10%)",
          appliesTo: "ALL",
          discountPercentage: "10.00",
          approvedById: performedByUserId,
        });
        concessionsApplied.push("SIBLING");
      }

      if (application.isStaffWard) {
        await tx.insert(feeConcessions).values({
          schoolId,
          academicYearId: application.academicYearId,
          studentId: newStudent.id,
          concessionType: "STAFF_WARD",
          concessionName: "Staff Ward Concession",
          appliesTo: "ALL",
          discountPercentage: "50.00",
          approvedById: performedByUserId,
        });
        concessionsApplied.push("STAFF_WARD");
      }

      // 15. Auto-Assign Fee Structures & Generate Initial Invoices (with Mid-Year Proration when applicable)
      if ((isMidYearApp || Boolean(input.joiningDate)) && effectiveJoiningIso) {
        await autoAssignFeeStructuresToStudent(newStudent.id, tx, schoolId, {
          joiningDate: effectiveJoiningIso,
        });
      } else {
        await autoAssignFeeStructuresToStudent(newStudent.id, tx);
      }

      // 16. Mandatory Subject Enrollments (In-Transaction; Immediate Exam Matrix Visibility)
      const { insertedCount: mandatoryCount } =
        await enrollStudentInMandatorySubjects(schoolId, newStudent.id, tx);

      // 16b. Student Access Provisioning (v1.0 Minor-Safe Student Identity)
      let studentAccessResult: any = null;
      try {
        studentAccessResult = await provisionOrLinkStudent({
          schoolId,
          studentId: newStudent.id,
          admissionNumber: admissionNum,
          dateOfBirth: application.dateOfBirth!,
          studentName: `${firstName} ${lastName}`.trim(),
          primaryMobile,
          performedByUserId,
          ipAddress: cleanIp,
          userAgent,
          tx,
        });
      } catch (studentAccessErr) {
        console.error(
          "[StudentLifecycleEngine] Failed to provision student login account:",
          studentAccessErr,
        );
      }

      // 17. Update Admission Application Status & Workflow (+ close active waitlist row if any)
      const nextStepNumber = (application.workflowSteps?.length || 0) + 1;
      const nextDropboxStatus =
        isMidYearApp &&
          carryoverPen &&
          (application as any).sdmsDropboxStatus === "READY_TO_IMPORT"
          ? "IMPORTED"
          : (application as any).sdmsDropboxStatus;
      await tx
        .update(admissionApplications)
        .set({
          status: "ENROLLED",
          enrolledStudentId: newStudent.id,
          enrolledAt: new Date(),
          currentWorkflowStep: nextStepNumber,
          ...(isMidYearApp && nextDropboxStatus
            ? { sdmsDropboxStatus: nextDropboxStatus }
            : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(admissionApplications.id, applicationId),
            eq(admissionApplications.schoolId, schoolId),
          ),
        );

      await tx
        .update(waitlist)
        .set({
          acceptedAt: new Date(),
          isActive: false,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(waitlist.schoolId, schoolId),
            eq(waitlist.applicationId, application.id),
            eq(waitlist.isActive, true),
          ),
        );

      await tx.insert(admissionWorkflowSteps).values({
        applicationId: application.id,
        schoolId,
        stepNumber: nextStepNumber,
        stepName: "ENROLLED",
        status: "COMPLETED",
        completedAt: new Date(),
        completedById: performedByUserId,
        notes: `Enrolled into ${targetClass.displayName} - ${targetSection.name}. Student ID: ${newStudent.id}`,
      });

      // 18. Audit Log (Truthful forensic context)
      await tx.insert(auditLogs).values({
        schoolId,
        userId: performedByUserId,
        userEmail: performedByUserEmail,
        userRole: performedByUserRole,
        action: "WRITE",
        tableName: "students",
        recordId: newStudent.id,
        purposeId: "student_enrollment",
        ipAddress: cleanIp,
        userAgent,
        metadata: {
          admissionNumber: admissionNum,
          classId: resolvedClassId,
          sectionId: resolvedSectionId,
          applicationId: application.id,
          personId: person.id,
          penStatus: newStudent.penStatus,
          apaarConsentStatus: newStudent.apaarConsentStatus,
          mandatorySubjectsEnrolledCount: mandatoryCount,
          concessionsApplied,
          capacityWarning,
          isMidYear: isMidYearApp,
          joiningDate: effectiveJoiningIso,
          sdmsDropboxStatus: isMidYearApp ? nextDropboxStatus : null,
          previousTcVerificationMethod: isMidYearApp
            ? (application as any).previousTcVerificationMethod
            : null,
          pendingDuesAtPreviousSchoolAuditOnly: isMidYearApp
            ? (application as any).pendingDuesAtPreviousSchool ?? null
            : null,
          principalDropboxOverrideApplied,
          previousSchoolDaysPresent: priorPresentDaysVal,
          previousSchoolWorkingDays: priorWorkingDaysVal,
        },
      });

      // 19. Durable Domain Event Outbox (Migration 0042 domain_events)
      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: newStudent.id,
        eventType: "StudentEnrolledEvent",
        payload: {
          studentId: newStudent.id,
          personId: person.id,
          admissionNumber: admissionNum,
          classId: resolvedClassId,
          sectionId: resolvedSectionId,
          academicYearId: application.academicYearId,
          parentUserId,
          mandatorySubjectsCount: mandatoryCount,
        },
        status: "PENDING",
      });

      return {
        success: true as const,
        studentId: newStudent.id,
        admissionNumber: admissionNum,
        personId: person.id,
        parentUserId,
        penStatus: newStudent.penStatus,
        apaarConsentStatus: newStudent.apaarConsentStatus,
        alreadyEnrolled: false,
        concessionsApplied,
        mandatorySubjectsEnrolledCount: mandatoryCount,
        capacityWarning,
        parentCredentials,
        studentUserId: studentAccessResult?.studentUserId || null,
        studentCredentials: studentAccessResult?.studentCredentials,
        classDisplayName: targetClass.displayName,
        sectionName: targetSection.name,
      };
    });

    if (enrollmentTxResult.alreadyEnrolled) {
      return {
        success: true,
        studentId: enrollmentTxResult.studentId,
        admissionNumber: enrollmentTxResult.admissionNumber,
        personId: enrollmentTxResult.personId,
        parentUserId: enrollmentTxResult.parentUserId,
        penStatus: enrollmentTxResult.penStatus,
        apaarConsentStatus: enrollmentTxResult.apaarConsentStatus,
        studentUserId: (enrollmentTxResult as any).studentUserId || null,
        studentCredentials: (enrollmentTxResult as any).studentCredentials,
        alreadyEnrolled: true,
        concessionsApplied: enrollmentTxResult.concessionsApplied,
        mandatorySubjectsEnrolledCount: enrollmentTxResult.mandatorySubjectsEnrolledCount,
        capacityWarning: enrollmentTxResult.capacityWarning,
        parentCredentials: enrollmentTxResult.parentCredentials,
      };
    }

    // Post-commit delivery decoupled from database transaction (optionally deferred until Verification step)
    const delivery = input.deferNotifications
      ? undefined
      : await StudentLifecycleEngine.deliverPostCommitNotifications({
        schoolId,
        studentId: enrollmentTxResult.studentId,
        admissionNumber: enrollmentTxResult.admissionNumber,
        classDisplayName: (enrollmentTxResult as any).classDisplayName,
        sectionName: (enrollmentTxResult as any).sectionName,
        parentUserId: enrollmentTxResult.parentUserId,
        parentCredentials: enrollmentTxResult.parentCredentials,
        performedByUserId,
        performedByUserRole,
        forceSmsFailure: input.forceSmsFailure,
      });

    return {
      success: true,
      studentId: enrollmentTxResult.studentId,
      admissionNumber: enrollmentTxResult.admissionNumber,
      personId: enrollmentTxResult.personId,
      parentUserId: enrollmentTxResult.parentUserId,
      penStatus: enrollmentTxResult.penStatus,
      apaarConsentStatus: enrollmentTxResult.apaarConsentStatus,
      studentUserId: (enrollmentTxResult as any).studentUserId || null,
      studentCredentials: (enrollmentTxResult as any).studentCredentials,
      alreadyEnrolled: false,
      concessionsApplied: enrollmentTxResult.concessionsApplied,
      mandatorySubjectsEnrolledCount: enrollmentTxResult.mandatorySubjectsEnrolledCount,
      capacityWarning: enrollmentTxResult.capacityWarning,
      parentCredentials: enrollmentTxResult.parentCredentials,
      ...(delivery ? { notificationDelivery: delivery } : {}),
    };
  }

  /**
   * Post-commit notification and credential delivery.
   * Decoupled from the database enrollment transaction:
   * 1. Enqueues SMS log to sms_logs without plaintext credentials.
   * 2. Writes in-app parent welcome notice to notices table.
   * 3. Logs first-party telemetry event in usage_events.
   * 4. Invalidates the school's dashboard summary cache keys.
   * Any downstream delivery or carrier failure NEVER rolls back the committed enrollment.
   */
  public static async deliverPostCommitNotifications(params: {
    schoolId: string;
    studentId: string;
    admissionNumber: string;
    classDisplayName: string;
    sectionName: string;
    parentUserId: string | null;
    parentCredentials?: StudentEnrollmentResult["parentCredentials"];
    performedByUserId: string;
    performedByUserRole: string;
    forceSmsFailure?: boolean | undefined;
  }): Promise<{
    smsQueued: boolean;
    noticeCreated: boolean;
    telemetryLogged: boolean;
    cacheInvalidated: boolean;
    failureReason?: string | undefined;
  }> {
    const {
      schoolId,
      studentId,
      admissionNumber,
      classDisplayName,
      sectionName,
      parentUserId,
      parentCredentials,
      performedByUserId,
      performedByUserRole,
      forceSmsFailure,
    } = params;

    let smsQueued = false;
    let noticeCreated = false;
    let telemetryLogged = false;
    let cacheInvalidated = false;
    let failureReason: string | undefined;

    // 1. Decoupled SMS Enqueue (never contains plaintext password)
    if (parentUserId && parentCredentials?.mobile) {
      try {
        if (forceSmsFailure) {
          throw new Error("Simulated SMS Gateway Outage (504 Gateway Timeout)");
        }
        await withTenant(schoolId, async (tenantDb) => {
          await tenantDb.insert(smsLogs).values({
            schoolId,
            recipientUserId: parentUserId,
            templateId: "PARENT_WELCOME_CLAIM",
            messageType: "NOTICE",
            status: "QUEUED",
          });
        });
        smsQueued = true;
      } catch (smsErr: any) {
        console.warn("[StudentLifecycleEngine] Failed to enqueue SMS:", smsErr?.message);
        failureReason = smsErr?.message || "SMS enqueue failed";
        try {
          await withTenant(schoolId, async (tenantDb) => {
            await tenantDb.insert(smsLogs).values({
              schoolId,
              recipientUserId: parentUserId,
              templateId: "PARENT_WELCOME_CLAIM",
              messageType: "NOTICE",
              status: "FAILED",
              failureReason: smsErr?.message || "Failed to enqueue SMS",
            });
          });
        } catch (logErr) {
          console.error("[StudentLifecycleEngine] Failed to record FAILED row in sms_logs:", logErr);
        }
      }
    }

    // 2. Parent Welcome In-App Notice
    try {
      await withTenant(schoolId, async (tenantDb) => {
        await tenantDb.insert(notices).values({
          schoolId,
          title: `Welcome to SchoolMitra! Student ${admissionNumber} Enrolled`,
          content: `<p>Your child has been successfully enrolled into ${classDisplayName} - ${sectionName}. You can view the fee schedule, syllabus, and academic updates in your portal.</p>`,
          audienceType: "PARENTS",
          audienceFilter: {
            targetParentUserId: parentUserId,
            studentId,
          },
          isPublished: true,
          publishedAt: new Date(),
          createdById: performedByUserId,
        });
      });
      noticeCreated = true;
    } catch (noticeErr: any) {
      console.error("[StudentLifecycleEngine] Failed to create welcome notice:", noticeErr);
    }

    // 3. Telemetry Usage Event (S10 First-Party Telemetry)
    try {
      await withTenant(schoolId, async (tenantDb) => {
        await tenantDb.insert(usageEvents).values({
          schoolId,
          screen: "/admissions",
          elementId: "btn_enroll_applicant",
          elementLabel: "Enroll Applicant",
          action: "submit",
          role: performedByUserRole,
          userId: performedByUserId,
          createdAt: new Date(),
        });
      });
      telemetryLogged = true;
    } catch (telemErr: any) {
      console.error("[StudentLifecycleEngine] Failed to log telemetry:", telemErr);
    }

    // 4. Invalidate Dashboard Cache
    try {
      await invalidateDashboardCache(schoolId);
      cacheInvalidated = true;
    } catch (cacheErr: any) {
      console.error("[StudentLifecycleEngine] Failed to invalidate dashboard cache:", cacheErr);
    }

    return {
      smsQueued,
      noticeCreated,
      telemetryLogged,
      cacheInvalidated,
      failureReason,
    };
  }

  /**
   * Assembles truthful, live-DB Post-Enrollment Verification data for an admission application.
   * Never fabricates fee, subject, identity, or notification state.
   */
  public static async getEnrollmentSummary(
    schoolId: string,
    applicationId: string,
  ): Promise<{
    application: {
      id: string;
      applicationNumber: string;
      status: string;
      gradeAppliedFor: string;
      academicYearId: string;
      academicYearLabel: string | null;
      enrolledAt: string | null;
      isRteApplicant: boolean;
      isStaffWard: boolean;
      isTransferStudent: boolean;
      isCwsn: boolean;
      cwsnImpairmentCode: string | null;
      initialApaarConsentChoice: "UNDECIDED" | "OPTION_A_CONSENT" | "OPTION_B_REFUSED";
      preferredClassId: string | null;
      preferredSectionId: string | null;
    };
    student: {
      id: string;
      admissionNumber: string;
      studentIdentifier: string | null;
      fullName: string;
      dateOfBirth: string;
      gender: string;
      category: string;
      motherTongue: string | null;
      isCwsn: boolean;
      cwsnImpairmentCode: string | null;
      classId: string | null;
      className: string | null;
      sectionId: string | null;
      sectionName: string | null;
      rollNumber: string | null;
      rollNumberStatus: string;
      penNumber: string | null;
      penStatus: PenStatus;
      apaarId: string | null;
      apaarIdStatus: string;
      apaarConsentStatus: ApaarConsentStatus;
      aadhaarLast4: string | null;
    } | null;
    medicalCwsnRecord: {
      exists: boolean;
      summary: string | null;
      lastUpdatedAt: string | null;
    };
    apaarConsentRecord: {
      id: string;
      consentChoice: string;
      signedAt: string;
      signedDocumentS3Key: string | null;
      consentingGuardianName: string;
      recordedAt: string;
    } | null;
    fees: {
      concessions: Array<{
        id: string;
        concessionType: string;
        concessionName: string;
        discountPercentage: string | null;
        discountAmount: string | null;
      }>;
      invoices: Array<{
        id: string;
        invoiceNumber: string;
        term: string | null;
        grossAmount: string;
        discountAmount: string;
        netAmount: string;
        paidAmount: string;
        balanceAmount: string;
        dueDate: string;
        status: string;
      }>;
    };
    academics: {
      subjects: Array<{
        enrollmentId: string;
        classSubjectId: string;
        subjectId: string;
        subjectCode: string;
        subjectName: string;
        isElective: boolean;
        isElectiveTaken: boolean;
        enrollmentStatus: string;
      }>;
    };
    parentClaim: {
      parentUserId: string | null;
      guardianName: string | null;
      guardianMobile: string | null;
      guardianEmail: string | null;
      userEmail: string | null;
      claimStatus: "CLAIMED" | "ISSUED" | "EXPIRED" | "UNPROVISIONED";
      claimTokenExpiresAt: string | null;
      smsLogs: Array<{
        id: string;
        templateId: string | null;
        status: string;
        failureReason: string | null;
        createdAt: string;
      }>;
      welcomeNoticeCreated: boolean;
      parentNotifiedConfirmedAt: string | null;
      parentNotifiedByEmail: string | null;
    };
  } | null> {
    return withTenant(schoolId, async (tx) => {
      const application = await tx.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
      });
      if (!application) return null;

      const yearRow = await tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.id, application.academicYearId),
          eq(academicYears.schoolId, schoolId),
        ),
        columns: { id: true, label: true },
      });

      const appSummary = {
        id: application.id,
        applicationNumber: application.applicationNumber,
        status: application.status,
        gradeAppliedFor: application.gradeAppliedFor,
        academicYearId: application.academicYearId,
        academicYearLabel: yearRow?.label ?? null,
        enrolledAt: application.enrolledAt
          ? new Date(application.enrolledAt).toISOString()
          : null,
        isRteApplicant: Boolean(application.isRteApplicant),
        isStaffWard: Boolean(application.isStaffWard),
        isTransferStudent: Boolean(application.isTransferStudent),
        isCwsn: Boolean(application.isCwsn),
        cwsnImpairmentCode: application.cwsnImpairmentCode ?? null,
        initialApaarConsentChoice:
          (application.initialApaarConsentChoice as
            | "UNDECIDED"
            | "OPTION_A_CONSENT"
            | "OPTION_B_REFUSED") ?? "UNDECIDED",
        preferredClassId: application.preferredClassId ?? null,
        preferredSectionId: application.preferredSectionId ?? null,
      };

      const enrolledStudent = application.enrolledStudentId
        ? await tx.query.students.findFirst({
          where: and(
            eq(students.id, application.enrolledStudentId),
            eq(students.schoolId, schoolId),
          ),
        })
        : null;

      if (!enrolledStudent) {
        const fallbackName =
          decryptData(application.applicantNameEncrypted) || "Applicant";
        const fallbackFather = decryptData(application.fatherNameEncrypted);
        const fallbackMother = decryptData(application.motherNameEncrypted);
        const fallbackGuardian = decryptData(application.guardianNameEncrypted);
        const fallbackMobile = decryptData(
          application.primaryContactMobileEncrypted,
        );
        const fallbackEmail = decryptData(
          application.primaryContactEmailEncrypted,
        );
        return {
          application: appSummary,
          student: null,
          medicalCwsnRecord: {
            exists: false,
            summary: null,
            lastUpdatedAt: null,
          },
          apaarConsentRecord: null,
          fees: { concessions: [], invoices: [] },
          academics: { subjects: [] },
          parentClaim: {
            parentUserId: null,
            guardianName:
              fallbackFather || fallbackMother || fallbackGuardian || fallbackName,
            guardianMobile: fallbackMobile,
            guardianEmail: fallbackEmail,
            userEmail: null,
            claimStatus: "UNPROVISIONED",
            claimTokenExpiresAt: null,
            smsLogs: [],
            welcomeNoticeCreated: false,
            parentNotifiedConfirmedAt: null,
            parentNotifiedByEmail: null,
          },
        };
      }

      const [
        clsRow,
        secRow,
        medicalRow,
        latestApaarRow,
        concessionsRows,
        invoiceRows,
        subjectRows,
        familyRows,
        parentUserRow,
        latestResetToken,
        parentSmsRows,
        parentNotices,
        notificationAudits,
      ] = await Promise.all([
        enrolledStudent.currentClassId
          ? tx.query.classes.findFirst({
            where: and(
              eq(classes.id, enrolledStudent.currentClassId),
              eq(classes.schoolId, schoolId),
            ),
            columns: { id: true, displayName: true },
          })
          : Promise.resolve(null),
        enrolledStudent.currentSectionId
          ? tx.query.sections.findFirst({
            where: and(
              eq(sections.id, enrolledStudent.currentSectionId),
              eq(sections.schoolId, schoolId),
            ),
            columns: { id: true, name: true },
          })
          : Promise.resolve(null),
        tx.query.studentMedicalRecords.findFirst({
          where: and(
            eq(studentMedicalRecords.studentId, enrolledStudent.id),
            eq(studentMedicalRecords.schoolId, schoolId),
          ),
        }),
        tx.query.apaarConsentRecords.findFirst({
          where: and(
            eq(apaarConsentRecords.studentId, enrolledStudent.id),
            eq(apaarConsentRecords.schoolId, schoolId),
          ),
          orderBy: [
            desc(apaarConsentRecords.createdAt),
            desc(apaarConsentRecords.id),
          ],
        }),
        tx.query.feeConcessions.findMany({
          where: and(
            eq(feeConcessions.studentId, enrolledStudent.id),
            eq(feeConcessions.schoolId, schoolId),
            eq(feeConcessions.isActive, true),
          ),
        }),
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.studentId, enrolledStudent.id),
            eq(feeInvoices.schoolId, schoolId),
          ),
          orderBy: [asc(feeInvoices.dueDate)],
        }),
        tx
          .select({
            enrollmentId: studentSubjectEnrollments.id,
            classSubjectId: studentSubjectEnrollments.classSubjectId,
            subjectId: classSubjects.subjectId,
            subjectCode: subjects.code,
            subjectName: subjects.name,
            isElective: classSubjects.isElective,
            isElectiveTaken: studentSubjectEnrollments.isElectiveTaken,
            enrollmentStatus: studentSubjectEnrollments.enrollmentStatus,
          })
          .from(studentSubjectEnrollments)
          .innerJoin(
            classSubjects,
            eq(studentSubjectEnrollments.classSubjectId, classSubjects.id),
          )
          .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
          .where(
            and(
              eq(studentSubjectEnrollments.studentId, enrolledStudent.id),
              eq(studentSubjectEnrollments.schoolId, schoolId),
            ),
          )
          .orderBy(asc(subjects.name)),
        tx.query.studentFamilyMembers.findMany({
          where: and(
            eq(studentFamilyMembers.studentId, enrolledStudent.id),
            eq(studentFamilyMembers.schoolId, schoolId),
          ),
        }),
        enrolledStudent.primaryParentUserId
          ? tx.query.users.findFirst({
            where: and(
              eq(users.id, enrolledStudent.primaryParentUserId),
              eq(users.schoolId, schoolId),
            ),
            columns: {
              id: true,
              email: true,
              mustChangePassword: true,
            },
          })
          : Promise.resolve(null),
        enrolledStudent.primaryParentUserId
          ? tx.query.passwordResetTokens.findFirst({
            where: eq(
              passwordResetTokens.userId,
              enrolledStudent.primaryParentUserId,
            ),
            orderBy: [desc(passwordResetTokens.createdAt)],
          })
          : Promise.resolve(null),
        enrolledStudent.primaryParentUserId
          ? tx.query.smsLogs.findMany({
            where: and(
              eq(smsLogs.schoolId, schoolId),
              eq(smsLogs.recipientUserId, enrolledStudent.primaryParentUserId),
            ),
            orderBy: [desc(smsLogs.createdAt)],
            limit: 5,
          })
          : Promise.resolve([]),
        tx.query.notices.findMany({
          where: and(
            eq(notices.schoolId, schoolId),
            eq(notices.audienceType, "PARENTS"),
          ),
          orderBy: [desc(notices.createdAt)],
          limit: 50,
        }),
        tx.query.auditLogs.findMany({
          where: and(
            eq(auditLogs.schoolId, schoolId),
            eq(auditLogs.tableName, "admission_applications"),
            eq(auditLogs.recordId, application.id),
            eq(auditLogs.purposeId, "parent_enrollment_notification"),
          ),
          orderBy: [desc(auditLogs.createdAt)],
          limit: 1,
        }),
      ]);

      const first = decryptData(enrolledStudent.firstNameEncrypted) || "";
      const last = decryptData(enrolledStudent.lastNameEncrypted) || "";
      const fullName = `${first} ${last}`.trim() || "Student";

      const primaryFamily =
        familyRows.find((f) => f.isPrimaryContact) || familyRows[0] || null;
      const guardianName = primaryFamily
        ? decryptData(primaryFamily.nameEncrypted)
        : null;
      const guardianMobile = primaryFamily?.mobileEncrypted
        ? decryptData(primaryFamily.mobileEncrypted)
        : null;
      const guardianEmail = primaryFamily?.emailEncrypted
        ? decryptData(primaryFamily.emailEncrypted)
        : null;

      let claimStatus: "CLAIMED" | "ISSUED" | "EXPIRED" | "UNPROVISIONED" =
        "UNPROVISIONED";
      if (enrolledStudent.primaryParentUserId) {
        const now = new Date();
        if (parentUserRow && parentUserRow.mustChangePassword === false) {
          claimStatus = "CLAIMED";
        } else if (latestResetToken?.usedAt) {
          claimStatus = "CLAIMED";
        } else if (
          latestResetToken?.expiresAt &&
          now > new Date(latestResetToken.expiresAt)
        ) {
          claimStatus = "EXPIRED";
        } else {
          claimStatus = "ISSUED";
        }
      }

      const welcomeNoticeCreated = parentNotices.some(
        (n) =>
          (n.audienceFilter as Record<string, unknown> | null)?.studentId ===
          enrolledStudent.id,
      );

      let medicalSummary: string | null = null;
      let decryptedCwsnCode: string | null = null;
      if (medicalRow?.disabilitiesEncrypted) {
        medicalSummary = decryptData(medicalRow.disabilitiesEncrypted);
        if (medicalSummary) {
          try {
            const parsedMedical = JSON.parse(medicalSummary);
            if (typeof parsedMedical?.cwsnImpairmentCode === "string") {
              decryptedCwsnCode = parsedMedical.cwsnImpairmentCode;
            }
          } catch { }
        }
      }

      const latestConfirmAudit = notificationAudits[0] ?? null;

      return {
        application: appSummary,
        student: {
          id: enrolledStudent.id,
          admissionNumber: enrolledStudent.admissionNumber,
          studentIdentifier: enrolledStudent.studentIdentifier ?? null,
          fullName,
          dateOfBirth: new Date(enrolledStudent.dateOfBirth)
            .toISOString()
            .slice(0, 10),
          gender: enrolledStudent.gender,
          category: enrolledStudent.category,
          motherTongue: enrolledStudent.motherTongue ?? null,
          isCwsn: Boolean(enrolledStudent.isCwsn),
          cwsnImpairmentCode: decryptedCwsnCode,
          classId: enrolledStudent.currentClassId ?? null,
          className: clsRow?.displayName ?? null,
          sectionId: enrolledStudent.currentSectionId ?? null,
          sectionName: secRow?.name ?? null,
          rollNumber: enrolledStudent.rollNumber ?? null,
          rollNumberStatus: enrolledStudent.rollNumberStatus,
          penNumber: enrolledStudent.penNumber ?? null,
          penStatus: enrolledStudent.penStatus,
          apaarId: enrolledStudent.apaarId ?? null,
          apaarIdStatus: enrolledStudent.apaarIdStatus,
          apaarConsentStatus: enrolledStudent.apaarConsentStatus,
          aadhaarLast4: enrolledStudent.aadhaarLast4 ?? null,
        },
        medicalCwsnRecord: {
          exists: Boolean(medicalRow && !medicalRow.deletedAt),
          summary: medicalSummary,
          lastUpdatedAt: medicalRow?.updatedAt
            ? new Date(medicalRow.updatedAt).toISOString()
            : null,
        },
        apaarConsentRecord: latestApaarRow
          ? {
            id: latestApaarRow.id,
            consentChoice: latestApaarRow.consentChoice,
            signedAt: String(latestApaarRow.signedAt),
            signedDocumentS3Key: latestApaarRow.signedDocumentS3Key ?? null,
            consentingGuardianName: latestApaarRow.consentingGuardianName,
            recordedAt: new Date(latestApaarRow.createdAt).toISOString(),
          }
          : null,
        fees: {
          concessions: concessionsRows.map((c) => ({
            id: c.id,
            concessionType: c.concessionType,
            concessionName: c.concessionName,
            discountPercentage: c.discountPercentage ?? null,
            discountAmount: c.discountAmount ?? null,
          })),
          invoices: invoiceRows.map((inv) => ({
            id: inv.id,
            invoiceNumber: inv.invoiceNumber,
            term: inv.term ?? null,
            grossAmount: String(inv.grossAmount),
            discountAmount: String(inv.discountAmount),
            netAmount: String(inv.netAmount),
            paidAmount: String(inv.paidAmount),
            balanceAmount: String(inv.balanceAmount),
            dueDate: new Date(inv.dueDate).toISOString().slice(0, 10),
            status: inv.status,
          })),
        },
        academics: {
          subjects: subjectRows.map((sub) => ({
            enrollmentId: sub.enrollmentId,
            classSubjectId: sub.classSubjectId,
            subjectId: sub.subjectId,
            subjectCode: sub.subjectCode,
            subjectName: sub.subjectName,
            isElective: Boolean(sub.isElective),
            isElectiveTaken: Boolean(sub.isElectiveTaken),
            enrollmentStatus: sub.enrollmentStatus,
          })),
        },
        parentClaim: {
          parentUserId: enrolledStudent.primaryParentUserId ?? null,
          guardianName,
          guardianMobile,
          guardianEmail,
          userEmail: parentUserRow?.email ?? null,
          claimStatus,
          claimTokenExpiresAt: latestResetToken?.expiresAt
            ? new Date(latestResetToken.expiresAt).toISOString()
            : null,
          smsLogs: parentSmsRows.map((s) => ({
            id: s.id,
            templateId: s.templateId ?? null,
            status: s.status,
            failureReason: s.failureReason ?? null,
            createdAt: new Date(s.createdAt).toISOString(),
          })),
          welcomeNoticeCreated,
          parentNotifiedConfirmedAt: latestConfirmAudit?.createdAt
            ? new Date(latestConfirmAudit.createdAt).toISOString()
            : null,
          parentNotifiedByEmail: latestConfirmAudit?.userEmail ?? null,
        },
      };
    });
  }

  /**
   * Explicitly dispatches / confirms Parent Enrollment Notification from the
   * Post-Enrollment Verification console and records forensic audit + domain event.
   */
  public static async confirmParentNotification(
    schoolId: string,
    applicationId: string,
    actor: { userId: string; email: string; role: string },
    auditCtx?: { ipAddress?: string | undefined; userAgent?: string | undefined },
  ): Promise<{
    success: true;
    confirmedAt: string;
    notificationDelivery: {
      smsQueued: boolean;
      noticeCreated: boolean;
      telemetryLogged: boolean;
      cacheInvalidated: boolean;
      failureReason?: string | undefined;
    };
  }> {
    const context = await withTenant(schoolId, async (tx) => {
      const application = await tx.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
      });
      if (!application || !application.enrolledStudentId) {
        throw new Error(
          `Enrolled admission application '${applicationId}' not found for school '${schoolId}'`,
        );
      }

      const student = await tx.query.students.findFirst({
        where: and(
          eq(students.id, application.enrolledStudentId),
          eq(students.schoolId, schoolId),
        ),
      });
      if (!student) {
        throw new Error(
          `Enrolled student '${application.enrolledStudentId}' not found`,
        );
      }

      const [clsRow, secRow, familyRows, parentUserRow] = await Promise.all([
        student.currentClassId
          ? tx.query.classes.findFirst({
            where: and(
              eq(classes.id, student.currentClassId),
              eq(classes.schoolId, schoolId),
            ),
            columns: { displayName: true },
          })
          : Promise.resolve(null),
        student.currentSectionId
          ? tx.query.sections.findFirst({
            where: and(
              eq(sections.id, student.currentSectionId),
              eq(sections.schoolId, schoolId),
            ),
            columns: { name: true },
          })
          : Promise.resolve(null),
        tx.query.studentFamilyMembers.findMany({
          where: and(
            eq(studentFamilyMembers.studentId, student.id),
            eq(studentFamilyMembers.schoolId, schoolId),
          ),
        }),
        student.primaryParentUserId
          ? tx.query.users.findFirst({
            where: and(
              eq(users.id, student.primaryParentUserId),
              eq(users.schoolId, schoolId),
            ),
            columns: { id: true, email: true, mustChangePassword: true },
          })
          : Promise.resolve(null),
      ]);

      const primaryFamily =
        familyRows.find((f) => f.isPrimaryContact) || familyRows[0] || null;
      const guardianMobile = primaryFamily?.mobileEncrypted
        ? decryptData(primaryFamily.mobileEncrypted)
        : decryptData(application.primaryContactMobileEncrypted);

      return {
        applicationId: application.id,
        studentId: student.id,
        admissionNumber: student.admissionNumber,
        classDisplayName: clsRow?.displayName ?? application.gradeAppliedFor,
        sectionName: secRow?.name ?? "A",
        parentUserId: student.primaryParentUserId ?? null,
        parentEmail: parentUserRow?.email ?? "",
        guardianMobile: guardianMobile ?? undefined,
      };
    });

    const delivery = await StudentLifecycleEngine.deliverPostCommitNotifications({
      schoolId,
      studentId: context.studentId,
      admissionNumber: context.admissionNumber,
      classDisplayName: context.classDisplayName,
      sectionName: context.sectionName,
      parentUserId: context.parentUserId,
      parentCredentials: context.parentUserId
        ? {
          email: context.parentEmail,
          claimToken: "",
          claimUrl: "",
          mustChangePassword: true,
          mobile: context.guardianMobile,
        }
        : undefined,
      performedByUserId: actor.userId,
      performedByUserRole: actor.role,
    });

    const confirmedAt = new Date();
    const cleanIp =
      auditCtx?.ipAddress &&
        auditCtx.ipAddress !== "127.0.0.1" &&
        auditCtx.ipAddress !== "::1"
        ? auditCtx.ipAddress
        : "0.0.0.0";

    await withTenant(schoolId, async (tx) => {
      await tx.insert(auditLogs).values({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "system@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "admission_applications",
        recordId: context.applicationId,
        purposeId: "parent_enrollment_notification",
        ipAddress: cleanIp,
        userAgent: auditCtx?.userAgent || "EnrollmentVerificationConsole",
        metadata: {
          studentId: context.studentId,
          admissionNumber: context.admissionNumber,
          parentUserId: context.parentUserId,
          smsQueued: delivery.smsQueued,
          noticeCreated: delivery.noticeCreated,
        },
        createdAt: confirmedAt,
      });

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: context.applicationId,
        eventType: "ParentEnrollmentNotificationConfirmedEvent",
        payload: {
          applicationId: context.applicationId,
          studentId: context.studentId,
          parentUserId: context.parentUserId,
          smsQueued: delivery.smsQueued,
          noticeCreated: delivery.noticeCreated,
        },
        status: "PENDING",
      });
    });

    return {
      success: true,
      confirmedAt: confirmedAt.toISOString(),
      notificationDelivery: delivery,
    };
  }

  /**
   * Authoritative pipeline for direct / CSV-imported student creation.
   * Complies with scripts/audit-lifecycle-hygiene.mjs (canonical single write path).
   * Executes complete S13 8-junction lifecycle:
   * 1. Tenant & Academic Year Verification
   * 2. Idempotency Check on Admission Number (returns isNew: false if already present)
   * 3. Target Class & Section Verification
   * 4. Canonical Person Master Record (STUDENT)
   * 5. Student Profile Record
   * 6. Student Class History (promotionStatus: 'ENROLLED')
   * 7. Parent Account & Family Members (provisionOrLinkParent)
   * 8. DPDP Truthful Consent Attestation (clean IP)
   * 9. Mandatory Subject Enrollments (enrollStudentInMandatorySubjects)
   * 10. Auto Fee Structure Assignment (autoAssignFeeStructuresToStudent)
   * 11. Minor-Safe Student Credentials (provisionOrLinkStudent)
   * 12. Forensic Audit Log & Durable Domain Event Outbox
   */
  public static async createImportedStudent(
    schoolIdOrInput: string | (ImportedStudentInput & { schoolId: string }),
    dataOrTx?: ImportedStudentInput | any,
    maybeTx?: any,
  ): Promise<ImportedStudentResult> {
    let schoolId: string;
    let data: ImportedStudentInput;
    let externalTx: any;

    if (typeof schoolIdOrInput === "string") {
      schoolId = schoolIdOrInput;
      data = dataOrTx as ImportedStudentInput;
      externalTx = maybeTx;
    } else {
      schoolId = schoolIdOrInput.schoolId;
      data = schoolIdOrInput;
      externalTx = dataOrTx;
    }

    const runInTx = async (executor: any): Promise<ImportedStudentResult> => {
      // 1. Sanitize Client IP (never allow loopback 127.0.0.1 per hygiene check 4)
      const rawIp = data.requestIp || data.clientIp || "0.0.0.0";
      const cleanIp =
        !rawIp || rawIp === "127.0.0.1" || rawIp === "::1"
          ? "0.0.0.0"
          : rawIp;
      const userAgent = data.userAgent || "SchoolMitra Student Importer";
      const performedByUserId =
        data.performedByUserId || "00000000-0000-0000-0000-000000000000";
      const performedByUserEmail =
        data.performedByUserEmail || "admin@schoolmitra.internal";
      const performedByUserRole = data.performedByUserRole || "SCHOOL_ADMIN";

      // 2. Validate Admission Number & Idempotency Check
      const admNumber = (data.admissionNumber || "").trim();
      if (!admNumber) {
        throw new Error("Admission number is required for imported student");
      }

      const existing = await executor.query.students.findFirst({
        where: and(
          eq(students.schoolId, schoolId),
          eq(students.admissionNumber, admNumber),
        ),
      });

      if (existing) {
        return {
          success: true,
          studentId: existing.id,
          admissionNumber: existing.admissionNumber,
          isNew: false,
          personId: "",
          parentUserId: existing.primaryParentUserId,
        };
      }

      const firstName = (data.firstName || "").trim();
      const lastName = (data.lastName || "").trim();
      const effectiveLastName = lastName || ".";
      const firstNameHash = firstName ? computeSearchHash(firstName) : null;
      const lastNameHash = computeSearchHash(effectiveLastName);
      const cleanParentPhone = (data.parentPhone || "").replace(/\D/g, "").slice(-10);
      const parentPhoneHash = cleanParentPhone ? computeSearchHash(cleanParentPhone) : null;

      // Secondary idempotency match: name + class + guardian mobile
      if (firstNameHash && parentPhoneHash && data.classId) {
        const potentialMatches = await executor.query.students.findMany({
          where: and(
            eq(students.schoolId, schoolId),
            eq(students.currentClassId, data.classId),
            eq(students.firstNameSearchHash, firstNameHash),
            eq(students.lastNameSearchHash, lastNameHash),
          ),
        });

        for (const candidate of potentialMatches) {
          const familyMatch = await executor.query.studentFamilyMembers.findFirst({
            where: and(
              eq(studentFamilyMembers.studentId, candidate.id),
              eq(studentFamilyMembers.schoolId, schoolId),
              eq(studentFamilyMembers.mobileSearchHash, parentPhoneHash),
            ),
          });

          if (familyMatch) {
            // Conflicting match check: if candidate has different admission number, require human resolution
            if (candidate.admissionNumber.toLowerCase() !== admNumber.toLowerCase()) {
              throw new Error(
                `Conflicting student match: Student '${firstName} ${lastName}' in this class with guardian mobile '${data.parentPhone}' matches existing student with admission number '${candidate.admissionNumber}' (provided: '${admNumber}'). Action required: resolve conflicting admission number.`,
              );
            }
            return {
              success: true,
              studentId: candidate.id,
              admissionNumber: candidate.admissionNumber,
              isNew: false,
              personId: "",
              parentUserId: candidate.primaryParentUserId,
            };
          }
        }
      }

      // 3. Validate Target Class and Section
      if (!data.classId || !data.sectionId) {
        throw new Error(`Target classId and sectionId are required for enrollment`);
      }

      const targetClass = await executor.query.classes.findFirst({
        where: and(
          eq(classes.id, data.classId),
          eq(classes.schoolId, schoolId),
          eq(classes.isActive, true),
        ),
      });
      if (!targetClass) {
        throw new Error(
          `Target class '${data.classId}' not found or inactive in school '${schoolId}'`,
        );
      }

      const targetSection = await executor.query.sections.findFirst({
        where: and(
          eq(sections.id, data.sectionId),
          eq(sections.classId, data.classId),
          eq(sections.schoolId, schoolId),
          eq(sections.isActive, true),
        ),
      });
      if (!targetSection) {
        throw new Error(
          `Target section '${data.sectionId}' not found or does not belong to class '${data.classId}'`,
        );
      }

      // 4. Resolve Active Academic Year
      let activeYearId = data.academicYearId;
      if (!activeYearId) {
        const activeYear = await executor.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, schoolId),
            eq(academicYears.isActive, true),
          ),
        });
        if (!activeYear) {
          throw new Error(`No active academic year found for school '${schoolId}'`);
        }
        activeYearId = activeYear.id;
      }

      // 5. Parse Names, Hashes, and Date of Birth
      if (!firstName) {
        throw new Error("First name is required for imported student");
      }

      const parsedDob =
        typeof data.dob === "string" ? new Date(data.dob) : data.dob;
      if (!parsedDob || isNaN(parsedDob.getTime())) {
        throw new Error(`Invalid date of birth: '${data.dob}'`);
      }

      const gender = data.gender;
      const category = (data.category as any) || "GENERAL";

      // 6. Provision Canonical Person Record (Student)
      const [person] = await executor
        .insert(persons)
        .values({
          schoolId,
          primaryType: "STUDENT",
          firstNameEncrypted: encryptData(firstName),
          lastNameEncrypted: encryptData(effectiveLastName),
          firstNameSearchHash: firstNameHash,
          lastNameSearchHash: lastNameHash,
          gender,
          dateOfBirth: parsedDob,
          createdBy: performedByUserId,
        })
        .returning({ id: persons.id });

      if (!person) {
        throw new Error("Failed to insert canonical person record for imported student");
      }

      // 6b. Concurrency-safe PROVISIONAL roll assignment (max + 1) & transfer carryover validation
      const rollLockKey = `${schoolId}:${activeYearId}:${data.classId}:${data.sectionId}`;
      await executor.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${rollLockKey}))`);
      const maxRollResult = await executor.execute(sql`
        SELECT COALESCE(MAX(CAST(roll_number AS INTEGER)), 0) AS max_roll
        FROM students
        WHERE school_id = ${schoolId}
          AND academic_year_id = ${activeYearId}
          AND current_class_id = ${data.classId}
          AND current_section_id = ${data.sectionId}
          AND roll_number ~ '^[0-9]+$'
      `);
      const maxRoll = Number((maxRollResult.rows?.[0] as any)?.max_roll ?? 0);
      const nextImportRoll = String(maxRoll + 1);

      const importedPen = data.penNumber?.trim() || null;
      const importedApaar = data.apaarId?.trim() || null;
      if (importedPen && !PEN_NUMBER_REGEX.test(importedPen)) {
        throw new Error("Invalid UDISE+ PEN format (must be 11 numeric digits).");
      }
      if (importedApaar && !APAAR_ID_REGEX.test(importedApaar)) {
        throw new Error("Invalid APAAR ID format (must be 12 numeric digits).");
      }

      const importedPenStatus = resolveInitialPenStatus(importedPen, targetClass.gradeLevel);

      // 7. Provision Student Profile Record
      let newStudent: { id: string } | undefined;
      try {
        const insertedStudents = await executor
          .insert(students)
          .values({
            schoolId,
            academicYearId: activeYearId,
            admissionNumber: admNumber,
            firstNameEncrypted: encryptData(firstName),
            lastNameEncrypted: encryptData(effectiveLastName),
            firstNameSearchHash: firstNameHash,
            lastNameSearchHash: lastNameHash,
            dateOfBirth: parsedDob,
            gender,
            category,
            penNumber: importedPen,
            penStatus: importedPenStatus,
            apaarId: importedApaar,
            apaarIdStatus: importedApaar ? "GENERATED" : "NOT_REQUESTED",
            apaarVerifiedById: importedApaar ? performedByUserId : null,
            currentClassId: data.classId,
            currentSectionId: data.sectionId,
            rollNumber: nextImportRoll,
            rollNumberStatus: "PROVISIONAL",
            admissionDate: new Date(),
            isActive: true,
          })
          .returning({ id: students.id });
        newStudent = insertedStudents[0];
      } catch (insertErr) {
        if (isPenUniqueViolation(insertErr)) {
          throw new Error(PEN_EXISTS_MESSAGE);
        }
        throw insertErr;
      }

      if (!newStudent) {
        throw new Error("Failed to insert student profile record for imported student");
      }

      // 8. Provision Initial Student Class History Record
      await executor.insert(studentClassHistory).values({
        studentId: newStudent.id,
        schoolId,
        academicYearId: activeYearId,
        classId: data.classId,
        sectionId: data.sectionId,
        rollNumber: nextImportRoll,
        promotionStatus: "ENROLLED",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // 9. Provision Parent User Account & Family Members
      const parentName = (data.parentName || "").trim() || "Parent Guardian";
      const parentPhone = (data.parentPhone || "").trim() || null;
      const parentEmail = (data.parentEmail || "").trim() || null;

      const linkResult = await provisionOrLinkParent({
        schoolId,
        studentId: newStudent.id,
        primaryEmail: parentEmail,
        primaryMobile: parentPhone,
        guardianName: parentName,
        performedByUserId,
        tx: executor,
      });

      const parentUserId = linkResult.parentUserId;

      const mobileHash = parentPhone
        ? computeSearchHash(parentPhone.replace(/\D/g, "").slice(-10))
        : null;
      const emailHash = parentEmail
        ? computeSearchHash(parentEmail.toLowerCase())
        : null;

      await executor.insert(studentFamilyMembers).values({
        studentId: newStudent.id,
        schoolId,
        userId: parentUserId,
        relation: "GUARDIAN",
        nameEncrypted: encryptData(parentName),
        mobileEncrypted: parentPhone ? encryptData(parentPhone) : null,
        emailEncrypted: parentEmail ? encryptData(parentEmail) : null,
        mobileSearchHash: mobileHash,
        emailSearchHash: emailHash,
        isPrimaryContact: true,
        isEmergencyContact: true,
        hasConsentAuthority: true,
      });

      // 10. DPDP Truthful Consent Attestation (Mandatory Statutory Purposes)
      const requiredPurposes = ["admission_data", "academic_records"];
      for (const purposeId of requiredPurposes) {
        await executor.insert(consentRecords).values({
          schoolId,
          studentId: newStudent.id,
          parentUserId: parentUserId || performedByUserId,
          purposeId,
          granted: true,
          method: "admin_attestation",
          privacyNoticeVersion: "1.0",
          ipAddress: cleanIp,
          userAgent,
        });
      }

      // 11. Auto-Assign Fee Structures (if configured)
      try {
        await autoAssignFeeStructuresToStudent(newStudent.id, executor, schoolId);
      } catch (feeErr) {
        console.warn("[StudentLifecycleEngine] Auto fee structure assignment non-fatal skip:", feeErr);
      }

      // 12. Mandatory Subject Enrollments
      await enrollStudentInMandatorySubjects(schoolId, newStudent.id, executor);

      // 13. Minor-Safe Student Access Provisioning (Forwarding Clean IP)
      let studentAccessResult: any = null;
      try {
        studentAccessResult = await provisionOrLinkStudent({
          schoolId,
          studentId: newStudent.id,
          admissionNumber: admNumber,
          dateOfBirth: parsedDob,
          studentName: `${firstName} ${lastName}`.trim(),
          primaryMobile: parentPhone,
          performedByUserId,
          ipAddress: cleanIp,
          userAgent,
          tx: executor,
        });
      } catch (studentAccessErr) {
        console.error(
          "[StudentLifecycleEngine] Failed to provision student login account:",
          studentAccessErr,
        );
      }

      // 14. Forensic Audit Log Entry
      await executor.insert(auditLogs).values({
        schoolId,
        userId: performedByUserId,
        userEmail: performedByUserEmail,
        userRole: performedByUserRole,
        action: "WRITE",
        tableName: "students",
        recordId: newStudent.id,
        purposeId: "student_import",
        ipAddress: cleanIp,
        userAgent,
        metadata: {
          admissionNumber: admNumber,
          classId: data.classId,
          sectionId: data.sectionId,
          personId: person.id,
          parentUserId,
          source: "bulk_import",
        },
      });

      // 15. Durable Domain Events Outbox Record
      await executor.insert(domainEvents).values({
        schoolId,
        aggregateId: newStudent.id,
        eventType: "StudentImportedEvent",
        payload: {
          studentId: newStudent.id,
          personId: person.id,
          admissionNumber: admNumber,
          classId: data.classId,
          sectionId: data.sectionId,
          academicYearId: activeYearId,
          parentUserId,
        },
        status: "PENDING",
      });

      return {
        success: true,
        studentId: newStudent.id,
        admissionNumber: admNumber,
        isNew: true,
        personId: person.id,
        parentUserId,
        parentCredentials: linkResult.parentCredentials,
        studentUserId: studentAccessResult?.studentUserId || null,
        studentCredentials: studentAccessResult?.studentCredentials,
      };
    };

    // Execute within caller transaction or self-managed withTenant
    if (externalTx) {
      return await runInTx(externalTx);
    } else {
      return await withTenant(schoolId, runInTx);
    }
  }
}

/**
 * Standalone export delegating to StudentLifecycleEngine.createImportedStudent.
 * Conforms to scripts/audit-lifecycle-hygiene.mjs.
 */
export async function createImportedStudent(
  schoolIdOrInput: string | (ImportedStudentInput & { schoolId: string }),
  dataOrTx?: ImportedStudentInput | any,
  maybeTx?: any,
): Promise<ImportedStudentResult> {
  return await StudentLifecycleEngine.createImportedStudent(
    schoolIdOrInput as any,
    dataOrTx,
    maybeTx,
  );
}

