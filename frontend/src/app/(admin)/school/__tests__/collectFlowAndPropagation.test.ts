import { describe, it, expect, vi, beforeEach } from "vitest";
import { canRoleAccessRoute } from "@schoolmitra/validators";
import { processCounterCollection } from "../collect-fees/actions";
import { postSystemVoucher } from "@schoolmitra/backend/lib/voucherPostingService";
import { invalidateFinanceOnPayment } from "@/lib/financeCache";
import {
  getCarriedFromYearIdsByStudent,
  syncCarryForwardStatusForStudents,
  createCarryForwardEntryAndInvoice,
} from "@schoolmitra/backend/lib/feeCarryForwardService";

const { mockTx, cfUpdateSetMock } = vi.hoisted(() => {
  const cfUpdateSet = vi.fn().mockReturnValue({
    where: vi.fn().mockResolvedValue([]),
  });
  const tx = {
    select: vi.fn(),
    update: vi.fn().mockReturnValue({
      set: cfUpdateSet,
      where: vi.fn().mockResolvedValue([]),
    }),
    insert: vi.fn(),
    query: {
      feeInvoices: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
      },
      feePayments: {
        findMany: vi.fn(),
      },
      feeCarryForwards: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
      },
      feeInstallmentPlans: {
        findFirst: vi.fn(),
      },
      students: {
        findFirst: vi.fn(),
      },
      classes: {
        findFirst: vi.fn(),
      },
      sections: {
        findFirst: vi.fn(),
      },
    },
  };
  return { mockTx: tx, cfUpdateSetMock: cfUpdateSet };
});

vi.mock("@/lib/serverAuth", () => ({
  requireAuth: vi.fn(),
  requireSchool: vi.fn(),
}));

vi.mock("@/lib/auditLogger", () => ({
  logFeeAuditEvent: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/financeCache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/financeCache")>();
  return {
    ...actual,
    invalidateFinanceOnPayment: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("@/workers/financeAutomation", () => ({
  archiveReceiptPdfToS3: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock("@schoolmitra/backend/lib/feeHardeningService", () => ({
  allocatePaymentToInstallmentsOldestFirst: vi.fn().mockResolvedValue({
    allocatedPaise: 0n,
    planCompleted: false,
  }),
}));

vi.mock("@schoolmitra/backend/lib/chartOfAccountsEngine", () => ({
  assertAcademicYearNotLocked: vi.fn().mockResolvedValue(undefined),
  getBankAccountChartAccountId: vi.fn().mockResolvedValue("coa-bank-1"),
  getCashMainChartAccountId: vi.fn().mockResolvedValue("coa-cash-1"),
  getStudentReceivableChartAccountId: vi.fn().mockResolvedValue("coa-ar-1"),
  getFeeRevenueClearingChartAccountId: vi.fn().mockResolvedValue("coa-rev-4000"),
}));

vi.mock("@schoolmitra/backend/lib/voucherPostingService", () => ({
  postSystemVoucher: vi.fn().mockResolvedValue({
    voucher: { id: "vch-101", voucherNumber: "REC-VCH-101" },
    alreadyExisted: false,
  }),
}));

vi.mock("@/db", () => ({
  db: {},
  withTenant: vi.fn(async (_schoolId: string, cb: (tx: typeof mockTx) => any) => cb(mockTx)),
}));

describe("Click-to-Collect Deep Links, Counter Deductions & Carry-Forward Propagation", () => {
  beforeEach(async () => {
    vi.clearAllMocks();

    const { requireAuth, requireSchool } = await import("@/lib/serverAuth");
    (requireAuth as any).mockResolvedValue({
      userId: "usr-principal-1",
      role: "PRINCIPAL",
      email: "principal@oakridge.test",
    });
    (requireSchool as any).mockResolvedValue({
      id: "sch-1",
      name: "Oakridge Global Academy",
      address: "Main Road",
      city: "Jaipur",
      state: "RJ",
      pincode: "302001",
      phone: "9999999999",
    });

    mockTx.select.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          for: vi.fn().mockResolvedValue([
            {
              id: "inv-cf-1",
              schoolId: "sch-1",
              studentId: "stu-1",
              academicYearId: "ay-2026-27",
              invoiceNumber: "CF-2026-AB12",
              term: "ANNUAL",
              grossAmount: "5000.00",
              discountAmount: "0.00",
              lateFeeAmount: "0.00",
              taxAmount: "0.00",
              netAmount: "5000.00",
              paidAmount: "0.00",
              balanceAmount: "5000.00",
              status: "PENDING",
            },
          ]),
        }),
      }),
    });

    mockTx.query.feeInvoices.findFirst.mockResolvedValue({
      id: "inv-cf-1",
      schoolId: "sch-1",
      studentId: "stu-1",
      academicYearId: "ay-2026-27",
      invoiceNumber: "CF-2026-AB12",
      term: "ANNUAL",
      grossAmount: "5000.00",
      discountAmount: "0.00",
      lateFeeAmount: "0.00",
      taxAmount: "0.00",
      netAmount: "5000.00",
      paidAmount: "0.00",
      balanceAmount: "5000.00",
      status: "PENDING",
      feeStructure: null,
    });

    mockTx.query.students.findFirst.mockResolvedValue({
      id: "stu-1",
      admissionNumber: "ADM-100",
      currentClassId: "cls-1",
      currentSectionId: "sec-1",
    });
    mockTx.query.classes.findFirst.mockResolvedValue({ displayName: "Class 5" });
    mockTx.query.sections.findFirst.mockResolvedValue({ name: "B" });
    mockTx.query.feeCarryForwards.findMany.mockResolvedValue([]);
    mockTx.query.feeInvoices.findMany.mockResolvedValue([]);

    mockTx.insert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: "pmt-cf-1", receiptNumber: "REC-2026-0001" }]),
      }),
    });

    mockTx.update.mockReturnValue({
      set: cfUpdateSetMock,
      where: vi.fn().mockResolvedValue([]),
    });
  });

  it("permits SCHOOL_ADMIN, ACCOUNTANT, and PRINCIPAL to access deep-linked /school/collect-fees and /fees/collect routes", () => {
    for (const role of ["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT", "PRINCIPAL"]) {
      expect(canRoleAccessRoute(role, "/school/collect-fees?studentId=stu-1&invoiceId=inv-1")).toBe(true);
      expect(canRoleAccessRoute(role, "/fees/collect?studentId=stu-1")).toBe(true);
    }
    expect(canRoleAccessRoute("TEACHER", "/school/collect-fees?studentId=stu-1")).toBe(false);
    expect(canRoleAccessRoute("PARENT", "/school/collect-fees?studentId=stu-1")).toBe(false);
  });

  it("posts balanced voucher lines for counter discount deduction + late fee and labels CF invoices cleanly", async () => {
    // Student owes Rs 5000; cashier grants Rs 500 discount and adds Rs 100 late fee => Cash collected = Rs 4600
    // Expected balanced voucher:
    //   DR Cash (1000)                  = 4600.00
    //   DR Fee Revenue Clearing (4000)  =  500.00  (counter discount deduction)
    //   CR Fee Revenue Clearing (4000)  =  100.00  (counter late fee assessment)
    //   CR Student Receivable (1200)    = 5000.00  (4600 + 500 - 100)
    //   Total DR = 5100.00 === Total CR = 5100.00
    const res = await processCounterCollection({
      studentId: "stu-1",
      paymentMethod: "CASH",
      bankAccountId: null,
      items: [
        {
          invoiceId: "inv-cf-1",
          amountPaid: 4600,
          discountAdjustment: 500,
          lateFeeAdjustment: 100,
        },
      ],
    });

    expect(res.success).toBe(true);
    expect(res.items?.[0]?.feeHeadName).toBe("Carried Forward Balance");

    expect(postSystemVoucher).toHaveBeenCalledTimes(1);
    const voucherCall = (postSystemVoucher as any).mock.calls[0][0];
    const lines = voucherCall.lines as Array<{
      accountId: string;
      debitAmount?: string;
      creditAmount?: string;
    }>;

    const totalDr = lines.reduce((s, l) => s + parseFloat(l.debitAmount || "0"), 0);
    const totalCr = lines.reduce((s, l) => s + parseFloat(l.creditAmount || "0"), 0);
    expect(totalDr).toBeCloseTo(5100, 2);
    expect(totalCr).toBeCloseTo(5100, 2);
    expect(lines.some((l) => l.accountId === "coa-rev-4000" && l.debitAmount === "500.00")).toBe(true);
    expect(lines.some((l) => l.accountId === "coa-rev-4000" && l.creditAmount === "100.00")).toBe(true);
    expect(lines.some((l) => l.accountId === "coa-ar-1" && l.creditAmount === "5000.00")).toBe(true);

    expect(invalidateFinanceOnPayment).toHaveBeenCalledWith("sch-1", ["inv-cf-1"]);
  });

  it("identifies superseded prior-year invoices and transitions carry-forward status to SETTLED when CF balance is paid", async () => {
    const mockCarryTx = {
      query: {
        feeCarryForwards: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: "cf-1",
              studentId: "stu-1",
              fromAcademicYearId: "ay-2025-26",
              toAcademicYearId: "ay-2026-27",
              status: "APPLIED",
            },
          ]),
          findFirst: vi.fn().mockResolvedValue({ id: "cf-1" }),
        },
        feeInvoices: {
          findMany: vi.fn().mockResolvedValue([
            {
              studentId: "stu-1",
              academicYearId: "ay-2026-27",
              invoiceNumber: "CF-2026-AB12",
              balanceAmount: "0.00",
              status: "PAID",
            },
          ]),
        },
      },
      update: vi.fn().mockReturnValue({
        set: cfUpdateSetMock,
        where: vi.fn().mockResolvedValue([]),
      }),
      insert: vi.fn(),
    };

    const map = await getCarriedFromYearIdsByStudent("sch-1", mockCarryTx, ["stu-1"]);
    expect(map.get("stu-1")?.has("ay-2025-26")).toBe(true);

    const updated = await syncCarryForwardStatusForStudents("sch-1", ["stu-1"], mockCarryTx);
    expect(updated).toBe(1);
    expect(cfUpdateSetMock).toHaveBeenCalledWith({ status: "SETTLED" });

    // Idempotency: createCarryForwardEntryAndInvoice skips duplicate when findFirst finds existingCf
    const dupCheck = await createCarryForwardEntryAndInvoice({
      schoolId: "sch-1",
      studentId: "stu-1",
      fromAcademicYearId: "ay-2025-26",
      toAcademicYearId: "ay-2026-27",
      duePaise: 500000,
      actorUserId: "usr-admin-1",
      tx: mockCarryTx,
    });
    expect(dupCheck.created).toBe(false);
    expect(mockCarryTx.insert).not.toHaveBeenCalled();
  });
});
