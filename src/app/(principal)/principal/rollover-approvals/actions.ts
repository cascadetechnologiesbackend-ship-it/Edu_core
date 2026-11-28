"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { rollbackRolloverSchema } from "@schoolmitra/validators";
import {
  executeRolloverRun,
  rollbackRolloverRun,
} from "@schoolmitra/backend/lib/rolloverEngine";

export async function approveAndCommitRolloverAction(runId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/principal/rollover-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const school = await requireSchool(ctx);
  const res = await executeRolloverRun(school.id, runId, {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  });
  revalidatePath("/principal/rollover-approvals");
  revalidatePath("/academics/rollover");
  return res;
}

export async function rollbackRolloverAction(
  runId: string,
  confirmNewYearLabel: string,
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/principal/rollover-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const parsed = rollbackRolloverSchema.parse({ runId, confirmNewYearLabel });
  const school = await requireSchool(ctx);
  const res = await rollbackRolloverRun(
    school.id,
    parsed.runId,
    parsed.confirmNewYearLabel,
    { userId: ctx.userId, email: ctx.email, role: ctx.role },
  );
  revalidatePath("/principal/rollover-approvals");
  revalidatePath("/academics/rollover");
  return res;
}
