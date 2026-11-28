import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { StudentIdService } from "../studentIdService";
import { ApaarIdService } from "../apaarIdService";
import { PenService, PEN_EXISTS_MESSAGE } from "../penService";
import { ApaarConsentService } from "../apaarConsentService";
import { SdmsReconciliationService } from "../sdmsReconciliationService";
import { RollNumberService } from "../rollNumberService";
import { updateSchoolIdentitySettings } from "../schoolIdentitySettings";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import { withTenant } from "../tenant";
import { encryptData } from "../encryption";
import {
  students,
  sections,
  apaarConsentRecords,
  consentRecords,
  schoolCounters,
  schools,
} from "@schoolmitra/database";
import {
  APAAR_ID_REGEX,
  PEN_NUMBER_REGEX,
  PROHIBITED_STUDENT_IDENTITY_KEYS,
} from "@schoolmitra/validators";
import { eq, and, inArray, like } from "drizzle-orm";

describe("WP2: StudentIdService & ApaarIdService (ID Format, APAAR Regex, Global PEN Guardrail & CSV Security)", () => {
  const schoolA = ISOLATION_IDS.schoolA.id;
  const schoolB = ISOLATION_IDS.schoolB.id;
  const academicYearIdA = ISOLATION_IDS.schoolA.academicYearId;
  const classIdA = ISOLATION_IDS.schoolA.classId;
  const academicYearIdB = ISOLATION_IDS.schoolB.academicYearId;
  const classIdB = ISOLATION_IDS.schoolB.classId;

  const clerkActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "SCHOOL_ADMIN",
  };
  const principalActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "PRINCIPAL",
  };
  const superAdminActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "SUPER_ADMIN",
  };
  const schoolBActor = {
    userId: ISOLATION_IDS.schoolB.adminUserId,
    email: ISOLATION_IDS.schoolB.adminEmail,
    role: "SCHOOL_ADMIN",
  };

  const runId = Math.random().toString(36).substring(2, 7).toUpperCase();
  const suffixDigits = String(Math.floor(10000 + Math.random() * 89999));
  let sectionAId: string;
  let stu1Id: string;
  let stu2Id: string;
  let stuOptOutId: string;
  let stuFormulaId: string;
  let stuSchoolBId: string;
  const createdIdsA: string[] = [];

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
          },
        })
        .where(eq(schools.id, schoolA));

      const [sec] = await tx
        .insert(sections)
        .values({
          schoolId: schoolA,
          classId: classIdA,
          name: `AP${runId}`,
          capacity: 50,
          isActive: true,
        })
        .returning();
      sectionAId = sec!.id;

      const [s1] = await tx
        .insert(students)
        .values({
          schoolId: schoolA,
          academicYearId: academicYearIdA,
          currentClassId: classIdA,
          currentSectionId: sectionAId,
          admissionNumber: `AP-${runId}-1`,
          firstNameEncrypted: encryptData("Diya"),
          lastNameEncrypted: encryptData("Verma"),
          dateOfBirth: new Date("2015-03-14"),
          gender: "FEMALE",
          category: "GENERAL",
          aadhaarLast4: "4321",
          admissionDate: new Date("2026-04-01"),
          isActive: true,
        })
        .returning();
      stu1Id = s1!.id;

      const [s2] = await tx
        .insert(students)
        .values({
          schoolId: schoolA,
          academicYearId: academicYearIdA,
          currentClassId: classIdA,
          currentSectionId: sectionAId,
          admissionNumber: `AP-${runId}-2`,
          firstNameEncrypted: encryptData("Ishaan"),
          lastNameEncrypted: encryptData("Mehta"),
          dateOfBirth: new Date("2015-06-22"),
          gender: "MALE",
          category: "GENERAL",
          aadhaarLast4: "8765",
          admissionDate: new Date("2026-04-02"),
          isActive: true,
        })
        .returning();
      stu2Id = s2!.id;

      const [s3] = await tx
        .insert(students)
        .values({
          schoolId: schoolA,
          academicYearId: academicYearIdA,
          currentClassId: classIdA,
          currentSectionId: sectionAId,
          admissionNumber: `AP-${runId}-3`,
          firstNameEncrypted: encryptData("Riya"),
          lastNameEncrypted: encryptData("Patel"),
          dateOfBirth: new Date("2015-09-09"),
          gender: "FEMALE",
          category: "GENERAL",
          aadhaarLast4: "9988",
          admissionDate: new Date("2026-04-03"),
          isActive: true,
        })
        .returning();
      stuOptOutId = s3!.id;

      // Formula injection test student (malicious Excel payload in firstName)
      const [s4] = await tx
        .insert(students)
        .values({
          schoolId: schoolA,
          academicYearId: academicYearIdA,
          currentClassId: classIdA,
          currentSectionId: sectionAId,
          admissionNumber: `AP-${runId}-4`,
          firstNameEncrypted: encryptData("=CMD('calc')"),
          lastNameEncrypted: encryptData("+SUM(A1:A2)"),
          dateOfBirth: new Date("2015-11-11"),
          gender: "OTHER",
          category: "GENERAL",
          aadhaarLast4: "1122",
          admissionDate: new Date("2026-04-04"),
          apaarNotes: "@HYPERLINK(evil)",
          isActive: true,
        })
        .returning();
      stuFormulaId = s4!.id;

      createdIdsA.push(stu1Id, stu2Id, stuOptOutId, stuFormulaId);
    });

    await withTenant(schoolB, async (tx) => {
      const [sB] = await tx
        .insert(students)
        .values({
          schoolId: schoolB,
          academicYearId: academicYearIdB,
          currentClassId: classIdB,
          admissionNumber: `AP-B-${runId}-1`,
          firstNameEncrypted: encryptData("Arjun"),
          lastNameEncrypted: encryptData("Nair"),
          dateOfBirth: new Date("2015-02-02"),
          gender: "MALE",
          category: "GENERAL",
          admissionDate: new Date("2026-04-01"),
          isActive: true,
        })
        .returning();
      stuSchoolBId = sB!.id;
    });
  });

  afterAll(async () => {
    await withTenant(schoolA, async (tx) => {
      if (createdIdsA.length > 0) {
        await tx
          .delete(apaarConsentRecords)
          .where(inArray(apaarConsentRecords.studentId, createdIdsA));
        await tx
          .delete(consentRecords)
          .where(inArray(consentRecords.studentId, createdIdsA));
        await tx
          .delete(students)
          .where(inArray(students.id, createdIdsA));
      }
      if (sectionAId) {
        await tx.delete(sections).where(eq(sections.id, sectionAId));
      }
      await tx
        .delete(schoolCounters)
        .where(
          and(
            eq(schoolCounters.schoolId, schoolA),
            like(schoolCounters.counterKey, "student_id:%"),
          ),
        );
      await tx
        .update(schools)
        .set({ featureFlags: {} })
        .where(eq(schools.id, schoolA));
    });

    await withTenant(schoolB, async (tx) => {
      if (stuSchoolBId) {
        await tx.delete(students).where(eq(students.id, stuSchoolBId));
      }
    });
  });

  it("1. Validates APAAR (12 numeric digits) and UDISE+ PEN (11 numeric digits) regexes", () => {
    expect(APAAR_ID_REGEX.test("987654321012")).toBe(true);
    expect(APAAR_ID_REGEX.test("100000000001")).toBe(true);
    expect(APAAR_ID_REGEX.test("012345678901")).toBe(true);
    expect(APAAR_ID_REGEX.test("12345678901")).toBe(false);
    expect(APAAR_ID_REGEX.test("12345678901A")).toBe(false);

    expect(PEN_NUMBER_REGEX.test("21045678901")).toBe(true);
    expect(PEN_NUMBER_REGEX.test("01045678901")).toBe(true);
    expect(PEN_NUMBER_REGEX.test("2104567890")).toBe(false);
  });

  it("2. StudentIdService formats {YEAR}/{GRADE}/{SEQ}, guarantees immutability, and restricts override to SUPER_ADMIN", async () => {
    // Pattern STU-{YEAR}-{SEQ}
    const gen1 = await StudentIdService.generate(schoolA, stu1Id, clerkActor);
    expect(gen1.success).toBe(true);
    if (!gen1.success) return;
    expect(gen1.studentIdentifier).toMatch(/^STU-\d{4}-\d{4}$/);
    expect(gen1.alreadyExisted).toBe(false);

    // Idempotent repeat returns existing identifier without bumping counter
    const genAgain = await StudentIdService.generate(schoolA, stu1Id, clerkActor);
    expect(genAgain.success).toBe(true);
    if (genAgain.success) {
      expect(genAgain.studentIdentifier).toBe(gen1.studentIdentifier);
      expect(genAgain.alreadyExisted).toBe(true);
    }

    // SCHOOL_ADMIN cannot force-regenerate
    const blockedRegen = await StudentIdService.generate(
      schoolA,
      stu1Id,
      clerkActor,
      { forceRegenerate: true },
    );
    expect(blockedRegen.success).toBe(false);
    if (!blockedRegen.success) {
      expect(blockedRegen.errorCode).toBe("FORBIDDEN");
    }

    // Custom pattern with {GRADE}
    await updateSchoolIdentitySettings(
      schoolA,
      { studentIdPattern: "SM-{YEAR}-G{GRADE}-{SEQ}" },
      principalActor,
    );
    const gen2 = await StudentIdService.generate(schoolA, stu2Id, principalActor);
    expect(gen2.success).toBe(true);
    if (gen2.success) {
      expect(gen2.studentIdentifier).toMatch(/^SM-\d{4}-G[A-Z0-9]+-\d{4}$/);
    }

    // SUPER_ADMIN can regenerate
    const superRegen = await StudentIdService.generate(
      schoolA,
      stu1Id,
      superAdminActor,
      { forceRegenerate: true },
    );
    expect(superRegen.success).toBe(true);
    if (superRegen.success) {
      expect(superRegen.regenerated).toBe(true);
      expect(superRegen.studentIdentifier).not.toBe(gen1.studentIdentifier);
    }
  });

  it("3. Enforces MoE Annexure-1 consent, OPTION_B_REFUSED exclusion, Clerk vs Principal APAAR RBAC, and mismatch failures", async () => {
    // Request APAAR fails without OPTION_A_CONSENT parental consent
    const noConsent = await ApaarIdService.requestApaar(
      schoolA,
      stu1Id,
      clerkActor,
    );
    expect(noConsent.success).toBe(false);
    if (!noConsent.success) {
      expect(noConsent.errorCode).toBe("APAAR_CONSENT_REQUIRED");
    }

    // Opt-out excludes student from APAAR pending queue and blocks generation
    const optOut = await ApaarConsentService.recordApaarConsent(
      schoolA,
      {
        studentId: stuOptOutId,
        consentChoice: "OPTION_B_REFUSED",
        consentingGuardianName: "Vikram Patel",
        guardianRelationship: "FATHER",
        guardianIdType: "AADHAAR_MASKED",
        guardianIdLast4: "9988",
      },
      clerkActor,
    );
    expect(optOut.success).toBe(true);

    const staleSummary = await RollNumberService.listStaleSections(
      schoolA,
      academicYearIdA,
    );
    const secSummary = staleSummary.sections.find(
      (s) => s.sectionId === sectionAId,
    );
    expect(secSummary?.apaarPendingCount).toBe(3);

    const reqOptOut = await ApaarIdService.requestApaar(
      schoolA,
      stuOptOutId,
      clerkActor,
    );
    expect(reqOptOut.success).toBe(false);
    if (!reqOptOut.success) {
      expect(reqOptOut.errorCode).toBe("APAAR_OPTED_OUT");
    }

    // Grant Option A consent on stu1 -> missing verified PEN triggers PEN_NOT_VERIFIED -> verify PEN + parity -> PENDING_UDISE
    await ApaarConsentService.recordApaarConsent(
      schoolA,
      {
        studentId: stu1Id,
        consentChoice: "OPTION_A_CONSENT",
        consentingGuardianName: "Priya Verma",
        guardianRelationship: "MOTHER",
        guardianIdType: "AADHAAR_MASKED",
        guardianIdLast4: "4321",
      },
      clerkActor,
    );
    const missingPenReq = await ApaarIdService.requestApaar(
      schoolA,
      stu1Id,
      clerkActor,
    );
    expect(missingPenReq.success).toBe(false);
    if (!missingPenReq.success) {
      expect(missingPenReq.errorCode).toBe("PEN_NOT_VERIFIED");
      expect(missingPenReq.missingFields).toContain("penNumber");
    }

    const penA = `210456${suffixDigits}`;
    const penRes = await PenService.recordPen(
      schoolA,
      { studentId: stu1Id, penNumber: penA },
      clerkActor,
    );
    expect(penRes.success).toBe(true);

    await ApaarIdService.updateDemographicMatch(
      schoolA,
      {
        studentId: stu1Id,
        aadhaarNameMatch: true,
        aadhaarDobMatch: true,
        aadhaarGenderMatch: true,
      },
      clerkActor,
    );

    const reqOk = await ApaarIdService.requestApaar(schoolA, stu1Id, clerkActor);
    expect(reqOk.success).toBe(true);
    if (reqOk.success) {
      expect(reqOk.status).toBe("PENDING_UDISE");
    }

    // Log FAILED demographic mismatch on stu2 -> routes to DEMOGRAPHIC_MISMATCH
    const failRes = await ApaarIdService.recordApaar(
      schoolA,
      {
        studentId: stu2Id,
        outcome: "FAILED",
        mismatchReason: "DOB_MISMATCH",
        notes: "Birth year 2015 vs 2014 on Aadhaar",
      },
      clerkActor,
    );
    expect(failRes.success).toBe(true);
    if (failRes.success) {
      expect(failRes.apaarIdStatus).toBe("DEMOGRAPHIC_MISMATCH");
    }

    // Clerk enters valid 12-digit APAAR -> GENERATED
    const genApaar = await ApaarIdService.recordApaar(
      schoolA,
      {
        studentId: stu1Id,
        outcome: "GENERATED",
        apaarId: "912345678901",
      },
      clerkActor,
    );
    expect(genApaar.success).toBe(true);

    // Clerk CANNOT overwrite an already GENERATED APAAR ID
    const clerkOverwrite = await ApaarIdService.recordApaar(
      schoolA,
      {
        studentId: stu1Id,
        outcome: "GENERATED",
        apaarId: "922222222222",
      },
      clerkActor,
    );
    expect(clerkOverwrite.success).toBe(false);
    if (!clerkOverwrite.success) {
      expect(clerkOverwrite.errorCode).toBe("APAAR_ALREADY_GENERATED");
    }

    // SCHOOL_ADMIN CANNOT call overrideApaar (Principal only)
    const adminOverride = await ApaarIdService.overrideApaar(
      schoolA,
      {
        studentId: stu1Id,
        apaarId: "922222222222",
        notes: "Trying as clerk",
      },
      clerkActor,
    );
    expect(adminOverride.success).toBe(false);
    if (!adminOverride.success) {
      expect(adminOverride.errorCode).toBe("FORBIDDEN");
    }

    // PRINCIPAL CAN overrideApaar with audit reason -> MANUAL_OVERRIDE
    const prinOverride = await ApaarIdService.overrideApaar(
      schoolA,
      {
        studentId: stu1Id,
        apaarId: "922222222222",
        notes: "Verified DigiLocker print against Aadhaar gazette",
      },
      principalActor,
    );
    expect(prinOverride.success).toBe(true);
    if (prinOverride.success) {
      expect(prinOverride.apaarIdStatus).toBe("MANUAL_OVERRIDE");
    }
  });

  it("4. Per-school PEN uniqueness allows different schools to hold the same PEN while rejecting within-school collision", async () => {
    const sharedPen = `210456${suffixDigits}`; // already owned by stu1Id in School A
    const schoolBOk = await PenService.recordPen(
      schoolB,
      { studentId: stuSchoolBId, penNumber: sharedPen },
      schoolBActor,
    );
    expect(schoolBOk.success).toBe(true);

    const sameSchoolCollision = await PenService.recordPen(
      schoolA,
      { studentId: stuFormulaId, penNumber: sharedPen },
      clerkActor,
    );
    expect(sameSchoolCollision.success).toBe(false);
    if (!sameSchoolCollision.success) {
      expect(sameSchoolCollision.errorCode).toBe("PEN_EXISTS");
      expect(sameSchoolCollision.error).toBe(PEN_EXISTS_MESSAGE);
      expect(sameSchoolCollision.error.toLowerCase()).not.toContain("23505");
    }
  });

  it("5. CSV export neutralizes formula injection & omits prohibited PII; CSV import normalizes UDISE+ headers & isolates row errors", async () => {
    const csvOut = await SdmsReconciliationService.exportSdmsCsv(schoolA, {
      sectionId: sectionAId,
      academicYearId: academicYearIdA,
    });

    // Formula triggers (=, +, -) must be prefixed with single quote inside CSV
    expect(csvOut).toContain(`"'=CMD('calc')"`);
    expect(csvOut).toContain("'+SUM(A1:A2)");
    expect(csvOut).toContain("'@HYPERLINK(evil)");

    for (const banned of PROHIBITED_STUDENT_IDENTITY_KEYS) {
      expect(csvOut).not.toContain(banned);
    }

    const pen2 = `330456${suffixDigits}`;
    const existingPenA = `210456${suffixDigits}`;
    const noisyCsv = [
      `Admission Number,Date of Birth,Student PEN,"ABC/APAAR ID",APAAR Status`,
      `AP-${runId}-2,22/06/2015,${pen2},876543210987,`,
      `AP-${runId}-4,2015-11-11,${existingPenA},933333333333,`,
      `UNKNOWN-999,2015-01-01,99999999999,01234567890,`,
    ].join("\n");

    const importRes = await SdmsReconciliationService.importSdmsReconciliation(
      schoolA,
      { fileType: "CSV", csvText: noisyCsv },
      clerkActor,
    );
    expect(importRes.success).toBe(true);
    expect(importRes.totalRows).toBe(3);
    expect(importRes.updatedCount).toBe(1);
    expect(importRes.errors.length).toBe(2);
    expect(importRes.errors[0]!.error).toBe(PEN_EXISTS_MESSAGE);

    await withTenant(schoolA, async (tx) => {
      const updated = await tx.query.students.findFirst({
        where: eq(students.id, stu2Id),
      });
      expect(updated?.penNumber).toBe(pen2);
      expect(updated?.penStatus).toBe("VERIFIED");
      expect(updated?.apaarId).toBe("876543210987");
      expect(updated?.apaarIdStatus).toBe("GENERATED");
    });

    const pen4 = `440456${suffixDigits}`;
    await PenService.recordPen(
      schoolA,
      { studentId: stuFormulaId, penNumber: pen4 },
      clerkActor,
    );
    const penOnlyCsv = [
      `PEN,"ABC / APAAR ID"`,
      `${pen4},765432109876`,
    ].join("\n");
    const penOnlyRes = await SdmsReconciliationService.importSdmsReconciliation(
      schoolA,
      { fileType: "CSV", csvText: penOnlyCsv },
      clerkActor,
    );
    expect(penOnlyRes.success).toBe(true);
    expect(penOnlyRes.updatedCount).toBe(1);
    await withTenant(schoolA, async (tx) => {
      const updated4 = await tx.query.students.findFirst({
        where: eq(students.id, stuFormulaId),
      });
      expect(updated4?.apaarId).toBe("765432109876");
      expect(updated4?.apaarIdStatus).toBe("GENERATED");
    });
  });
});
