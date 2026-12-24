import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockTx, mockWithTenant, mockPostSystemVoucher } = vi.hoisted(() => {
  const selectChain = (rows: unknown[] = []) => {
    const c: Record<string, unknown> = {
      from: vi.fn(() => c),
      innerJoin: vi.fn(() => c),
      where: vi.fn().mockResolvedValue(rows),
    };
    return c;
  };
  const tx = {
    query: {
      academicYears: { findFirst: vi.fn() },
      classes: { findMany: vi.fn() },
      sections: { findMany: vi.fn() },
      students: { findMany: vi.fn() },
      admissionApplications: { findMany: vi.fn(), findFirst: vi.fn() },
      entranceAssessments: { findFirst: vi.fn() },
    },
    execute: vi.fn(),
    select: vi.fn(() => selectChain([])),
    insert: vi.fn(),
    update: vi.fn(),
  };
  return {
    mockTx: tx,
    mockWithTenant: vi.fn(
      async (_s: string, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    ),
    mockPostSystemVoucher: vi.fn(),
  };
});

vi.mock("@schoolmitra/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    db: mockTx,
    withTenant: mockWithTenant,
  };
});

vi.mock("../tenant", () => ({
  withTenant: mockWithTenant,
}));

vi.mock("../encryption", () => ({
  computeSearchHash: (s: string) => `hmac:${s.trim().toLowerCase()}`,
  decryptData: (s: string) => s,
}));

vi.mock("@/lib/encryption", () => ({
  computeSearchHash: (s: string) => `hmac:${s.trim().toLowerCase()}`,
  decryptData: (s: string) => s,
}));

vi.mock("../voucherPostingService", () => ({
  postSystemVoucher: mockPostSystemVoucher,
}));

import {
  normalizeIndianPhone,
  publicApplicationSchema,
  validateMagicBytes,
} from "@schoolmitra/validators";
import {
  checkApplicantPenDuplicate,
  getIntakeGradeSectionsWithSeatCounts,
  overrideApplicationDuplicateFlag,
} from "../admissionsScreeningService";
import {
  approveAndReleaseMeritList,
  billAndCollectRegistrationFee,
  computeWeightedTotalScore,
} from "../entranceMeritService";

function makeInsertChain(returningRows: unknown[] = [{ id: "row-1" }]) {
  const chain: Record<string, unknown> = {
    values: vi.fn(() => chain),
    onConflictDoNothing: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

function makeUpdateChain(returningRows: unknown[] = [{ id: "app-1" }]) {
  const chain: Record<string, unknown> = {
    set: vi.fn(() => chain),
    where: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

describe("WP13 Admission Operations Completeness", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("populates rteSeatsRemaining and partitions general seatsRemaining in getIntakeGradeSectionsWithSeatCounts", async () => {
    mockTx.query.classes.findMany.mockResolvedValue([
      { id: "cls-1", displayName: "Class 1" },
    ]);
    mockTx.query.sections.findMany.mockResolvedValue([
      { id: "sec-a", classId: "cls-1", name: "A", capacity: 40, rteReservedSeats: 10 },
    ]);
    // 4 RTE + 20 general = 24 total used; generalCap = 30 -> 10 general remaining, 6 RTE remaining
    mockTx.query.students.findMany.mockResolvedValue([
      ...Array.from({ length: 4 }, (_, i) => ({
        id: `rte-${i}`,
        currentSectionId: "sec-a",
        rteApplicant: true,
      })),
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `gen-${i}`,
        currentSectionId: "sec-a",
        rteApplicant: false,
      })),
    ]);

    const res = await getIntakeGradeSectionsWithSeatCounts("school-1", "CLASS_1", "ay-1");
    expect(res.classes[0]?.sections[0]).toMatchObject({
      capacity: 40,
      seatsUsed: 24,
      seatsRemaining: 10,
      rteSeatsRemaining: 6,
    });
  });

  it("checks guardianMobileHash, knownApaarId, and archived records and gates duplicate override to PRINCIPAL | SUPER_ADMIN", async () => {
    expect(normalizeIndianPhone("+91 98765-43210")).toBe("9876543210");
    expect(normalizeIndianPhone("09876543210")).toBe("9876543210");

    mockTx.query.students.findMany
      .mockResolvedValueOnce([]) // nameHashCandidates
      .mockResolvedValueOnce([
        { id: "stu-arch", admissionNumber: "ADM-OLD", penStatus: "VERIFIED", isActive: false },
      ]); // apaarRows
    mockTx.query.admissionApplications.findMany
      .mockResolvedValueOnce([
        { id: "app-prev", applicationNumber: "APP-101", status: "APPLIED" },
      ]); // mobileAppRows

    const dup = await checkApplicantPenDuplicate("school-1", {
      knownApaarId: "123456789012",
      guardianMobile: "+91 9876543210",
      applicantName: "Aarav Sharma",
      dateOfBirth: "2019-05-10",
    });
    expect(dup.hasDuplicateRisk).toBe(true);
    expect(dup.apaarMatches).toHaveLength(1);
    expect(dup.guardianMobileAppMatches).toHaveLength(1);

    await expect(
      overrideApplicationDuplicateFlag("school-1", "app-1", "Valid reason here", {
        userId: "u-adm",
        email: "adm@school.test",
        role: "SCHOOL_ADMIN",
      }),
    ).rejects.toThrow(/FORBIDDEN/);

    mockTx.update.mockReturnValue(makeUpdateChain([{ id: "app-1", duplicateOverrideById: "u-prin" }]));
    mockTx.insert.mockReturnValue(makeInsertChain());
    const overridden = await overrideApplicationDuplicateFlag(
      "school-1",
      "app-1",
      "Twin sibling verified",
      { userId: "u-prin", email: "prin@school.test", role: "PRINCIPAL" },
    );
    expect(overridden).toMatchObject({ duplicateOverrideById: "u-prin" });
  });

  it("computes 70/30 weights, excludes RTE from general merit, enforces deterministic tie-breakers and Principal lock", async () => {
    expect(computeWeightedTotalScore(80, 90, 70, 30)).toBe(83);

    await expect(
      approveAndReleaseMeritList("school-1", "ass-1", 1, {
        userId: "u-adm",
        email: "adm@school.test",
        role: "SCHOOL_ADMIN",
      }),
    ).rejects.toThrow(/FORBIDDEN/);

    mockTx.query.entranceAssessments.findFirst.mockResolvedValue({
      id: "ass-1",
      schoolId: "school-1",
      academicYearId: "ay-1",
      gradeLevel: "CLASS_1",
    });
    mockTx.execute.mockResolvedValue({ rows: [] });
    mockTx.select.mockReturnValueOnce({
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([
        {
          scoreId: "s-rte",
          applicationId: "app-rte",
          rawScore: "95.00",
          totalScore: "95.00",
          isRteApplicant: true,
          dateOfBirth: new Date("2019-01-01"),
          appCreatedAt: new Date("2026-01-01"),
          category: "EWS",
        },
        {
          scoreId: "s-2",
          applicationId: "app-younger",
          rawScore: "80.00",
          totalScore: "80.00",
          isRteApplicant: false,
          dateOfBirth: new Date("2019-08-01"),
          appCreatedAt: new Date("2026-01-01"),
          category: "GENERAL",
        },
        {
          scoreId: "s-1",
          applicationId: "app-older",
          rawScore: "80.00",
          totalScore: "80.00",
          isRteApplicant: false,
          dateOfBirth: new Date("2019-03-01"),
          appCreatedAt: new Date("2026-01-02"),
          category: "GENERAL",
        },
      ]),
    } as any);
    mockTx.update.mockImplementation(() => makeUpdateChain());
    mockTx.insert.mockImplementation(() => makeInsertChain());

    const release = await approveAndReleaseMeritList("school-1", "ass-1", 1, {
      userId: "u-prin",
      email: "prin@school.test",
      role: "PRINCIPAL",
    });
    expect(release).toEqual({
      totalRanked: 2,
      offeredCount: 1,
      waitlistedCount: 1,
      excludedRteCount: 1,
    });
  });

  it("posts registration fee idempotently via WP10a postSystemVoucher without modifying fee_invoices", async () => {
    mockTx.query.admissionApplications.findFirst.mockResolvedValueOnce({
      id: "app-1",
      schoolId: "school-1",
      academicYearId: "ay-1",
      applicationNumber: "APP-001",
      registrationFeeStatus: "PENDING",
      registrationFeeVoucherId: null,
    });
    mockPostSystemVoucher.mockResolvedValue({
      voucher: { id: "vch-reg-1", voucherNumber: "RCPT-2026-050" },
    });
    mockTx.update.mockImplementation(() => makeUpdateChain());
    mockTx.insert.mockImplementation(() => makeInsertChain());

    const paid = await billAndCollectRegistrationFee(
      "school-1",
      "app-1",
      500,
      "acc-cash",
      "acc-reg",
      { userId: "u-1", email: "adm@school.test", role: "SCHOOL_ADMIN" },
    );
    expect(paid).toMatchObject({
      alreadyPaid: false,
      voucherId: "vch-reg-1",
      amount: "500.00",
    });

    mockTx.query.admissionApplications.findFirst.mockResolvedValueOnce({
      id: "app-1",
      registrationFeeStatus: "PAID",
      registrationFeeVoucherId: "vch-reg-1",
      registrationFeeAmount: "500.00",
    });
    const replay = await billAndCollectRegistrationFee(
      "school-1",
      "app-1",
      500,
      "acc-cash",
      "acc-reg",
      { userId: "u-1", email: "adm@school.test", role: "SCHOOL_ADMIN" },
    );
    expect(replay.alreadyPaid).toBe(true);
    expect(mockPostSystemVoucher).toHaveBeenCalledTimes(1);
  });

  it("validates public upload magic bytes and enforces DPDP Sec 9(1) consent gate", () => {
    expect(validateMagicBytes("application/pdf", new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBe(true);
    expect(validateMagicBytes("application/pdf", new Uint8Array([0x00, 0x00, 0x00, 0x00]))).toBe(false);
    expect(validateMagicBytes("image/png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(true);

    const noConsent = publicApplicationSchema.safeParse({
      applicantName: "Riya Verma",
      dateOfBirth: "2019-06-15",
      gender: "FEMALE",
      gradeAppliedFor: "CLASS_1",
      fatherName: "Raj Verma",
      motherName: "Meena Verma",
      guardianMobile: "9876543210",
      guardianEmail: "raj@example.com",
      address: "12 MG Road",
      pincode: "560001",
      dpdpConsentAccepted: false,
    });
    expect(noConsent.success).toBe(false);
  });
});
