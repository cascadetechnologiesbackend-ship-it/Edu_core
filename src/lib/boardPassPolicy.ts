import type { UdiseProgressionCode } from "@schoolmitra/validators";
import type { SchoolBoard } from "./examBoardBlueprints";

export interface SubjectResultInput {
  subjectCode: string;
  obtainedMarks: number;
  maxMarks: number;
  internalObtained?: number;
  internalMax?: number;
  projectPassed?: boolean;
  grade?: string;
}

export interface BoardPassPolicyInput {
  board: SchoolBoard;
  gradeNumber: number; // e.g. 1..12 (0 for Pre-Primary)
  subjects: SubjectResultInput[];
  rteNoDetentionCutoff?: 5 | 8; // Default 8 per RTE Act (or 5 if state policy)
  ibCorePassed?: boolean; // TOK + EE + CAS for IB DP
  ibTotalPoints?: number; // Out of 45
  igcseIceQualifying?: boolean;
}

export interface BoardPassPolicyResult {
  result: "PASS" | "COMPARTMENT" | "DETAINED" | "PROMOTED_RTE";
  eligibleForPromotion: boolean;
  compartmentEligible: boolean;
  udiseProgressionCode: UdiseProgressionCode;
  failedSubjects: string[];
  aggregatePercent: number;
  division?: "FIRST" | "SECOND" | "THIRD" | "FAIL";
}

function pct(obt: number, max: number): number {
  if (max <= 0) return 0;
  return Math.round((obt / max) * 10000) / 100;
}

/**
 * Pure deterministic per-board pass/detention/compartment engine (WP12b).
 * Consumed by WP11 rollover PROMOTE step, Class X Second Board / Class XII Supplementary
 * eligibility, and result publication.
 */
export function evaluateBoardPassPolicy(
  input: BoardPassPolicyInput,
): BoardPassPolicyResult {
  const cutoff = input.rteNoDetentionCutoff ?? 8;
  const totalObt = input.subjects.reduce((s, x) => s + x.obtainedMarks, 0);
  const totalMax = input.subjects.reduce((s, x) => s + x.maxMarks, 0);
  const aggregatePercent = pct(totalObt, totalMax);

  if (input.board === "CBSE") {
    const failed = input.subjects
      .filter((s) => pct(s.obtainedMarks, s.maxMarks) < 33)
      .map((s) => s.subjectCode);

    if (input.gradeNumber <= cutoff) {
      return {
        result: failed.length === 0 ? "PASS" : "PROMOTED_RTE",
        eligibleForPromotion: true,
        compartmentEligible: false,
        udiseProgressionCode: "PROMOTED",
        failedSubjects: failed,
        aggregatePercent,
      };
    }

    // Class 10: <= 2 failed subjects = COMPARTMENT; >= 3 = DETAINED
    // Class 12: 1 failed subject = COMPARTMENT; >= 2 = DETAINED
    const maxComp = input.gradeNumber >= 12 ? 1 : 2;
    if (failed.length === 0) {
      return {
        result: "PASS",
        eligibleForPromotion: true,
        compartmentEligible: false,
        udiseProgressionCode: "PROMOTED",
        failedSubjects: [],
        aggregatePercent,
      };
    }
    if (failed.length <= maxComp) {
      return {
        result: "COMPARTMENT",
        eligibleForPromotion: false,
        compartmentEligible: true,
        udiseProgressionCode: "NOT_PASSED",
        failedSubjects: failed,
        aggregatePercent,
      };
    }
    return {
      result: "DETAINED",
      eligibleForPromotion: false,
      compartmentEligible: false,
      udiseProgressionCode: "REPEAT_SAME_CLASS",
      failedSubjects: failed,
      aggregatePercent,
    };
  }

  if (input.board === "ICSE") {
    const failed = input.subjects
      .filter((s) => pct(s.obtainedMarks, s.maxMarks) < 35 || s.projectPassed === false)
      .map((s) => s.subjectCode);
    const passed = aggregatePercent >= 35 && failed.length === 0;
    return {
      result: passed ? "PASS" : failed.length === 1 ? "COMPARTMENT" : "DETAINED",
      eligibleForPromotion: passed,
      compartmentEligible: !passed && failed.length === 1,
      udiseProgressionCode: passed ? "PROMOTED" : "NOT_PASSED",
      failedSubjects: failed,
      aggregatePercent,
    };
  }

  if (input.board === "STATE_BOARD") {
    const failed = input.subjects
      .filter((s) => pct(s.obtainedMarks, s.maxMarks) < 35)
      .map((s) => s.subjectCode);
    const division =
      failed.length > 0
        ? "FAIL"
        : aggregatePercent >= 60
          ? "FIRST"
          : aggregatePercent >= 45
            ? "SECOND"
            : "THIRD";
    const passed = failed.length === 0;
    return {
      result: passed ? "PASS" : failed.length <= 2 ? "COMPARTMENT" : "DETAINED",
      eligibleForPromotion: passed,
      compartmentEligible: !passed && failed.length <= 2,
      udiseProgressionCode: passed ? "PROMOTED" : "NOT_PASSED",
      failedSubjects: failed,
      aggregatePercent,
      division,
    };
  }

  if (input.board === "IGCSE") {
    const passingGrades = new Set(["A*", "A", "B", "C", "D", "E", "F", "G"]);
    const failed = input.subjects
      .filter((s) =>
        s.grade ? !passingGrades.has(s.grade.toUpperCase()) : pct(s.obtainedMarks, s.maxMarks) < 40,
      )
      .map((s) => s.subjectCode);
    const passed = failed.length === 0 && (input.igcseIceQualifying ?? true);
    return {
      result: passed ? "PASS" : "DETAINED",
      eligibleForPromotion: passed,
      compartmentEligible: !passed && failed.length <= 2,
      udiseProgressionCode: passed ? "PROMOTED" : "NOT_PASSED",
      failedSubjects: failed,
      aggregatePercent,
    };
  }

  // IB Diploma / MYP
  const dpPoints = input.ibTotalPoints ?? 0;
  const passed =
    input.gradeNumber >= 11
      ? dpPoints >= 24 && (input.ibCorePassed ?? true)
      : aggregatePercent >= 40;
  return {
    result: passed ? "PASS" : "DETAINED",
    eligibleForPromotion: passed,
    compartmentEligible: false,
    udiseProgressionCode: passed ? "PROMOTED" : "NOT_PASSED",
    failedSubjects: [],
    aggregatePercent,
  };
}
