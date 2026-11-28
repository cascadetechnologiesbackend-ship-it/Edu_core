import { describe, it, expect, beforeAll } from "vitest";
import {
  admissionApplications,
  classes,
  sections,
  students,
} from "@schoolmitra/database";
import { and, eq } from "drizzle-orm";
import { AdmissionsScreeningService } from "../admissionsScreeningService";
import { encryptData, computeSearchHash } from "../encryption";
import { withTenant } from "../tenant";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";

describe("WP3 AdmissionsScreeningService: Live Seat Counts & Duplicate PEN Screening", () => {
  let schoolAId: string;
  let schoolBId: string;
  let academicYearAId: string;
  let classAId: string;

  beforeAll(async () => {
    await seedIsolationSchools();
    schoolAId = ISOLATION_IDS.schoolA.id;
    schoolBId = ISOLATION_IDS.schoolB.id;
    academicYearAId = ISOLATION_IDS.schoolA.academicYearId;
    classAId = ISOLATION_IDS.schoolA.classId;
  });

  it("computes live section seatsUsed / capacity and keeps cross-tenant isolation strict", async () => {
    const runId = Math.random().toString(36).slice(2, 7);
    let createdClassId = "";
    let createdSectionId = "";

    await withTenant(schoolAId, async (tx) => {
      let cls = await tx.query.classes.findFirst({
        where: and(
          eq(classes.schoolId, schoolAId),
          eq(classes.academicYearId, academicYearAId),
          eq(classes.gradeLevel, "CLASS_4"),
        ),
      });
      if (!cls) {
        const [inserted] = await tx
          .insert(classes)
          .values({
            schoolId: schoolAId,
            academicYearId: academicYearAId,
            displayName: `Class 4 (${runId})`,
            gradeLevel: "CLASS_4",
            sortOrder: 40,
            isActive: true,
          })
          .returning();
        cls = inserted!;
      } else if (!cls.isActive) {
        await tx
          .update(classes)
          .set({ isActive: true })
          .where(and(eq(classes.id, cls.id), eq(classes.schoolId, schoolAId)));
      }
      createdClassId = cls.id;

      const [sec] = await tx
        .insert(sections)
        .values({
          schoolId: schoolAId,
          classId: createdClassId,
          name: `S4_${runId}`,
          capacity: 30,
          isActive: true,
        })
        .returning();
      createdSectionId = sec!.id;

      await tx.insert(students).values({
        schoolId: schoolAId,
        academicYearId: academicYearAId,
        admissionNumber: `ADM-SCR-${runId}`,
        firstNameEncrypted: encryptData("Aarav"),
        lastNameEncrypted: encryptData("Verma"),
        firstNameSearchHash: computeSearchHash("Aarav"),
        lastNameSearchHash: computeSearchHash("Verma"),
        dateOfBirth: new Date("2017-06-15"),
        gender: "MALE",
        category: "GENERAL",
        currentClassId: createdClassId,
        currentSectionId: createdSectionId,
        admissionDate: new Date(),
        isActive: true,
      });
    });

    const summaryA =
      await AdmissionsScreeningService.getIntakeGradeSectionsWithSeatCounts(
        schoolAId,
        "CLASS_4",
        academicYearAId,
      );
    const clsSummary = summaryA.classes.find(
      (c) => c.classId === createdClassId,
    );
    const secSummary = clsSummary?.sections.find(
      (s) => s.sectionId === createdSectionId,
    );
    expect(clsSummary).toBeDefined();
    expect(secSummary?.seatsUsed).toBe(1);
    expect(secSummary?.capacity).toBe(30);
    expect(secSummary?.seatsRemaining).toBe(29);
    expect(secSummary?.rteSeatsRemaining).toBeNull();

    // Tenant B must not see School A's created Class 4
    const summaryB =
      await AdmissionsScreeningService.getIntakeGradeSectionsWithSeatCounts(
        schoolBId,
        "CLASS_4",
      );
    expect(
      summaryB.classes.some((c) => c.classId === createdClassId),
    ).toBe(false);
  });

  it("detects archived student PEN, active application PEN, and name+DOB matches without cross-tenant leakage", async () => {
    const runId = Math.random().toString(36).slice(2, 7);
    const archivedPen = `44${String(Math.floor(100000000 + Math.random() * 899999999))}`;
    const appPen = `55${String(Math.floor(100000000 + Math.random() * 899999999))}`;

    await withTenant(schoolAId, async (tx) => {
      await tx.insert(students).values({
        schoolId: schoolAId,
        academicYearId: academicYearAId,
        admissionNumber: `ADM-ARCH-${runId}`,
        firstNameEncrypted: encryptData(`Riya${runId}`),
        lastNameEncrypted: encryptData("Sharma"),
        firstNameSearchHash: computeSearchHash(`Riya${runId}`),
        lastNameSearchHash: computeSearchHash("Sharma"),
        dateOfBirth: new Date("2015-08-20"),
        gender: "FEMALE",
        category: "OBC",
        penNumber: archivedPen,
        penStatus: "VERIFIED",
        currentClassId: classAId,
        admissionDate: new Date("2023-04-01"),
        isActive: false, // Archived student
      });

      await tx.insert(admissionApplications).values({
        schoolId: schoolAId,
        academicYearId: academicYearAId,
        applicationNumber: `APP-PEN-${runId}`,
        applicantNameEncrypted: encryptData(`Kabir ${runId}`),
        dateOfBirth: new Date("2015-03-10"),
        gender: "MALE",
        category: "GENERAL",
        gradeAppliedFor: "CLASS_5",
        fatherNameEncrypted: encryptData("Father"),
        motherNameEncrypted: encryptData("Mother"),
        primaryContactMobileEncrypted: encryptData("9876500112"),
        primaryContactEmailEncrypted: encryptData(`kabir_${runId}@example.com`),
        addressEncrypted: encryptData("12 Park Road"),
        pincode: "500001",
        status: "APPLIED",
        isTransferStudent: true,
        knownPenNumber: appPen,
      });
    });

    const matchArchived =
      await AdmissionsScreeningService.checkApplicantPenDuplicate(schoolAId, {
        penNumber: archivedPen,
        applicantName: `Riya${runId} Sharma`,
        dateOfBirth: "2015-08-20",
      });
    expect(matchArchived.hasDuplicateRisk).toBe(true);
    expect(matchArchived.penMatches[0]?.isActive).toBe(false);
    expect(matchArchived.nameDobMatches.length).toBeGreaterThanOrEqual(1);

    const matchAppPen =
      await AdmissionsScreeningService.checkApplicantPenDuplicate(schoolAId, {
        penNumber: appPen,
        applicantName: "Different Name",
        dateOfBirth: "2015-03-10",
      });
    expect(matchAppPen.hasDuplicateRisk).toBe(true);
    expect(matchAppPen.applicationPenMatches.length).toBe(1);

    // Cross-tenant check: School B must see zero risk for School A PEN
    const crossTenant =
      await AdmissionsScreeningService.checkApplicantPenDuplicate(schoolBId, {
        penNumber: archivedPen,
        applicantName: `Riya${runId} Sharma`,
        dateOfBirth: "2015-08-20",
      });
    expect(crossTenant.hasDuplicateRisk).toBe(false);
    expect(crossTenant.penMatches.length).toBe(0);
    expect(crossTenant.nameDobMatches.length).toBe(0);
  });
});
