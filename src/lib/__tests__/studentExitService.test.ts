import { describe, it, expect, beforeAll } from "vitest";
import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import {
  students,
  feeHeads,
  feeStructures,
  feeInvoices,
  scholarRegisterEntries,
  transferCertificates,
  domainEvents,
} from "@schoolmitra/database";
import { encryptData } from "../encryption";
import { withTenant } from "../tenant";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import { ensureScholarRegisterEntry } from "../scholarRegisterService";
import {
  initiateStudentExit,
  checkStudentExit,
  issueTransferCertificate,
  issueDuplicateTransferCertificate,
  revokeTransferCertificate,
} from "../studentExitService";
import { updateSchoolIdentitySettings } from "../schoolIdentitySettings";

describe("WP6 Student Exit, Maker-Checker, Fee Cap, Duplicate TC & Isolation", () => {
  const schoolAId = ISOLATION_IDS.schoolA.id;
  const schoolBId = ISOLATION_IDS.schoolB.id;
  const yearAId = ISOLATION_IDS.schoolA.academicYearId;

  const adminActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "SCHOOL_ADMIN",
  };
  const principalActor = {
    userId: ISOLATION_IDS.schoolA.teacherA1UserId,
    email: ISOLATION_IDS.schoolA.teacherA1Email,
    role: "PRINCIPAL",
  };
  const schoolBAdminActor = {
    userId: ISOLATION_IDS.schoolB.adminUserId,
    email: ISOLATION_IDS.schoolB.adminEmail,
    role: "SCHOOL_ADMIN",
  };

  beforeAll(async () => {
    await seedIsolationSchools();
  });

  async function seedActiveStudent(withUnpaidInvoicePaise?: string) {
    const runId = Math.random().toString(36).slice(2, 8);
    return withTenant(schoolAId, async (tx) => {
      const [student] = await tx
        .insert(students)
        .values({
          schoolId: schoolAId,
          academicYearId: yearAId,
          admissionNumber: `ADM-EXIT-${runId}`,
          firstNameEncrypted: encryptData("Aarav"),
          lastNameEncrypted: encryptData(`ExitTest_${runId}`),
          dateOfBirth: new Date("2012-05-15"),
          gender: "MALE",
          category: "GENERAL",
          currentClassId: ISOLATION_IDS.schoolA.classId,
          admissionDate: new Date("2022-04-01"),
          isActive: true,
        })
        .returning();

      if (!student) throw new Error("Failed to seed student");

      if (withUnpaidInvoicePaise) {
        const [head] = await tx
          .insert(feeHeads)
          .values({
            schoolId: schoolAId,
            name: `Tuition_${runId}`,
            headType: "TUITION",
            prorationMode: "NONE",
          })
          .returning();

        const [structure] = await tx
          .insert(feeStructures)
          .values({
            schoolId: schoolAId,
            academicYearId: yearAId,
            classId: ISOLATION_IDS.schoolA.classId,
            feeHeadId: head!.id,
            amount: withUnpaidInvoicePaise,
            term: "QUARTERLY",
            dueDate: new Date("2026-07-01"),
          })
          .returning();

        await tx.insert(feeInvoices).values({
          schoolId: schoolAId,
          studentId: student.id,
          academicYearId: yearAId,
          feeStructureId: structure!.id,
          invoiceNumber: `INV-EXIT-${runId}`,
          term: "QUARTERLY",
          grossAmount: withUnpaidInvoicePaise,
          discountAmount: "0.00",
          taxAmount: "0.00",
          lateFeeAmount: "0.00",
          netAmount: withUnpaidInvoicePaise,
          paidAmount: "0.00",
          balanceAmount: withUnpaidInvoicePaise,
          dueDate: new Date("2026-07-01"),
          status: "PENDING",
        });
      }

      return student;
    });
  }

  it("ensureScholarRegisterEntry is idempotent for legacy students", async () => {
    const student = await seedActiveStudent();
    const id1 = await withTenant(schoolAId, (tx) =>
      ensureScholarRegisterEntry(schoolAId, student.id, tx),
    );
    const id2 = await withTenant(schoolAId, (tx) =>
      ensureScholarRegisterEntry(schoolAId, student.id, tx),
    );
    expect(id1).toBe(id2);

    const rows = await withTenant(schoolAId, (tx) =>
      tx.query.scholarRegisterEntries.findMany({
        where: and(
          eq(scholarRegisterEntries.schoolId, schoolAId),
          eq(scholarRegisterEntries.studentId, student.id),
        ),
      }),
    );
    expect(rows).toHaveLength(1);
  });

  it("enforces maker-checker (SELF_CHECK_FORBIDDEN) and STATUTORY_NON_BLOCKING fee cap with BigInt paise", async () => {
    await updateSchoolIdentitySettings(
      schoolAId,
      { tcDuesPolicy: "STATUTORY_NON_BLOCKING" },
      principalActor,
    );

    const student = await seedActiveStudent("2500.50");
    const initRes = await initiateStudentExit(
      schoolAId,
      {
        studentId: student.id,
        exitType: "TRANSFER",
        effectiveLeavingDate: "2026-11-28",
        reason: "Parent relocation",
        libraryNoc: true,
        transportNoc: true,
        hostelNoc: true,
      },
      adminActor,
    );

    expect(initRes.outstandingFeesPaise).toBe(250050n);

    // Same actor cannot check their own prepared exit request
    await expect(
      checkStudentExit(schoolAId, initRes.exitRequest.id, adminActor),
    ).rejects.toThrow(/SELF_CHECK_FORBIDDEN/);

    // Different actor (Principal) verifies -> caps fees under RTE Sec 5
    const checkRes = await checkStudentExit(
      schoolAId,
      initRes.exitRequest.id,
      principalActor,
    );
    expect(checkRes.capResult.feeCapApplied).toBe(true);
    expect(checkRes.capResult.cappedPaise).toBe(250050n);
    expect(checkRes.capResult.invoicesWaived).toBe(1);

    // Verify ExitFeeCapAppliedEvent persisted
    const events = await withTenant(schoolAId, (tx) =>
      tx.query.domainEvents.findMany({
        where: and(
          eq(domainEvents.schoolId, schoolAId),
          eq(domainEvents.aggregateId, student.id),
          eq(domainEvents.eventType, "ExitFeeCapAppliedEvent"),
        ),
      }),
    );
    expect(events.length).toBeGreaterThanOrEqual(1);

    // School Admin cannot issue TC (Principal only)
    await expect(
      issueTransferCertificate(
        schoolAId,
        {
          exitRequestId: initRes.exitRequest.id,
          conductGrade: "A",
          promotionStatus: "PROMOTED",
        },
        adminActor,
      ),
    ).rejects.toThrow(/FORBIDDEN/);

    // Principal issues TC
    const tc = await issueTransferCertificate(
      schoolAId,
      {
        exitRequestId: initRes.exitRequest.id,
        conductGrade: "A",
        promotionStatus: "PROMOTED",
      },
      principalActor,
    );

    expect(tc.tcNumber).toMatch(/^TC-\d{4}-\d{4}$/);
    expect(tc.verificationHash).toHaveLength(32);

    // Duplicate TC gets a fresh serial (not original TC number)
    const dupTc = await issueDuplicateTransferCertificate(
      schoolAId,
      { originalTcId: tc.id, reason: "Original lost in transit" },
      principalActor,
    );
    expect(dupTc.isDuplicate).toBe(true);
    expect(dupTc.originalTcId).toBe(tc.id);
    expect(dupTc.tcNumber).not.toBe(tc.tcNumber);
    expect(dupTc.tcNumber).toMatch(/^TC-\d{4}-\d{4}$/);

    // Revocation (Principal only)
    const revoked = await revokeTransferCertificate(
      schoolAId,
      { tcId: dupTc.id, reason: "Duplicate cancelled per parent request" },
      principalActor,
    );
    expect(revoked?.isRevoked).toBe(true);
  });

  it("blocks exit check when tcDuesPolicy is HARD_BLOCK and balance > 0", async () => {
    await updateSchoolIdentitySettings(
      schoolAId,
      { tcDuesPolicy: "HARD_BLOCK" },
      principalActor,
    );

    const student = await seedActiveStudent("1500.00");
    const initRes = await initiateStudentExit(
      schoolAId,
      {
        studentId: student.id,
        exitType: "TRANSFER",
        effectiveLeavingDate: "2026-11-28",
        reason: "Transfer",
        libraryNoc: true,
        transportNoc: true,
        hostelNoc: true,
      },
      adminActor,
    );

    await expect(
      checkStudentExit(schoolAId, initRes.exitRequest.id, principalActor),
    ).rejects.toThrow(/HARD_BLOCK/);

    // Restore default policy
    await updateSchoolIdentitySettings(
      schoolAId,
      { tcDuesPolicy: "STATUTORY_NON_BLOCKING" },
      principalActor,
    );
  });

  it("enforces cross-tenant isolation (School B actor cannot exit School A student)", async () => {
    const student = await seedActiveStudent();
    await expect(
      initiateStudentExit(
        schoolBId,
        {
          studentId: student.id,
          exitType: "TRANSFER",
          effectiveLeavingDate: "2026-11-28",
          reason: "Cross-tenant attempt",
          libraryNoc: true,
          transportNoc: true,
          hostelNoc: true,
        },
        schoolBAdminActor,
      ),
    ).rejects.toThrow(/NOT_FOUND/);
  });
});
