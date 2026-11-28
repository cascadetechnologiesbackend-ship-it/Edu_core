"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import {
  saveClassSubjectLanguageSchema,
  upsertCurriculumMappingSchema,
} from "@schoolmitra/validators";
import {
  saveClassSubjectLanguageConfig,
  upsertCurriculumMapping,
} from "@schoolmitra/backend/lib/curriculumLanguageService";

export async function upsertCurriculumMappingAction(input: {
  id?: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  gradeLevel: number;
  subjectId: string;
  externalCode: string;
  title: string;
  textbook?: string | null;
  edition?: string | null;
  learningOutcomes?: string[];
  competencyTags?: string[];
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/academics/curriculum", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const parsed = upsertCurriculumMappingSchema.parse(input);
  const school = await requireSchool(ctx);
  const saved = await upsertCurriculumMapping(school.id, parsed, {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  });
  revalidatePath("/academics/curriculum");
  return saved;
}

export async function saveClassSubjectLanguageAction(input: {
  classSubjectId: string;
  languageRole: "FIRST" | "SECOND" | "THIRD" | "ELECTIVE" | "NONE";
  medium?: string | null;
  electiveBlockGroup?: string | null;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/academics/curriculum", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const parsed = saveClassSubjectLanguageSchema.parse(input);
  const school = await requireSchool(ctx);
  const res = await saveClassSubjectLanguageConfig(school.id, parsed, {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  });
  revalidatePath("/academics/curriculum");
  return res;
}
