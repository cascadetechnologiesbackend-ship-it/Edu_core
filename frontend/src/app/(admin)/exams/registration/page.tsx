import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import LocRegistrationClient from "./LocRegistrationClient";

export const dynamic = "force-dynamic";

export default async function LocRegistrationPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams/registration", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await serverTrpcQuery<{
    academicYears: any[];
    classes: any[];
    registrations: any[];
  }>("exams.getLocRegistrationPageData");

  return <LocRegistrationClient {...data} />;
}
