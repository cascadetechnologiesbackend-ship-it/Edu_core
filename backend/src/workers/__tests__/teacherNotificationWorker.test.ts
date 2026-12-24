import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  schoolAId,
  schoolBId,
  activeSchoolsMock,
  withPlatformContextMock,
  withTenantMock,
  findManyMock,
  updateWhereMock,
  dispatchWebPushMock,
} = vi.hoisted(() => {
  const s1 = "11111111-1111-4111-8111-111111111111";
  const s2 = "22222222-2222-4222-8222-222222222222";
  return {
    schoolAId: s1,
    schoolBId: s2,
    activeSchoolsMock: [{ id: s1 }, { id: s2 }],
    withPlatformContextMock: vi.fn(),
    withTenantMock: vi.fn(),
    findManyMock: vi.fn(),
    updateWhereMock: vi.fn().mockResolvedValue([]),
    dispatchWebPushMock: vi.fn().mockResolvedValue([{ success: true }]),
  };
});

vi.mock("bullmq", () => ({
  Queue: vi.fn(() => ({ add: vi.fn() })),
  Worker: vi.fn(() => ({ on: vi.fn(), close: vi.fn() })),
}));

vi.mock("../../lib/redisConnection", () => ({
  getBullMQRedisConnection: () => ({}),
}));

vi.mock("../../lib/webPushDispatcher", () => ({
  dispatchWebPush: (...args: any[]) => dispatchWebPushMock(...args),
}));

vi.mock("@schoolmitra/database", () => {
  const platformTx = {
    select: () => ({
      from: () => ({
        where: vi.fn().mockResolvedValue(activeSchoolsMock),
      }),
    }),
  };

  withPlatformContextMock.mockImplementation(async (cb: any) => await cb(platformTx));

  withTenantMock.mockImplementation(async (schoolId: string, cb: any) => {
    const tenantTx = {
      query: {
        pushNotificationLogs: {
          findMany: (args: any) => findManyMock(schoolId, args),
        },
      },
      update: () => ({
        set: () => ({
          where: updateWhereMock,
        }),
      }),
    };
    return await cb(tenantTx);
  });

  return {
    db: {
      query: {
        pushNotificationLogs: {
          findMany: vi.fn(() => {
            throw new Error("Global unscoped db.query.pushNotificationLogs must not be called");
          }),
        },
      },
    },
    withPlatformContext: withPlatformContextMock,
    withTenant: withTenantMock,
  };
});

import { drainTeacherQuietHoursQueue } from "../teacherNotificationWorker";

describe("drainTeacherQuietHoursQueue tenant isolation (AG-03)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("defers flushing during quiet hours without touching the database", async () => {
    const night = new Date("2026-10-01T22:15:00");
    const res = await drainTeacherQuietHoursQueue(undefined, night);

    expect(res).toEqual({ flushedCount: 0, skippedQuietCount: 1 });
    expect(withPlatformContextMock).not.toHaveBeenCalled();
    expect(withTenantMock).not.toHaveBeenCalled();
  });

  it("discovers schools via withPlatformContext and drains each school inside withTenant when schoolId is omitted", async () => {
    const daytime = new Date("2026-10-01T09:00:00");

    findManyMock.mockImplementation(async (schoolId: string) => {
      if (schoolId === schoolAId) {
        return [
          {
            id: "log-1",
            schoolId,
            recipientUserId: "teacher-1",
            title: "Marks Cutoff",
            body: "Pending marks",
          },
        ];
      }
      return [];
    });

    const res = await drainTeacherQuietHoursQueue(undefined, daytime);

    expect(res).toEqual({ flushedCount: 1, skippedQuietCount: 0 });
    expect(withPlatformContextMock).toHaveBeenCalledTimes(1);
    expect(withTenantMock).toHaveBeenCalledWith(schoolAId, expect.any(Function));
    expect(withTenantMock).toHaveBeenCalledWith(schoolBId, expect.any(Function));
    expect(dispatchWebPushMock).toHaveBeenCalledWith(
      schoolAId,
      ["teacher-1"],
      { title: "Marks Cutoff", body: "Pending marks" },
    );
    expect(updateWhereMock).toHaveBeenCalledTimes(1);
  });
});
