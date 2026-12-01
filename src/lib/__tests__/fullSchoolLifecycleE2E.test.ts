import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";

vi.mock("next-auth", () => ({ default: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn().mockResolvedValue(null) }));
import {
  academicYears,
  accountLedgerTransactions,
  alumni,
  auditLogs,
  boardProfiles,
  chartOfAccounts,
  classes,
  db,
  domainEvents,
  feeCarryForwards,
  feeConcessions,
  feeHeads,
  feeInvoices,
  feeStructures,
  fiscalPeriods,
  rolloverRuns,
  rolloverStudentDecisions,
  rteReimbursementClaims,
  schools,
  sections,
  studentAttendance,
  studentClassHistory,
  studentSdmsFacilities,
  students,
  userRoles,
  users,
  voucherLines,
  vouchers,
} from "@schoolmitra/database";
import { withTenant } from "@/lib/tenant";
import { upsertBoardProfile, getBoardIdentityForClass } from "../boardProfileService";
import { getIntakeGradeSectionsWithSeatCounts } from "../admissionsScreeningService";
import { getStudentSdmsFacility, upsertStudentSdmsFacility } from "../sdmsFacilityService";
import { postSystemVoucher } from "../voucherPostingService";
import {
  rollbackRolloverRun,
  runRolloverDryRun,
  executeRolloverRun,
} from "../rolloverEngine";
import { registerPdfFonts } from "../pdf/fonts/registerFonts";
import { withCronAuth } from "../apiAuth";

const RUN_TAG = crypto.randomUUID().slice(0, 5);
const UDISE_UNIQUE = `09${Math.floor(100000000 + Math.random() * 899999999)}`;
const SCHOOL_ID = crypto.randomUUID();
const AY_FROM_ID = crypto.randomUUID();
const CLS_1_ID = crypto.randomUUID();
const CLS_12_ID = crypto.randomUUID();
const SEC_1_ID = crypto.randomUUID();
const SEC_12_ID = crypto.randomUUID();
const HEAD_TUITION_ID = crypto.randomUUID();
const FS_1_ID = crypto.randomUUID();
const STU_RTE_ID = crypto.randomUUID();
const STU_GRAD_ID = crypto.randomUUID();
const INV_RTE_ID = crypto.randomUUID();
const USER_PRIN_ID = crypto.randomUUID();
const COA_CASH_ID = crypto.randomUUID();
const COA_FEE_ID = crypto.randomUUID();
const FP_ID = crypto.randomUUID();

describe("Release Gate: Real-DB Golden-Path Cross-WP E2E & Ops/Font Verification", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)`);
      await tx.insert(schools).values({
        id: SCHOOL_ID,
        name: `Release Gate School ${RUN_TAG}`,
        slug: `rg-school-${RUN_TAG}`,
        board: "CBSE",
        udiseCode: UDISE_UNIQUE,
        state: "Karnataka",
        city: "Bengaluru",
        address: "100 MG Road, Bengaluru",
        pincode: "560001",
        email: `rg-${RUN_TAG}@schoolmitra.test`,
        phone: "9876543210",
        principalName: "Release Gate Principal",
        establishedYear: 2010,
        isActive: true,
      });
    });

    await withTenant(SCHOOL_ID, async (tx) => {
      await tx.insert(users).values({
        id: USER_PRIN_ID,
        email: `prin-${RUN_TAG}@schoolmitra.test`,
        passwordHash: "not-used-in-test",
        schoolId: SCHOOL_ID,
        isActive: true,
      });
      await tx.insert(academicYears).values({
        id: AY_FROM_ID,
        schoolId: SCHOOL_ID,
        label: "2026-27",
        startDate: new Date("2026-04-01T00:00:00.000Z"),
        endDate: new Date("2027-03-31T23:59:59.000Z"),
        isActive: true,
      });

      await tx.insert(classes).values([
        {
          id: CLS_1_ID,
          schoolId: SCHOOL_ID,
          academicYearId: AY_FROM_ID,
          displayName: "Class 1",
          gradeLevel: "CLASS_1",
          sortOrder: 1,
          isActive: true,
        },
        {
          id: CLS_12_ID,
          schoolId: SCHOOL_ID,
          academicYearId: AY_FROM_ID,
          displayName: "Class 12",
          gradeLevel: "CLASS_12",
          sortOrder: 12,
          isActive: true,
        },
      ]);

      await tx.insert(sections).values([
        {
          id: SEC_1_ID,
          schoolId: SCHOOL_ID,
          classId: CLS_1_ID,
          name: "A",
          capacity: 40,
          rteReservedSeats: 10,
          isActive: true,
        },
        {
          id: SEC_12_ID,
          schoolId: SCHOOL_ID,
          classId: CLS_12_ID,
          name: "A",
          capacity: 40,
          rteReservedSeats: 0,
          isActive: true,
        },
      ]);

      await tx.insert(feeHeads).values({
        id: HEAD_TUITION_ID,
        schoolId: SCHOOL_ID,
        name: "Tuition Fee",
        code: `TUI-${RUN_TAG}`,
        headType: "TUITION",
        isActive: true,
      });

      await tx.insert(feeStructures).values({
        id: FS_1_ID,
        schoolId: SCHOOL_ID,
        academicYearId: AY_FROM_ID,
        classId: CLS_1_ID,
        feeHeadId: HEAD_TUITION_ID,
        term: "ANNUAL",
        amount: "1000.00",
        dueDate: new Date("2026-05-01T00:00:00.000Z"),
        isActive: true,
      });

      await tx.insert(students).values([
        {
          id: STU_RTE_ID,
          schoolId: SCHOOL_ID,
          academicYearId: AY_FROM_ID,
          admissionNumber: `ADM-RTE-${RUN_TAG}`,
          firstNameEncrypted: "enc:Aarav",
          lastNameEncrypted: "enc:Rao",
          dateOfBirth: new Date("2019-06-15T00:00:00.000Z"),
          gender: "MALE",
          category: "EWS",
          admissionDate: new Date("2026-04-01T00:00:00.000Z"),
          currentClassId: CLS_1_ID,
          currentSectionId: SEC_1_ID,
          penNumber: `111111111${Math.floor(10 + Math.random() * 89)}`.slice(0, 11),
          rteApplicant: true,
          udiseEnrolledUnder: "RTE",
          isActive: true,
        },
        {
          id: STU_GRAD_ID,
          schoolId: SCHOOL_ID,
          academicYearId: AY_FROM_ID,
          admissionNumber: `ADM-GRD-${RUN_TAG}`,
          firstNameEncrypted: "enc:Diya",
          lastNameEncrypted: "Nair",
          dateOfBirth: new Date("2009-02-10T00:00:00.000Z"),
          gender: "FEMALE",
          category: "GENERAL",
          admissionDate: new Date("2024-04-01T00:00:00.000Z"),
          currentClassId: CLS_12_ID,
          currentSectionId: SEC_12_ID,
          penNumber: `222222222${Math.floor(10 + Math.random() * 89)}`.slice(0, 11),
          rteApplicant: false,
          isActive: true,
        },
      ]);

      await tx.insert(studentClassHistory).values([
        {
          studentId: STU_RTE_ID,
          schoolId: SCHOOL_ID,
          academicYearId: AY_FROM_ID,
          classId: CLS_1_ID,
          sectionId: SEC_1_ID,
          promotionStatus: "ENROLLED",
        },
        {
          studentId: STU_GRAD_ID,
          schoolId: SCHOOL_ID,
          academicYearId: AY_FROM_ID,
          classId: CLS_12_ID,
          sectionId: SEC_12_ID,
          promotionStatus: "ENROLLED",
        },
      ]);

      await tx.insert(feeInvoices).values({
        id: INV_RTE_ID,
        invoiceNumber: `INV-${RUN_TAG}-1`,
        schoolId: SCHOOL_ID,
        academicYearId: AY_FROM_ID,
        studentId: STU_RTE_ID,
        feeStructureId: FS_1_ID,
        term: "ANNUAL",
        dueDate: new Date("2026-05-01T00:00:00.000Z"),
        grossAmount: "1000.00",
        discountAmount: "0.00",
        taxAmount: "0.00",
        netAmount: "1000.00",
        paidAmount: "0.00",
        balanceAmount: "1000.00",
        status: "PENDING",
      });

      await tx.insert(chartOfAccounts).values([
        {
          id: COA_CASH_ID,
          schoolId: SCHOOL_ID,
          code: `1001-${RUN_TAG}`,
          name: "Cash in Hand",
          type: "ASSET",
          isSystem: true,
          isActive: true,
        },
        {
          id: COA_FEE_ID,
          schoolId: SCHOOL_ID,
          code: `4001-${RUN_TAG}`,
          name: "Tuition Income",
          type: "REVENUE",
          isSystem: true,
          isActive: true,
        },
      ]);

      await tx.insert(fiscalPeriods).values({
        id: FP_ID,
        schoolId: SCHOOL_ID,
        financialYearStart: "2026-04-01",
        financialYearEnd: "2027-03-31",
        status: "OPEN",
      });
    });
  });

  afterAll(async () => {
    await db.execute(sql`SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)`);
    await withTenant(SCHOOL_ID, async (tx) => {
      await tx.delete(rolloverStudentDecisions).where(eq(rolloverStudentDecisions.schoolId, SCHOOL_ID));
      await tx.delete(rolloverRuns).where(eq(rolloverRuns.schoolId, SCHOOL_ID));
      await tx.delete(studentAttendance).where(eq(studentAttendance.schoolId, SCHOOL_ID));
      await tx.delete(rteReimbursementClaims).where(eq(rteReimbursementClaims.schoolId, SCHOOL_ID));
      await tx.delete(feeConcessions).where(eq(feeConcessions.schoolId, SCHOOL_ID));
      await tx.delete(feeCarryForwards).where(eq(feeCarryForwards.schoolId, SCHOOL_ID));
      await tx.delete(feeInvoices).where(eq(feeInvoices.schoolId, SCHOOL_ID));
      await tx.delete(feeStructures).where(eq(feeStructures.schoolId, SCHOOL_ID));
      await tx.delete(feeHeads).where(eq(feeHeads.schoolId, SCHOOL_ID));
      await tx.delete(alumni).where(eq(alumni.schoolId, SCHOOL_ID));
      await tx.delete(studentClassHistory).where(eq(studentClassHistory.schoolId, SCHOOL_ID));
      await tx.delete(studentSdmsFacilities).where(eq(studentSdmsFacilities.schoolId, SCHOOL_ID));
      await tx.delete(students).where(eq(students.schoolId, SCHOOL_ID));
      await tx.delete(sections).where(eq(sections.schoolId, SCHOOL_ID));
      await tx.delete(classes).where(eq(classes.schoolId, SCHOOL_ID));
      await tx.delete(accountLedgerTransactions).where(eq(accountLedgerTransactions.schoolId, SCHOOL_ID));
      await tx.delete(voucherLines).where(eq(voucherLines.schoolId, SCHOOL_ID));
      await tx.delete(vouchers).where(and(eq(vouchers.schoolId, SCHOOL_ID), isNotNull(vouchers.reversedVoucherId)));
      await tx.delete(vouchers).where(eq(vouchers.schoolId, SCHOOL_ID));
      await tx.delete(fiscalPeriods).where(eq(fiscalPeriods.schoolId, SCHOOL_ID));
      await tx.delete(chartOfAccounts).where(eq(chartOfAccounts.schoolId, SCHOOL_ID));
      await tx.delete(boardProfiles).where(eq(boardProfiles.schoolId, SCHOOL_ID));
      await tx.delete(domainEvents).where(eq(domainEvents.schoolId, SCHOOL_ID));
      // Note: audit_logs is immutable append-only (DPDP trigger), so archive test school instead of deleting audit_logs/schools
      await tx.delete(academicYears).where(eq(academicYears.schoolId, SCHOOL_ID));
    });
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)`);
      await tx
        .update(schools)
        .set({ isActive: false, status: "ARCHIVED", deletedAt: new Date() })
        .where(eq(schools.id, SCHOOL_ID));
    });
  });

  it("verifies cross-WP DB integration: WP12a/c + WP13 RTE seats + WP10a voucher + WP11 savepoint dry-run, execute, clean rollback & fail-closed rollback guard", async () => {
    const actorPrin = { userId: USER_PRIN_ID, email: `prin-${RUN_TAG}@schoolmitra.test`, role: "PRINCIPAL" };
    const actorAdm = { userId: USER_PRIN_ID, email: `adm-${RUN_TAG}@schoolmitra.test`, role: "SCHOOL_ADMIN" };

    // 1. WP12a Board Profile
    await upsertBoardProfile(
      SCHOOL_ID,
      { board: "CBSE", udiseCode: UDISE_UNIQUE, affiliationNumber: "830999" },
      actorPrin,
    );
    const identity = await getBoardIdentityForClass(SCHOOL_ID, CLS_1_ID);
    expect(identity.udiseCode).toBe(UDISE_UNIQUE);

    // 2. WP13 Intake RTE Seat Partitioning
    const seats = await getIntakeGradeSectionsWithSeatCounts(SCHOOL_ID, "CLASS_1", AY_FROM_ID);
    expect(seats.classes[0]?.sections[0]).toMatchObject({
      capacity: 40,
      rteSeatsRemaining: 9,
      seatsRemaining: 30,
    });

    // 3. WP12c DPDP-restricted SDMS facility
    await upsertStudentSdmsFacility(
      SCHOOL_ID,
      { studentId: STU_GRAD_ID, nccScoutParticipated: true },
      actorAdm,
    );
    await expect(
      getStudentSdmsFacility(SCHOOL_ID, STU_GRAD_ID, {
        userId: USER_PRIN_ID,
        email: "t@test.internal",
        role: "TEACHER",
      }),
    ).rejects.toThrow(/FORBIDDEN/);

    // 4. WP10a Voucher Posting (double-entry RECEIPT)
    const postedVoucher = await postSystemVoucher({
      schoolId: SCHOOL_ID,
      academicYearId: AY_FROM_ID,
      voucherType: "RECEIPT",
      voucherDate: new Date("2026-06-15"),
      narration: "Release Gate Receipt",
      sourceType: "ADJUSTMENT",
      sourceId: INV_RTE_ID,
      actorUserId: USER_PRIN_ID,
      lines: [
        { accountId: COA_CASH_ID, debitAmount: "500.00", creditAmount: "0.00" },
        { accountId: COA_FEE_ID, debitAmount: "0.00", creditAmount: "500.00" },
      ],
    });
    expect(postedVoucher.voucher.status).toBe("POSTED");

    // 5. WP11 Savepoint Dry Run -> zero persisted target year
    const dryRun = await runRolloverDryRun(
      SCHOOL_ID,
      AY_FROM_ID,
      {
        toYearLabel: "2027-28",
        startDate: "2027-04-01",
        endDate: "2028-03-31",
        feeUpliftPercent: 10,
      },
      actorAdm,
    );
    expect(dryRun?.status).toBe("DRY_RUN_DONE");
    expect(dryRun?.toYearId).toBeNull();

    // 6. WP11 Execute Rollover Run (plus retry idempotency check) -> verify in-place student promotion, alumni, carry-forward
    const executed = await executeRolloverRun(SCHOOL_ID, dryRun!.id, actorPrin);
    expect(executed.promotedCount).toBe(1);
    expect(executed.graduatedCount).toBe(1);
    expect(executed.carryForwardsCount).toBe(1);

    // Retry execution on same runId should remain idempotent on carryForwards & alumni
    const retried = await executeRolloverRun(SCHOOL_ID, dryRun!.id, actorPrin);
    expect(retried.carryForwardsCount).toBe(0);

    // 7. Clean Rollback -> reverses posted RTE accrual voucher cleanly via counter-balancing JOURNAL reversal (never deletes accounting history)
    const rb = await rollbackRolloverRun(SCHOOL_ID, dryRun!.id, "2027-28", actorPrin);
    expect(rb).toEqual({ rolledBackStudents: 2, status: "ROLLED_BACK" });

    // Idempotent repeat rollback returns safely with 0 duplicate reversals
    const rbRepeat = await rollbackRolloverRun(SCHOOL_ID, dryRun!.id, "2027-28", actorPrin);
    expect(rbRepeat).toEqual({ rolledBackStudents: 0, status: "ROLLED_BACK" });

    const {
      restoredRte,
      restoredGrad,
      restoredFromYear,
      toHistoryRows,
      remainingAlumni,
      remainingCarryForwards,
      toYearVouchersAfterRb,
    } = await withTenant(SCHOOL_ID, async (tx) => {
      const restoredRte = await tx.query.students.findFirst({ where: eq(students.id, STU_RTE_ID) });
      const restoredGrad = await tx.query.students.findFirst({ where: eq(students.id, STU_GRAD_ID) });
      const restoredFromYear = await tx.query.academicYears.findFirst({ where: eq(academicYears.id, AY_FROM_ID) });
      const toHistoryRows = await tx.query.studentClassHistory.findMany({
        where: and(
          eq(studentClassHistory.schoolId, SCHOOL_ID),
          eq(studentClassHistory.academicYearId, executed.toYearId),
        ),
      });
      const remainingAlumni = await tx.query.alumni.findMany({ where: eq(alumni.schoolId, SCHOOL_ID) });
      const remainingCarryForwards = await tx.query.feeCarryForwards.findMany({
        where: eq(feeCarryForwards.schoolId, SCHOOL_ID),
      });
      const toYearVouchersAfterRb = await tx.query.vouchers.findMany({
        where: and(
          eq(vouchers.schoolId, SCHOOL_ID),
          eq(vouchers.academicYearId, executed.toYearId),
        ),
      });
      return {
        restoredRte,
        restoredGrad,
        restoredFromYear,
        toHistoryRows,
        remainingAlumni,
        remainingCarryForwards,
        toYearVouchersAfterRb,
      };
    });
    expect(restoredRte?.academicYearId).toBe(AY_FROM_ID);
    expect(restoredRte?.currentClassId).toBe(CLS_1_ID);
    expect(restoredGrad?.isActive).toBe(true);
    expect(restoredFromYear?.isActive).toBe(true);
    expect(restoredFromYear?.isLocked).toBe(false);
    expect(toHistoryRows).toHaveLength(0);
    expect(remainingAlumni).toHaveLength(0);
    expect(remainingCarryForwards).toHaveLength(0);

    // Original posted RTE accrual voucher is preserved as CANCELLED alongside its POSTED ADJUSTMENT reversal voucher
    const cancelledOrig = toYearVouchersAfterRb.find((v) => v.sourceType === "RTE_REIMBURSEMENT");
    const reversalVch = toYearVouchersAfterRb.find((v) => v.sourceType === "ADJUSTMENT" && v.reversedVoucherId === cancelledOrig?.id);
    expect(cancelledOrig?.status).toBe("CANCELLED");
    expect(reversalVch?.status).toBe("POSTED");
    expect(reversalVch?.amount).toBe(cancelledOrig?.amount);

    // 8. Live manual voucher in toYear must still trigger fail-closed ROLLBACK_BLOCKED
    const dryRun2 = await runRolloverDryRun(
      SCHOOL_ID,
      AY_FROM_ID,
      {
        toYearLabel: "2027-28",
        startDate: "2027-04-01",
        endDate: "2028-03-31",
        feeUpliftPercent: 10,
      },
      actorAdm,
    );
    const exec2 = await executeRolloverRun(SCHOOL_ID, dryRun2!.id, actorPrin);

    await postSystemVoucher({
      schoolId: SCHOOL_ID,
      academicYearId: exec2.toYearId,
      voucherType: "PAYMENT",
      voucherDate: new Date("2026-06-20"),
      narration: "Manual live expense voucher in target year",
      sourceType: "ADJUSTMENT",
      sourceId: crypto.randomUUID(),
      actorUserId: USER_PRIN_ID,
      lines: [
        { accountId: COA_FEE_ID, debitAmount: "250.00", creditAmount: "0.00" },
        { accountId: COA_CASH_ID, debitAmount: "0.00", creditAmount: "250.00" },
      ],
    });

    await expect(
      rollbackRolloverRun(SCHOOL_ID, dryRun2!.id, "2027-28", actorPrin),
    ).rejects.toThrow(/ROLLBACK_BLOCKED/);

    // 9. Attendance in toYear also triggers fail-closed ROLLBACK_BLOCKED
    await withTenant(SCHOOL_ID, async (tx) => {
      const stu = await tx.query.students.findFirst({ where: eq(students.id, STU_RTE_ID) });
      await tx.insert(studentAttendance).values({
        schoolId: SCHOOL_ID,
        studentId: STU_RTE_ID,
        sectionId: stu!.currentSectionId!,
        academicYearId: exec2.toYearId,
        attendanceDate: new Date("2027-04-05T00:00:00.000Z"),
        status: "PRESENT",
        markedById: USER_PRIN_ID,
      });
    });

    await expect(
      rollbackRolloverRun(SCHOOL_ID, dryRun2!.id, "2027-28", actorPrin),
    ).rejects.toThrow(/ROLLBACK_BLOCKED/);
  }, 30_000);

  it("verifies NotoSans + NotoSansDevanagari TTF assets and fail-closed withCronAuth when CRON_SECRET is unset", async () => {
    const fontsDir = path.resolve(__dirname, "..", "pdf", "fonts");
    for (const fontFile of [
      "NotoSans-Regular.ttf",
      "NotoSans-Bold.ttf",
      "NotoSansDevanagari-Regular.ttf",
      "NotoSansDevanagari-Bold.ttf",
    ]) {
      expect(fs.existsSync(path.join(fontsDir, fontFile))).toBe(true);
    }
    expect(registerPdfFonts()).toBe(true);

    const origEnv = process.env.NODE_ENV;
    const origSecret = process.env.CRON_SECRET;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      process.env.CRON_SECRET = "";
      const handler = withCronAuth(async () => new Response("ok") as any);
      const res = await handler(
        new Request("http://localhost/api/cron/waitlist", {
          method: "POST",
          headers: { Authorization: "Bearer dev-cron-secret-fallback" },
        }),
      );
      expect(res.status).toBe(401);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = origEnv;
      process.env.CRON_SECRET = origSecret;
    }
  });
});
