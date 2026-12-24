import { withTenant } from "@schoolmitra/database";
import {
  auditLogs,
  boardProfiles,
  classSubjects,
  classes,
  curriculumMappings,
  sections,
  subjects,
  syllabusTopics,
} from "@schoolmitra/database/schema";
import { and, asc, eq } from "drizzle-orm";
import type { LanguageRole } from "@schoolmitra/validators";
import type { SchoolBoard } from "./examBoardBlueprints";

const INDIAN_LANGUAGE_HINTS = [
  "hindi",
  "sanskrit",
  "kannada",
  "marathi",
  "tamil",
  "telugu",
  "bengali",
  "gujarati",
  "punjabi",
  "urdu",
  "malayalam",
  "odia",
  "assamese",
];

function isIndianLanguageName(name: string): boolean {
  const lower = name.toLowerCase();
  return INDIAN_LANGUAGE_HINTS.some((lang) => lower.includes(lang));
}

export interface LanguageRuleResult {
  valid: boolean;
  mode: "WARN" | "BLOCK";
  warnings: string[];
}

/**
 * Pure language-formula validator:
 * - CBSE Classes 6-8: Three-language formula (FIRST, SECOND, THIRD + >= 1 Indian language).
 * - STATE_BOARD: Regional / first language role should be FIRST.
 * Defaults to WARN; BLOCK is configurable via `board_profiles.settings.languageRuleMode`.
 */
export function validateLanguageRule(params: {
  board: SchoolBoard;
  gradeNumber: number;
  mode?: "WARN" | "BLOCK";
  assignedLanguages: Array<{ subjectName: string; languageRole: LanguageRole }>;
}): LanguageRuleResult {
  const mode = params.mode ?? "WARN";
  const warnings: string[] = [];

  if (params.board === "CBSE" && params.gradeNumber >= 6 && params.gradeNumber <= 8) {
    const roles = new Set(params.assignedLanguages.map((l) => l.languageRole));
    if (!roles.has("FIRST") || !roles.has("SECOND") || !roles.has("THIRD")) {
      warnings.push(
        "CBSE Classes 6-8 require Three-Language Formula (FIRST, SECOND, and THIRD language roles).",
      );
    }
    const hasIndianLang = params.assignedLanguages.some(
      (l) =>
        ["FIRST", "SECOND", "THIRD"].includes(l.languageRole) &&
        isIndianLanguageName(l.subjectName),
    );
    if (!hasIndianLang) {
      warnings.push(
        "CBSE Classes 6-8 Three-Language Formula requires at least one Indian language.",
      );
    }
  }

  if (params.board === "STATE_BOARD") {
    const hasFirst = params.assignedLanguages.some((l) => l.languageRole === "FIRST");
    if (!hasFirst) {
      warnings.push(
        "State Board classes should designate a regional/first language with role FIRST.",
      );
    }
  }

  return {
    valid: warnings.length === 0,
    mode,
    warnings,
  };
}

export async function listCurriculumMappings(
  schoolId: string,
  filters?: { board?: SchoolBoard; gradeLevel?: number },
) {
  return withTenant(schoolId, async (tx) => {
    const rows = await tx.query.curriculumMappings.findMany({
      where: and(
        eq(curriculumMappings.schoolId, schoolId),
        ...(filters?.board ? [eq(curriculumMappings.board, filters.board)] : []),
        ...(filters?.gradeLevel !== undefined
          ? [eq(curriculumMappings.gradeLevel, filters.gradeLevel)]
          : []),
      ),
      orderBy: [asc(curriculumMappings.gradeLevel), asc(curriculumMappings.externalCode)],
    });
    return rows;
  });
}

export async function upsertCurriculumMapping(
  schoolId: string,
  input: {
    id?: string | undefined;
    board: SchoolBoard;
    gradeLevel: number;
    subjectId: string;
    externalCode: string;
    title: string;
    textbook?: string | null | undefined;
    edition?: string | null | undefined;
    learningOutcomes?: string[] | undefined;
    competencyTags?: string[] | undefined;
  },
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const now = new Date();
    let saved;
    if (input.id) {
      const [updated] = await tx
        .update(curriculumMappings)
        .set({
          board: input.board,
          gradeLevel: input.gradeLevel,
          subjectId: input.subjectId,
          externalCode: input.externalCode,
          title: input.title,
          textbook: input.textbook ?? null,
          edition: input.edition ?? null,
          learningOutcomes: input.learningOutcomes ?? [],
          competencyTags: input.competencyTags ?? [],
          updatedAt: now,
        })
        .where(
          and(
            eq(curriculumMappings.id, input.id),
            eq(curriculumMappings.schoolId, schoolId),
          ),
        )
        .returning();
      saved = updated;
    } else {
      const [created] = await tx
        .insert(curriculumMappings)
        .values({
          schoolId,
          board: input.board,
          gradeLevel: input.gradeLevel,
          subjectId: input.subjectId,
          externalCode: input.externalCode,
          title: input.title,
          textbook: input.textbook ?? null,
          edition: input.edition ?? null,
          learningOutcomes: input.learningOutcomes ?? [],
          competencyTags: input.competencyTags ?? [],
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
      tableName: "curriculum_mappings",
      recordId: saved?.id || schoolId,
      purposeId: "wp12c_curriculum",
      ipAddress: "0.0.0.0",
      userAgent: "CurriculumLanguageService",
      metadata: { externalCode: input.externalCode, board: input.board },
    });

    return saved;
  });
}

export async function linkSyllabusTopicToCurriculum(
  schoolId: string,
  topicId: string,
  curriculumMappingId: string | null,
) {
  return withTenant(schoolId, async (tx) => {
    const [updated] = await tx
      .update(syllabusTopics)
      .set({ curriculumMappingId, updatedAt: new Date() })
      .where(
        and(
          eq(syllabusTopics.id, topicId),
          eq(syllabusTopics.schoolId, schoolId),
        ),
      )
      .returning();
    return updated;
  });
}

export async function saveClassSubjectLanguageConfig(
  schoolId: string,
  input: {
    classSubjectId: string;
    languageRole: LanguageRole;
    medium?: string | null | undefined;
    electiveBlockGroup?: string | null | undefined;
  },
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const cs = await tx.query.classSubjects.findFirst({
      where: and(
        eq(classSubjects.id, input.classSubjectId),
        eq(classSubjects.schoolId, schoolId),
      ),
    });
    if (!cs) throw new Error("Class subject not found.");

    const [cls, activeProfile] = await Promise.all([
      tx.query.classes.findFirst({
        where: and(eq(classes.id, cs.classId), eq(classes.schoolId, schoolId)),
        columns: { gradeLevel: true },
      }),
      tx.query.boardProfiles.findFirst({
        where: and(
          eq(boardProfiles.schoolId, schoolId),
          eq(boardProfiles.isActive, true),
        ),
      }),
    ]);

    const settings = (activeProfile?.settings ?? {}) as Record<string, unknown>;
    const mode = settings.languageRuleMode === "BLOCK" ? "BLOCK" : "WARN";
    const board = (activeProfile?.board ?? "CBSE") as SchoolBoard;
    const gradeMatch = (cls?.gradeLevel || "").match(/\d+/);
    const gradeNumber = gradeMatch ? Number(gradeMatch[0]) : 0;

    const allClassSubjects = await tx
      .select({
        id: classSubjects.id,
        languageRole: classSubjects.languageRole,
        subjectName: subjects.name,
      })
      .from(classSubjects)
      .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
      .where(
        and(
          eq(classSubjects.classId, cs.classId),
          eq(classSubjects.schoolId, schoolId),
        ),
      );

    const projected = allClassSubjects.map((row) => ({
      subjectName: row.subjectName,
      languageRole:
        row.id === cs.id ? input.languageRole : (row.languageRole as LanguageRole),
    }));

    const validation = validateLanguageRule({
      board,
      gradeNumber,
      mode,
      assignedLanguages: projected,
    });

    if (!validation.valid && validation.mode === "BLOCK") {
      throw new Error(`LANGUAGE_RULE_BLOCKED: ${validation.warnings.join(" ")}`);
    }

    const defaultMedium =
      typeof settings.defaultMedium === "string" && settings.defaultMedium.trim()
        ? settings.defaultMedium.trim()
        : "English";

    const [updated] = await tx
      .update(classSubjects)
      .set({
        languageRole: input.languageRole,
        medium: input.medium ?? cs.medium ?? defaultMedium,
        ...(input.electiveBlockGroup !== undefined
          ? { electiveBlockGroup: input.electiveBlockGroup }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(classSubjects.id, cs.id),
          eq(classSubjects.schoolId, schoolId),
        ),
      )
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "class_subjects",
      recordId: cs.id,
      purposeId: "wp12c_language_config",
      ipAddress: "0.0.0.0",
      userAgent: "CurriculumLanguageService",
      metadata: {
        languageRole: input.languageRole,
        warnings: validation.warnings,
      },
    });

    return { classSubject: updated, validation };
  });
}

export async function resolveSectionMedium(
  schoolId: string,
  sectionId: string,
): Promise<string> {
  return withTenant(schoolId, async (tx) => {
    const [sec, profile] = await Promise.all([
      tx.query.sections.findFirst({
        where: and(eq(sections.id, sectionId), eq(sections.schoolId, schoolId)),
        columns: { medium: true },
      }),
      tx.query.boardProfiles.findFirst({
        where: and(
          eq(boardProfiles.schoolId, schoolId),
          eq(boardProfiles.isActive, true),
        ),
        columns: { settings: true },
      }),
    ]);

    if (sec?.medium?.trim()) return sec.medium.trim();
    const settings = (profile?.settings ?? {}) as Record<string, unknown>;
    if (typeof settings.defaultMedium === "string" && settings.defaultMedium.trim()) {
      return settings.defaultMedium.trim();
    }
    return "English";
  });
}
