import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { WaitlistClient, type WaitlistConsoleData } from "./WaitlistClient";

export default async function AdmissionsWaitlistPage({
  searchParams,
}: {
  searchParams?: { grade?: string };
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/admissions", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const gradeParam =
    typeof searchParams?.grade === "string" && searchParams.grade !== "ALL"
      ? searchParams.grade
      : undefined;

  const data = await serverTrpcQuery<WaitlistConsoleData>(
    "admissions.listWaitlist",
    {
      ...(gradeParam ? { gradeLevel: gradeParam } : {}),
    },
  );

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto">
      <WaitlistClient
        initialData={data}
        initialGrade={gradeParam || "ALL"}
      />
    </div>
  );
}
