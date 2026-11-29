import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "../order/route";
import { db } from "@/db";

const mockRazorpayOrdersCreate = vi.fn();

vi.mock("razorpay", () => {
  return {
    default: vi.fn().mockImplementation(() => ({
      orders: {
        create: mockRazorpayOrdersCreate,
      },
    })),
  };
});

vi.mock("@/lib/auth", () => ({
  auth: vi.fn(),
}));

vi.mock("@/db", () => {
  const mockDb = {
    query: {
      feeInvoices: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
      },
      students: {
        findFirst: vi.fn(),
      },
    },
    insert: vi.fn(() => ({
      values: vi.fn().mockResolvedValue([{ id: "mock-log-id" }]),
    })),
  };
  return {
    db: mockDb,
    withTenant: vi.fn(async (_schoolId: string, cb: (tx: typeof mockDb) => any) => cb(mockDb)),
    withPlatformContext: vi.fn(async (cb: (tx: typeof mockDb) => any) => cb(mockDb)),
  };
});

describe("POST /api/razorpay/order", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  const mockSchoolId = "sch_12345678_school";

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.RAZORPAY_API_BASE_URL;
    process.env.RAZORPAY_KEY_ID = "rzp_test_TlW4pDX3FlFmRx";
    process.env.RAZORPAY_KEY_SECRET = "u43q6hmds0h51Ri7qkkI8Bru";
    vi.clearAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
  });

  it("returns 401 when unauthenticated", async () => {
    const { auth } = await import("@/lib/auth");
    (auth as any).mockResolvedValue(null);

    const req = new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      body: JSON.stringify({ invoiceId: "inv_1", amount: 5000 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("returns 400 when missing invoiceId or amount", async () => {
    const { auth } = await import("@/lib/auth");
    (auth as any).mockResolvedValue({
      user: { id: "usr_1", role: "PARENT", schoolId: mockSchoolId },
    });

    const req = new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      body: JSON.stringify({ invoiceId: "inv_1" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("returns 404 when invoice does not exist", async () => {
    const { auth } = await import("@/lib/auth");
    (auth as any).mockResolvedValue({
      user: { id: "usr_1", role: "PARENT", schoolId: mockSchoolId },
    });

    (db.query.feeInvoices.findFirst as any).mockResolvedValue(null);

    const req = new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      body: JSON.stringify({ invoiceId: "inv_missing", amount: 5000 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(404);
  });

  it("returns 403 on cross-tenant invoice access", async () => {
    const { auth } = await import("@/lib/auth");
    (auth as any).mockResolvedValue({
      user: { id: "usr_1", role: "PARENT", schoolId: "sch_another_school" },
    });

    (db.query.feeInvoices.findFirst as any).mockResolvedValue({
      id: "inv_1",
      schoolId: mockSchoolId,
      balanceAmount: "5000.00",
    });

    const req = new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      body: JSON.stringify({ invoiceId: "inv_1", amount: 5000 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toContain("cross-tenant");
  });

  it("creates Razorpay order successfully for authorized user", async () => {
    const { auth } = await import("@/lib/auth");
    (auth as any).mockResolvedValue({
      user: { id: "usr_parent_01", role: "PARENT", schoolId: mockSchoolId },
    });

    (db.query.feeInvoices.findFirst as any).mockResolvedValue({
      id: "inv_1",
      schoolId: mockSchoolId,
      studentId: "stu_1",
      invoiceNumber: "INV-2026-001",
      balanceAmount: "5000.00",
    });

    (db.query.students.findFirst as any).mockResolvedValue({
      id: "stu_1",
      primaryParentUserId: "usr_parent_01",
    });

    mockRazorpayOrdersCreate.mockResolvedValue({
      id: "order_rzp_12345",
      amount: 500000,
      currency: "INR",
      receipt: "RCPT_INV-2026-001",
      status: "created",
    });

    const req = new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      body: JSON.stringify({ invoiceId: "inv_1", amount: 5000 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.id).toBe("order_rzp_12345");
    expect(mockRazorpayOrdersCreate).toHaveBeenCalledWith({
      amount: 500000,
      currency: "INR",
      receipt: "RCPT_INV-2026-001",
    });
  });

  it("routes order creation to local Razorpay emulator via Basic Auth when RAZORPAY_API_BASE_URL is set", async () => {
    process.env.RAZORPAY_API_BASE_URL = "http://localhost:3100";
    const { auth } = await import("@/lib/auth");
    (auth as any).mockResolvedValue({
      user: { id: "usr_parent_01", role: "PARENT", schoolId: mockSchoolId },
    });

    (db.query.feeInvoices.findFirst as any).mockResolvedValue({
      id: "inv_1",
      schoolId: mockSchoolId,
      studentId: "stu_1",
      invoiceNumber: "INV-2026-001",
      balanceAmount: "5000.00",
    });

    (db.query.students.findFirst as any).mockResolvedValue({
      id: "stu_1",
      primaryParentUserId: "usr_parent_01",
    });

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "order_emu_001",
          amount: 500000,
          currency: "INR",
          receipt: "RCPT_INV-2026-001",
          status: "created",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    globalThis.fetch = mockFetch as any;

    const req = new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      body: JSON.stringify({ invoiceId: "inv_1", amount: 5000 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.id).toBe("order_emu_001");
    expect(mockRazorpayOrdersCreate).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:3100/v1/orders",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: expect.stringMatching(/^Basic /),
        }),
      }),
    );
  });

  it("creates combined multi-invoice order for sibling/counter checkout and validates all wards", async () => {
    const { auth } = await import("@/lib/auth");
    (auth as any).mockResolvedValue({
      user: { id: "usr_parent_01", role: "PARENT", schoolId: mockSchoolId },
    });

    (db.query.feeInvoices.findMany as any).mockResolvedValue([
      {
        id: "inv_1",
        schoolId: mockSchoolId,
        studentId: "stu_1",
        invoiceNumber: "INV-1",
        balanceAmount: "3000.00",
      },
      {
        id: "inv_2",
        schoolId: mockSchoolId,
        studentId: "stu_2",
        invoiceNumber: "INV-2",
        balanceAmount: "2500.00",
      },
    ]);

    (db.query.students.findFirst as any)
      .mockResolvedValueOnce({ id: "stu_1", primaryParentUserId: "usr_parent_01" })
      .mockResolvedValueOnce({ id: "stu_2", primaryParentUserId: "usr_parent_01" });

    mockRazorpayOrdersCreate.mockResolvedValue({
      id: "order_sib_123",
      amount: 550000,
      currency: "INR",
      receipt: "RCPT_GRP_INV-1_2",
      status: "created",
    });

    const req = new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      body: JSON.stringify({
        invoiceId: "inv_1",
        invoiceIds: ["inv_1", "inv_2"],
        allocations: [
          { invoiceId: "inv_1", amount: 3000 },
          { invoiceId: "inv_2", amount: 2500 },
        ],
        amount: 5500,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.id).toBe("order_sib_123");
    expect(mockRazorpayOrdersCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 550000,
        currency: "INR",
        notes: expect.objectContaining({ invoiceCount: "2" }),
      }),
    );
  });
});
