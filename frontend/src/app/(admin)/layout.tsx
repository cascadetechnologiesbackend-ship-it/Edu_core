export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import { AdminShell } from "@/components/layout/AdminShell";
import { getCachedSession, validateImpersonationTokenForUser } from "@/lib/serverAuth";
import { getCachedSchool } from "@/lib/schoolCache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { ImpersonationBanner } from "@/components/platform/ImpersonationBanner";
import { SessionProvider } from "next-auth/react";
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
  // React cache() memoized session guarantees single fetch across RSC layout and child pages
  const session = await getCachedSession();

  if (!session?.user) {
    redirect("/login?error=SessionExpired");
  }

  if (session.user.isActive === false) {
    redirect("/login?error=AccountDeactivated");
  }

  // Check impersonation state (strictly verified signature, expiry, superAdminId match, and active school)
  const cookieStore = cookies();
  const impCookie = cookieStore.get("sm_impersonation");
  const impCheck = impCookie?.value
    ? await validateImpersonationTokenForUser(impCookie.value, {
        id: session.user.id,
        role: session.user.role,
      })
    : { status: "none" as const };

  if (impCheck.status === "invalid") {
    if (session.user.role === "SUPER_ADMIN") {
      redirect("/super-admin/dashboard");
    }
    redirect("/login?error=SessionExpired");
  }

  const verifiedImpersonation = impCheck.status === "active" ? impCheck.state : null;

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
  if (session.user.role === "SUPER_ADMIN" && !impersonationData?.schoolId) {
    redirect("/super-admin/dashboard");
  }

  // Effective role for sidebar and navigation
  const effectiveRole = impersonationData ? "SCHOOL_ADMIN" : session.user.role;

  let schoolName = impersonationData?.schoolName;
  if (!schoolName && session.user.schoolId) {
    try {
      const sch = await getCachedSchool(session.user.schoolId);
      schoolName = sch?.name;
    } catch {}
  }

  const currentUser = {
    id: session.user.id,
    name: session.user.name ?? null,
    email: session.user.email ?? null,
    role: effectiveRole,
    image: session.user.image ?? null,
  };

  const authBasePath = process.env.NEXT_PUBLIC_BASE_PATH
    ? `${process.env.NEXT_PUBLIC_BASE_PATH}/api/auth`
    : "/api/auth";

  return (
    <SessionProvider session={session} basePath={authBasePath}>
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

        <DeferredAdminPalettes userRole={effectiveRole} includeGlobalPalette={true} />
        <FpsOverlay />
      </div>
    </SessionProvider>
  );
}
