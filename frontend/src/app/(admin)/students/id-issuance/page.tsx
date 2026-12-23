export const dynamic = "force-dynamic";

import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import type { IdIssuanceWorkspaceData } from "./actions";
import { IdIssuanceConsoleClient } from "@/components/students/IdIssuanceConsoleClient";

export const metadata: Metadata = {
  title: "Issue Student Identities | SchoolMitra ERP",
  description:
    "Preview and commit alphabetical roll numbers, permanent Student IDs, UDISE+ PENs, and APAAR records.",
};

export default async function StudentIdIssuancePage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/students/id-issuance", {
    id: auth.user.id,
    email: auth.user.email,
    ...(auth.user.schoolId ? { schoolId: auth.user.schoolId } : {}),
  });

  if (
    !access.allowed ||
    !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(auth.user.role)
  ) {
    redirect(access.redirectUrl || "/students");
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
