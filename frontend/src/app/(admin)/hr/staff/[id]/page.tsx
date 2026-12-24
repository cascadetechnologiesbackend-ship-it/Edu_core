import { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { Staff360Client } from "./Staff360Client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Staff 360 | SchoolMitra ERP",
  description: "Comprehensive staff profile, lifecycle, and academic assignments",
};

export default async function Staff360Page({
  params,
}: {
  params: { id: string };
}) {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id) redirect("/login");
  if (!authData.user.schoolId) redirect("/super-admin/dashboard");

  const access = assertRouteAccess(
    authData.user.role,
    `/hr/staff/${params.id}`,
    {
      id: authData.user.id,
      email: authData.user.email,
      schoolId: authData.user.schoolId,
    },
  );
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await serverTrpcQuery<
    | { found: false }
    | {
        found: true;
        profile: any;
        departments: any[];
        designations: any[];
        userRole: string;
        schoolName: string;
      }
  >("hr.getStaff360PageData", { staffId: params.id });

  if (!data?.found || !data.profile) {
    notFound();
  }

  return (
    <Staff360Client
      profile={data.profile}
      departments={data.departments || []}
      designations={data.designations || []}
      userRole={data.userRole}
      schoolName={data.schoolName}
    />
  );
}
