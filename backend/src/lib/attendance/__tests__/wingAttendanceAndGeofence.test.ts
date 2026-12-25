import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFindFirstStaff = vi.fn();
const mockFindFirstSchool = vi.fn();
const mockFindFirstAttendance = vi.fn();
const mockInsertReturning = vi.fn();
const mockInsertValues = vi.fn();
const mockUpdateWhere = vi.fn();

const mockTx = {
  query: {
    staff: { findFirst: (...args: any[]) => mockFindFirstStaff(...args) },
    schools: { findFirst: (...args: any[]) => mockFindFirstSchool(...args) },
    staffAttendance: {
      findFirst: (...args: any[]) => mockFindFirstAttendance(...args),
    },
  },
  insert: (table: any) => ({
    values: (val: any) => {
      mockInsertValues(table, val);
      return {
        returning: () => mockInsertReturning(table, val),
      };
    },
  }),
  update: () => ({
    set: (patch: any) => ({
      where: (whereClause: any) => {
        mockUpdateWhere(patch, whereClause);
        return Promise.resolve([]);
      },
    }),
  }),
};

vi.mock("@schoolmitra/database", async (orig) => {
  const actual = await orig<any>();
  return {
    ...actual,
    withTenant: async (_schoolId: string, cb: (tx: any) => Promise<any>) => cb(mockTx),
  };
});

vi.mock("@/lib/pii/scanEnforcement", () => ({
  scanContentForPII: async ({ text }: { text: string }) => {
    const hasPhone = /\b\d{10}\b/.test(text);
    return {
      hasPII: hasPhone,
      riskLevel: hasPhone ? "HIGH" : "NONE",
      detectedTypes: [],
      matchCount: hasPhone ? 1 : 0,
      detectedPII: [],
      decision: hasPhone ? "BLOCKED" : "LOGGED_ONLY",
      contentHash: "h",
    };
  },
}));

import {
  computeAttendancePercentageByDistinctDate,
  computeHaversineDistanceMeters,
  getMyPunchStatus,
  getTodayIstDateString,
  resolveEffectiveAttendanceMode,
  reviewOutsidePunchOverride,
  submitStaffGeoPunch,
} from "@/lib/attendance/staffGeofenceService";

const SCHOOL_ID = "11111111-1111-4111-8111-111111111111";
const STAFF_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const ATT_ID = "44444444-4444-4444-8444-444444444444";

const CAMPUS_LAT = 12.9716;
const CAMPUS_LNG = 77.5946;

describe("Wing-wise attendance policy & geofenced staff punch-in", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindFirstStaff.mockResolvedValue({ id: STAFF_ID, employeeCode: "EMP-01" });
    mockFindFirstSchool.mockResolvedValue({
      featureFlags: {
        staffGeofence: {
          enabled: true,
          latitude: CAMPUS_LAT,
          longitude: CAMPUS_LNG,
          radiusMeters: 200,
          maxAccuracyMeters: 150,
          allowOutsideOverride: true,
        },
      },
    });
    mockFindFirstAttendance.mockResolvedValue(null);
    mockInsertReturning.mockResolvedValue([{ id: ATT_ID }]);
  });

  it("resolves wing defaults and per-class overrides accurately", () => {
    expect(resolveEffectiveAttendanceMode({}, "NURSERY")).toBe("ONCE_DAILY");
    expect(resolveEffectiveAttendanceMode({}, "CLASS_5")).toBe("ONCE_DAILY");
    expect(resolveEffectiveAttendanceMode({}, "CLASS_8")).toBe("ONCE_DAILY");
    expect(resolveEffectiveAttendanceMode({}, "CLASS_9")).toBe("EVERY_PERIOD");
    expect(resolveEffectiveAttendanceMode({}, "CLASS_12")).toBe("EVERY_PERIOD");
    expect(
      resolveEffectiveAttendanceMode(
        {
          attendancePolicy: {
            byWing: { CLASS_9_10: "ONCE_DAILY" },
            classOverrides: { "class-override-1": "EVERY_PERIOD" },
          },
        },
        "CLASS_9",
        "class-override-1",
      ),
    ).toBe("EVERY_PERIOD");
  });

  it("computes IST date boundary accurately across UTC midnight", () => {
    // 2026-12-24 20:00 UTC === 2026-12-25 01:30 IST
    expect(getTodayIstDateString(new Date("2026-12-24T20:00:00.000Z"))).toBe(
      "2026-12-25",
    );
  });

  it("computes accurate Haversine distance and approves inside-radius clock-in", async () => {
    expect(computeHaversineDistanceMeters(CAMPUS_LAT, CAMPUS_LNG, CAMPUS_LAT, CAMPUS_LNG)).toBe(0);
    const res = await submitStaffGeoPunch(
      SCHOOL_ID,
      { userId: USER_ID, email: "t@dps.edu", role: "TEACHER" },
      {
        action: "CLOCK_IN",
        latitude: CAMPUS_LAT + 0.0005, // ~55m north
        longitude: CAMPUS_LNG,
        accuracyMeters: 25,
      },
    );
    expect(res.success).toBe(true);
    expect(res.geofenceVerified).toBe(true);
    expect((res as any).punchOverrideStatus).toBe("APPROVED");
  });

  it("flags outside-radius punch for review when allowed, blocks PII in outsideReason, and hard-rejects when disallowed", async () => {
    await expect(
      submitStaffGeoPunch(
        SCHOOL_ID,
        { userId: USER_ID, email: "t@dps.edu", role: "TEACHER" },
        {
          action: "CLOCK_IN",
          latitude: CAMPUS_LAT + 0.01,
          longitude: CAMPUS_LNG,
          accuracyMeters: 20,
          outsideReason: "Call me at 9876543210",
        },
      ),
    ).rejects.toThrow("Do not include phone numbers");

    const flagged = await submitStaffGeoPunch(
      SCHOOL_ID,
      { userId: USER_ID, email: "t@dps.edu", role: "TEACHER" },
      {
        action: "CLOCK_IN",
        latitude: CAMPUS_LAT + 0.01, // ~1.1km away
        longitude: CAMPUS_LNG,
        accuracyMeters: 20,
        outsideReason: "Morning bus route duty",
      },
    );
    expect(flagged.geofenceVerified).toBe(false);
    expect((flagged as any).punchOverrideStatus).toBe("PENDING_REVIEW");

    mockFindFirstSchool.mockResolvedValueOnce({
      featureFlags: {
        staffGeofence: {
          enabled: true,
          latitude: CAMPUS_LAT,
          longitude: CAMPUS_LNG,
          radiusMeters: 200,
          maxAccuracyMeters: 150,
          allowOutsideOverride: false,
        },
      },
    });
    await expect(
      submitStaffGeoPunch(
        SCHOOL_ID,
        { userId: USER_ID, email: "t@dps.edu", role: "TEACHER" },
        {
          action: "CLOCK_IN",
          latitude: CAMPUS_LAT + 0.01,
          longitude: CAMPUS_LNG,
          accuracyMeters: 20,
        },
      ),
    ).rejects.toThrow("FORBIDDEN");
  });

  it("enforces strict punch state transitions and returns staffLinked: false for unlinked SCHOOL_ADMIN", async () => {
    // CLOCK_OUT before CLOCK_IN -> BAD_REQUEST
    await expect(
      submitStaffGeoPunch(
        SCHOOL_ID,
        { userId: USER_ID, email: "t@dps.edu", role: "TEACHER" },
        { action: "CLOCK_OUT", latitude: CAMPUS_LAT, longitude: CAMPUS_LNG, accuracyMeters: 15 },
      ),
    ).rejects.toThrow("must punch in before punching out");

    // Duplicate CLOCK_IN -> CONFLICT
    mockFindFirstAttendance.mockResolvedValueOnce({
      id: ATT_ID,
      clockIn: new Date(),
      clockOut: null,
    });
    await expect(
      submitStaffGeoPunch(
        SCHOOL_ID,
        { userId: USER_ID, email: "t@dps.edu", role: "TEACHER" },
        { action: "CLOCK_IN", latitude: CAMPUS_LAT, longitude: CAMPUS_LNG, accuracyMeters: 15 },
      ),
    ).rejects.toThrow("CONFLICT");

    // Unlinked SCHOOL_ADMIN hides StaffPunchCard cleanly
    mockFindFirstStaff.mockResolvedValueOnce(null);
    const status = await getMyPunchStatus(SCHOOL_ID, {
      userId: USER_ID,
      role: "SCHOOL_ADMIN",
    });
    expect(status.staffLinked).toBe(false);

    // Non-HR/Principal denied reviewOutsidePunchOverride
    await expect(
      reviewOutsidePunchOverride(
        SCHOOL_ID,
        { userId: USER_ID, email: "t@dps.edu", role: "TEACHER" },
        { attendanceId: ATT_ID, decision: "APPROVED" },
      ),
    ).rejects.toThrow("FORBIDDEN");
  });

  it("collapses EVERY_PERIOD multi-row attendance per IST day so percentage never exceeds 100%", () => {
    const rows = [
      // 7 period rows on 2026-12-25 -> counts as 1 present day, NOT 7!
      ...Array.from({ length: 7 }, () => ({
        attendanceDate: new Date("2026-12-25T05:00:00.000Z"),
        status: "PRESENT",
      })),
      // 1 absent day on 2026-12-26
      { attendanceDate: new Date("2026-12-26T05:00:00.000Z"), status: "ABSENT" },
    ];
    const summary = computeAttendancePercentageByDistinctDate(rows);
    expect(summary.totalDays).toBe(2);
    expect(summary.presentDays).toBe(1);
    expect(summary.percentage).toBe(50);
    expect(summary.percentage).toBeLessThanOrEqual(100);
  });
});
