import { describe, it, expect, beforeAll, afterAll } from "vitest";
import ExcelJS from "exceljs";
import { StudentLifecycleEngine } from "../studentLifecycleEngine";
import { PenService, PEN_EXISTS_MESSAGE } from "../penService";
import { ApaarConsentService } from "../apaarConsentService";
import { ApaarIdService } from "../apaarIdService";
import { SdmsReconciliationService } from "../sdmsReconciliationService";
import { updateSchoolIdentitySettings } from "../schoolIdentitySettings";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import { withTenant } from "../tenant";
import { encryptData, computeSearchHash } from "../encryption";
import {
  students,
  classes,
  sections,
  schools,
  apaarConsentRecords,
  consentRecords,
  studentClassHistory,
  admissionWorkflowSteps,
  admissionApplications,
  persons,
  auditLogs,
  familyRelationEnum,
  studentFamilyMembers,
  studentSubjectEnrollments,
} from "@schoolmitra/database";
import {
  APAAR_ID_REGEX,
  isSafeApaarPrefixRegex,
  validateApaarFormat,
} from "@schoolmitra/validators";
import { and, desc, eq, inArray } from "drizzle-orm";

describe("WP2 Track B: PenService, MoE Annexure-1 ApaarConsentService, Demographic Parity, ReDoS & SDMS XLSX", () => {
  const schoolA = ISOLATION_IDS.schoolA.id;
  const schoolB = ISOLATION_IDS.schoolB.id;
  const ayA = ISOLATION_IDS.schoolA.academicYearId;
  const ayB = ISOLATION_IDS.schoolB.academicYearId;
  const classAId = ISOLATION_IDS.schoolA.classId;
  const classBId = ISOLATION_IDS.schoolB.classId;

  const adminActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "SCHOOL_ADMIN",
  };
  const principalActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "PRINCIPAL",
  };
  const schoolBActor = {
    userId: ISOLATION_IDS.schoolB.adminUserId,
    email: ISOLATION_IDS.schoolB.adminEmail,
    role: "SCHOOL_ADMIN",
  };

  const runId = Math.random().toString(36).substring(2, 7).toUpperCase();
  const numTail = String(Math.floor(100000 + Math.random() * 899999));

  let class1Created = false;
  let class2Created = false;
  let class10Created = false;
  let class1Id: string;
  let section1Id: string;
  let class2Id: string;
  let section2Id: string;
  let class10Id: string;
  let section10Id: string;
  let minorStuId: string;
  let adultStuId: string;
  let refusedStuId: string;
  let withdrawStuId: string;
  let importStuId: string;
  let archivedStuId: string;
  let schoolBStuId: string;

  const createdStudentsA: string[] = [];
  const createdStudentsB: string[] = [];
  const createdAppsA: string[] = [];

  beforeAll(async () => {
    await seedIsolationSchools();

    await withTenant(schoolA, async (tx) => {
      await tx
        .update(schools)
        .set({
          featureFlags: {
            lateAdmissionRollPolicy: "APPEND",
            studentIdPattern: "STU-{YEAR}-{SEQ}",
            apaarMode: "MANUAL_SDMS",
            dpoContactEmail: "dpo@schoolmitra.internal",
          },
        })
        .where(eq(schools.id, schoolA));

      let c1 = await tx.query.classes.findFirst({
        where: and(
          eq(classes.schoolId, schoolA),
          eq(classes.academicYearId, ayA),
          eq(classes.gradeLevel, "CLASS_1"),
        ),
      });
      if (!c1) {
        const [insertedC1] = await tx
          .insert(classes)
          .values({
            schoolId: schoolA,
            academicYearId: ayA,
            gradeLevel: "CLASS_1",
            displayName: `Class 1 ${runId}`,
            sortOrder: 19,
            isActive: true,
          })
          .returning();
        c1 = insertedC1!;
        class1Created = true;
      }
      class1Id = c1.id;

      const [s1Sec] = await tx
        .insert(sections)
        .values({
          schoolId: schoolA,
          classId: class1Id,
          name: `TB1-${runId}`,
          capacity: 40,
          isActive: true,
        })
        .returning();
      section1Id = s1Sec!.id;

      let c2 = await tx.query.classes.findFirst({
        where: and(
          eq(classes.schoolId, schoolA),
          eq(classes.academicYearId, ayA),
          eq(classes.gradeLevel, "CLASS_2"),
        ),
      });
      if (!c2) {
        const [insertedC2] = await tx
          .insert(classes)
          .values({
            schoolId: schoolA,
            academicYearId: ayA,
            gradeLevel: "CLASS_2",
            displayName: `Class 2 ${runId}`,
            sortOrder: 20,
            isActive: true,
          })
          .returning();
        c2 = insertedC2!;
        class2Created = true;
      }
      class2Id = c2.id;

      const [s2] = await tx
        .insert(sections)
        .values({
          schoolId: schoolA,
          classId: class2Id,
          name: `TB2-${runId}`,
          capacity: 40,
          isActive: true,
        })
        .returning();
      section2Id = s2!.id;

      let c10 = await tx.query.classes.findFirst({
        where: and(
          eq(classes.schoolId, schoolA),
          eq(classes.academicYearId, ayA),
          eq(classes.gradeLevel, "CLASS_10"),
        ),
      });
      if (!c10) {
        const [insertedC10] = await tx
          .insert(classes)
          .values({
            schoolId: schoolA,
            academicYearId: ayA,
            gradeLevel: "CLASS_10",
            displayName: `Class 10 ${runId}`,
            sortOrder: 21,
            isActive: true,
          })
          .returning();
        c10 = insertedC10!;
        class10Created = true;
      }
      class10Id = c10.id;

      const [s10] = await tx
        .insert(sections)
        .values({
          schoolId: schoolA,
          classId: class10Id,
          name: `TB10-${runId}`,
          capacity: 40,
          isActive: true,
        })
        .returning();
      section10Id = s10!.id;

      const insertStu = async (opts: {
        adm: string;
        first: string;
        last: string;
        dob: string;
        clsId: string;
        secId: string;
        isActive?: boolean;
        deletedAt?: Date | null;
        penNumber?: string | null;
        penStatus?: "MISSING" | "PENDING_SDMS_IMPORT" | "VERIFIED" | "DUPLICATE_FLAGGED";
      }) => {
        const [row] = await tx
          .insert(students)
          .values({
            schoolId: schoolA,
            academicYearId: ayA,
            currentClassId: opts.clsId,
            currentSectionId: opts.secId,
            admissionNumber: opts.adm,
            firstNameEncrypted: encryptData(opts.first),
            lastNameEncrypted: encryptData(opts.last),
            dateOfBirth: new Date(opts.dob),
            gender: "FEMALE",
            category: "GENERAL",
            aadhaarLast4: "4321",
            penNumber: opts.penNumber ?? null,
            penStatus: opts.penStatus ?? "MISSING",
            admissionDate: new Date("2026-04-01"),
            isActive: opts.isActive ?? true,
            deletedAt: opts.deletedAt ?? null,
          })
          .returning();
        createdStudentsA.push(row!.id);
        return row!.id;
      };

      minorStuId = await insertStu({
        adm: `TB-MIN-${runId}`,
        first: "Ananya",
        last: "Rao",
        dob: "2015-05-10",
        clsId: class2Id,
        secId: section2Id,
      });

      adultStuId = await insertStu({
        adm: `TB-ADT-${runId}`,
        first: "Karan",
        last: "Joshi",
        dob: "2004-01-15",
        clsId: class10Id,
        secId: section10Id,
      });

      refusedStuId = await insertStu({
        adm: `TB-REF-${runId}`,
        first: "Meera",
        last: "Singh",
        dob: "2015-08-20",
        clsId: class2Id,
        secId: section2Id,
      });

      withdrawStuId = await insertStu({
        adm: `TB-WDR-${runId}`,
        first: "Vihaan",
        last: "Kapoor",
        dob: "2014-03-11",
        clsId: class2Id,
        secId: section2Id,
      });

      importStuId = await insertStu({
        adm: `TB-IMP-${runId}`,
        first: "Kavya",
        last: "Menon",
        dob: "2015-04-04",
        clsId: class2Id,
        secId: section2Id,
      });

      archivedStuId = await insertStu({
        adm: `TB-ARC-${runId}`,
        first: "Old",
        last: "Alum",
        dob: "2013-02-02",
        clsId: class2Id,
        secId: section2Id,
        isActive: false,
        deletedAt: new Date("2026-01-01"),
        penNumber: `55001${numTail}`,
        penStatus: "VERIFIED",
      });
    });

    await withTenant(schoolB, async (tx) => {
      const [sB] = await tx
        .insert(students)
        .values({
          schoolId: schoolB,
          academicYearId: ayB,
          currentClassId: classBId,
          admissionNumber: `TB-B-${runId}`,
          firstNameEncrypted: encryptData("Rohan"),
          lastNameEncrypted: encryptData("Das"),
          dateOfBirth: new Date("2015-07-12"),
          gender: "MALE",
          category: "GENERAL",
          aadhaarLast4: "9876",
          admissionDate: new Date("2026-04-01"),
          isActive: true,
        })
        .returning();
      schoolBStuId = sB!.id;
      createdStudentsB.push(sB!.id);
    });
  });

  afterAll(async () => {
    await withTenant(schoolA, async (tx) => {
      if (createdStudentsA.length > 0) {
        await tx
          .delete(apaarConsentRecords)
          .where(inArray(apaarConsentRecords.studentId, createdStudentsA));
        await tx
          .delete(consentRecords)
          .where(inArray(consentRecords.studentId, createdStudentsA));
        await tx
          .delete(studentSubjectEnrollments)
          .where(inArray(studentSubjectEnrollments.studentId, createdStudentsA));
        await tx
          .delete(studentFamilyMembers)
          .where(inArray(studentFamilyMembers.studentId, createdStudentsA));
        await tx
          .delete(studentClassHistory)
          .where(inArray(studentClassHistory.studentId, createdStudentsA));
        await tx
          .delete(students)
          .where(inArray(students.id, createdStudentsA));
      }
      if (createdAppsA.length > 0) {
        await tx
          .delete(admissionWorkflowSteps)
          .where(inArray(admissionWorkflowSteps.applicationId, createdAppsA));
        await tx
          .delete(admissionApplications)
          .where(inArray(admissionApplications.id, createdAppsA));
      }
      if (section1Id || section2Id || section10Id) {
        await tx
          .delete(sections)
          .where(inArray(sections.id, [section1Id, section2Id, section10Id]));
      }
      const classesToDelete = [
        ...(class1Created ? [class1Id] : []),
        ...(class2Created ? [class2Id] : []),
        ...(class10Created ? [class10Id] : []),
      ];
      if (classesToDelete.length > 0) {
        await tx
          .delete(classes)
          .where(inArray(classes.id, classesToDelete));
      }
      await tx
        .update(schools)
        .set({ featureFlags: {} })
        .where(eq(schools.id, schoolA));
    });

    await withTenant(schoolB, async (tx) => {
      if (createdStudentsB.length > 0) {
        await tx
          .delete(apaarConsentRecords)
          .where(inArray(apaarConsentRecords.studentId, createdStudentsB));
        await tx
          .delete(consentRecords)
          .where(inArray(consentRecords.studentId, createdStudentsB));
        await tx
          .delete(students)
          .where(inArray(students.id, createdStudentsB));
      }
    });
  });

  it("1. Class 2+ admissions auto-set penStatus = PENDING_SDMS_IMPORT while Class 1 defaults to MISSING", async () => {
    const enrollForGrade = async (clsId: string, secId: string, grade: "CLASS_1" | "CLASS_2", label: string) => {
      let appId = "";
      await withTenant(schoolA, async (tx) => {
        const [app] = await tx
          .insert(admissionApplications)
          .values({
            applicationNumber: `APP-${runId}-${label}`,
            schoolId: schoolA,
            academicYearId: ayA,
            applicantNameEncrypted: encryptData(`Child ${label}`),
            dateOfBirth: new Date("2016-05-01"),
            gender: "MALE",
            category: "GENERAL",
            gradeAppliedFor: grade,
            fatherNameEncrypted: encryptData("Father"),
            motherNameEncrypted: encryptData("Mother"),
            primaryContactMobileEncrypted: encryptData("9876543210"),
            primaryContactEmailEncrypted: encryptData("parent@example.com"),
            addressEncrypted: encryptData("Delhi"),
            pincode: "110001",
            status: "OFFER_LETTER",
          })
          .returning();
        appId = app!.id;
        createdAppsA.push(appId);
      });

      const res = await StudentLifecycleEngine.enrollApplicant({
        schoolId: schoolA,
        applicationId: appId,
        classId: clsId,
        sectionId: secId,
        performedByUserId: adminActor.userId,
      });
      createdStudentsA.push(res.studentId);
      return res.studentId;
    };

    const class2EnrolledId = await enrollForGrade(class2Id, section2Id, "CLASS_2", "C2");
    await withTenant(schoolA, async (tx) => {
      const stu = await tx.query.students.findFirst({
        where: eq(students.id, class2EnrolledId),
      });
      expect(stu?.penStatus).toBe("PENDING_SDMS_IMPORT");
    });

    const class1EnrolledId = await enrollForGrade(class1Id, section1Id, "CLASS_1", "C1");
    await withTenant(schoolA, async (tx) => {
      const stu = await tx.query.students.findFirst({
        where: eq(students.id, class1EnrolledId),
      });
      expect(stu?.penStatus).toBe("MISSING");
    });
  });

  it("2. Enforces per-school PEN uniqueness (allows cross-school, blocks archived same-school) & Principal-only VERIFIED PEN override", async () => {
    const sharedPen = `66001${numTail}`;

    // Verify PEN on minorStuId in School A
    const verifyA = await PenService.recordPen(
      schoolA,
      {
        studentId: minorStuId,
        penNumber: sharedPen,
        udiseEnrolledUnder: "GENERAL",
      },
      adminActor,
    );
    expect(verifyA.success).toBe(true);

    // Cross-tenant School B CAN store the same 11-digit PEN cleanly
    const verifyB = await PenService.recordPen(
      schoolB,
      { studentId: schoolBStuId, penNumber: sharedPen },
      schoolBActor,
    );
    expect(verifyB.success).toBe(true);

    // Same-school School A CANNOT assign archived student's PEN (`55001${numTail}`) to another student
    const archivedCollision = await PenService.recordPen(
      schoolA,
      { studentId: adultStuId, penNumber: `55001${numTail}` },
      adminActor,
    );
    expect(archivedCollision.success).toBe(false);
    if (!archivedCollision.success) {
      expect(archivedCollision.errorCode).toBe("PEN_EXISTS");
      expect(archivedCollision.error).toBe(PEN_EXISTS_MESSAGE);
      expect(archivedCollision.conflictingArchived).toBe(true);
    }

    // SCHOOL_ADMIN CANNOT overwrite already VERIFIED PEN (`VERIFIED_PEN_LOCKED`)
    const lockedRes = await PenService.recordPen(
      schoolA,
      { studentId: minorStuId, penNumber: `77001${numTail}` },
      adminActor,
    );
    expect(lockedRes.success).toBe(false);
    if (!lockedRes.success) {
      expect(lockedRes.errorCode).toBe("VERIFIED_PEN_LOCKED");
    }

    // SCHOOL_ADMIN rejected from overridePen
    const forbiddenOverride = await PenService.overridePen(
      schoolA,
      {
        studentId: minorStuId,
        penNumber: `77001${numTail}`,
        reason: "Unauthorized clerk attempt",
      },
      adminActor,
    );
    expect(forbiddenOverride.success).toBe(false);

    // PRINCIPAL overrides VERIFIED PEN cleanly
    const principalOverride = await PenService.overridePen(
      schoolA,
      {
        studentId: minorStuId,
        penNumber: `77001${numTail}`,
        reason: "Corrected digit after SDMS District Officer review",
      },
      principalActor,
    );
    expect(principalOverride.success).toBe(true);
    if (principalOverride.success) {
      expect(principalOverride.penNumber).toBe(`77001${numTail}`);
    }
  });

  it("3. Scores 4-section SDMS readiness (N/A vocational for Class 2 vs assessed Vocational for Class 10)", () => {
    const class2Score = PenService.scoreSdmsReadiness({
      firstName: "Ananya",
      lastName: "Rao",
      dateOfBirth: "2015-05-10",
      gender: "FEMALE",
      aadhaarLast4: "4321",
      penNumber: "77001123456",
      penStatus: "VERIFIED",
      admissionNumber: "ADM-1",
      admissionDate: "2026-04-01",
      currentClassId: class2Id,
      rollNumber: "1",
      udiseEnrolledUnder: "GENERAL",
      optInTransport: false,
      optInHostel: false,
      rteApplicant: false,
      sdmsProfileSyncAt: null,
      gradeLevel: "CLASS_2",
    });
    expect(class2Score.totalApplicableSections).toBe(3);
    expect(class2Score.scorePercent).toBe(100);
    expect(class2Score.sections[3]?.applicable).toBe(false);

    const class10BeforeSync = PenService.scoreSdmsReadiness({
      firstName: "Karan",
      lastName: "Joshi",
      dateOfBirth: "2004-01-15",
      gender: "MALE",
      aadhaarLast4: "4321",
      penNumber: "88001123456",
      penStatus: "VERIFIED",
      admissionNumber: "ADM-2",
      admissionDate: "2026-04-01",
      currentClassId: class10Id,
      rollNumber: "1",
      udiseEnrolledUnder: "GENERAL",
      optInTransport: false,
      optInHostel: false,
      rteApplicant: false,
      sdmsProfileSyncAt: null,
      gradeLevel: "CLASS_10",
    });
    expect(class10BeforeSync.totalApplicableSections).toBe(4);
    expect(class10BeforeSync.completedSections).toBe(3);
    expect(class10BeforeSync.scorePercent).toBe(75);
    expect(class10BeforeSync.sections[3]?.applicable).toBe(true);
    expect(class10BeforeSync.sections[3]?.ready).toBe(false);
  });

  it("4. Enforces 18+ self-consent gate, OPTION_B_REFUSED non-discrimination, latest consent ordering (created_at DESC, id DESC LIMIT 1), and Principal withdrawal + DPO email guardrail", async () => {
    // Minor (< 18) CANNOT self-consent
    const underageSelf = await ApaarConsentService.recordApaarConsent(
      schoolA,
      {
        studentId: minorStuId,
        consentChoice: "OPTION_A_CONSENT",
        isSelfConsent: true,
        consentingGuardianName: "Ananya Rao",
        guardianRelationship: "SELF",
        guardianIdType: "AADHAAR_MASKED",
        guardianIdLast4: "4321",
      },
      adminActor,
    );
    expect(underageSelf.success).toBe(false);
    if (!underageSelf.success) {
      expect(underageSelf.errorCode).toBe("SELF_CONSENT_UNDERAGE");
    }

    // 18+ Adult CAN self-consent
    const adultSelf = await ApaarConsentService.recordApaarConsent(
      schoolA,
      {
        studentId: adultStuId,
        consentChoice: "OPTION_A_CONSENT",
        isSelfConsent: true,
        thirdPartyServicesOptIn: true,
        consentingGuardianName: "Karan Joshi",
        guardianRelationship: "SELF",
        guardianIdType: "PAN",
        guardianIdLast4: "123K",
      },
      adminActor,
    );
    expect(adultSelf.success).toBe(true);

    // OPTION_B_REFUSED sets CONSENT_REFUSED & blocks APAAR request without touching roll/ID eligibility
    const refRes = await ApaarConsentService.recordApaarConsent(
      schoolA,
      {
        studentId: refusedStuId,
        consentChoice: "OPTION_B_REFUSED",
        consentingGuardianName: "Rajesh Singh",
        guardianRelationship: "FATHER",
        guardianIdType: "VOTER_ID",
        guardianIdLast4: "8877",
      },
      adminActor,
    );
    expect(refRes.success).toBe(true);
    if (refRes.success) {
      expect(refRes.apaarIdStatus).toBe("CONSENT_REFUSED");
      expect(refRes.apaarConsentStatus).toBe("OPTED_OUT");
    }

    // Reversing consent later appends a newer record resolved cleanly via ORDER BY created_at DESC, id DESC LIMIT 1
    const firstChoice = await ApaarConsentService.recordApaarConsent(
      schoolA,
      {
        studentId: minorStuId,
        consentChoice: "OPTION_B_REFUSED",
        consentingGuardianName: "Suman Rao",
        guardianRelationship: "MOTHER",
        guardianIdType: "AADHAAR_MASKED",
        guardianIdLast4: "1111",
      },
      adminActor,
    );
    expect(firstChoice.success).toBe(true);
    const secondChoice = await ApaarConsentService.recordApaarConsent(
      schoolA,
      {
        studentId: minorStuId,
        consentChoice: "OPTION_A_CONSENT",
        thirdPartyServicesOptIn: false,
        consentingGuardianName: "Suman Rao",
        guardianRelationship: "MOTHER",
        guardianIdType: "AADHAAR_MASKED",
        guardianIdLast4: "1111",
      },
      adminActor,
    );
    expect(secondChoice.success).toBe(true);

    await withTenant(schoolA, async (tx) => {
      const latest = await ApaarConsentService.getLatestApaarConsentRecord(
        schoolA,
        minorStuId,
        tx,
      );
      expect(latest?.consentChoice).toBe("OPTION_A_CONSENT");
      expect(latest?.id).toBe(secondChoice.success ? secondChoice.recordId : "");
    });

    // Bilingual Annexure-1 HTML includes English & Hindi headers
    const annexHtml = await ApaarConsentService.buildAnnexure1FormHtml(
      schoolA,
      minorStuId,
      "both",
    );
    expect(annexHtml).toContain("MoE Annexure-1");
    expect(annexHtml).toContain("शिक्षा मंत्रालय अनुबंध-1");

    // Withdrawal on withdrawStuId: grant first, then attempt CLERK (rejected), then PRINCIPAL with .internal DPO email (dpoNotifiedAt = null + DPO_EMAIL_UNCONFIGURED audit log!)
    await ApaarConsentService.recordApaarConsent(
      schoolA,
      {
        studentId: withdrawStuId,
        consentChoice: "OPTION_A_CONSENT",
        consentingGuardianName: "Dev Kapoor",
        guardianRelationship: "FATHER",
        guardianIdType: "AADHAAR_MASKED",
        guardianIdLast4: "5544",
      },
      adminActor,
    );

    const clerkWithdraw = await ApaarConsentService.withdrawApaarConsent(
      schoolA,
      { studentId: withdrawStuId, withdrawalReason: "Parent requested opt-out" },
      adminActor,
    );
    expect(clerkWithdraw.success).toBe(false);
    if (!clerkWithdraw.success) {
      expect(clerkWithdraw.errorCode).toBe("FORBIDDEN");
    }

    const internalDpoWithdraw = await ApaarConsentService.withdrawApaarConsent(
      schoolA,
      { studentId: withdrawStuId, withdrawalReason: "Guardian submitted signed revocation" },
      principalActor,
    );
    expect(internalDpoWithdraw.success).toBe(true);
    if (internalDpoWithdraw.success) {
      expect(internalDpoWithdraw.apaarIdStatus).toBe("WITHDRAWN");
      expect(internalDpoWithdraw.dpoNotifiedAt).toBeNull();
      expect(internalDpoWithdraw.dpoEmailUnconfigured).toBe(true);
    }

    await withTenant(schoolA, async (tx) => {
      const auditRow = await tx.query.auditLogs.findFirst({
        where: and(
          eq(auditLogs.schoolId, schoolA),
          eq(auditLogs.tableName, "apaar_consent_records"),
          eq(
            auditLogs.recordId,
            internalDpoWithdraw.success ? internalDpoWithdraw.recordId : "",
          ),
        ),
      });
      expect((auditRow?.metadata as any)?.DPO_EMAIL_UNCONFIGURED).toBe(true);
    });

    // Now configure real external DPO email and verify dpoNotifiedAt IS stamped!
    await updateSchoolIdentitySettings(
      schoolA,
      { dpoContactEmail: "dpo@sunrise.edu.in" },
      principalActor,
    );
    const externalWithdraw = await ApaarConsentService.withdrawApaarConsent(
      schoolA,
      { studentId: adultStuId, withdrawalReason: "Adult student exercised DPDP right" },
      principalActor,
      undefined,
      async () => ({ delivered: true }),
    );
    expect(externalWithdraw.success).toBe(true);
    if (externalWithdraw.success) {
      expect(externalWithdraw.dpoNotifiedAt).not.toBeNull();
      expect(externalWithdraw.dpoEmailUnconfigured).toBe(false);
    }
  });

  it("5. Validates ReDoS-safe apaarPrefixRegex, ^\\d{12}$ format, Aadhaar DEMOGRAPHIC_MISMATCH & NOGEN outcomes", async () => {
    // Leading zero 12-digit numeric APAAR ID matches base APAAR_ID_REGEX
    expect(APAAR_ID_REGEX.test("012345678901")).toBe(true);
    expect(validateApaarFormat("012345678901").valid).toBe(true);

    // ReDoS patterns rejected cleanly
    expect(isSafeApaarPrefixRegex("(a+)+").safe).toBe(false);
    expect(isSafeApaarPrefixRegex("([0-9]+)+").safe).toBe(false);
    expect(isSafeApaarPrefixRegex("^(a|aa)+$").safe).toBe(false);
    expect(isSafeApaarPrefixRegex("x".repeat(65)).safe).toBe(false);
    expect(isSafeApaarPrefixRegex("^[1-9]\\d{11}$").safe).toBe(true);

    const badSettings = await updateSchoolIdentitySettings(
      schoolA,
      { apaarPrefixRegex: "([0-9]+)+" },
      principalActor,
    );
    expect(badSettings.success).toBe(false);

    // Set safe school prefix requiring non-zero leading digit
    const goodSettings = await updateSchoolIdentitySettings(
      schoolA,
      { apaarPrefixRegex: "^[1-9]\\d{11}$" },
      principalActor,
    );
    expect(goodSettings.success).toBe(true);

    // Aadhaar Name Mismatch routes minorStuId to DEMOGRAPHIC_MISMATCH + builds slip HTML
    await ApaarIdService.updateDemographicMatch(
      schoolA,
      {
        studentId: minorStuId,
        aadhaarNameMatch: false,
        aadhaarDobMatch: true,
        aadhaarGenderMatch: true,
      },
      adminActor,
    );
    const reqMismatch = await ApaarIdService.requestApaar(
      schoolA,
      minorStuId,
      adminActor,
    );
    expect(reqMismatch.success).toBe(false);
    if (!reqMismatch.success) {
      expect(reqMismatch.errorCode).toBe("DEMOGRAPHIC_MISMATCH");
      expect(reqMismatch.mismatchedFields).toContain("aadhaarNameMatch");
    }

    const slipHtml = await ApaarIdService.buildDemographicCorrectionSlipHtml(
      schoolA,
      minorStuId,
    );
    expect(slipHtml).toContain("Parent Correction Slip");
    expect(slipHtml).toContain("Student Name mismatch");

    // NOGEN outcome works cleanly while parity is pending
    const nogenRes = await ApaarIdService.recordApaar(
      schoolA,
      {
        studentId: minorStuId,
        outcome: "NOGEN",
        notes: "Parent visiting Aadhaar Seva Kendra for spelling update",
      },
      adminActor,
    );
    expect(nogenRes.success).toBe(true);
    if (nogenRes.success) {
      expect(nogenRes.apaarIdStatus).toBe("NOGEN");
    }

    // Resolve all 3 parity flags -> requestApaar reaches PENDING_UDISE -> prefix mismatch blocked -> valid APAAR GENERATED
    await ApaarIdService.updateDemographicMatch(
      schoolA,
      {
        studentId: minorStuId,
        aadhaarNameMatch: true,
        aadhaarDobMatch: true,
        aadhaarGenderMatch: true,
        udiseEnrolledUnder: "RTE",
      },
      adminActor,
    );
    const reqOk = await ApaarIdService.requestApaar(
      schoolA,
      minorStuId,
      adminActor,
    );
    expect(reqOk.success).toBe(true);
    if (reqOk.success) {
      expect(reqOk.status).toBe("PENDING_UDISE");
    }

    // Blocked by configured prefix regex ^[1-9]\d{11}$
    const leadingZeroBlocked = await ApaarIdService.recordApaar(
      schoolA,
      {
        studentId: minorStuId,
        outcome: "GENERATED",
        apaarId: "012345678901",
      },
      adminActor,
    );
    expect(leadingZeroBlocked.success).toBe(false);
    if (!leadingZeroBlocked.success) {
      expect(leadingZeroBlocked.errorCode).toBe("INVALID_APAAR_FORMAT");
    }

    // Reset prefix regex to null so leading-zero & normal IDs work in XLSX round-trip test
    await updateSchoolIdentitySettings(
      schoolA,
      { apaarPrefixRegex: null },
      principalActor,
    );

    const genOk = await ApaarIdService.recordApaar(
      schoolA,
      {
        studentId: minorStuId,
        outcome: "GENERATED",
        apaarId: "912345678909",
      },
      adminActor,
    );
    expect(genOk.success).toBe(true);
  });

  it("6. Generates 4-section SDMS XLSX (omitting refused/withdrawn APAAR) & imports updates back, plus CBSE ID cards PDF", async () => {
    const xlsxBuffer = await SdmsReconciliationService.exportSdmsWorkbookBuffer(
      schoolA,
      { academicYearId: ayA },
    );

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuffer as any);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "1. General Profile",
      "2. Enrolment Profile",
      "3. Facility Profile",
      "4. Vocational & Sync",
    ]);

    const generalSheet = wb.getWorksheet("1. General Profile")!;
    // Check refused student row has blank APAAR ID and CONSENT_RESTRICTED note
    let foundRefusedRedacted = false;
    generalSheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const adm = String(row.getCell(1).value || "");
      const apaarVal = String(row.getCell(15).value || "");
      const remarks = String(row.getCell(16).value || "");
      if (adm === `TB-REF-${runId}`) {
        expect(apaarVal).toBe("");
        expect(remarks).toBe("CONSENT_RESTRICTED");
        foundRefusedRedacted = true;
      }
    });
    expect(foundRefusedRedacted).toBe(true);

    // Grant Option A consent on importStuId before XLSX reconciliation round-trip
    await ApaarConsentService.recordApaarConsent(
      schoolA,
      {
        studentId: importStuId,
        consentChoice: "OPTION_A_CONSENT",
        consentingGuardianName: "Suresh Menon",
        guardianRelationship: "FATHER",
        guardianIdType: "AADHAAR_MASKED",
        guardianIdLast4: "4321",
      },
      adminActor,
    );

    const impWb = new ExcelJS.Workbook();
    const sheet = impWb.addWorksheet("1. General Profile");
    sheet.addRow(["Admission Number", "Date of Birth", "Student PEN", "APAAR ID", "APAAR Status"]);
    sheet.addRow([`TB-REF-${runId}`, "2015-08-20", `99001${numTail}`, "987654321000", "GENERATED"]);
    const freshPen = `99002${numTail}`;
    sheet.addRow([`TB-IMP-${runId}`, "2015-04-04", freshPen, "812345678901", "GENERATED"]);
    const impBuf = Buffer.from(await impWb.xlsx.writeBuffer());
    const impRes = await SdmsReconciliationService.importSdmsReconciliation(
      schoolA,
      { fileType: "XLSX", fileContentBase64: impBuf.toString("base64") },
      adminActor,
    );
    expect(impRes.success).toBe(true);
    expect(impRes.updatedCount).toBe(1);
    expect(impRes.errors.some((e) => e.error.includes("OPTION_B_REFUSED"))).toBe(true);

    await withTenant(schoolA, async (tx) => {
      const synced = await tx.query.students.findFirst({
        where: eq(students.id, importStuId),
      });
      expect(synced?.penNumber).toBe(freshPen);
      expect(synced?.penStatus).toBe("VERIFIED");
      expect(synced?.apaarId).toBe("812345678901");
      expect(synced?.apaarIdStatus).toBe("GENERATED");
    });

    // Export CBSE ID cards PDF and verify refused student never exposes refusal text on card data
    const idCardsData = await SdmsReconciliationService.exportIdCardsData(schoolA, {
      sectionId: section2Id,
    });
    expect(idCardsData).not.toBeNull();
    const refusedCard = idCardsData!.cards.find((c) => c.studentId === refusedStuId);
    const minorCard = idCardsData!.cards.find((c) => c.studentId === minorStuId);
    expect(refusedCard?.apaarId).toBeNull();
    expect(JSON.stringify(refusedCard)).not.toContain("REFUSED");
    expect(JSON.stringify(refusedCard)).not.toContain("OPTED_OUT");
    expect(minorCard?.apaarId).toBe("912345678909");

    const pdfOut = await SdmsReconciliationService.generateIdCardsPdfBuffer(schoolA, {
      sectionId: section2Id,
    });
    expect(pdfOut).not.toBeNull();
    expect(pdfOut!.totalCards).toBeGreaterThan(0);
    expect(pdfOut!.pdfBase64.length).toBeGreaterThan(100);
    // Clean unused variable warning check
    expect(freshPen.length).toBe(11);
  });
});
