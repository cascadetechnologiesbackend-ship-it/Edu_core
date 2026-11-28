"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { upsertStreamSchema } from "@schoolmitra/validators";
import { upsertStreamWithSubjects } from "@schoolmitra/backend/lib/streamManagementService";

export async function upsertStreamAction(input: {
  id?: string;
  code: string;
  name: string;
  description?: string | null;
  minAggregatePercent?: number;
  subjects: Array<{ subjectId: string; isCore: boolean }>;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/academics/streams", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const parsed = upsertStreamSchema.parse({
    id: input.id,
    code: input.code,
    name: input.name,
    description: input.description ?? null,
    eligibilityRulesJson:
      input.minAggregatePercent !== undefined
        ? { minAggregatePercent: input.minAggregatePercent }
        : {},
    subjects: input.subjects,
  });

  const school = await requireSchool(ctx);
  const saved = await upsertStreamWithSubjects(school.id, parsed, {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  });
  revalidatePath("/academics/streams");
  return saved;
}
