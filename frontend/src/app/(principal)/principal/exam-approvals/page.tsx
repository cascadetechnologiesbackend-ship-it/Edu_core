import { redirect } from "next/navigation";
import { desc, eq, inArray } from "drizzle-orm";
import { withTenant } from "@/db";
import { exams } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import PrincipalExamApprovalsClient from "./PrincipalExamApprovalsClient";

export const dynamic = "force-dynamic";

export default async function PrincipalExamApprovalsPage() {
  const ctx = await requireAuth(["PRINCIPAL", "SUPER_ADMIN"] as const);
  const access = assertRouteAccess(ctx.role, "/principal/exam-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);

  const rows = await withTenant(school.id, (tx) =>
    tx.query.exams.findMany({
      where: (t, { and }) =>
        and(
          eq(t.schoolId, school.id),
          inArray(t.approvalStatus, [
            "SUBMITTED_FOR_APPROVAL",
            "APPROVED",
            "PUBLISHED",
          ]),
        ),
      orderBy: [desc(exams.submittedAt), desc(exams.createdAt)],
    }),
  );

  const items = rows.map((r) => ({
    id: r.id,
    name: r.name,
    examSeriesType: r.examSeriesType,
    approvalStatus: r.approvalStatus,
    submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null,
    scheduledApprovalAt: r.scheduledApprovalAt
      ? r.scheduledApprovalAt.toISOString()
      : null,
    snapshot:
      r.approvalSnapshot && typeof r.approvalSnapshot === "object"
        ? (r.approvalSnapshot as Record<string, any>)
        : {},
  }));

  return <PrincipalExamApprovalsClient items={items} />;
}
