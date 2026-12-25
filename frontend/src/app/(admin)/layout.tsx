export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import { AdminShell } from "@/components/layout/AdminShell";
import { getBackendServerAuthResult } from "@/lib/serverApiClient";
import { BackendUnavailableState } from "@/components/layout/BackendUnavailableState";
import { redirect } from "next/navigation";
import { ImpersonationBanner } from "@/components/platform/ImpersonationBanner";
import { AuthSessionProvider } from "@/components/providers/AuthSessionProvider";
import type { UserRole } from "@/lib/roleConfig";
import { FpsOverlay } from "@/components/dev/FpsOverlay";
import { DeferredAdminPalettes } from "@/components/ui/DeferredAdminPalettes";

export const metadata: Metadata = {
  title: {
    default: "Admin Portal",
    template: "%s | Admin | SchoolMitra ERP",
  },
  description: "SchoolMitra ERP administrative workspace for academics, finance, HR, admissions, and compliance.",
};

export default async function AdminLayout({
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

  const verifiedImpersonation = authState.impersonation ?? null;

  const impersonationData = verifiedImpersonation
    ? {
        schoolId: verifiedImpersonation.schoolId,
        schoolName: verifiedImpersonation.schoolName,
        role: "School Administrator",
        expiresInMinutes: Math.max(
          1,
          Math.round((verifiedImpersonation.exp - Date.now()) / (60 * 1000)),
        ),
      }
    : null;

  // Enforce layout-level security: parents/students belong in the /portal route group
  if (session.user.role === "PARENT" || session.user.role === "STUDENT") {
    const { assertRouteAccess } = await import("@/lib/routeGuards");
    const access = assertRouteAccess(session.user.role, "/admin", {
      id: session.user.id,
      email: session.user.email ?? undefined,
      schoolId: session.user.schoolId ?? undefined,
    });
    redirect(access.redirectUrl || "/portal");
  }

  // Drivers belong in the driver hub
  if (session.user.role === "DRIVER") {
    const { assertRouteAccess } = await import("@/lib/routeGuards");
    const access = assertRouteAccess(session.user.role, "/admin", {
      id: session.user.id,
      email: session.user.email ?? undefined,
      schoolId: session.user.schoolId ?? undefined,
    });
    redirect(access.redirectUrl || "/driver/dashboard");
  }

  // Teachers belong in the educator PWA workspace
  if (session.user.role === "TEACHER") {
    const { assertRouteAccess } = await import("@/lib/routeGuards");
    const access = assertRouteAccess(session.user.role, "/admin", {
      id: session.user.id,
      email: session.user.email ?? undefined,
      schoolId: session.user.schoolId ?? undefined,
    });
    redirect(access.redirectUrl || "/teacher/dashboard");
  }

  // Super admins belong in the platform management group, UNLESS currently impersonating a school!
  const effectiveRole = impersonationData ? "SCHOOL_ADMIN" : session.user.role;
  if (effectiveRole === "SUPER_ADMIN" && !impersonationData?.schoolId) {
    redirect("/super-admin/dashboard");
  }

  const schoolName = impersonationData?.schoolName || authState.school?.name;

  const currentUser = {
    id: session.user.id,
    name: session.user.name ?? null,
    email: session.user.email ?? null,
    role: effectiveRole,
    image: session.user.image ?? null,
  };

  return (
    <AuthSessionProvider session={session}>
      <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-background">
        {/* Impersonation Banner at top of School Admin Portal */}
        {impersonationData && (
          <ImpersonationBanner
            schoolId={impersonationData.schoolId}
            userId={session.user.id}
            schoolName={impersonationData.schoolName ?? "School Instance"}
            impersonatingRole={impersonationData.role ?? "School Administrator"}
            expiresInMinutes={impersonationData.expiresInMinutes ?? 60}
          />
        )}

        <AdminShell
          currentUser={currentUser}
          effectiveRole={effectiveRole}
          impersonationData={impersonationData}
          schoolName={schoolName}
        >
          {children}
        </AdminShell>

        <DeferredAdminPalettes userRole={effectiveRole as UserRole} includeGlobalPalette={true} />
        <FpsOverlay />
      </div>
    </AuthSessionProvider>
  );
}
