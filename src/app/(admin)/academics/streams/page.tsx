import { redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { subjects } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { listStreamsWithSubjects } from "@schoolmitra/backend/lib/streamManagementService";
import StreamsClient from "./StreamsClient";

export const dynamic = "force-dynamic";

export default async function StreamsPage() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/academics/streams", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const [streams, subjectRows] = await Promise.all([
    listStreamsWithSubjects(school.id),
    withTenant(school.id, async (tx) =>
      tx.query.subjects.findMany({
        where: and(eq(subjects.schoolId, school.id), eq(subjects.isActive, true)),
        orderBy: [asc(subjects.name)],
        columns: { id: true, name: true, code: true },
      }),
    ),
  ]);

  return <StreamsClient initialStreams={streams} subjects={subjectRows} />;
}
