import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  mockTx,
  mockEmitEvent,
  mockWithTenant,
} = vi.hoisted(() => {
  const tx = {
    query: {
      schools: { findFirst: vi.fn() },
      students: { findFirst: vi.fn(), findMany: vi.fn() },
      feeInvoices: { findFirst: vi.fn(), findMany: vi.fn() },
      feeInstallmentPlans: { findFirst: vi.fn(), findMany: vi.fn() },
      feeInstallmentItems: { findMany: vi.fn() },
      feeConcessions: { findFirst: vi.fn(), findMany: vi.fn() },
      feePayments: { findMany: vi.fn() },
      accountLedgerTransactions: { findMany: vi.fn() },
      feeStructures: { findFirst: vi.fn() },
      studentFeeAdvances: { findFirst: vi.fn() },
      rteReimbursementClaims: { findFirst: vi.fn() },
    },
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    execute: vi.fn().mockResolvedValue([]),
  };

  return {
    mockTx: tx,
    mockEmitEvent: vi.fn().mockResolvedValue(undefined),
    mockWithTenant: vi.fn(async (_schoolId: string, fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
});

vi.mock("@schoolmitra/database", () => ({
  db: mockTx,
  withTenant: mockWithTenant,
}));

vi.mock("@/lib/domainEvents", () => ({
  emitDomainEvent: mockEmitEvent,
}));

vi.mock("@/lib/encryption", () => ({
  decryptData: (v: string) => v,
  encryptData: (v: string) => v,
}));

import {
  splitInvoiceIntoInstallmentsPaise,
  toPaise,
  fromPaise,
  applyExitFeeCap,
  applyRteStatutoryExemption,
} from "../feeAssignmentEngine";
import {
  createInstallmentPlan,
  allocatePaymentToInstallmentsOldestFirst,
  requestFeeConcession,
} from "../feeHardeningService";
import { backfillLedgerEntries } from "../feeLedgerReconciliation";
import { transferStudentClassWithFeeReassignment } from "../studentClassTransferService";
import { buildNeutralFeeReminderMessage } from "../../workers/feeReminderWorker";
import { processSchoolLateFeesAndInstallments } from "../../workers/feeLateFeeWorker";

function makeInsertChain(returningRows: unknown[] = [{ id: "new-id" }]) {
  const chain: Record<string, unknown> = {
    values: vi.fn(() => chain),
    onConflictDoUpdate: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

function makeUpdateChain() {
  const chain: Record<string, unknown> = {
    set: vi.fn(() => chain),
    where: vi.fn().mockResolvedValue([]),
  };
  return chain;
}

describe("WP9 Fee Operations Hardening, RTE Exemptions & Exit Caps", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTx.execute.mockResolvedValue([]);
    mockTx.insert.mockImplementation(() => makeInsertChain());
    mockTx.update.mockImplementation(() => makeUpdateChain());
  });

  it("splits invoice paise exactly with remainder allocated to installment #1", () => {
    const parts = splitInvoiceIntoInstallmentsPaise(10000n, 3);
    expect(parts).toEqual([3334n, 3333n, 3333n]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(10000n);
    expect(fromPaise(toPaise("100.00"))).toBe("100.00");
  });

  it("queues > 3 installment plans as PENDING_APPROVAL", async () => {
    mockTx.query.feeInvoices.findFirst.mockResolvedValue({
      id: "inv-1",
      schoolId: "sch-1",
      studentId: "stu-1",
      balanceAmount: "1000.00",
    });
    mockTx.query.feeInstallmentPlans.findFirst.mockResolvedValue(null);
    mockTx.insert.mockImplementationOnce(() =>
      makeInsertChain([{ id: "plan-1", status: "PENDING_APPROVAL" }]),
    );

    const res4 = await createInstallmentPlan(
      "sch-1",
      {
        studentId: "stu-1",
        invoiceId: "inv-1",
        totalInstallments: 4,
        dueDates: ["2026-12-01", "2027-01-01", "2027-02-01", "2027-03-01"],
      },
      { userId: "u-1", email: "acc@school.test", role: "ACCOUNTANT" },
    );

    expect(res4.plan.status).toBe("PENDING_APPROVAL");
    expect(res4.requiresPrincipalApproval).toBe(true);
  });

  it("allocates payments oldest-first across ACTIVE installment items", async () => {
    mockTx.query.feeInstallmentPlans.findFirst.mockResolvedValue({
      id: "plan-1",
      schoolId: "sch-1",
      invoiceId: "inv-1",
      status: "ACTIVE",
    });
    mockTx.query.feeInstallmentItems.findMany.mockResolvedValue([
      {
        id: "item-1",
        sequenceNo: 1,
        amount: "500.00",
        paidAmount: "0.00",
        status: "PENDING",
      },
      {
        id: "item-2",
        sequenceNo: 2,
        amount: "500.00",
        paidAmount: "0.00",
        status: "PENDING",
      },
    ]);

    const allocated = await allocatePaymentToInstallmentsOldestFirst(
      "sch-1",
      "inv-1",
      60000n, // ₹600
      mockTx as never,
    );

    expect(allocated.allocatedPaise).toBe(60000n);
    expect(allocated.planCompleted).toBe(false);
    expect(mockTx.update).toHaveBeenCalled();
  });

  it("enforces single-accrual late fee idempotency (skips invoices with lateFeeAppliedAt)", async () => {
    mockTx.query.schools.findFirst.mockResolvedValue({
      id: "sch-1",
      lateFeePolicy: {
        graceDays: 5,
        mode: "FLAT",
        value: 100,
        cap: 500,
        appliesToHeadIds: [],
      },
    });
    mockTx.query.feeInvoices.findMany.mockResolvedValue([
      {
        id: "inv-already",
        schoolId: "sch-1",
        studentId: "stu-1",
        dueDate: new Date("2026-11-01"),
        status: "OVERDUE",
        balanceAmount: "1000.00",
        lateFeeAmount: "100.00",
        netAmount: "1000.00",
        lateFeeAppliedAt: new Date("2026-11-10"),
        items: [],
      },
    ]);
    mockTx.query.feeInstallmentPlans.findMany.mockResolvedValue([]);

    const res = await processSchoolLateFeesAndInstallments(
      "sch-1",
      new Date("2026-11-28"),
    );

    expect(res.lateFeesApplied).toBe(0);
  });

  it("backfillLedgerEntries defaults to dryRun = true and reports orphans without writing", async () => {
    mockTx.query.feePayments.findMany.mockResolvedValue([
      {
        id: "pay-1",
        schoolId: "sch-1",
        receiptNumber: "REC-001",
        studentId: "stu-1",
        amountPaid: "500.00",
        paymentMethod: "CASH",
        paymentDate: new Date("2026-11-20"),
      },
    ]);
    mockTx.query.accountLedgerTransactions.findMany.mockResolvedValue([]);

    const result = await backfillLedgerEntries("sch-1");

    expect(result.dryRun).toBe(true);
    expect(result.orphanCount).toBe(1);
    expect(result.backfilledCount).toBe(0);
    expect(mockTx.insert).not.toHaveBeenCalled();
  });

  it("preserves immutable fee_payments and records advance credit on class transfer", async () => {
    mockTx.query.students.findFirst.mockResolvedValue({
      id: "stu-1",
      schoolId: "sch-1",
      currentClassId: "cls-old",
      currentSectionId: "sec-old",
      academicYearId: "ay-1",
    });
    mockTx.query.feeInvoices.findMany
      .mockResolvedValueOnce([
        {
          id: "inv-old",
          schoolId: "sch-1",
          studentId: "stu-1",
          academicYearId: "ay-1",
          status: "PARTIAL",
          paidAmount: "400.00",
          balanceAmount: "600.00",
        },
      ])
      .mockResolvedValueOnce([]);
    mockTx.query.studentFeeAdvances.findFirst.mockResolvedValue(null);
    mockTx.query.feeStructures.findFirst.mockResolvedValue(null);

    const res = await transferStudentClassWithFeeReassignment(
      "sch-1",
      "stu-1",
      "cls-new",
      { userId: "u-1", email: "admin@school.test", role: "SCHOOL_ADMIN" },
      { reason: "Section change" },
    );

    expect(res.voidedInvoicesCount).toBe(1);
    expect(res.preservedPaidPaise).toBe(40000n);
    expect(mockTx.insert).toHaveBeenCalled();
  });

  it("stamps exitCappedAt and exitCappedMonth when applyExitFeeCap waives post-exit invoices", async () => {
    mockTx.query.feeInvoices.findMany.mockResolvedValue([
      {
        id: "inv-future",
        schoolId: "sch-1",
        studentId: "stu-1",
        dueDate: new Date("2027-02-10"),
        status: "PENDING",
        balanceAmount: "1500.00",
        paidAmount: "0.00",
        netAmount: "1500.00",
        discountAmount: "0.00",
      },
    ]);

    const res = await applyExitFeeCap(
      "sch-1",
      "stu-1",
      "exit-1",
      "STATUTORY_NON_BLOCKING",
      mockTx as never,
      new Date("2026-12-15"),
    );

    expect(res.invoicesWaived).toBe(1);
    expect(res.cappedPaise).toBe(150000n);
    expect(res.feeCapApplied).toBe(true);
    expect(mockTx.update).toHaveBeenCalled();
    expect(mockTx.insert).toHaveBeenCalled();
  });

  it("auto-applies RTE_STATUTORY concessions and queues discretionary concessions as PENDING_APPROVAL", async () => {
    mockTx.query.students.findFirst.mockResolvedValue({
      id: "stu-1",
      schoolId: "sch-1",
      academicYearId: "ay-1",
      udiseEnrolledUnder: "RTE",
      rteApplicant: true,
    });
    mockTx.query.feeConcessions.findFirst.mockResolvedValue(null);
    mockTx.query.feeInvoices.findMany.mockResolvedValue([
      {
        id: "inv-1",
        schoolId: "sch-1",
        studentId: "stu-1",
        academicYearId: "ay-1",
        status: "PENDING",
        netAmount: "0.00",
        paidAmount: "0.00",
        balanceAmount: "0.00",
        grossAmount: "2000.00",
        discountAmount: "2000.00",
      },
    ]);

    const rteRes = await applyRteStatutoryExemption("sch-1", "stu-1", mockTx as never);
    expect(rteRes.applied).toBe(true);
    expect(rteRes.tuitionExemptedPaise).toBe(200000n);

    mockTx.insert.mockImplementationOnce(() =>
      makeInsertChain([{ id: "conc-disc", approvalStatus: "PENDING_APPROVAL" }]),
    );
    const discRes = await requestFeeConcession(
      "sch-1",
      {
        studentId: "stu-1",
        academicYearId: "ay-1",
        concessionCategory: "GENERAL",
        concessionType: "CUSTOM",
        concessionName: "Principal Grant",
        appliesTo: "ALL",
        discountAmount: 500,
      },
      { userId: "u-1", email: "acc@school.test", role: "ACCOUNTANT" },
    );
    expect(discRes.approvalStatus).toBe("PENDING_APPROVAL");
  });

  it("produces zero-shame polite parent fee reminder copy", () => {
    const msg = buildNeutralFeeReminderMessage({
      tier: "POST_GRACE",
      invoiceNumber: "INV-2026-01",
      balanceAmount: "2500.00",
      dueDate: "2026-12-01",
    });

    expect(msg.toLowerCase()).not.toContain("defaulter");
    expect(msg.toLowerCase()).not.toContain("defaulted");
    expect(msg.toLowerCase()).not.toContain("delinquent");
    expect(msg).toContain("INV-2026-01");
    expect(msg).toContain("2500.00");
  });
});
