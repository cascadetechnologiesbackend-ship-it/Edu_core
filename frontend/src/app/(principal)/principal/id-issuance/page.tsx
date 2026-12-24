export const dynamic = "force-dynamic";

import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import type { IdIssuanceWorkspaceData } from "@/app/(admin)/students/id-issuance/actions";
import { IdIssuanceConsoleClient } from "@/components/students/IdIssuanceConsoleClient";

export const metadata: Metadata = {
  title: "ID & Roll Approvals | Principal Workspace | SchoolMitra ERP",
  description:
    "Approve and commit alphabetical roll batches, authorize APAAR manual overrides, and audit student identity issuance.",
};

export default async function PrincipalIdIssuancePage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/principal/id-issuance", {
    id: auth.user.id,
    email: auth.user.email,
    ...(auth.user.schoolId ? { schoolId: auth.user.schoolId } : {}),
  });

  if (
    !access.allowed ||
    !["SUPER_ADMIN", "PRINCIPAL"].includes(auth.user.role)
  ) {
    redirect(access.redirectUrl || "/principal/dashboard");
  }

  const workspace = await serverTrpcQuery<IdIssuanceWorkspaceData>(
    "identity.getWorkspace",
  );
  return (
    <IdIssuanceConsoleClient
      initialWorkspace={workspace}
      viewerRole={auth.user.role}
    />
  );
}
