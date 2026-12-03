export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import { getCachedSession } from "@/lib/serverAuth";
import { redirect } from "next/navigation";
import BottomNav from "@/components/layout/BottomNav";
import PwaHeader from "@/components/layout/PwaHeader";
import { Users } from "lucide-react";
import { getCachedSchool } from "@/lib/schoolCache";

import { SessionProvider } from "next-auth/react";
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
  const session = await getCachedSession();

  if (!session?.user) {
    redirect("/login?error=SessionExpired");
  }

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

  // Fetch school name if available
  let schoolName = "SchoolMitra ERP";
  if (session.user.schoolId) {
    const school = await getCachedSchool(session.user.schoolId);
    if (school?.name) {
      schoolName = school.name;
    }
  }

  const authBasePath = process.env.NEXT_PUBLIC_BASE_PATH
    ? `${process.env.NEXT_PUBLIC_BASE_PATH}/api/auth`
    : "/api/auth";

  return (
    <SessionProvider session={session} basePath={authBasePath}>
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
    </SessionProvider>
  );
}
