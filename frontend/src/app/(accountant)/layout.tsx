export const dynamic = "force-dynamic";

import React from "react";
import type { Metadata } from "next";
import { AdminShell } from "@/components/layout/AdminShell";
import { getBackendServerAuthResult } from "@/lib/serverApiClient";
import { BackendUnavailableState } from "@/components/layout/BackendUnavailableState";
import { redirect } from "next/navigation";
import { AuthSessionProvider } from "@/components/providers/AuthSessionProvider";
import type { UserRole } from "@/lib/roleConfig";
import { DeferredAdminPalettes } from "@/components/ui/DeferredAdminPalettes";

export const metadata: Metadata = {
  title: {
    default: "Accountant Desk",
    template: "%s | Accountant | SchoolMitra ERP",
  },
  description: "School accounting desk for fee collection, ledgers, vouchers, and financial reports.",
};

export default async function AccountantLayout({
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

  const allowed = ["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT", "PRINCIPAL"];
  if (!allowed.includes(session.user.role)) {
    const { assertRouteAccess } = await import("@/lib/routeGuards");
    const access = assertRouteAccess(session.user.role, "/accountant/dashboard", {
      id: session.user.id,
      email: session.user.email ?? undefined,
      schoolId: session.user.schoolId ?? undefined,
    });
    redirect(access.redirectUrl || "/dashboard");
  }

  const schoolName = authState?.school?.name || "SchoolMitra ERP";

  const effectiveRole: UserRole =
    session.user.role === "ACCOUNTANT"
      ? "ACCOUNTANT"
      : (session.user.role as UserRole);

  return (
    <AuthSessionProvider session={session}>
      <AdminShell
        currentUser={{
          id: session.user.id,
          name: session.user.name ?? null,
          email: session.user.email,
          role: session.user.role,
        }}
        effectiveRole={effectiveRole}
        impersonationData={{
          schoolName,
          role: session.user.role === "ACCOUNTANT" ? "Accountant" : session.user.role,
        }}
      >
        {children}
      </AdminShell>
      <DeferredAdminPalettes userRole={effectiveRole} includeGlobalPalette={false} />
    </AuthSessionProvider>
  );
}
