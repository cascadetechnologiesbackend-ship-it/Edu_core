import { redirect } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { academicYears, schools } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import BoardSwitchClient from "./BoardSwitchClient";

export const dynamic = "force-dynamic";

export default async function BoardSwitchPage() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/settings/board-switch", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const [schoolRow, yearRows] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
        columns: { board: true, provisioningManifest: true },
      }),
      tx.query.academicYears.findMany({
        where: and(
          eq(academicYears.schoolId, school.id),
          eq(academicYears.isActive, false),
          eq(academicYears.isLocked, false),
        ),
        orderBy: [desc(academicYears.startDate)],
        columns: { id: true, label: true, startDate: true, endDate: true },
      }),
    ]);

    return {
      currentBoard: schoolRow?.board || "CBSE",
      pendingSwitch:
        (schoolRow?.provisioningManifest as Record<string, unknown> | null)
          ?.pendingBoardSwitch || null,
      futureYears: yearRows.map((y) => ({
        id: y.id,
        label: y.label,
        startDate: y.startDate.toISOString().slice(0, 10),
        endDate: y.endDate.toISOString().slice(0, 10),
      })),
    };
  });

  const canApprove = ctx.role === "PRINCIPAL" || ctx.role === "SUPER_ADMIN";

  return (
    <BoardSwitchClient
      currentBoard={data.currentBoard}
      futureYears={data.futureYears}
      canApprove={canApprove}
    />
  );
}
