"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import {
  createEntranceAssessmentSchema,
  duplicateOverrideSchema,
  recordEntranceScoreSchema,
} from "@schoolmitra/validators";
import {
  approveAndReleaseMeritList,
  createEntranceAssessment,
  recordEntranceScore,
} from "@schoolmitra/backend/lib/entranceMeritService";
import { overrideApplicationDuplicateFlag } from "@schoolmitra/backend/lib/admissionsScreeningService";

export async function createEntranceAssessmentAction(input: {
  academicYearId: string;
  gradeLevel: string;
  title: string;
  assessmentDate: string;
  maxScore?: number;
  passingScore?: number;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/admissions/entrance", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const parsed = createEntranceAssessmentSchema.parse(input);
  const school = await requireSchool(ctx);
  const created = await createEntranceAssessment(school.id, parsed, {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  });
  revalidatePath("/admissions/entrance");
  return created;
}

export async function recordEntranceScoreAction(input: {
  assessmentId: string;
  applicationId: string;
  rawScore: number;
  interviewScore: number;
  remarks?: string | null;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/admissions/entrance", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const parsed = recordEntranceScoreSchema.parse(input);
  const school = await requireSchool(ctx);
  const saved = await recordEntranceScore(school.id, parsed, {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  });
  revalidatePath("/admissions/entrance");
  return saved;
}

export async function approveMeritListAction(
  assessmentId: string,
  availableGeneralSeats: number,
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"]);
  const school = await requireSchool(ctx);
  const res = await approveAndReleaseMeritList(
    school.id,
    assessmentId,
    availableGeneralSeats,
    { userId: ctx.userId, email: ctx.email, role: ctx.role },
  );
  revalidatePath("/admissions/entrance");
  return res;
}

export async function overrideDuplicateFlagAction(
  applicationId: string,
  reason: string,
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"]);
  const parsed = duplicateOverrideSchema.parse({ applicationId, reason });
  const school = await requireSchool(ctx);
  const res = await overrideApplicationDuplicateFlag(
    school.id,
    parsed.applicationId,
    parsed.reason,
    { userId: ctx.userId, email: ctx.email, role: ctx.role },
  );
  revalidatePath("/admissions/entrance");
  return res;
}
