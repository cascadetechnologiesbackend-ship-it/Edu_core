import { withTenant } from "@schoolmitra/database";
import {
  auditLogs,
  classSubjects,
  cocurricularAreaScales,
  dpCoreTracker,
  ibUnitPlanners,
  mypCriterionScores,
  sectionSubjectTeachers,
} from "@schoolmitra/database/schema";
import { and, eq } from "drizzle-orm";
import { getBoardIdentityForClass } from "./boardProfileService";
import type { SchoolBoard } from "./examBoardBlueprints";

export type IgcseSubjectGroup =
  | "GROUP_1_LANGUAGES"
  | "GROUP_2_HUMANITIES"
  | "GROUP_3_SCIENCES"
  | "GROUP_4_MATHEMATICS"
  | "GROUP_5_CREATIVE_VOCATIONAL";

export interface IgcseGradeInput {
  subjectCode: string;
  group: IgcseSubjectGroup;
  grade: "A*" | "A" | "B" | "C" | "D" | "E" | "F" | "G" | "U";
}

export interface IgcseIceResult {
  awarded: boolean;
  tier: "DISTINCTION" | "MERIT" | "PASS" | "NOT_AWARDED";
  qualifyingSubjectsCount: number;
  missingGroups: IgcseSubjectGroup[];
}

const ALL_FIVE_GROUPS: IgcseSubjectGroup[] = [
  "GROUP_1_LANGUAGES",
  "GROUP_2_HUMANITIES",
  "GROUP_3_SCIENCES",
  "GROUP_4_MATHEMATICS",
  "GROUP_5_CREATIVE_VOCATIONAL",
];

/**
 * Standard 5-group Cambridge International Certificate of Education (ICE) computation:
 * - Requires passing grades (A*-G) in at least 7 subjects, covering all 5 subject groups
 *   and at least 2 Group 1 Languages.
 * - Distinction: >= 5 subjects at A* or A and remaining >= C (total >= 7 A*-C)
 * - Merit: >= 5 subjects at A*-C and remaining >= F
 * - Pass: >= 7 subjects at A*-G across all 5 groups
 */
export function computeIgcseIceAward(
  subjects: IgcseGradeInput[],
): IgcseIceResult {
  const passing = subjects.filter((s) => s.grade !== "U");
  const coveredGroups = new Set(passing.map((s) => s.group));
  const missingGroups = ALL_FIVE_GROUPS.filter((g) => !coveredGroups.has(g));
  const group1Count = passing.filter(
    (s) => s.group === "GROUP_1_LANGUAGES",
  ).length;

  if (
    passing.length < 7 ||
    missingGroups.length > 0 ||
    group1Count < 2
  ) {
    return {
      awarded: false,
      tier: "NOT_AWARDED",
      qualifyingSubjectsCount: passing.length,
      missingGroups,
    };
  }

  const countAOrAbove = passing.filter(
    (s) => s.grade === "A*" || s.grade === "A",
  ).length;
  const countCOrAbove = passing.filter((s) =>
    ["A*", "A", "B", "C"].includes(s.grade),
  ).length;
  const countFOrAbove = passing.filter((s) =>
    ["A*", "A", "B", "C", "D", "E", "F"].includes(s.grade),
  ).length;

  if (countAOrAbove >= 5 && countCOrAbove >= 7) {
    return {
      awarded: true,
      tier: "DISTINCTION",
      qualifyingSubjectsCount: passing.length,
      missingGroups: [],
    };
  }

  if (countCOrAbove >= 5 && countFOrAbove >= 7) {
    return {
      awarded: true,
      tier: "MERIT",
      qualifyingSubjectsCount: passing.length,
      missingGroups: [],
    };
  }

  return {
    awarded: true,
    tier: "PASS",
    qualifyingSubjectsCount: passing.length,
    missingGroups: [],
  };
}

export async function upsertIbUnitPlanner(
  schoolId: string,
  input: {
    id?: string | undefined;
    classId: string;
    subjectId: string;
    statementOfInquiry: string;
    keyConcepts: string[];
    relatedConcepts?: string | null | undefined;
    globalContext?: string | null | undefined;
    atlSkills: string[];
    learningOutcomes?: string | null | undefined;
    resources?: string | null | undefined;
    status: "DRAFT" | "COLLABORATED" | "REFLECTED";
  },
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const boardIdentity = await getBoardIdentityForClass(
      schoolId,
      input.classId,
      tx,
    );
    if (boardIdentity.board !== "IB") {
      throw new Error(
        `IB Unit Planners are only enabled for IB classes (resolved board: ${boardIdentity.board}).`,
      );
    }

    if (actor.role === "TEACHER") {
      const [csMatch, secMatch] = await Promise.all([
        tx.query.classSubjects.findFirst({
          where: and(
            eq(classSubjects.schoolId, schoolId),
            eq(classSubjects.classId, input.classId),
            eq(classSubjects.subjectId, input.subjectId),
            eq(classSubjects.assignedTeacherId, actor.userId),
          ),
          columns: { id: true },
        }),
        tx.query.sectionSubjectTeachers.findFirst({
          where: and(
            eq(sectionSubjectTeachers.schoolId, schoolId),
            eq(sectionSubjectTeachers.teacherId, actor.userId),
          ),
          columns: { id: true },
        }),
      ]);
      if (!csMatch && !secMatch) {
        throw new Error(
          "FORBIDDEN: Teacher is not assigned to this IB class/subject.",
        );
      }
    }

    const now = new Date();
    let saved;
    if (input.id) {
      const existing = await tx.query.ibUnitPlanners.findFirst({
        where: and(
          eq(ibUnitPlanners.id, input.id),
          eq(ibUnitPlanners.schoolId, schoolId),
        ),
      });
      if (!existing) throw new Error("IB Unit Planner not found.");
      if (actor.role === "TEACHER" && existing.teacherId !== actor.userId) {
        throw new Error(
          "FORBIDDEN: Teachers can only edit their own IB Unit Planners.",
        );
      }
      const [updated] = await tx
        .update(ibUnitPlanners)
        .set({
          statementOfInquiry: input.statementOfInquiry,
          keyConcepts: input.keyConcepts,
          relatedConcepts: input.relatedConcepts ?? null,
          globalContext: input.globalContext ?? null,
          atlSkills: input.atlSkills,
          learningOutcomes: input.learningOutcomes ?? null,
          resources: input.resources ?? null,
          status: input.status,
          updatedAt: now,
        })
        .where(
          and(
            eq(ibUnitPlanners.id, input.id),
            eq(ibUnitPlanners.schoolId, schoolId),
          ),
        )
        .returning();
      saved = updated;
    } else {
      const [created] = await tx
        .insert(ibUnitPlanners)
        .values({
          schoolId,
          classId: input.classId,
          subjectId: input.subjectId,
          teacherId: actor.userId,
          statementOfInquiry: input.statementOfInquiry,
          keyConcepts: input.keyConcepts,
          relatedConcepts: input.relatedConcepts ?? null,
          globalContext: input.globalContext ?? null,
          atlSkills: input.atlSkills,
          learningOutcomes: input.learningOutcomes ?? null,
          resources: input.resources ?? null,
          status: input.status,
        })
        .returning();
      saved = created;
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "ib_unit_planners",
      recordId: saved?.id || schoolId,
      purposeId: "wp12c_ib_planner",
      ipAddress: "0.0.0.0",
      userAgent: "IbIgcseService",
      metadata: { classId: input.classId, subjectId: input.subjectId, status: input.status },
    });

    return saved;
  });
}

export async function upsertMypCriterionScore(
  schoolId: string,
  input: { markEntryId: string; criterion: "A" | "B" | "C" | "D"; level: number },
) {
  if (!Number.isInteger(input.level) || input.level < 0 || input.level > 8) {
    throw new Error("MYP criterion level must be an integer between 0 and 8.");
  }

  return withTenant(schoolId, async (tx) => {
    const [saved] = await tx
      .insert(mypCriterionScores)
      .values({
        schoolId,
        markEntryId: input.markEntryId,
        criterion: input.criterion,
        level: input.level,
      })
      .onConflictDoUpdate({
        target: [mypCriterionScores.markEntryId, mypCriterionScores.criterion],
        set: { level: input.level, updatedAt: new Date() },
      })
      .returning();
    return saved;
  });
}

export async function upsertDpCoreProgress(
  schoolId: string,
  input: {
    studentId: string;
    component: "TOK" | "EE" | "CAS";
    progressJson: Record<string, unknown>;
    supervisorId?: string | null | undefined;
    status: string;
  },
) {
  return withTenant(schoolId, async (tx) => {
    const [saved] = await tx
      .insert(dpCoreTracker)
      .values({
        schoolId,
        studentId: input.studentId,
        component: input.component,
        progressJson: input.progressJson,
        supervisorId: input.supervisorId ?? null,
        status: input.status,
      })
      .onConflictDoUpdate({
        target: [
          dpCoreTracker.schoolId,
          dpCoreTracker.studentId,
          dpCoreTracker.component,
        ],
        set: {
          progressJson: input.progressJson,
          supervisorId: input.supervisorId ?? null,
          status: input.status,
          updatedAt: new Date(),
        },
      })
      .returning();
    return saved;
  });
}

export async function upsertCocurricularAreaScale(
  schoolId: string,
  areaId: string,
  board: SchoolBoard,
  scaleJson: Record<string, unknown>,
) {
  return withTenant(schoolId, async (tx) => {
    const [saved] = await tx
      .insert(cocurricularAreaScales)
      .values({ schoolId, areaId, board, scaleJson })
      .onConflictDoUpdate({
        target: [
          cocurricularAreaScales.schoolId,
          cocurricularAreaScales.areaId,
          cocurricularAreaScales.board,
        ],
        set: { scaleJson, updatedAt: new Date() },
      })
      .returning();
    return saved;
  });
}
