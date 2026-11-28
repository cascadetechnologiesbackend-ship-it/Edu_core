import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  autoAssignFeeStructuresToStudent,
  recalculateStudentInvoices,
} from "../feeAssignmentEngine";

describe("Fee Assignment Engine (autoAssignFeeStructuresToStudent)", () => {
  const schoolId = "school-111";
  const studentId = "student-222";
  const classId = "class-333";
  const academicYearId = "year-444";

  let mockStudent: any;
  let mockActiveYear: any;
  let mockStructures: any[];
  let mockConcessions: any[];
  let insertedInvoices: any[];

  let mockTx: any;

  beforeEach(() => {
    insertedInvoices = [];

    mockStudent = {
      id: studentId,
      schoolId,
      currentClassId: classId,
      academicYearId,
      isActive: true,
      optInTransport: true,
      optInHostel: true,
    };

    mockActiveYear = {
      id: academicYearId,
      schoolId,
      isActive: true,
    };

    mockStructures = [
      {
        id: "struct-1",
        schoolId,
        academicYearId,
        classId,
        amount: "5000.00",
        isActive: true,
        feeHeadId: "head-tuition",
        dueDate: new Date(),
        term: "TERM_1",
        feeHead: {
          headType: "TUITION",
          code: "TUT",
          name: "Tuition Fee",
          isTaxable: false,
        },
      },
      {
        id: "struct-2",
        schoolId,
        academicYearId,
        classId,
        amount: "1500.00",
        isActive: true,
        feeHeadId: "head-transport",
        dueDate: new Date(),
        term: "TERM_1",
        feeHead: {
          headType: "TRANSPORT",
          code: "TRN",
          name: "Transport Fee",
          isTaxable: false,
        },
      },
    ];

    mockConcessions = [];

    mockTx = {
      query: {
        students: {
          findFirst: vi.fn(() => Promise.resolve(mockStudent)),
        },
        academicYears: {
          findFirst: vi.fn(() => Promise.resolve(mockActiveYear)),
        },
        feeStructures: {
          findMany: vi.fn(() => Promise.resolve(mockStructures)),
        },
        feeConcessions: {
          findMany: vi.fn(() => Promise.resolve(mockConcessions)),
        },
        feeInvoices: {
          findFirst: vi.fn(() => Promise.resolve(null)),
        },
      },
      insert: vi.fn(() => ({
        values: vi.fn((vals: any) => {
          insertedInvoices.push(vals);
          return Promise.resolve();
        }),
      })),
    };
  });

  it("happy path: generates invoices for student with active structures in a transaction", async () => {
    const count = await autoAssignFeeStructuresToStudent(studentId, mockTx);
    expect(count).toBe(2);
    expect(insertedInvoices.length).toBe(2);
    expect(insertedInvoices[0].studentId).toBe(studentId);
    expect(insertedInvoices[0].grossAmount).toBe("5000.00");
    expect(insertedInvoices[1].grossAmount).toBe("1500.00");
  });

  it("transport opt-out: skips transport fee head when optInTransport is false", async () => {
    mockStudent.optInTransport = false;

    const count = await autoAssignFeeStructuresToStudent(studentId, mockTx);
    expect(count).toBe(1);
    expect(insertedInvoices.length).toBe(1);
    expect(insertedInvoices[0].feeStructureId).toBe("struct-1");
  });

  it("idempotency check: does not duplicate invoices if an invoice already exists", async () => {
    // Simulate first invoice already existing
    mockTx.query.feeInvoices.findFirst = vi.fn(({ where }: any) => {
      return Promise.resolve({ id: "existing-inv-1" });
    });

    const count = await autoAssignFeeStructuresToStudent(studentId, mockTx);
    expect(count).toBe(0);
    expect(insertedInvoices.length).toBe(0);
  });

  it("applies concession discount correctly to taxable/net balance calculations", async () => {
    mockConcessions = [
      {
        academicYearId,
        studentId,
        appliesTo: "ALL",
        discountPercentage: "20.00",
      },
    ];
    mockTx.query.feeConcessions.findMany = vi.fn(() => Promise.resolve(mockConcessions));

    const count = await autoAssignFeeStructuresToStudent(studentId, mockTx);
    expect(count).toBe(2);
    // Tuition: 5000 - 20% (1000) = 4000
    expect(insertedInvoices[0].discountAmount).toBe("1000.00");
    expect(insertedInvoices[0].netAmount).toBe("4000.00");
  });

  describe("WP5 Mid-Year Integer-Paise Proration & Recalculation Preservation", () => {
    it("prorates MONTHLY heads with exact BigInt paise rounding (8/12) and enforces min 1 month", async () => {
      mockActiveYear.startDate = "2026-04-01";
      mockActiveYear.endDate = "2027-03-31";
      mockStructures = [
        {
          id: "struct-monthly",
          schoolId,
          academicYearId,
          classId,
          amount: "10000.00",
          isActive: true,
          feeHeadId: "head-tuition",
          dueDate: new Date("2026-04-10"),
          term: "ANNUAL",
          feeHead: {
            headType: "TUITION",
            code: "TUT",
            name: "Annual Tuition",
            isTaxable: false,
            prorationMode: "MONTHLY",
          },
        },
        {
          id: "struct-full",
          schoolId,
          academicYearId,
          classId,
          amount: "2500.00",
          isActive: true,
          feeHeadId: "head-exam",
          dueDate: new Date("2026-04-10"),
          term: "ANNUAL",
          feeHead: {
            headType: "EXAM",
            code: "EXM",
            name: "Admission/Exam Charge",
            isTaxable: false,
            prorationMode: "FULL_YEAR",
          },
        },
      ];

      // Join 2026-08-15 => 8 remaining inclusive months (Aug..Mar out of 12)
      const countAug = await autoAssignFeeStructuresToStudent(
        studentId,
        mockTx,
        schoolId,
        { joiningDate: "2026-08-15" },
      );
      expect(countAug).toBe(2);
      // 1000000 * 8 / 12 = 666666.66... => 666667 paise = 6666.67 (exact integer paise)
      expect(insertedInvoices[0].grossAmount).toBe("6666.67");
      expect(insertedInvoices[0].netAmount).toBe("6666.67");
      expect(insertedInvoices[0].concessionDetails.proration).toMatchObject({
        mode: "MONTHLY",
        totalMonths: 12,
        remainingMonths: 8,
        originalGrossAmount: "10000.00",
        proratedGrossAmount: "6666.67",
      });
      expect(insertedInvoices[1].grossAmount).toBe("2500.00");

      // Join in last month (2027-03-20) => minimum 1 remaining month
      insertedInvoices = [];
      await autoAssignFeeStructuresToStudent(studentId, mockTx, schoolId, {
        joiningDate: "2027-03-20",
      });
      // 1000000 * 1 / 12 = 83333.33... => 833.33
      expect(insertedInvoices[0].grossAmount).toBe("833.33");
      expect(insertedInvoices[0].concessionDetails.proration.remainingMonths).toBe(
        1,
      );
    });

    it("TERMWISE bills active & future terms (termEndIso >= joiningIso) in full and skips only fully elapsed terms", async () => {
      mockActiveYear.startDate = "2026-04-01";
      mockActiveYear.endDate = "2027-03-31";
      mockTx.query.academicTerms = {
        findMany: vi.fn(() =>
          Promise.resolve([
            {
              id: "term-1",
              name: "TERM_1",
              startDate: "2026-04-01",
              endDate: "2026-09-30",
              sortOrder: 1,
            },
            {
              id: "term-2",
              name: "TERM_2",
              startDate: "2026-10-01",
              endDate: "2027-03-31",
              sortOrder: 2,
            },
          ]),
        ),
      };
      mockStructures = [
        {
          id: "struct-t1",
          schoolId,
          academicYearId,
          classId,
          amount: "4000.00",
          isActive: true,
          feeHeadId: "head-tuition",
          dueDate: new Date("2026-04-15"),
          term: "TERM_1",
          feeHead: {
            headType: "TUITION",
            code: "TUT",
            name: "Term Tuition",
            isTaxable: false,
            prorationMode: "TERMWISE",
          },
        },
        {
          id: "struct-t2",
          schoolId,
          academicYearId,
          classId,
          amount: "4000.00",
          isActive: true,
          feeHeadId: "head-tuition",
          dueDate: new Date("2026-10-15"),
          term: "TERM_2",
          feeHead: {
            headType: "TUITION",
            code: "TUT",
            name: "Term Tuition",
            isTaxable: false,
            prorationMode: "TERMWISE",
          },
        },
      ];

      // Join mid-Term 1 (2026-07-15): Term 1 ends 2026-09-30 >= 2026-07-15 => BOTH Term 1 & Term 2 billed in full
      const midTerm1Count = await autoAssignFeeStructuresToStudent(
        studentId,
        mockTx,
        schoolId,
        { joiningDate: "2026-07-15" },
      );
      expect(midTerm1Count).toBe(2);
      expect(insertedInvoices.map((i) => i.term)).toEqual(["TERM_1", "TERM_2"]);

      // Join during Term 2 (2026-11-10): Term 1 (2026-09-30 < 2026-11-10) is skipped; Term 2 billed in full
      insertedInvoices = [];
      const midTerm2Count = await autoAssignFeeStructuresToStudent(
        studentId,
        mockTx,
        schoolId,
        { joiningDate: "2026-11-10" },
      );
      expect(midTerm2Count).toBe(1);
      expect(insertedInvoices[0].term).toBe("TERM_2");
      expect(insertedInvoices[0].grossAmount).toBe("4000.00");
    });

    it("recalculateStudentInvoices preserves concessionDetails.proration key alongside recalculation updates", async () => {
      const updatedPayloads: any[] = [];
      const preservedProration = {
        mode: "MONTHLY",
        joiningDate: "2026-08-15",
        remainingMonths: 8,
        totalMonths: 12,
        proratedGrossAmount: "6666.67",
      };

      const recalcTx = {
        execute: vi.fn(() => Promise.resolve()),
        query: {
          students: { findFirst: vi.fn(() => Promise.resolve(mockStudent)) },
          feeConcessions: {
            findMany: vi.fn(() =>
              Promise.resolve([
                {
                  id: "conc-1",
                  studentId,
                  appliesTo: "ALL",
                  discountPercentage: "10.00",
                  isActive: true,
                },
              ]),
            ),
          },
          feeInvoices: {
            findMany: vi.fn(() =>
              Promise.resolve([
                {
                  id: "inv-prorated-1",
                  studentId,
                  schoolId,
                  grossAmount: "6666.67",
                  paidAmount: "0.00",
                  lateFeeAmount: "0.00",
                  concessionDetails: {
                    proration: preservedProration,
                  },
                  feeStructure: {
                    feeHeadId: "head-tuition",
                    feeHead: { isTaxable: false, gstPercentage: null },
                  },
                },
              ]),
            ),
          },
        },
        update: vi.fn(() => ({
          set: vi.fn((vals: any) => {
            updatedPayloads.push(vals);
            return { where: vi.fn(() => Promise.resolve()) };
          }),
        })),
      };

      const updated = await recalculateStudentInvoices(
        studentId,
        recalcTx,
        schoolId,
      );
      expect(updated).toBe(1);
      expect(updatedPayloads[0].discountAmount).toBe("666.67");
      expect(updatedPayloads[0].netAmount).toBe("6000.00");
      expect(updatedPayloads[0].concessionDetails.proration).toEqual(
        preservedProration,
      );
      expect(updatedPayloads[0].concessionDetails.lastRecalculatedAt).toBeTruthy();
    });
  });
});
