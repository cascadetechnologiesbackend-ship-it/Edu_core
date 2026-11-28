import { redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { boardProfiles, classBoards, classes, schools } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { BLUEPRINT_VERSION } from "@schoolmitra/backend/lib/examBoardBlueprints";
import BoardProfileClient from "./BoardProfileClient";

export const dynamic = "force-dynamic";

export default async function BoardProfilePage() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/settings/board-profile", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const [schoolRow, profiles, classRows, classBoardRows] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
        columns: { board: true, udiseCode: true },
      }),
      tx.query.boardProfiles.findMany({
        where: eq(boardProfiles.schoolId, school.id),
      }),
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, school.id), eq(classes.isActive, true)),
        orderBy: [asc(classes.sortOrder)],
        columns: { id: true, displayName: true },
      }),
      tx.query.classBoards.findMany({
        where: eq(classBoards.schoolId, school.id),
      }),
    ]);

    const active = profiles.find((p) => p.isActive) || profiles[0] || null;
    return {
      activeBoard: (active?.board || schoolRow?.board || "CBSE") as
        | "CBSE"
        | "ICSE"
        | "STATE_BOARD"
        | "IGCSE"
        | "IB",
      udiseCode: active?.udiseCode || schoolRow?.udiseCode || "",
      affiliationNumber: active?.affiliationNumber || "",
      boardSchoolCode: active?.boardSchoolCode || "",
      examCenterCode: active?.examCenterCode || "",
      indexNumber: active?.indexNumber || "",
      statePortalCode: active?.statePortalCode || "",
      cwsnPortalEnabled: Boolean(active?.cwsnPortalEnabled),
      classes: classRows,
      classBoards: classBoardRows.map((cb) => ({
        classId: cb.classId,
        board: cb.board,
      })),
    };
  });

  return (
    <BoardProfileClient
      initialProfile={data}
      blueprintVersion={BLUEPRINT_VERSION}
    />
  );
}
