import { withTenant } from "@schoolmitra/database";
import {
  auditLogs,
  streamSubjects,
  streams,
  students,
} from "@schoolmitra/database/schema";
import { and, asc, eq } from "drizzle-orm";

export interface StreamEligibilityRule {
  minAggregatePercent?: number;
  subjectThresholds?: Record<string, number>; // e.g. { MAT: 60, SCI: 60 }
}

export interface StreamEligibilityResult {
  eligible: boolean;
  code: "ELIGIBLE" | "BELOW_THRESHOLD" | "CLASS_10_RESULT_MISSING";
  reasons: string[];
  overriddenByPrincipal: boolean;
}

/**
 * Pure Class 11 stream eligibility evaluator.
 * Handles missing Class 10 marks explicitly with `CLASS_10_RESULT_MISSING`
 * while permitting Principal override with audit reason.
 */
export function evaluateStreamEligibility(params: {
  rules: StreamEligibilityRule;
  class10AggregatePercent?: number | null;
  class10SubjectPercentages?: Record<string, number> | null;
  principalOverride?: { role: string; reason?: string };
}): StreamEligibilityResult {
  const { rules, class10AggregatePercent, class10SubjectPercentages, principalOverride } =
    params;

  const isPrincipalOverride =
    principalOverride &&
    (principalOverride.role === "PRINCIPAL" ||
      principalOverride.role === "SUPER_ADMIN") &&
    Boolean(principalOverride.reason && principalOverride.reason.trim().length >= 3);

  if (
    class10AggregatePercent === null ||
    class10AggregatePercent === undefined
  ) {
    if (isPrincipalOverride) {
      return {
        eligible: true,
        code: "CLASS_10_RESULT_MISSING",
        reasons: ["Class 10 result missing — Principal override applied."],
        overriddenByPrincipal: true,
      };
    }
    return {
      eligible: false,
      code: "CLASS_10_RESULT_MISSING",
      reasons: ["Class 10 board/final result marks are missing for stream eligibility."],
      overriddenByPrincipal: false,
    };
  }

  const reasons: string[] = [];
  if (
    typeof rules.minAggregatePercent === "number" &&
    class10AggregatePercent < rules.minAggregatePercent
  ) {
    reasons.push(
      `Aggregate ${class10AggregatePercent}% is below required ${rules.minAggregatePercent}%.`,
    );
  }

  if (rules.subjectThresholds) {
    for (const [subjCode, minPct] of Object.entries(rules.subjectThresholds)) {
      const actual = class10SubjectPercentages?.[subjCode];
      if (actual === undefined || actual === null) {
        reasons.push(`Missing Class 10 percentage for ${subjCode} (requires ${minPct}%).`);
      } else if (actual < minPct) {
        reasons.push(`${subjCode} (${actual}%) is below required ${minPct}%.`);
      }
    }
  }

  if (reasons.length > 0 && isPrincipalOverride) {
    return {
      eligible: true,
      code: "BELOW_THRESHOLD",
      reasons: [...reasons, "Principal override applied."],
      overriddenByPrincipal: true,
    };
  }

  return {
    eligible: reasons.length === 0,
    code: reasons.length === 0 ? "ELIGIBLE" : "BELOW_THRESHOLD",
    reasons,
    overriddenByPrincipal: false,
  };
}

export async function listStreamsWithSubjects(schoolId: string) {
  return withTenant(schoolId, async (tx) => {
    const [streamRows, mappingRows] = await Promise.all([
      tx.query.streams.findMany({
        where: eq(streams.schoolId, schoolId),
        orderBy: [asc(streams.code)],
      }),
      tx.query.streamSubjects.findMany({
        where: eq(streamSubjects.schoolId, schoolId),
      }),
    ]);

    return streamRows.map((s) => ({
      ...s,
      subjects: mappingRows.filter((m) => m.streamId === s.id),
    }));
  });
}

export async function upsertStreamWithSubjects(
  schoolId: string,
  input: {
    id?: string | undefined;
    code: string;
    name: string;
    description?: string | null | undefined;
    eligibilityRulesJson?: Record<string, unknown> | undefined;
    subjects: Array<{ subjectId: string; isCore: boolean }>;
  },
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const now = new Date();
    const cleanCode = input.code.trim().toUpperCase();
    let streamRow;

    if (input.id) {
      const [updated] = await tx
        .update(streams)
        .set({
          code: cleanCode,
          name: input.name.trim(),
          description: input.description ?? null,
          eligibilityRulesJson: input.eligibilityRulesJson ?? {},
          updatedAt: now,
        })
        .where(and(eq(streams.id, input.id), eq(streams.schoolId, schoolId)))
        .returning();
      streamRow = updated;
    } else {
      const [created] = await tx
        .insert(streams)
        .values({
          schoolId,
          code: cleanCode,
          name: input.name.trim(),
          description: input.description ?? null,
          eligibilityRulesJson: input.eligibilityRulesJson ?? {},
        })
        .returning();
      streamRow = created;
    }

    if (!streamRow) throw new Error("Failed to save stream.");

    await tx
      .delete(streamSubjects)
      .where(
        and(
          eq(streamSubjects.streamId, streamRow.id),
          eq(streamSubjects.schoolId, schoolId),
        ),
      );

    if (input.subjects.length > 0) {
      await tx.insert(streamSubjects).values(
        input.subjects.map((sub) => ({
          schoolId,
          streamId: streamRow.id,
          subjectId: sub.subjectId,
          isCore: sub.isCore,
        })),
      );
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "streams",
      recordId: streamRow.id,
      purposeId: "wp12c_streams",
      ipAddress: "0.0.0.0",
      userAgent: "StreamManagementService",
      metadata: { code: cleanCode, subjectCount: input.subjects.length },
    });

    return streamRow;
  });
}

export async function allocateStudentStream(
  schoolId: string,
  studentId: string,
  streamId: string,
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const [updated] = await tx
      .update(students)
      .set({ streamId, updatedAt: new Date() })
      .where(and(eq(students.id, studentId), eq(students.schoolId, schoolId)))
      .returning({ id: students.id, streamId: students.streamId });
    if (!updated) throw new Error("Student not found.");

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "students",
      recordId: studentId,
      purposeId: "wp12c_stream_allocation",
      ipAddress: "0.0.0.0",
      userAgent: "StreamManagementService",
      metadata: { streamId },
    });

    return updated;
  });
}
