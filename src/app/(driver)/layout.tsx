export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import { getCachedSession } from "@/lib/serverAuth";

export const metadata: Metadata = {
  title: {
    default: "Driver Workspace",
    template: "%s | Driver | SchoolMitra ERP",
  },
  description: "School bus driver workspace for active route stops, student boarding, and live GPS updates.",
};
import { redirect } from "next/navigation";
import BottomNav from "@/components/layout/BottomNav";
import PwaHeader from "@/components/layout/PwaHeader";
import { Bus } from "lucide-react";
import { getCachedSchool } from "@/lib/schoolCache";

import { SessionProvider } from "next-auth/react";

const DRIVER_NAV_ITEMS = [
  { label: "My Route", href: "/driver/dashboard", icon: "Map" },
  { label: "GPS Broadcast", href: "/driver/dashboard?tab=gps", icon: "Navigation" },
  { label: "My Profile", href: "/driver/profile", icon: "User" },
];

export default async function DriverLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getCachedSession();

  if (!session?.user) {
    redirect("/login?error=SessionExpired");
  }

  // Ensure role is driver or administrator previewing driver portal
  const allowed = ["DRIVER", "SUPER_ADMIN", "SCHOOL_ADMIN", "TRANSPORT_MANAGER"];
  if (!allowed.includes(session.user.role)) {
    const { assertRouteAccess } = await import("@/lib/routeGuards");
    const access = assertRouteAccess(session.user.role, "/driver/dashboard", {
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
        {/* Mobile-First PWA Top Bar */}
        <PwaHeader
          role="DRIVER"
          roleLabel="Transit Driver"
          accentColor="amber"
          schoolName={schoolName}
          icon={<Bus className="w-4 h-4 text-amber-400" />}
          userSession={session}
        />

        {/* Main Content Area */}
        <main className="flex-1 max-w-3xl w-full mx-auto p-4">{children}</main>

        {/* Mobile-First Bottom Nav (Thumb Comfort Zone) */}
        <BottomNav items={DRIVER_NAV_ITEMS} />
      </div>
    </SessionProvider>
  );
}
