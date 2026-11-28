import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "crypto";

const { mockAuth, mockWithTenant, mockElig, mockAssemblePdf, mockRender } =
  vi.hoisted(() => ({
    mockAuth: vi.fn(),
    mockWithTenant: vi.fn(),
    mockElig: vi.fn(),
    mockAssemblePdf: vi.fn(),
    mockRender: vi.fn(),
  }));

vi.mock("@/lib/auth", () => ({
  auth: () => mockAuth(),
}));

vi.mock("@/lib/tenant", () => ({
  withTenant: (schoolId: string, fn: any) => mockWithTenant(schoolId, fn),
}));

vi.mock("@/lib/examIsolation", () => ({
  logExamIsolationViolation: vi.fn(),
}));

vi.mock("@/lib/hallTicketEligibility", () => ({
  evaluateHallTicketEligibility: (...args: any[]) => mockElig(...args),
}));

vi.mock("@/lib/hallTicketPdfData", () => ({
  assembleHallTicketPdfData: (...args: any[]) => mockAssemblePdf(...args),
}));

vi.mock("@react-pdf/renderer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@react-pdf/renderer")>();
  return {
    ...actual,
    renderToBuffer: (...args: any[]) => mockRender(...args),
  };
});

import { GET } from "../[studentId]/[examId]/pdf/route";
import { SeatingError } from "@/lib/examSeatingEngine";

describe("GET /api/admit-cards/[studentId]/[examId]/pdf fail-closed RBAC & gates", () => {
  const schoolId = crypto.randomUUID();
  const studentId = crypto.randomUUID();
  const examId = crypto.randomUUID();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when unauthenticated", async () => {
    mockAuth.mockResolvedValue(null);
    const res = await GET(new Request("http://localhost/api/admit-cards"), {
      params: { studentId, examId },
    });
    expect(res.status).toBe(401);
  });

  it("returns 403 when a STUDENT attempts to download another student's hall ticket", async () => {
    mockAuth.mockResolvedValue({
      user: {
        id: crypto.randomUUID(),
        role: "STUDENT",
        schoolId,
        email: "stu1@school.edu",
      },
    });
    mockWithTenant.mockImplementation(async (_sid: string, fn: any) =>
      fn({
        query: {
          students: {
            findFirst: async () => ({
              id: studentId,
              schoolId,
              userId: crypto.randomUUID(), // different user
              primaryParentUserId: null,
              admissionNumber: "ADM-101",
            }),
          },
        },
      }),
    );

    const res = await GET(new Request("http://localhost/api/admit-cards"), {
      params: { studentId, examId },
    });
    expect(res.status).toBe(403);
  });

  it("returns 403 HALL_TICKET_HELD when student fails Gate A/B eligibility", async () => {
    const stuUserId = crypto.randomUUID();
    mockAuth.mockResolvedValue({
      user: { id: stuUserId, role: "STUDENT", schoolId, email: "stu@s.edu" },
    });
    mockWithTenant.mockImplementation(async (_sid: string, fn: any) =>
      fn({
        query: {
          students: {
            findFirst: async () => ({
              id: studentId,
              schoolId,
              userId: stuUserId,
              primaryParentUserId: null,
              admissionNumber: "ADM-101",
            }),
          },
          examAdmitCardSettings: {
            findFirst: async () => ({
              isReleased: true,
              availableFrom: null,
              availableUntil: null,
            }),
          },
        },
      }),
    );
    mockElig.mockResolvedValue({
      eligible: false,
      blockedCategories: ["ATTENDANCE_BELOW_75"],
      blockedReasons: ["Attendance 62.50% is below required 75.00%"],
      attendancePercentage: 62.5,
      watermarkTexts: [],
    });

    const res = await GET(new Request("http://localhost/api/admit-cards"), {
      params: { studentId, examId },
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("HALL_TICKET_HELD");
  });

  it("returns 409 SEATING_NOT_PUBLISHED if 0 published seatings exist", async () => {
    mockAuth.mockResolvedValue({
      user: {
        id: crypto.randomUUID(),
        role: "EXAM_COORDINATOR",
        schoolId,
        email: "coord@s.edu",
      },
    });
    mockWithTenant.mockImplementation(async (_sid: string, fn: any) =>
      fn({
        query: {
          students: {
            findFirst: async () => ({
              id: studentId,
              schoolId,
              userId: null,
              primaryParentUserId: null,
              admissionNumber: "ADM-101",
            }),
          },
        },
      }),
    );
    mockElig.mockResolvedValue({
      eligible: true,
      blockedCategories: [],
      blockedReasons: [],
      watermarkTexts: [],
    });
    mockAssemblePdf.mockRejectedValue(
      new SeatingError("SEATING_NOT_PUBLISHED", "No published seatings", 409),
    );

    const res = await GET(new Request("http://localhost/api/admit-cards"), {
      params: { studentId, examId },
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("SEATING_NOT_PUBLISHED");
  });

  it("streams application/pdf and writes READ audit log when eligible & published", async () => {
    const insertValuesSpy = vi.fn();
    mockAuth.mockResolvedValue({
      user: {
        id: crypto.randomUUID(),
        role: "EXAM_COORDINATOR",
        schoolId,
        email: "coord@s.edu",
      },
    });
    mockWithTenant.mockImplementation(async (_sid: string, fn: any) =>
      fn({
        query: {
          students: {
            findFirst: async () => ({
              id: studentId,
              schoolId,
              userId: null,
              primaryParentUserId: null,
              admissionNumber: "ADM-101",
            }),
          },
        },
        insert: () => ({
          values: async (v: any) => {
            insertValuesSpy(v);
            return [v];
          },
        }),
      }),
    );
    mockElig.mockResolvedValue({
      eligible: true,
      blockedCategories: [],
      blockedReasons: [],
      watermarkTexts: [],
    });
    mockAssemblePdf.mockResolvedValue({
      papers: [{ scheduleId: "s1" }],
      watermarkText: null,
    });
    mockRender.mockResolvedValue(Buffer.from("%PDF-1.4\nMOCK"));

    const res = await GET(new Request("http://localhost/api/admit-cards"), {
      params: { studentId, examId },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(insertValuesSpy).toHaveBeenCalledTimes(1);
  });
});
