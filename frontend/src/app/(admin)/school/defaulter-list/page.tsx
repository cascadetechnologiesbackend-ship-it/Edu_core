import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { classes } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getDefaulterList } from "@schoolmitra/backend/lib/feeHardeningService";
import DefaulterListClient from "./DefaulterListClient";

export const dynamic = "force-dynamic";

export default async function DefaulterListPage({
  searchParams,
}: {
  searchParams?: Promise<{ classId?: string }>;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/school/defaulter-list", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const resolvedParams = searchParams ? await searchParams : {};
  const selectedClassId = resolvedParams.classId || "";

  const [rows, classRows] = await Promise.all([
    getDefaulterList(school.id, selectedClassId || undefined),
    withTenant(school.id, (tx) =>
      tx.query.classes.findMany({
        where: eq(classes.schoolId, school.id),
        columns: { id: true, displayName: true },
      }),
    ),
  ]);

  return (
    <DefaulterListClient
      initialRows={rows}
      classes={classRows}
      selectedClassId={selectedClassId}
    />
  );
}
