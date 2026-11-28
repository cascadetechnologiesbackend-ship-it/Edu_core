import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { rolloverRuns } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import RolloverApprovalsClient from "./RolloverApprovalsClient";

export const dynamic = "force-dynamic";

export default async function RolloverApprovalsPage() {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/principal/rollover-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const runs = await withTenant(school.id, async (tx) =>
    tx.query.rolloverRuns.findMany({
      where: eq(rolloverRuns.schoolId, school.id),
      orderBy: [desc(rolloverRuns.createdAt)],
    }),
  );

  return <RolloverApprovalsClient runs={runs} />;
}
