import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { RolesManagementClient } from "./RolesManagementClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Role & Access Management | SchoolMitra ERP",
  description:
    "Manage tenant roles, user memberships, and security credentials.",
};

export default async function RolesManagementPage() {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(authData.user.role, "/settings/roles", {
    id: authData.user.id,
    email: authData.user.email,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  let result: any;
  try {
    result = await serverTrpcQuery("settings.roles.getAccess");
  } catch (err: any) {
    result = {
      success: false,
      message: err?.message || "Failed to load roles.",
    };
  }

  if (!result?.success) {
    if (
      result?.message?.includes("UNAUTHORIZED") ||
      result?.message?.includes("FORBIDDEN")
    ) {
      redirect("/dashboard");
    }

    return (
      <div className="p-6 max-w-7xl mx-auto">
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
          Failed to load roles: {result?.message}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <RolesManagementClient
        schoolName={result.schoolName || "School"}
        initialRoles={result.roles || []}
        initialUsers={result.users || []}
        initialStewardSeats={result.stewardSeats || []}
        initialStaffCandidates={result.staffCandidates || []}
        currentUserRole={result.currentUserRole || "SCHOOL_ADMIN"}
        isSuperAdmin={result.isSuperAdmin || false}
      />
    </div>
  );
}
