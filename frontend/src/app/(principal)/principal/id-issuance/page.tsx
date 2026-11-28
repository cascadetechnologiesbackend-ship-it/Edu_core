export const dynamic = "force-dynamic";

import { Metadata } from "next";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { schools } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requireAuth } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { loadIdIssuanceWorkspace } from "@/app/(admin)/students/id-issuance/workspaceLoader";
import { IdIssuanceConsoleClient } from "@/components/students/IdIssuanceConsoleClient";

export const metadata: Metadata = {
  title: "ID & Roll Approvals | Principal Workspace | SchoolMitra ERP",
  description:
    "Approve and commit alphabetical roll batches, authorize APAAR manual overrides, and audit student identity issuance.",
};

export default async function PrincipalIdIssuancePage() {
  const ctx = await requireAuth();
  const access = assertRouteAccess(ctx.role, "/principal/id-issuance", {
    id: ctx.userId,
    email: ctx.email,
    ...(ctx.schoolId ? { schoolId: ctx.schoolId } : {}),
  });

  if (
    !access.allowed ||
    !["SUPER_ADMIN", "PRINCIPAL"].includes(ctx.role)
  ) {
    redirect(access.redirectUrl || "/principal/dashboard");
  }

  let schoolId = ctx.schoolId || "";
  if (!schoolId && ctx.role === "SUPER_ADMIN") {
    const activeSchool = await db.query.schools.findFirst({
      where: eq(schools.isActive, true),
      columns: { id: true },
    });
    schoolId = activeSchool?.id || "";
  }

  if (!schoolId) {
    redirect("/login");
  }

  const workspace = await loadIdIssuanceWorkspace(schoolId);
  return (
    <IdIssuanceConsoleClient
      initialWorkspace={workspace}
      viewerRole={ctx.role}
    />
  );
}
