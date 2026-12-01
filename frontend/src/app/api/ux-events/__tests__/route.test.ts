import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockAuth, mockWithTenant, mockTx, mockCheckRateLimit, mockValidateUxEvent } =
  vi.hoisted(() => {
    const tx = {
      query: {
        users: {
          findFirst: vi.fn(),
        },
      },
      insert: vi.fn(() => ({
        values: vi.fn().mockResolvedValue([]),
      })),
    };
    return {
      mockAuth: vi.fn(),
      mockWithTenant: vi.fn(async (_schoolId: string, fn: (t: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
      mockTx: tx,
      mockCheckRateLimit: vi.fn(),
      mockValidateUxEvent: vi.fn(),
    };
  });

vi.mock("@/lib/auth", () => ({ auth: mockAuth }));
vi.mock("@/db", () => ({ withTenant: mockWithTenant }));
vi.mock("@/lib/rateLimiter", () => ({ checkRateLimit: mockCheckRateLimit }));
vi.mock("@/lib/telemetryRegistry", () => ({ validateUxEvent: mockValidateUxEvent }));

import { POST } from "../route";

describe("POST /api/ux-events tenant-scoped RLS persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckRateLimit.mockResolvedValue(true);
    mockValidateUxEvent.mockImplementation((ev: Record<string, unknown>) => ({
      valid: true,
      data: ev,
    }));
  });

  it("rejects sessions without schoolId before touching tenant DB", async () => {
    mockAuth.mockResolvedValue({ user: { id: "sa-1", role: "SUPER_ADMIN", schoolId: null } });
    const req = new NextRequest("http://localhost:3002/api/ux-events", {
      method: "POST",
      body: JSON.stringify({ screen: "/dashboard", elementId: "x", action: "click" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(mockWithTenant).not.toHaveBeenCalled();
  });

  it("executes both active-user check and usageEvents insert inside withTenant", async () => {
    mockAuth.mockResolvedValue({
      user: { id: "u-1", role: "SCHOOL_ADMIN", schoolId: "school-a" },
    });
    mockTx.query.users.findFirst.mockResolvedValue({
      id: "u-1",
      schoolId: "school-a",
      role: "SCHOOL_ADMIN",
      isActive: true,
    });
    const req = new NextRequest("http://localhost:3002/api/ux-events", {
      method: "POST",
      body: JSON.stringify({
        screen: "/dashboard",
        elementId: "card_active_exams",
        elementLabel: "Active Exams Card",
        action: "click",
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true, count: 1 });
    expect(mockWithTenant).toHaveBeenCalledWith("school-a", expect.any(Function));
    expect(mockTx.query.users.findFirst).toHaveBeenCalledTimes(1);
    expect(mockTx.insert).toHaveBeenCalledTimes(1);
  });

  it("fails closed with 401 when user is inactive under tenant lookup", async () => {
    mockAuth.mockResolvedValue({
      user: { id: "u-1", role: "SCHOOL_ADMIN", schoolId: "school-a" },
    });
    mockTx.query.users.findFirst.mockResolvedValue({
      id: "u-1",
      schoolId: "school-a",
      role: "SCHOOL_ADMIN",
      isActive: false,
    });
    const req = new NextRequest("http://localhost:3002/api/ux-events", {
      method: "POST",
      body: JSON.stringify({ screen: "/dashboard", elementId: "k", action: "click" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(mockTx.insert).not.toHaveBeenCalled();
  });
});
