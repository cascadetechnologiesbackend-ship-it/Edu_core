import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { academicYears, rolloverRuns } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { runRolloverReadyCheck } from "@schoolmitra/backend/lib/rolloverEngine";
import RolloverClient from "./RolloverClient";

export const dynamic = "force-dynamic";

export default async function RolloverPage() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/academics/rollover", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const [years, runs] = await Promise.all([
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, school.id),
      }),
      tx.query.rolloverRuns.findMany({
        where: eq(rolloverRuns.schoolId, school.id),
        orderBy: [desc(rolloverRuns.createdAt)],
      }),
    ]);

    const activeYear = years.find((y) => y.isActive) || years[0] || null;
    return { years, runs, activeYearId: activeYear?.id || null };
  });

  const readyCheck = data.activeYearId
    ? await runRolloverReadyCheck(school.id, data.activeYearId)
    : null;

  return (
    <RolloverClient
      userRole={ctx.role}
      activeYearId={data.activeYearId}
      runs={data.runs}
      initialReadyCheck={readyCheck}
    />
  );
}
