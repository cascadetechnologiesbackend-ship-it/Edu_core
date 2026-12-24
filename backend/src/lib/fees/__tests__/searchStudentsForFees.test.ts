import { describe, it, expect, vi, beforeEach } from "vitest";
import { searchStudentsForFeesForActor } from "../feeCollectionService";

vi.mock("@/lib/serverAuth", () => ({
  requireAuth: vi.fn().mockResolvedValue({
    userId: "user-1",
    role: "ACCOUNTANT",
    email: "acc@test.local",
  }),
  requireSchool: vi.fn().mockResolvedValue({
    id: "school-123",
    name: "DPS Test School",
  }),
}));

let decryptCallCount = 0;
vi.mock("@/lib/encryption", () => ({
  decryptData: vi.fn((val: string) => {
    decryptCallCount++;
    if (!val) return "";
    if (val === "enc-first-arjun") return "Arjun";
    if (val === "enc-last-singh") return "Singh";
    if (val === "enc-first-rohan") return "Rohan";
    if (val === "enc-last-sharma") return "Sharma";
    return val.replace("enc-", "");
  }),
  computeSearchHash: vi.fn((text: string) => `hash-${text.trim().toLowerCase()}`),
  computeLegacySearchHash: vi.fn((text: string) => `legacy-${text.trim().toLowerCase()}`),
}));

vi.mock("@/lib/auditLogger", () => ({
  logFeeAuditEvent: vi.fn().mockResolvedValue(undefined),
}));

const mockClassesFindMany = vi.fn();
const mockSectionsFindMany = vi.fn();
const mockStudentsFindMany = vi.fn();
const mockFeeInvoicesFindMany = vi.fn();

vi.mock("@schoolmitra/database", () => {
  const mockDb = {
    query: {
      classes: {
        findMany: (...args: any[]) => mockClassesFindMany(...args),
      },
      sections: {
        findMany: (...args: any[]) => mockSectionsFindMany(...args),
      },
      students: {
        findMany: (...args: any[]) => mockStudentsFindMany(...args),
      },
      feeInvoices: {
        findMany: (...args: any[]) => mockFeeInvoicesFindMany(...args),
      },
    },
  };
  return {
    db: mockDb,
    withTenant: vi.fn(async (_schoolId: string, cb: any) => cb(mockDb)),
  };
});

describe("POS searchStudentsForFeesForActor Indexed Search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    decryptCallCount = 0;

    mockClassesFindMany.mockResolvedValue([
      { id: "class-1", displayName: "Class 10-A" },
      { id: "class-2", displayName: "Class 9-B" },
    ]);
    mockSectionsFindMany.mockResolvedValue([]);
    mockFeeInvoicesFindMany.mockResolvedValue([
      { studentId: "stud-1", balanceAmount: "1500.00", status: "PENDING" },
      { studentId: "stud-1", balanceAmount: "500.00", status: "PARTIAL" },
    ]);
  });

  it("1. Name match: returns decrypted student with dues", async () => {
    mockStudentsFindMany.mockResolvedValue([
      {
        id: "stud-1",
        admissionNumber: "ADM-101",
        firstNameEncrypted: "enc-first-arjun",
        lastNameEncrypted: "enc-last-singh",
        currentClassId: "class-1",
      },
    ]);

    const res = await searchStudentsForFeesForActor("Arjun");
    expect(res.success).toBe(true);
    expect(res.students).toHaveLength(1);
    expect(res.students![0]!.name).toBe("Arjun Singh");
    expect(res.students![0]!.admissionNumber).toBe("ADM-101");
    expect(res.students![0]!.className).toBe("Class 10-A");
    expect(res.students![0]!.totalDue).toBe(2000);
    expect(res.students![0]!.pendingInvoiceCount).toBe(2);
    expect(decryptCallCount).toBe(2);
  });

  it("2. Admission-number match: finds student by admission number prefix", async () => {
    mockStudentsFindMany.mockResolvedValue([
      {
        id: "stud-2",
        admissionNumber: "ADM-2024-009",
        firstNameEncrypted: "enc-first-rohan",
        lastNameEncrypted: "enc-last-sharma",
        currentClassId: "class-2",
      },
    ]);

    const res = await searchStudentsForFeesForActor("ADM-2024");
    expect(res.success).toBe(true);
    expect(res.students).toHaveLength(1);
    expect(res.students![0]!.admissionNumber).toBe("ADM-2024-009");
    expect(res.students![0]!.name).toBe("Rohan Sharma");
    expect(res.students![0]!.className).toBe("Class 9-B");
    expect(decryptCallCount).toBe(2);
  });

  it("3. Zero-match result: returns empty array immediately and performs ZERO decrypts", async () => {
    mockStudentsFindMany.mockResolvedValue([]);

    const res = await searchStudentsForFeesForActor("NONEXISTENT_STUDENT");
    expect(res.success).toBe(true);
    expect(res.students).toEqual([]);
    expect(decryptCallCount).toBe(0);
    expect(mockFeeInvoicesFindMany).not.toHaveBeenCalled();
  });

  it("4. Limit cap: caps results at maximum 20 students at SQL level and <= 40 decrypts", async () => {
    const mock20Students = Array.from({ length: 20 }, (_, i) => ({
      id: `stud-${i}`,
      admissionNumber: `ADM-${1000 + i}`,
      firstNameEncrypted: `enc-first-${i}`,
      lastNameEncrypted: `enc-last-${i}`,
      currentClassId: "class-1",
    }));
    mockStudentsFindMany.mockResolvedValue(mock20Students);

    const res = await searchStudentsForFeesForActor("");
    expect(res.success).toBe(true);
    expect(res.students).toHaveLength(20);
    expect(mockStudentsFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 20 }),
    );
    expect(decryptCallCount).toBe(40);
  });

  it("5. Escapes LIKE metacharacters (%, _, \\) cleanly", async () => {
    mockStudentsFindMany.mockResolvedValue([
      {
        id: "stud-special",
        admissionNumber: "ADM%10_A",
        firstNameEncrypted: "enc-first-arjun",
        lastNameEncrypted: "enc-last-singh",
        currentClassId: "class-1",
      },
    ]);

    const res = await searchStudentsForFeesForActor("ADM%10_");
    expect(res.success).toBe(true);
    expect(mockStudentsFindMany).toHaveBeenCalledTimes(1);

    const res2 = await searchStudentsForFeesForActor("ADM\\test");
    expect(res2.success).toBe(true);
    expect(mockStudentsFindMany).toHaveBeenCalledTimes(2);
  });
});
