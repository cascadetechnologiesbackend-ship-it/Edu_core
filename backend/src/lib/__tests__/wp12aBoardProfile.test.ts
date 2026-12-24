import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockTx, mockWithTenant } = vi.hoisted(() => {
  const tx = {
    query: {
      schools: { findFirst: vi.fn() },
      boardProfiles: { findFirst: vi.fn() },
      classBoards: { findFirst: vi.fn() },
      gradeRules: { findMany: vi.fn() },
      classes: { findFirst: vi.fn() },
      academicYears: { findFirst: vi.fn() },
      examTypes: { findMany: vi.fn() },
      cocurricularAreas: { findMany: vi.fn() },
    },
    insert: vi.fn(),
    update: vi.fn(),
  };
  return {
    mockTx: tx,
    mockWithTenant: vi.fn(async (_s: string, fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
});

vi.mock("@schoolmitra/database", () => ({
  db: mockTx,
  withTenant: mockWithTenant,
}));

import {
  getBoardIdentityForClass,
  upsertBoardProfile,
  executeBoardSwitch,
} from "../boardProfileService";
import { resolveGradeRules } from "../gradeRuleResolver";
import { BLUEPRINT_VERSION, BLUEPRINT_CHANGELOG } from "../examBoardBlueprints";

function makeInsertChain(returningRows: unknown[] = [{ id: "bp-1" }]) {
  const chain: Record<string, unknown> = {
    values: vi.fn(() => chain),
    onConflictDoUpdate: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

function makeUpdateChain(returningRows: unknown[] = [{ id: "bp-1" }]) {
  const chain: Record<string, unknown> = {
    set: vi.fn(() => chain),
    where: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

describe("WP12a Board Profile, Multi-Board Class Linkage & Blueprint Governance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTx.insert.mockImplementation(() => makeInsertChain());
    mockTx.update.mockImplementation(() => makeUpdateChain());
  });

  it("exposes BLUEPRINT_VERSION and BLUEPRINT_CHANGELOG", () => {
    expect(BLUEPRINT_VERSION).toBeTruthy();
    expect(BLUEPRINT_CHANGELOG.length).toBeGreaterThan(0);
  });

  it("returns UNKNOWN when unconfigured and isolates multi-board class overrides without leaking primary codes", async () => {
    mockTx.query.schools.findFirst.mockResolvedValue({
      board: "CBSE",
      udiseCode: null,
    });
    mockTx.query.boardProfiles.findFirst
      .mockResolvedValueOnce({
        board: "CBSE",
        udiseCode: "29280601234",
        affiliationNumber: "CBSE-830011",
        boardSchoolCode: "45123",
        isActive: true,
      })
      // Second call for overrideBoard = ICSE returns null (not configured yet)
      .mockResolvedValueOnce(null);
    mockTx.query.classBoards.findFirst.mockResolvedValueOnce({
      classId: "cls-icse",
      board: "ICSE",
      isActive: true,
    });

    const icseIdentity = await getBoardIdentityForClass("sch-1", "cls-icse");
    expect(icseIdentity.board).toBe("ICSE");
    expect(icseIdentity.affiliationCode).toBe("UNKNOWN");
    expect(icseIdentity.boardSchoolCode).toBe("UNKNOWN");
    expect(icseIdentity.udiseCode).toBe("29280601234");
  });

  it("validates 11-digit UDISE, syncs schools.udiseCode, and emits audit_logs + domain_events", async () => {
    await expect(
      upsertBoardProfile(
        "sch-1",
        { board: "CBSE", udiseCode: "12345" },
        { userId: "u-1", email: "admin@school.test", role: "SCHOOL_ADMIN" },
      ),
    ).rejects.toThrow("11 digits");

    mockTx.query.boardProfiles.findFirst.mockResolvedValueOnce(null);
    await upsertBoardProfile(
      "sch-1",
      {
        board: "CBSE",
        udiseCode: "29280601234",
        affiliationNumber: "830011",
      },
      { userId: "u-1", email: "admin@school.test", role: "SCHOOL_ADMIN" },
    );

    // boardProfiles insert + auditLogs insert + domainEvents insert = 3 inserts
    expect(mockTx.insert).toHaveBeenCalledTimes(3);
    // deactivate previous + update schools.udiseCode = 2 updates
    expect(mockTx.update).toHaveBeenCalledTimes(2);
  });

  it("resolves grade rules cleanly: classId -> classGroup -> class_boards/board_profiles blueprint -> CBSE fallback", async () => {
    mockTx.query.gradeRules.findMany.mockResolvedValue([]);
    mockTx.query.classes.findFirst.mockResolvedValue({
      id: "cls-10",
      gradeLevel: "10",
    });
    mockTx.query.classBoards.findFirst.mockResolvedValue({
      classId: "cls-10",
      board: "ICSE",
      isActive: true,
    });

    const icseRules = await resolveGradeRules("sch-1", "cls-10", null, mockTx);
    expect(icseRules.length).toBeGreaterThan(0);
    expect(icseRules[0]?.grade).toBeTruthy();
  });

  it("restricts board switch to PRINCIPAL/SUPER_ADMIN and future inactive years without mutating active board", async () => {
    await expect(
      executeBoardSwitch("sch-1", "ay-future", "ICSE", {
        userId: "u-admin",
        email: "admin@school.test",
        role: "SCHOOL_ADMIN",
      }),
    ).rejects.toThrow("PRINCIPAL or SUPER_ADMIN");

    mockTx.query.schools.findFirst
      .mockResolvedValueOnce({ board: "CBSE" })
      .mockResolvedValueOnce({ provisioningManifest: { blueprintVersion: "2026.1" } });
    mockTx.query.academicYears.findFirst
      .mockResolvedValueOnce({
        id: "ay-future",
        label: "2027-28",
        startDate: new Date("2027-04-01"),
        endDate: new Date("2028-03-31"),
        isActive: false,
        isLocked: false,
      })
      .mockResolvedValueOnce({
        id: "ay-active",
        label: "2026-27",
        startDate: new Date("2026-04-01"),
        endDate: new Date("2027-03-31"),
        isActive: true,
        isLocked: false,
      });
    mockTx.query.examTypes.findMany.mockResolvedValue([]);
    mockTx.query.cocurricularAreas.findMany.mockResolvedValue([]);

    const scheduled = await executeBoardSwitch("sch-1", "ay-future", "ICSE", {
      userId: "u-prin",
      email: "prin@school.test",
      role: "PRINCIPAL",
    });

    expect(scheduled.toBoard).toBe("ICSE");
    expect(scheduled.targetAcademicYearId).toBe("ay-future");
    // Only schools.provisioningManifest is updated (active board_profiles untouched)
    expect(mockTx.update).toHaveBeenCalledTimes(1);
    expect(mockTx.insert).toHaveBeenCalledTimes(2); // audit_logs + domain_events
  });
});
