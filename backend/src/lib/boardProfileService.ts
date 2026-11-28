import { db as defaultDb, withTenant } from "@/db";
import {
  academicYears,
  auditLogs,
  boardProfiles,
  classBoards,
  cocurricularAreas,
  domainEvents,
  examTypes,
  gradeRules,
  schools,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import {
  BLUEPRINT_VERSION,
  getBlueprint,
  type SchoolBoard,
} from "./examBoardBlueprints";

export interface BoardIdentity {
  board: string;
  udiseCode: string; // "UNKNOWN" when absent
  affiliationCode: string; // "UNKNOWN" when absent
  boardSchoolCode: string; // "UNKNOWN" when absent
  examCenterCode: string; // "UNKNOWN" when absent
  indexNumber: string; // "UNKNOWN" when absent
  statePortalCode: string | null;
  cwsnPortalEnabled: boolean;
  settings: Record<string, unknown>;
}

export interface BoardActor {
  userId: string;
  email: string;
  role: string;
}

const UDISE_11_REGEX = /^\d{11}$/;

/**
 * Shared Board Identity Resolver for WP4 HallTicketPDF, WP6 TransferCertificatePDF,
 * WP8 DatesheetPDF, and WP12b/c consumers.
 *
 * Multi-board isolation: If `classId` has an active `class_boards` override,
 * fetches the matching `(school_id, overrideBoard)` profile and returns `"UNKNOWN"`
 * for missing affiliation/school codes rather than leaking the primary board's codes.
 */
export async function getBoardIdentityForClass(
  schoolId: string,
  classId?: string | null,
  executor?: any,
): Promise<BoardIdentity> {
  const run = async (client: any): Promise<BoardIdentity> => {
    const [schoolRow, primaryProfile, classOverride] = await Promise.all([
      client.query?.schools?.findFirst
        ? client.query.schools.findFirst({
            where: eq(schools.id, schoolId),
            columns: { board: true, udiseCode: true },
          })
        : Promise.resolve(null),
      client.query?.boardProfiles?.findFirst
        ? client.query.boardProfiles.findFirst({
            where: and(
              eq(boardProfiles.schoolId, schoolId),
              eq(boardProfiles.isActive, true),
            ),
          })
        : Promise.resolve(null),
      classId && client.query?.classBoards?.findFirst
        ? client.query.classBoards.findFirst({
            where: and(
              eq(classBoards.schoolId, schoolId),
              eq(classBoards.classId, classId),
              eq(classBoards.isActive, true),
            ),
          })
        : Promise.resolve(null),
    ]);

    const resolvedBoard =
      classOverride?.board ||
      primaryProfile?.board ||
      schoolRow?.board ||
      "UNKNOWN";

    let targetProfile = primaryProfile;
    if (
      classOverride?.board &&
      classOverride.board !== primaryProfile?.board &&
      client.query?.boardProfiles?.findFirst
    ) {
      targetProfile = await client.query.boardProfiles.findFirst({
        where: and(
          eq(boardProfiles.schoolId, schoolId),
          eq(boardProfiles.board, classOverride.board),
        ),
      });
    }

    const rawUdise =
      targetProfile?.udiseCode ||
      primaryProfile?.udiseCode ||
      schoolRow?.udiseCode ||
      null;

    return {
      board: resolvedBoard,
      udiseCode: rawUdise && rawUdise.trim() ? rawUdise.trim() : "UNKNOWN",
      affiliationCode: targetProfile?.affiliationNumber?.trim() || "UNKNOWN",
      boardSchoolCode: targetProfile?.boardSchoolCode?.trim() || "UNKNOWN",
      examCenterCode: targetProfile?.examCenterCode?.trim() || "UNKNOWN",
      indexNumber: targetProfile?.indexNumber?.trim() || "UNKNOWN",
      statePortalCode: targetProfile?.statePortalCode ?? null,
      cwsnPortalEnabled: Boolean(targetProfile?.cwsnPortalEnabled),
      settings: (targetProfile?.settings as Record<string, unknown>) || {},
    };
  };

  if (executor) return run(executor);
  return withTenant(schoolId, run);
}

export async function upsertBoardProfile(
  schoolId: string,
  input: {
    board: SchoolBoard;
    udiseCode?: string | null;
    affiliationNumber?: string | null;
    boardSchoolCode?: string | null;
    examCenterCode?: string | null;
    indexNumber?: string | null;
    statePortalCode?: string | null;
    cwsnPortalEnabled?: boolean;
    settings?: Record<string, unknown>;
    isActive?: boolean;
  },
  actor: BoardActor,
) {
  const cleanUdise = input.udiseCode?.trim() || null;
  if (cleanUdise && !UDISE_11_REGEX.test(cleanUdise)) {
    throw new Error("UDISE code must be exactly 11 digits.");
  }

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.boardProfiles.findFirst({
      where: and(
        eq(boardProfiles.schoolId, schoolId),
        eq(boardProfiles.board, input.board),
      ),
    });

    const now = new Date();
    const makeActive = input.isActive ?? true;

    if (makeActive) {
      await tx
        .update(boardProfiles)
        .set({ isActive: false, updatedAt: now })
        .where(
          and(
            eq(boardProfiles.schoolId, schoolId),
            eq(boardProfiles.isActive, true),
          ),
        );
    }

    let saved;
    if (existing) {
      const [updated] = await tx
        .update(boardProfiles)
        .set({
          udiseCode: cleanUdise,
          affiliationNumber: input.affiliationNumber?.trim() || null,
          boardSchoolCode: input.boardSchoolCode?.trim() || null,
          examCenterCode: input.examCenterCode?.trim() || null,
          indexNumber: input.indexNumber?.trim() || null,
          statePortalCode: input.statePortalCode?.trim() || null,
          cwsnPortalEnabled: input.cwsnPortalEnabled ?? false,
          settings: input.settings ?? existing.settings ?? {},
          isActive: makeActive,
          updatedAt: now,
        })
        .where(
          and(
            eq(boardProfiles.id, existing.id),
            eq(boardProfiles.schoolId, schoolId),
          ),
        )
        .returning();
      saved = updated;
    } else {
      const [created] = await tx
        .insert(boardProfiles)
        .values({
          schoolId,
          board: input.board,
          udiseCode: cleanUdise,
          affiliationNumber: input.affiliationNumber?.trim() || null,
          boardSchoolCode: input.boardSchoolCode?.trim() || null,
          examCenterCode: input.examCenterCode?.trim() || null,
          indexNumber: input.indexNumber?.trim() || null,
          statePortalCode: input.statePortalCode?.trim() || null,
          cwsnPortalEnabled: input.cwsnPortalEnabled ?? false,
          settings: input.settings ?? {},
          isActive: makeActive,
        })
        .returning();
      saved = created;
    }

    if (cleanUdise) {
      await tx
        .update(schools)
        .set({ udiseCode: cleanUdise, updatedAt: now })
        .where(eq(schools.id, schoolId));
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "board_profiles",
      recordId: saved?.id || schoolId,
      purposeId: "board_profile_upsert",
      ipAddress: "0.0.0.0",
      userAgent: "BoardProfileService",
      metadata: {
        board: input.board,
        udiseCode: cleanUdise,
        affiliationNumber: input.affiliationNumber ?? null,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: saved?.id || schoolId,
      eventType: "BoardProfileUpdatedEvent",
      payload: {
        schoolId,
        board: input.board,
        udiseCode: cleanUdise,
        isActive: makeActive,
      },
      status: "PENDING",
    });

    return saved;
  });
}

export async function upsertClassBoard(
  schoolId: string,
  classId: string,
  board: SchoolBoard,
  actor: BoardActor,
) {
  return withTenant(schoolId, async (tx) => {
    const now = new Date();
    const [saved] = await tx
      .insert(classBoards)
      .values({
        schoolId,
        classId,
        board,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: [classBoards.schoolId, classBoards.classId],
        set: { board, isActive: true, updatedAt: now },
      })
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "class_boards",
      recordId: saved?.id || classId,
      purposeId: "class_board_override",
      ipAddress: "0.0.0.0",
      userAgent: "BoardProfileService",
      metadata: { classId, board },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: saved?.id || classId,
      eventType: "ClassBoardLinkedEvent",
      payload: { schoolId, classId, board },
      status: "PENDING",
    });

    return saved;
  });
}

export async function previewBoardSwitch(
  schoolId: string,
  targetAcademicYearId: string,
  targetBoard: SchoolBoard,
) {
  return withTenant(schoolId, async (tx) => {
    const [schoolRow, targetYear, activeYear, existingExamTypes, existingAreas] =
      await Promise.all([
        tx.query.schools.findFirst({
          where: eq(schools.id, schoolId),
          columns: { board: true },
        }),
        tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.id, targetAcademicYearId),
            eq(academicYears.schoolId, schoolId),
          ),
        }),
        tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, schoolId),
            eq(academicYears.isActive, true),
          ),
        }),
        tx.query.examTypes.findMany({
          where: eq(examTypes.schoolId, schoolId),
          columns: { code: true },
        }),
        tx.query.cocurricularAreas.findMany({
          where: eq(cocurricularAreas.schoolId, schoolId),
          columns: { name: true },
        }),
      ]);

    if (!targetYear) throw new Error("Target academic year not found.");
    if (targetYear.isActive || targetYear.isLocked) {
      throw new Error(
        "Board switch is restricted strictly to a future, inactive, unlocked academic year.",
      );
    }
    if (
      activeYear &&
      new Date(targetYear.startDate).getTime() <=
        new Date(activeYear.endDate).getTime()
    ) {
      throw new Error(
        "Target academic year must start after the current active academic year ends.",
      );
    }

    const bp = getBlueprint(targetBoard);
    const existingCodes = new Set(existingExamTypes.map((e) => e.code));
    const existingNames = new Set(existingAreas.map((a) => a.name));

    const newExamTypes = bp.examTypes
      .filter((e) => !existingCodes.has(e.code))
      .map((e) => e.code);
    const newCocurricular = bp.cocurricularAreas
      .filter((a) => !existingNames.has(a.name))
      .map((a) => a.name);

    return {
      currentBoard: schoolRow?.board || "CBSE",
      targetBoard,
      targetAcademicYearId: targetYear.id,
      targetAcademicYearLabel: targetYear.label,
      blueprintVersion: BLUEPRINT_VERSION,
      newExamTypes,
      newCocurricular,
      termCount: bp.termPlan.terms.length,
    };
  });
}

/**
 * Schedules a future-year board switch with PRINCIPAL | SUPER_ADMIN approval.
 * Protects active year: NEVER mutates active `board_profiles`, `schools.board`,
 * or school-wide `exam_types`/`grade_rules` during scheduling.
 */
export async function executeBoardSwitch(
  schoolId: string,
  targetAcademicYearId: string,
  targetBoard: SchoolBoard,
  actor: BoardActor,
) {
  if (actor.role !== "PRINCIPAL" && actor.role !== "SUPER_ADMIN") {
    throw new Error("Only PRINCIPAL or SUPER_ADMIN can approve a board switch.");
  }

  const diff = await previewBoardSwitch(
    schoolId,
    targetAcademicYearId,
    targetBoard,
  );

  return withTenant(schoolId, async (tx) => {
    const schoolRow = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { provisioningManifest: true },
    });

    const currentManifest =
      (schoolRow?.provisioningManifest as Record<string, unknown>) || {};
    const now = new Date();

    const updatedManifest = {
      ...currentManifest,
      blueprintVersion: BLUEPRINT_VERSION,
      pendingBoardSwitch: {
        targetAcademicYearId,
        targetAcademicYearLabel: diff.targetAcademicYearLabel,
        fromBoard: diff.currentBoard,
        toBoard: targetBoard,
        blueprintVersion: BLUEPRINT_VERSION,
        approvedById: actor.userId,
        approvedAt: now.toISOString(),
        diffSummary: {
          newExamTypes: diff.newExamTypes,
          newCocurricular: diff.newCocurricular,
          termCount: diff.termCount,
        },
      },
    };

    await tx
      .update(schools)
      .set({
        provisioningManifest: updatedManifest,
        updatedAt: now,
      })
      .where(eq(schools.id, schoolId));

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "principal@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "schools",
      recordId: schoolId,
      purposeId: "board_switch_schedule",
      ipAddress: "0.0.0.0",
      userAgent: "BoardProfileService",
      metadata: updatedManifest.pendingBoardSwitch,
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: schoolId,
      eventType: "BoardSwitchScheduledEvent",
      payload: updatedManifest.pendingBoardSwitch,
      status: "PENDING",
    });

    return updatedManifest.pendingBoardSwitch;
  });
}

// Re-export gradeRules reference check helper for settings UI
export async function saveSchoolGradeRulesOverride(
  schoolId: string,
  classGroup: "NURSERY_UKG" | "CLASS_1_5" | "CLASS_6_8" | "CLASS_9_10" | "CLASS_11_12",
  rules: Array<{
    minPercent: number;
    maxPercent: number;
    grade: string;
    gradePoint: number;
    description: string;
  }>,
  actor: BoardActor,
) {
  return withTenant(schoolId, async (tx) => {
    for (const r of rules) {
      const existing = await tx.query.gradeRules.findFirst({
        where: and(
          eq(gradeRules.schoolId, schoolId),
          eq(gradeRules.classGroup, classGroup),
          eq(gradeRules.grade, r.grade),
        ),
      });
      if (existing) {
        await tx
          .update(gradeRules)
          .set({
            minPercent: r.minPercent.toFixed(2),
            maxPercent: r.maxPercent.toFixed(2),
            gradePoint: r.gradePoint.toFixed(2),
            description: r.description,
            isActive: true,
          })
          .where(and(eq(gradeRules.id, existing.id), eq(gradeRules.schoolId, schoolId)));
      } else {
        await tx.insert(gradeRules).values({
          schoolId,
          classGroup,
          classId: null,
          minPercent: r.minPercent.toFixed(2),
          maxPercent: r.maxPercent.toFixed(2),
          grade: r.grade,
          gradePoint: r.gradePoint.toFixed(2),
          description: r.description,
          isActive: true,
        });
      }
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "grade_rules",
      recordId: schoolId,
      purposeId: "grade_rules_override",
      ipAddress: "0.0.0.0",
      userAgent: "BoardProfileService",
      metadata: { classGroup, ruleCount: rules.length },
    });
  });
}
