import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { admissionApplications, sections } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import RteComplianceClient from "./RteComplianceClient";

export const dynamic = "force-dynamic";

export default async function RteCompliancePage() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/admissions/rte-compliance", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const [sectionRows, rteApps] = await Promise.all([
      tx.query.sections.findMany({
        where: and(eq(sections.schoolId, school.id), eq(sections.isActive, true)),
        columns: { id: true, name: true, capacity: true, rteReservedSeats: true },
      }),
      tx.query.admissionApplications.findMany({
        where: and(
          eq(admissionApplications.schoolId, school.id),
          eq(admissionApplications.isRteApplicant, true),
        ),
        columns: {
          id: true,
          applicationNumber: true,
          gradeAppliedFor: true,
          rteCategory: true,
          rteDocumentVerified: true,
          rteVerificationStatus: true,
          status: true,
        },
      }),
    ]);
    return { sectionRows, rteApps };
  });

  return <RteComplianceClient initialData={data} />;
}
