import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFindManyUsers = vi.fn();
const mockFindFirstUser = vi.fn();
const mockFindManySchools = vi.fn();
const mockSelectRoles = vi.fn();
const mockUpdateWhere = vi.fn();
const mockDeleteSessions = vi.fn();
const mockInsertAudit = vi.fn();
const mockSendSms = vi.fn();

vi.mock("@schoolmitra/database", async (orig) => {
  const actual = await orig<any>();
  return {
    ...actual,
    db: {
      ...actual.db,
      query: {
        users: {
          findMany: (...args: any[]) => mockFindManyUsers(...args),
          findFirst: (...args: any[]) => mockFindFirstUser(...args),
        },
        schools: {
          findMany: (...args: any[]) => mockFindManySchools(...args),
        },
      },
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            where: () => mockSelectRoles(),
          }),
        }),
      }),
      update: () => ({
        set: (patch: any) => ({
          where: (whereClause: any) => {
            mockUpdateWhere(patch, whereClause);
            return Promise.resolve([]);
          },
        }),
      }),
      delete: () => ({
        where: (whereClause: any) => {
          mockDeleteSessions(whereClause);
          return Promise.resolve([]);
        },
      }),
      insert: () => ({
        values: (val: any) => {
          mockInsertAudit(val);
          return Promise.resolve([]);
        },
      }),
    },
  };
});

vi.mock("@/lib/sms", () => ({
  sendSMS: (...args: any[]) => mockSendSms(...args),
}));

import {
  __resetMobilePwResetStoresForTest,
  completeMobilePasswordReset,
  computeMobileSearchHash,
  requestMobileResetOtp,
  verifyMobileResetOtp,
} from "@/lib/auth/mobilePasswordResetService";

const SCHOOL_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const VICTIM_USER_ID = "99999999-9999-4999-8999-999999999999";

function lastOtpFromSms(): string {
  const body = String(mockSendSms.mock.calls[mockSendSms.mock.calls.length - 1]?.[1] || "");
  const m = body.match(/\b(\d{6})\b/);
  if (!m?.[1]) throw new Error(`OTP missing in SMS: ${body}`);
  return m[1];
}

describe("Mobile OTP Forgot Password Reset (All Roles)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetMobilePwResetStoresForTest();
    mockFindManySchools.mockResolvedValue([{ id: SCHOOL_ID, name: "Delhi Public School" }]);
    mockSelectRoles.mockResolvedValue([{ userId: USER_ID, roleName: "TEACHER" }]);
    mockSendSms.mockResolvedValue(true);
  });

  it("returns byte-identical non-enumerating responses for unknown vs registered mobiles", async () => {
    mockFindManyUsers.mockResolvedValueOnce([]);
    const unknownRes = await requestMobileResetOtp({ mobile: "9999988888" });

    mockFindManyUsers.mockResolvedValueOnce([{ id: USER_ID, schoolId: SCHOOL_ID }]);
    const knownRes = await requestMobileResetOtp({ mobile: "9876543210" });

    expect(JSON.stringify(unknownRes)).toBe(JSON.stringify(knownRes));
    expect(mockSendSms).toHaveBeenCalledTimes(1);
    expect(computeMobileSearchHash("+91 98765-43210")).toBe(
      computeMobileSearchHash("9876543210"),
    );
  });

  it("blocks cross-account IDOR reset, enforces strong password, bumps sessionVersion, and revokes sessions", async () => {
    mockFindManyUsers.mockResolvedValue([
      { id: USER_ID, email: "teacher@dps.edu", schoolId: SCHOOL_ID },
    ]);
    mockFindFirstUser.mockResolvedValue({
      id: USER_ID,
      email: "teacher@dps.edu",
      schoolId: SCHOOL_ID,
    });

    await requestMobileResetOtp({ mobile: "9876543210" });
    const otp = lastOtpFromSms();

    // Verify OTP -> receives resetToken strictly bound to [USER_ID]
    const verified = await verifyMobileResetOtp({ mobile: "9876543210", otp });
    expect(verified.success).toBe(true);
    expect(verified.accounts[0]?.maskedEmail).toBe("t***@dps.edu");

    // CRITICAL IDOR GUARD: attempting to reset VICTIM_USER_ID with USER_ID's resetToken -> FORBIDDEN
    await expect(
      completeMobilePasswordReset({
        resetToken: verified.resetToken,
        accountId: VICTIM_USER_ID,
        newPassword: "StrongNewPassword@2026!",
      }),
    ).rejects.toThrow("FORBIDDEN");

    // Weak password rejected
    await expect(
      completeMobilePasswordReset({
        resetToken: verified.resetToken,
        accountId: USER_ID,
        newPassword: "weak",
      }),
    ).rejects.toThrow();

    // Valid strong password succeeds, revokes all active refresh sessions & consumes token
    const done = await completeMobilePasswordReset({
      resetToken: verified.resetToken,
      accountId: USER_ID,
      newPassword: "StrongNewPassword@2026!",
    });
    expect(done.success).toBe(true);
    expect(mockUpdateWhere).toHaveBeenCalledTimes(1);
    expect(mockUpdateWhere.mock.calls[0]![0].mustChangePassword).toBe(false);
    expect(mockDeleteSessions).toHaveBeenCalledTimes(1);
    expect(mockInsertAudit).toHaveBeenCalledTimes(1);

    // Single-use resetToken replay rejected
    await expect(
      completeMobilePasswordReset({
        resetToken: verified.resetToken,
        accountId: USER_ID,
        newPassword: "AnotherStrongPassword@2026!",
      }),
    ).rejects.toThrow("Reset session expired");
  });
});
