export const dynamic = "force-dynamic";

import React from "react";
import type { Metadata } from "next";
import { AdminShell } from "@/components/layout/AdminShell";
import { getBackendServerAuthResult } from "@/lib/serverApiClient";
import { BackendUnavailableState } from "@/components/layout/BackendUnavailableState";
import { redirect } from "next/navigation";
import { AuthSessionProvider } from "@/components/providers/AuthSessionProvider";

export const metadata: Metadata = {
  title: {
    default: "Principal Workspace",
    template: "%s | Principal | SchoolMitra ERP",
  },
  description: "Principal executive workspace for academic approvals, staff oversight, and institutional governance.",
};

export default async function PrincipalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const authResult = await getBackendServerAuthResult();
  if (authResult.status === "unavailable") {
    return <BackendUnavailableState reason={authResult.reason} />;
  }
  if (authResult.status !== "authenticated") {
    redirect("/login?error=SessionExpired");
  }
  const authState = authResult.auth;
  const session = { user: authState.user };

  if (session.user.isActive === false) {
    redirect("/login?error=AccountDeactivated");
  }

  const allowed = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"];
  if (!allowed.includes(session.user.role)) {
    const { assertRouteAccess } = await import("@/lib/routeGuards");
    const access = assertRouteAccess(session.user.role, "/principal/dashboard", {
      id: session.user.id,
      email: session.user.email ?? undefined,
      schoolId: session.user.schoolId ?? undefined,
    });
    redirect(access.redirectUrl || "/dashboard");
  }

  const schoolName = authState?.school?.name || "SchoolMitra ERP";

  return (
    <AuthSessionProvider session={session}>
      <AdminShell
        currentUser={{
          id: session.user.id,
          name: session.user.name ?? null,
          email: session.user.email,
          role: session.user.role,
        }}
        effectiveRole="PRINCIPAL"
        impersonationData={{
          schoolName,
          role: "Principal",
        }}
      >
        {children}
      </AdminShell>
    </AuthSessionProvider>
  );
}

