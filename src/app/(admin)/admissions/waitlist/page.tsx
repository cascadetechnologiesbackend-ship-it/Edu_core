import { redirect } from "next/navigation";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { WaitlistService } from "@schoolmitra/backend/lib/waitlistService";
import { WaitlistClient } from "./WaitlistClient";

export default async function AdmissionsWaitlistPage({
  searchParams,
}: {
  searchParams?: { grade?: string };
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
  const gradeParam =
    typeof searchParams?.grade === "string" && searchParams.grade !== "ALL"
      ? searchParams.grade
      : undefined;

  const data = await WaitlistService.listWaitlistByGrade(school.id, {
    ...(gradeParam ? { gradeLevel: gradeParam } : {}),
  });

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto">
      <WaitlistClient
        initialData={data}
        initialGrade={gradeParam || "ALL"}
      />
    </div>
  );
}
