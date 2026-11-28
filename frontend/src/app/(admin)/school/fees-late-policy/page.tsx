import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { feeHeads } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getLateFeePolicy } from "@schoolmitra/backend/lib/feeHardeningService";
import LateFeePolicyClient from "./LateFeePolicyClient";

export const dynamic = "force-dynamic";

export default async function FeesLatePolicyPage() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/school/fees-late-policy", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const [policy, heads] = await Promise.all([
    getLateFeePolicy(school.id),
    withTenant(school.id, (tx) =>
      tx.query.feeHeads.findMany({
        where: and(eq(feeHeads.schoolId, school.id), eq(feeHeads.isActive, true)),
        columns: { id: true, name: true, headType: true },
      }),
    ),
  ]);

  return <LateFeePolicyClient initialPolicy={policy} feeHeads={heads} />;
}
