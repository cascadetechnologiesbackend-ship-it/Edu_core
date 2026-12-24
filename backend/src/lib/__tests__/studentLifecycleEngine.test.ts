/**
 * S13 Layer 2 Test Suite: Student Lifecycle Engine & Admissions State Machine Drill
 *
 * Verifies:
 * 1. Admissions State Machine: Valid transitions, illegal transitions, terminal states, typo statuses.
 * 2. 12-Junction Completeness: Single atomic execution provisions person, student, class history,
 *    parent user, family members, documents, consent, concessions, fees, mandatory subject enrollments,
 *    workflow step, audit log, and durable domain event outbox.
 * 3. Idempotent re-enrollment safety.
 * 4. Multi-tenant isolation enforcement (School B cannot enroll School A's application).
 */

import { describe, it, expect, beforeAll } from "vitest";
import { db } from "@schoolmitra/database";
import {
  schools,
  academicYears,
  classes,
  sections,
  subjects,
  classSubjects,
  admissionApplications,
  students,
  persons,
  studentClassHistory,
  studentFamilyMembers,
  consentRecords,
  auditLogs,
  domainEvents,
  studentSubjectEnrollments,
  users,
  apaarConsentRecords,
  studentMedicalRecords,
  feeConcessions,
  admissionDocuments,
  studentDocuments,
} from "@schoolmitra/database";
import { eq, and } from "drizzle-orm";
import {
  InvalidJoiningDateError,
  SdmsDropboxPendingError,
  SectionCapacityExceededError,
  StudentLifecycleEngine,
  TcNotVerifiedError,
} from "../studentLifecycleEngine";
import {
  assertValidAdmissionTransition,
  validateAdmissionTransition,
  UnknownAdmissionStatusError,
  InvalidAdmissionStateTransitionError,
} from "@schoolmitra/validators";
import { encryptData, decryptData } from "../encryption";
import { withTenant } from "../tenant";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";

describe("S13 Layer 2: Student Lifecycle Engine & Admissions State Machine", () => {
  let schoolAId: string;
  let schoolBId: string;
  let academicYearAId: string;
  let classAId: string;
  let sectionAId: string;
  let mandatorySubjectId: string;

  beforeAll(async () => {
    await seedIsolationSchools();
    schoolAId = ISOLATION_IDS.schoolA.id;
    schoolBId = ISOLATION_IDS.schoolB.id;
    classAId = ISOLATION_IDS.schoolA.classId;
    academicYearAId = ISOLATION_IDS.schoolA.academicYearId;

    const runId = Math.random().toString(36).substring(2, 7);
    await withTenant(schoolAId, async (tx) => {
      // Ensure section exists
      let sec = await tx.query.sections.findFirst({
        where: and(eq(sections.schoolId, schoolAId), eq(sections.classId, classAId)),
      });
      if (!sec) {
        const [newSec] = await tx
          .insert(sections)
          .values({
            schoolId: schoolAId,
            classId: classAId,
            name: "A",
            capacity: 40,
            isActive: true,
          })
          .returning();
        sec = newSec!;
      }
      sectionAId = sec.id;

      // Ensure mandatory class_subject exists
      let cs = await tx.query.classSubjects.findFirst({
        where: and(eq(classSubjects.schoolId, schoolAId), eq(classSubjects.classId, classAId)),
      });
      if (!cs) {
        const [sub] = await tx
          .insert(subjects)
          .values({
            schoolId: schoolAId,
            code: `L2_SUB_${runId}`,
            name: "L2 Core Subject",
            subjectType: "THEORY",
          })
          .returning();
        mandatorySubjectId = sub!.id;

        await tx.insert(classSubjects).values({
          schoolId: schoolAId,
          classId: classAId,
          subjectId: mandatorySubjectId,
          isElective: false,
          periodsPerWeek: 3,
        });
      }
    });
  });

  describe("2.1: Admissions State Machine Enforcement", () => {
    it("allows legal forward transitions", () => {
      expect(assertValidAdmissionTransition("APPLIED", "SCREENING")).toBe("SCREENING");
      expect(assertValidAdmissionTransition("SCREENING", "OFFER_LETTER")).toBe("OFFER_LETTER");
      expect(assertValidAdmissionTransition("OFFER_LETTER", "ENROLLED")).toBe("ENROLLED");
      expect(assertValidAdmissionTransition("SCREENING", "REJECTED")).toBe("REJECTED");
      expect(assertValidAdmissionTransition("APPLIED", "WAITLISTED")).toBe("WAITLISTED");
    });

    it("rejects illegal transitions with InvalidAdmissionStateTransitionError (Inversion of F7)", () => {
      // REJECTED to ENROLLED must be rejected!
      expect(() => assertValidAdmissionTransition("REJECTED", "ENROLLED")).toThrow(
        InvalidAdmissionStateTransitionError,
      );

      // Terminal state ENROLLED cannot transition to APPLIED or REJECTED
      expect(() => assertValidAdmissionTransition("ENROLLED", "APPLIED")).toThrow(
        InvalidAdmissionStateTransitionError,
      );

      // Same status transition rejected
      expect(() => assertValidAdmissionTransition("APPLIED", "APPLIED")).toThrow(
        InvalidAdmissionStateTransitionError,
      );
    });

    it("rejects unknown or misspelled status strings with UnknownAdmissionStatusError", () => {
      expect(() => assertValidAdmissionTransition("APPLIED", "ENROLELD")).toThrow(
        UnknownAdmissionStatusError,
      );
      expect(() => assertValidAdmissionTransition("RANDOM_STATUS", "SCREENING")).toThrow(
        UnknownAdmissionStatusError,
      );
    });
  });

  async function createTestApplication(
    schoolId: string,
    academicYearId: string,
    overrides: Partial<typeof admissionApplications.$inferInsert> = {},
  ) {
    const runId = Math.random().toString(36).substring(2, 7);
    return await withTenant(schoolId, async (tx) => {
      const [app] = await tx
        .insert(admissionApplications)
        .values({
          schoolId,
          academicYearId,
          applicationNumber: `APP/2026/${runId}`,
          applicantNameEncrypted: encryptData(`Applicant ${runId}`),
          dateOfBirth: new Date("2016-04-12"),
          gender: "MALE",
          category: "GENERAL",
          gradeAppliedFor: "CLASS_10",
          fatherNameEncrypted: encryptData(`Father ${runId}`),
          motherNameEncrypted: encryptData(`Mother ${runId}`),
          primaryContactMobileEncrypted: encryptData(
            `98765${Math.floor(10000 + Math.random() * 90000)}`,
          ),
          primaryContactEmailEncrypted: encryptData(`parent_${runId}@example.com`),
          addressEncrypted: encryptData("123 Test Lane, City"),
          pincode: "500001",
          status: "OFFER_LETTER",
          ...overrides,
        })
        .returning();
      return app!;
    });
  }

  describe("2.2: Unified Lifecycle Engine - 12-Junction Completeness", () => {
    it("executes all 12 junctions atomically for a valid application", async () => {
      const runId = Math.random().toString(36).substring(2, 7);
      const testEmail = `parent_${runId}@example.com`;
      const testMobile = `98765${Math.floor(10000 + Math.random() * 90000)}`;

      // 1. Create an application in OFFER_LETTER status
      const app = await createTestApplication(schoolAId, academicYearAId, {
        primaryContactEmailEncrypted: encryptData(testEmail),
        primaryContactMobileEncrypted: encryptData(testMobile),
        isRteApplicant: true, // test RTE concession
      });
      const applicationId = app.id;

      // 2. Call StudentLifecycleEngine.enrollApplicant
      const result = await StudentLifecycleEngine.enrollApplicant({
        schoolId: schoolAId,
        applicationId,
        classId: classAId,
        sectionId: sectionAId,
        performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
        performedByUserEmail: "admin@sps.edu",
        performedByUserRole: "SCHOOL_ADMIN",
        requestIp: "103.21.244.2", // Real public IP
        userAgent: "Vitest S13 Drill",
      });

      expect(result.success).toBe(true);
      expect(result.studentId).toBeTruthy();
      expect(result.admissionNumber).toMatch(/^ADM-2026-\d{4,}$/);
      expect(result.alreadyEnrolled).toBe(false);
      expect(result.concessionsApplied).toContain("RTE_FREE");
      expect(result.mandatorySubjectsEnrolledCount).toBeGreaterThanOrEqual(1);

      // 3. Verify Database Records Across Junctions
      await withTenant(schoolAId, async (tx) => {
        // J1 & J2: Person & Student
        const stu = await tx.query.students.findFirst({
          where: eq(students.id, result.studentId),
        });
        expect(stu).toBeTruthy();
        expect(stu!.admissionNumber).toBe(result.admissionNumber);
        expect(stu!.currentClassId).toBe(classAId);
        expect(stu!.currentSectionId).toBe(sectionAId);
        expect(stu!.isActive).toBe(true);

        const person = await tx.query.persons.findFirst({
          where: eq(persons.id, result.personId),
        });
        expect(person).toBeTruthy();
        expect(person!.primaryType).toBe("STUDENT");

        // J3: Student Class History
        const history = await tx.query.studentClassHistory.findMany({
          where: eq(studentClassHistory.studentId, result.studentId),
        });
        expect(history.length).toBe(1);
        expect(history[0]!.promotionStatus).toBe("ENROLLED");

        // J4: Parent User & Family Members
        const parentUser = await tx.query.users.findFirst({
          where: eq(users.email, testEmail),
        });
        expect(parentUser).toBeTruthy();
        expect(parentUser!.mustChangePassword).toBe(true);
        expect(stu!.primaryParentUserId).toBe(parentUser!.id);

        const family = await tx.query.studentFamilyMembers.findMany({
          where: eq(studentFamilyMembers.studentId, result.studentId),
        });
        expect(family.length).toBe(2); // Father and Mother
        expect(family.some((f) => f.relation === "FATHER")).toBe(true);
        expect(family.some((f) => f.relation === "MOTHER")).toBe(true);

        // J6: DPDP Consent Truth
        const consents = await tx.query.consentRecords.findMany({
          where: eq(consentRecords.studentId, result.studentId),
        });
        expect(consents.length).toBe(2); // required-only: admission_data, academic_records
        for (const c of consents) {
          expect(c.method).toBe("admin_attestation");
          expect(c.ipAddress).toBe("103.21.244.2");
          expect(c.ipAddress).not.toBe("127.0.0.1");
        }

        // J9: Mandatory Subject Enrollments (In-Transaction Fix for F3)
        const subEnrollments = await tx.query.studentSubjectEnrollments.findMany({
          where: eq(studentSubjectEnrollments.studentId, result.studentId),
        });
        expect(subEnrollments.length).toBeGreaterThanOrEqual(1);
        expect(subEnrollments[0]!.enrollmentStatus).toBe("ACTIVE");

        // J10: Application Status & Workflow
        const updatedApp = await tx.query.admissionApplications.findFirst({
          where: eq(admissionApplications.id, applicationId),
        });
        expect(updatedApp!.status).toBe("ENROLLED");
        expect(updatedApp!.enrolledStudentId).toBe(result.studentId);

        // J11: Forensic Audit Log
        const audits = await tx.query.auditLogs.findMany({
          where: and(
            eq(auditLogs.schoolId, schoolAId),
            eq(auditLogs.recordId, result.studentId),
          ),
        });
        expect(audits.length).toBeGreaterThanOrEqual(1);
        expect(audits[0]!.ipAddress).toBe("103.21.244.2");
        expect(audits[0]!.ipAddress).not.toBe("127.0.0.1");

        // J12: Durable Domain Events Outbox
        const events = await tx.query.domainEvents.findMany({
          where: and(
            eq(domainEvents.schoolId, schoolAId),
            eq(domainEvents.aggregateId, result.studentId),
          ),
        });
        expect(events.length).toBeGreaterThanOrEqual(1);
        const enrolledEvent = events.find((e) => e.eventType === "StudentEnrolledEvent");
        expect(enrolledEvent).toBeDefined();
        expect(enrolledEvent!.status).toBe("PENDING");
      });
    });

    it("2.3: Idempotent re-enrollment returns existing student without duplicating records", async () => {
      // Create and enroll
      const app = await createTestApplication(schoolAId, academicYearAId);
      const appId = app.id;

      const firstEnroll = await StudentLifecycleEngine.enrollApplicant({
        schoolId: schoolAId,
        applicationId: appId,
        classId: classAId,
        sectionId: sectionAId,
        performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
      });

      // Second call must succeed idempotently
      const secondEnroll = await StudentLifecycleEngine.enrollApplicant({
        schoolId: schoolAId,
        applicationId: appId,
        classId: classAId,
        sectionId: sectionAId,
        performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
      });

      expect(secondEnroll.success).toBe(true);
      expect(secondEnroll.alreadyEnrolled).toBe(true);
      expect(secondEnroll.studentId).toBe(firstEnroll.studentId);
      expect(secondEnroll.admissionNumber).toBe(firstEnroll.admissionNumber);
    });

    it("2.4: Tenant isolation: School B cannot enroll School A application", async () => {
      const appA = await createTestApplication(schoolAId, academicYearAId);
      const appAId = appA.id;

      // Attempt enrollment under School B
      await expect(
        StudentLifecycleEngine.enrollApplicant({
          schoolId: schoolBId,
          applicationId: appAId,
          classId: classAId,
          sectionId: sectionAId,
          performedByUserId: "00000000-0000-0000-0000-000000000002",
        }),
      ).rejects.toThrow(/not found or does not belong to school/);
    });

    it("2.5: WP2 mid-year transfer application carries over penNumber (VERIFIED) & apaarId as GENERATED and marks rollNumberStatus PROVISIONAL", async () => {
      const uniquePen = `29${String(Math.floor(100000000 + Math.random() * 899999999))}`;
      const transferApaar = "955555555551";
      const transferApp = await createTestApplication(schoolAId, academicYearAId, {
        isTransferStudent: true,
        knownPenNumber: uniquePen,
        knownApaarId: transferApaar,
      });

      const res = await StudentLifecycleEngine.enrollApplicant({
        schoolId: schoolAId,
        applicationId: transferApp.id,
        classId: classAId,
        sectionId: sectionAId,
        performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
      });

      expect(res.success).toBe(true);
      expect(res.penStatus).toBe("VERIFIED");
      await withTenant(schoolAId, async (tx) => {
        const stu = await tx.query.students.findFirst({
          where: eq(students.id, res.studentId),
        });
        expect(stu?.penNumber).toBe(uniquePen);
        expect(stu?.penStatus).toBe("VERIFIED");
        expect(stu?.apaarId).toBe(transferApaar);
        expect(stu?.apaarIdStatus).toBe("GENERATED");
        expect(stu?.rollNumberStatus).toBe("PROVISIONAL");
      });
    });

    it("2.6: WP3 auto-resolves preferredClassId/preferredSectionId and enforces capacity without bug", async () => {
      const prefApp = await createTestApplication(schoolAId, academicYearAId, {
        preferredClassId: classAId,
        preferredSectionId: sectionAId,
      });

      const res = await StudentLifecycleEngine.enrollApplicant({
        schoolId: schoolAId,
        applicationId: prefApp.id,
        performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
      });

      expect(res.success).toBe(true);
      await withTenant(schoolAId, async (tx) => {
        const stu = await tx.query.students.findFirst({
          where: eq(students.id, res.studentId),
        });
        expect(stu?.currentClassId).toBe(classAId);
        expect(stu?.currentSectionId).toBe(sectionAId);
      });

      // Full section check when blockOnCapacity = true & preference points to cap=1 full section
      let capOneSectionId = "";
      await withTenant(schoolAId, async (tx) => {
        const [sec] = await tx
          .insert(sections)
          .values({
            schoolId: schoolAId,
            classId: classAId,
            name: `CAP1_${Math.random().toString(36).slice(2, 6)}`,
            capacity: 1,
            isActive: true,
          })
          .returning();
        capOneSectionId = sec!.id;
      });

      const app1 = await createTestApplication(schoolAId, academicYearAId, {
        preferredClassId: classAId,
        preferredSectionId: capOneSectionId,
      });
      await StudentLifecycleEngine.enrollApplicant({
        schoolId: schoolAId,
        applicationId: app1.id,
        performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
        blockOnCapacity: true,
      });

      const app2 = await createTestApplication(schoolAId, academicYearAId, {
        preferredClassId: classAId,
        preferredSectionId: capOneSectionId,
      });
      await expect(
        StudentLifecycleEngine.enrollApplicant({
          schoolId: schoolAId,
          applicationId: app2.id,
          performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
          blockOnCapacity: true,
        }),
      ).rejects.toThrow(SectionCapacityExceededError);
    });

    it("2.7: WP3 CWSN medical upsert + APAAR Option B refused never blocks RTE concessions or mandatory subjects", async () => {
      const cwsnApp = await createTestApplication(schoolAId, academicYearAId, {
        isRteApplicant: true,
        isCwsn: true,
        cwsnImpairmentCode: "LOCOMOTOR",
        motherTongue: "Hindi",
        initialApaarConsentChoice: "OPTION_B_REFUSED",
        preferredClassId: classAId,
        preferredSectionId: sectionAId,
      });

      const res = await StudentLifecycleEngine.enrollApplicant({
        schoolId: schoolAId,
        applicationId: cwsnApp.id,
        performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
        deferNotifications: true,
      });

      expect(res.success).toBe(true);
      expect(res.apaarConsentStatus).toBe("OPTED_OUT");
      expect(res.notificationDelivery).toBeUndefined();
      expect(res.concessionsApplied).toContain("RTE_FREE");
      expect(res.mandatorySubjectsEnrolledCount).toBeGreaterThanOrEqual(1);

      await withTenant(schoolAId, async (tx) => {
        const [stu, med, consentRow, concessions] = await Promise.all([
          tx.query.students.findFirst({
            where: eq(students.id, res.studentId),
          }),
          tx.query.studentMedicalRecords.findFirst({
            where: eq(studentMedicalRecords.studentId, res.studentId),
          }),
          tx.query.apaarConsentRecords.findFirst({
            where: eq(apaarConsentRecords.studentId, res.studentId),
          }),
          tx.query.feeConcessions.findMany({
            where: eq(feeConcessions.studentId, res.studentId),
          }),
        ]);

        expect(stu?.isCwsn).toBe(true);
        expect((stu as any)?.cwsnImpairmentCode).toBeUndefined();
        expect(stu?.motherTongue).toBe("Hindi");
        expect(stu?.apaarConsentStatus).toBe("OPTED_OUT");
        expect(stu?.apaarIdStatus).toBe("CONSENT_REFUSED");
        expect(med?.disabilitiesEncrypted).toBeTruthy();
        expect(decryptData(med!.disabilitiesEncrypted)).toContain("LOCOMOTOR");
        expect(consentRow?.consentChoice).toBe("OPTION_B_REFUSED");
        expect(concessions.some((c) => c.concessionType === "RTE_FREE")).toBe(true);
      });
    });

    it("2.8: WP3 getEnrollmentSummary & confirmParentNotification record audit & SMS/notice", async () => {
      const app = await createTestApplication(schoolAId, academicYearAId, {
        preferredClassId: classAId,
        preferredSectionId: sectionAId,
        initialApaarConsentChoice: "OPTION_A_CONSENT",
      });

      const enrollRes = await StudentLifecycleEngine.enrollApplicant({
        schoolId: schoolAId,
        applicationId: app.id,
        performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
        deferNotifications: true,
      });
      expect(enrollRes.notificationDelivery).toBeUndefined();

      const beforeSummary = await StudentLifecycleEngine.getEnrollmentSummary(
        schoolAId,
        app.id,
      );
      expect(beforeSummary).not.toBeNull();
      expect(beforeSummary?.student?.id).toBe(enrollRes.studentId);
      expect(beforeSummary?.student?.apaarConsentStatus).toBe("GRANTED");
      expect(beforeSummary?.academics.subjects.length).toBeGreaterThanOrEqual(1);
      expect(beforeSummary?.parentClaim.parentNotifiedConfirmedAt).toBeNull();

      const confirmRes = await StudentLifecycleEngine.confirmParentNotification(
        schoolAId,
        app.id,
        {
          userId: ISOLATION_IDS.schoolA.adminUserId,
          email: "admin@sps.edu",
          role: "SCHOOL_ADMIN",
        },
      );
      expect(confirmRes.success).toBe(true);
      expect(confirmRes.notificationDelivery.noticeCreated).toBe(true);

      const afterSummary = await StudentLifecycleEngine.getEnrollmentSummary(
        schoolAId,
        app.id,
      );
      expect(afterSummary?.parentClaim.parentNotifiedConfirmedAt).toBeTruthy();
      expect(afterSummary?.parentClaim.welcomeNoticeCreated).toBe(true);
      expect(afterSummary?.parentClaim.smsLogs.length).toBeGreaterThanOrEqual(1);
    });

    it("2.9: WP5 mid-year enrollApplicant enforces TC/Dropbox/joiningDate gates, carries PREVIOUS_TC & PREVIOUS_REPORT_CARD to student_documents, preserves APAAR ID, and sets effectiveFromDate", async () => {
      const rand10 = Math.floor(1000000000 + Math.random() * 8999999999);
      const rand11 = Math.floor(10000000000 + Math.random() * 89999999999);
      const uniquePen = `9${rand10}`;
      const uniqueApaar = `8${rand11}`;

      // Case A: Unverified TC blocks enrollment when midYearRequiresTcVerification is true
      const unverifiedApp = await createTestApplication(
        schoolAId,
        academicYearAId,
        {
          isMidYear: true,
          isTransferStudent: true,
          joiningDate: "2026-08-18",
          previousSchoolName: "Unverified High School",
          previousSchoolTcNumber: "TC-UNV-1",
          previousTcVerificationMethod: "UNVERIFIED",
          sdmsDropboxStatus: "READY_TO_IMPORT",
          preferredClassId: classAId,
          preferredSectionId: sectionAId,
        },
      );
      await expect(
        StudentLifecycleEngine.enrollApplicant({
          schoolId: schoolAId,
          applicationId: unverifiedApp.id,
          performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
          performedByUserRole: "SCHOOL_ADMIN",
          deferNotifications: true,
        }),
      ).rejects.toThrow(TcNotVerifiedError);

      // Case B: Invalid joiningDate outside active year rejected
      const badDateApp = await createTestApplication(
        schoolAId,
        academicYearAId,
        {
          isMidYear: true,
          isTransferStudent: true,
          joiningDate: "2029-01-15",
          previousSchoolName: "Future School",
          previousSchoolTcNumber: "TC-BAD-1",
          previousTcVerificationMethod: "SCHOOL_WEBSITE_PORTAL",
          tcVerifiedAt: new Date(),
          sdmsDropboxStatus: "READY_TO_IMPORT",
          preferredClassId: classAId,
          preferredSectionId: sectionAId,
        },
      );
      await expect(
        StudentLifecycleEngine.enrollApplicant({
          schoolId: schoolAId,
          applicationId: badDateApp.id,
          performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
          performedByUserRole: "SCHOOL_ADMIN",
          deferNotifications: true,
        }),
      ).rejects.toThrow(InvalidJoiningDateError);

      // Case C: Pending SDMS Dropbox blocks SCHOOL_ADMIN, allows PRINCIPAL with override flag
      const dropboxPendingApp = await createTestApplication(
        schoolAId,
        academicYearAId,
        {
          isMidYear: true,
          isTransferStudent: true,
          joiningDate: "2026-08-20",
          previousSchoolName: "Dropbox Wait School",
          previousSchoolTcNumber: "TC-DRP-1",
          previousTcVerificationMethod: "SCHOOL_WEBSITE_PORTAL",
          tcVerifiedAt: new Date(),
          sdmsDropboxStatus: "PENDING_PREVIOUS_SCHOOL_RELEASE",
          preferredClassId: classAId,
          preferredSectionId: sectionAId,
        },
      );
      await expect(
        StudentLifecycleEngine.enrollApplicant({
          schoolId: schoolAId,
          applicationId: dropboxPendingApp.id,
          performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
          performedByUserRole: "SCHOOL_ADMIN",
          deferNotifications: true,
        }),
      ).rejects.toThrow(SdmsDropboxPendingError);

      // Case D: Full verified mid-year application with RTE Sec 5 pending dues, uploaded docs & permanent APAAR ID
      const verifiedMidApp = await createTestApplication(
        schoolAId,
        academicYearAId,
        {
          isMidYear: true,
          isTransferStudent: true,
          joiningDate: "2026-08-15",
          lastClassCompleted: "CLASS_9",
          previousSchoolName: "Kendriya Vidyalaya Alpha",
          previousSchoolUdiseCode: "09123456789",
          previousSchoolTcNumber: "TC-KV-2026-88",
          previousSchoolBoard: "CBSE",
          previousTcPortalUrl: "https://kv.edu.in/tc/88",
          previousTcVerificationMethod: "SCHOOL_WEBSITE_PORTAL",
          tcVerifiedAt: new Date(),
          previousSchoolWorkingDays: 90,
          previousSchoolDaysPresent: 85,
          previousMarksPercentage: "86.50",
          pendingDuesAtPreviousSchool: "7500.00", // RTE Sec 5: must NEVER block enrollment
          sdmsDropboxStatus: "READY_TO_IMPORT",
          knownPenNumber: uniquePen,
          knownApaarId: uniqueApaar,
          initialApaarConsentChoice: "OPTION_A_CONSENT",
          isCwsn: true,
          cwsnImpairmentCode: "LOCOMOTOR",
          preferredClassId: classAId,
          preferredSectionId: sectionAId,
        },
      );

      await withTenant(schoolAId, async (tx) => {
        const docsToInsert: Array<typeof admissionDocuments.$inferInsert> = [
          {
            schoolId: schoolAId,
            applicationId: verifiedMidApp.id,
            documentType: "PREVIOUS_TC",
            s3Key: `schools/${schoolAId}/admissions/tc_${rand10}.pdf`,
            originalFileName: "previous_tc_signed.pdf",
            mimeType: "application/pdf",
          },
          {
            schoolId: schoolAId,
            applicationId: verifiedMidApp.id,
            documentType: "PREVIOUS_REPORT_CARD",
            s3Key: `schools/${schoolAId}/admissions/rc_${rand10}.pdf`,
            originalFileName: "previous_report_card.pdf",
            mimeType: "application/pdf",
          },
        ];
        await tx.insert(admissionDocuments).values(docsToInsert);
      });

      const enrollRes = await StudentLifecycleEngine.enrollApplicant({
        schoolId: schoolAId,
        applicationId: verifiedMidApp.id,
        performedByUserId: ISOLATION_IDS.schoolA.adminUserId,
        performedByUserRole: "SCHOOL_ADMIN",
        deferNotifications: true,
      });

      expect(enrollRes.success).toBe(true);

      await withTenant(schoolAId, async (tx) => {
        const [stu, updatedApp, stuDocs, consentRows] = await Promise.all([
          tx.query.students.findFirst({
            where: eq(students.id, enrollRes.studentId),
          }),
          tx.query.admissionApplications.findFirst({
            where: eq(admissionApplications.id, verifiedMidApp.id),
          }),
          tx.query.studentDocuments.findMany({
            where: eq(studentDocuments.studentId, enrollRes.studentId),
          }),
          tx.query.apaarConsentRecords.findMany({
            where: eq(apaarConsentRecords.studentId, enrollRes.studentId),
          }),
        ]);

        expect(stu?.effectiveFromDate).toBe("2026-08-15");
        expect(stu?.previousSchoolWorkingDays).toBe(90);
        expect(stu?.previousSchoolDaysPresent).toBe(85);
        expect(stu?.previousSchool).toBe("Kendriya Vidyalaya Alpha");
        expect(stu?.apaarId).toBe(uniqueApaar);
        expect((stu as any)?.cwsnImpairmentCode).toBeUndefined();
        expect(updatedApp?.sdmsDropboxStatus).toBe("IMPORTED");

        const docTypes = stuDocs.map((d) => d.documentType);
        expect(docTypes).toContain("PREVIOUS_TC");
        expect(docTypes).toContain("PREVIOUS_REPORT_CARD");

        expect(consentRows.length).toBeGreaterThanOrEqual(1);
        expect(consentRows[0]?.consentChoice).toBe("OPTION_A_CONSENT");
      });
    });
  });
});
