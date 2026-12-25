export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import { getBackendServerAuthResult } from "@/lib/serverApiClient";
import { BackendUnavailableState } from "@/components/layout/BackendUnavailableState";
import { redirect } from "next/navigation";
import BottomNav from "@/components/layout/BottomNav";
import PwaHeader from "@/components/layout/PwaHeader";
import { Users } from "lucide-react";
import { AuthSessionProvider } from "@/components/providers/AuthSessionProvider";
import DpdpOptInModal from "@/components/parent/DpdpOptInModal";

export const metadata: Metadata = {
  title: {
    default: "Parent Portal",
    template: "%s | Parent | SchoolMitra ERP",
  },
  description: "Parent companion portal for attendance, fees, report cards, homework, and school transport tracking.",
};

const PARENT_NAV_ITEMS = [
  { label: "Home", href: "/parent/dashboard", icon: "LayoutDashboard" },
  { label: "Child", href: "/parent/profile", icon: "User" },
  { label: "Messages", href: "/parent/messages", icon: "MessageSquare" },
  { label: "More", href: "/parent/more", icon: "MoreHorizontal" },
];

export default async function ParentLayout({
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

  // Ensure role is parent or school administrator previewing parent portal
  const allowed = ["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"];
  if (!allowed.includes(session.user.role)) {
    const { assertRouteAccess } = await import("@/lib/routeGuards");
    const access = assertRouteAccess(session.user.role, "/portal", {
      id: session.user.id,
      email: session.user.email ?? undefined,
      schoolId: session.user.schoolId ?? undefined,
    });
    redirect(access.redirectUrl || "/dashboard");
  }

  const schoolName = authState?.school?.name || "SchoolMitra ERP";

  return (
    <AuthSessionProvider session={session}>
      <div className="min-h-screen overflow-x-hidden bg-slate-950 text-slate-100 flex flex-col font-sans pb-20 md:pb-6">
        {/* Mobile-First Parent PWA Top Bar */}
        <PwaHeader
          role="PARENT"
          roleLabel="Parent Companion"
          accentColor="indigo"
          schoolName={schoolName}
          icon={<Users className="w-4 h-4 text-indigo-400" />}
          userSession={session}
        />

        {/* DPDP Compliance Opt-In Modal (triggers automatically if parent hasn't completed consent) */}
        <DpdpOptInModal />

        {/* Main Content Area (Max-w-3xl for optimal mobile/tablet reading) */}
        <main className="flex-1 max-w-3xl w-full mx-auto p-4 pb-28 md:pb-8">{children}</main>

        {/* Bottom Thumb-Zone Navigation */}
        <BottomNav items={PARENT_NAV_ITEMS} />
      </div>
    </AuthSessionProvider>
  );
}
