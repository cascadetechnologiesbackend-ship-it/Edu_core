import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockTx, mockWithTenant, mockGetBoardIdentityForClass } = vi.hoisted(
  () => {
    const tx = {
      query: {
        studentSdmsFacilities: { findFirst: vi.fn() },
        ibUnitPlanners: { findFirst: vi.fn() },
        classSubjects: { findFirst: vi.fn() },
        sectionSubjectTeachers: { findFirst: vi.fn() },
      },
      insert: vi.fn(),
      update: vi.fn(),
    };
    return {
      mockTx: tx,
      mockWithTenant: vi.fn(
        async (_s: string, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
      ),
      mockGetBoardIdentityForClass: vi.fn(),
    };
  },
);

vi.mock("@schoolmitra/database", () => ({
  db: mockTx,
  withTenant: mockWithTenant,
}));

vi.mock("../boardProfileService", () => ({
  getBoardIdentityForClass: mockGetBoardIdentityForClass,
}));

import { validateLanguageRule } from "../curriculumLanguageService";
import { evaluateStreamEligibility } from "../streamManagementService";
import {
  getStudentSdmsFacility,
  upsertStudentSdmsFacility,
} from "../sdmsFacilityService";
import {
  computeIgcseIceAward,
  upsertIbUnitPlanner,
  upsertMypCriterionScore,
} from "../ibIgcseService";
import {
  getStatePack,
  validateBoardOnboardingInput,
} from "../statePackCatalog";

function makeInsertChain(returningRows: unknown[] = [{ id: "row-1" }]) {
  const chain: Record<string, unknown> = {
    values: vi.fn(() => chain),
    onConflictDoUpdate: vi.fn(() => chain),
    returning: vi.fn().mockResolvedValue(returningRows),
  };
  return chain;
}

describe("WP12c Curriculum, Languages, Streams, SDMS Facilities, IB/IGCSE & State Pack", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates CBSE Classes 6-8 three-language formula (WARN default) and State Board regional-first", () => {
    const missingThird = validateLanguageRule({
      board: "CBSE",
      gradeNumber: 7,
      assignedLanguages: [
        { subjectName: "English", languageRole: "FIRST" },
        { subjectName: "French", languageRole: "SECOND" },
      ],
    });
    expect(missingThird.valid).toBe(false);
    expect(missingThird.mode).toBe("WARN");
    expect(missingThird.warnings.length).toBe(2);

    const validCbse = validateLanguageRule({
      board: "CBSE",
      gradeNumber: 7,
      mode: "BLOCK",
      assignedLanguages: [
        { subjectName: "English", languageRole: "FIRST" },
        { subjectName: "Hindi", languageRole: "SECOND" },
        { subjectName: "Sanskrit", languageRole: "THIRD" },
      ],
    });
    expect(validCbse.valid).toBe(true);
    expect(validCbse.mode).toBe("BLOCK");
    expect(validCbse.warnings).toEqual([]);

    const stateMissingFirst = validateLanguageRule({
      board: "STATE_BOARD",
      gradeNumber: 9,
      assignedLanguages: [{ subjectName: "English", languageRole: "SECOND" }],
    });
    expect(stateMissingFirst.valid).toBe(false);
  });

  it("evaluates Class 11 stream eligibility, returning CLASS_10_RESULT_MISSING and supporting Principal override", () => {
    const missing = evaluateStreamEligibility({
      rules: { minAggregatePercent: 60 },
      class10AggregatePercent: null,
    });
    expect(missing.eligible).toBe(false);
    expect(missing.code).toBe("CLASS_10_RESULT_MISSING");

    const missingOverridden = evaluateStreamEligibility({
      rules: { minAggregatePercent: 60 },
      class10AggregatePercent: null,
      principalOverride: { role: "PRINCIPAL", reason: "Provisional admission" },
    });
    expect(missingOverridden.eligible).toBe(true);
    expect(missingOverridden.overriddenByPrincipal).toBe(true);

    const below = evaluateStreamEligibility({
      rules: { minAggregatePercent: 75, subjectThresholds: { MAT: 70 } },
      class10AggregatePercent: 78,
      class10SubjectPercentages: { MAT: 65 },
    });
    expect(below.eligible).toBe(false);
    expect(below.code).toBe("BELOW_THRESHOLD");
  });

  it("enforces strict DPDP RBAC on student_sdms_facilities (SCHOOL_ADMIN | PRINCIPAL | SUPER_ADMIN only)", async () => {
    for (const denied of [
      "TEACHER",
      "ACCOUNTANT",
      "EXAM_COORDINATOR",
      "PARENT",
      "STUDENT",
    ]) {
      await expect(
        getStudentSdmsFacility("school-1", "stu-1", {
          userId: "u-1",
          email: "u@school.test",
          role: denied,
        }),
      ).rejects.toThrow(/FORBIDDEN/);

      await expect(
        upsertStudentSdmsFacility(
          "school-1",
          { studentId: "stu-1", nccScoutParticipated: true },
          { userId: "u-1", email: "u@school.test", role: denied },
        ),
      ).rejects.toThrow(/FORBIDDEN/);
    }

    mockTx.query.studentSdmsFacilities.findFirst.mockResolvedValue(null);
    mockTx.insert.mockImplementation(() => makeInsertChain([{ id: "fac-1" }]));
    const created = await upsertStudentSdmsFacility(
      "school-1",
      {
        studentId: "stu-1",
        cwsnImpairmentCode: "SLD",
        disabilityPercentage: 40,
        nccScoutParticipated: true,
        vocationalTradeSector: "IT-ITeS",
        vocationalJobRole: "Junior Software Developer",
      },
      { userId: "u-adm", email: "adm@school.test", role: "SCHOOL_ADMIN" },
    );
    expect(created).toMatchObject({ id: "fac-1" });
    expect(mockTx.insert).toHaveBeenCalledTimes(2); // studentSdmsFacilities + auditLogs
  });

  it("computes standard 5-group Cambridge IGCSE ICE award tiers and enforces MYP 0-8 + IB planner board check", async () => {
    const distinction = computeIgcseIceAward([
      { subjectCode: "ENG", group: "GROUP_1_LANGUAGES", grade: "A*" },
      { subjectCode: "FRE", group: "GROUP_1_LANGUAGES", grade: "A" },
      { subjectCode: "HIS", group: "GROUP_2_HUMANITIES", grade: "A" },
      { subjectCode: "PHY", group: "GROUP_3_SCIENCES", grade: "A*" },
      { subjectCode: "CHE", group: "GROUP_3_SCIENCES", grade: "A" },
      { subjectCode: "MAT", group: "GROUP_4_MATHEMATICS", grade: "B" },
      { subjectCode: "ART", group: "GROUP_5_CREATIVE_VOCATIONAL", grade: "C" },
    ]);
    expect(distinction).toMatchObject({
      awarded: true,
      tier: "DISTINCTION",
      qualifyingSubjectsCount: 7,
      missingGroups: [],
    });

    const missingGroup = computeIgcseIceAward([
      { subjectCode: "ENG", group: "GROUP_1_LANGUAGES", grade: "A" },
      { subjectCode: "FRE", group: "GROUP_1_LANGUAGES", grade: "A" },
      { subjectCode: "HIS", group: "GROUP_2_HUMANITIES", grade: "A" },
      { subjectCode: "PHY", group: "GROUP_3_SCIENCES", grade: "A" },
      { subjectCode: "CHE", group: "GROUP_3_SCIENCES", grade: "A" },
      { subjectCode: "MAT", group: "GROUP_4_MATHEMATICS", grade: "A" },
      { subjectCode: "BIO", group: "GROUP_3_SCIENCES", grade: "A" },
    ]);
    expect(missingGroup.awarded).toBe(false);
    expect(missingGroup.missingGroups).toEqual(["GROUP_5_CREATIVE_VOCATIONAL"]);

    await expect(
      upsertMypCriterionScore("school-1", {
        markEntryId: "me-1",
        criterion: "A",
        level: 9,
      }),
    ).rejects.toThrow(/between 0 and 8/);

    mockGetBoardIdentityForClass.mockResolvedValue({ board: "CBSE" });
    await expect(
      upsertIbUnitPlanner(
        "school-1",
        {
          classId: "cls-1",
          subjectId: "sub-1",
          statementOfInquiry: "Systems interact.",
          keyConcepts: ["Systems"],
          atlSkills: ["Thinking"],
          status: "DRAFT",
        },
        { userId: "u-1", email: "t@school.test", role: "TEACHER" },
      ),
    ).rejects.toThrow(/only enabled for IB classes/);
  });

  it("validates onboarding board rules and resolves state packs", () => {
    const badState = validateBoardOnboardingInput({
      board: "STATE_BOARD",
      udiseCode: "09123456789",
      stateCode: "",
    });
    expect(badState.valid).toBe(false);

    const okState = validateBoardOnboardingInput({
      board: "STATE_BOARD",
      udiseCode: "09123456789",
      stateCode: "KA",
    });
    expect(okState.valid).toBe(true);
    expect(okState.statePack?.statePortalIdLabel).toBe("Karnataka SATS Student ID");
    expect(getStatePack("MH")?.examPattern).toBe("SSC");
  });
});
