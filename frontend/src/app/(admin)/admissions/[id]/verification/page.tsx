import { notFound, redirect } from "next/navigation";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { StudentLifecycleEngine } from "@schoolmitra/backend/lib/studentLifecycleEngine";
import { VerificationClient } from "./VerificationClient";

export default async function EnrollmentVerificationPage({
  params,
}: {
  params: { id: string };
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/admissions", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);
  const summary = await StudentLifecycleEngine.getEnrollmentSummary(
    school.id,
    params.id,
  );

  if (!summary) {
    notFound();
  }

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto">
      <VerificationClient summary={summary} />
    </div>
  );
}
