export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import { getBackendServerAuthResult, serverTrpcQuery } from "@/lib/serverApiClient";
import { BackendUnavailableState } from "@/components/layout/BackendUnavailableState";
import { redirect } from "next/navigation";
import BottomNav from "@/components/layout/BottomNav";
import PwaHeader from "@/components/layout/PwaHeader";
import { GraduationCap, ShieldAlert } from "lucide-react";
import { AuthSessionProvider } from "@/components/providers/AuthSessionProvider";

export const metadata: Metadata = {
  title: {
    default: "Student Learning Companion",
    template: "%s | Student | SchoolMitra ERP",
  },
  description: "My timetable, homework assignments, report cards, fees & syllabus.",
};

const STUDENT_NAV_ITEMS = [
  { label: "Home", href: "/student/dashboard", icon: "LayoutDashboard" },
  { label: "Homework", href: "/student/homework", icon: "BookOpen" },
  { label: "Timetable", href: "/student/timetable", icon: "Calendar" },
  { label: "More", href: "/student/more", icon: "MoreHorizontal" },
];

export default async function StudentLayout({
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

  // Ensure role is student, admin previewing, or parent on the 5 read-only linked-ward routes
  const allowed = ["STUDENT", "PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"];
  if (!allowed.includes(session.user.role)) {
    const { assertRouteAccess } = await import("@/lib/routeGuards");
    const access = assertRouteAccess(session.user.role, "/student", {
      id: session.user.id,
      email: session.user.email ?? undefined,
      schoolId: session.user.schoolId ?? undefined,
    });
    redirect(access.redirectUrl || "/dashboard");
  }

  const schoolName = authState?.school?.name || "SchoolMitra ERP";

  // Check if student user account is disabled (BR9)
  let isAccountDisabled = false;
  if (session.user.role === "STUDENT" && session.user.schoolId) {
    try {
      const scope = await serverTrpcQuery<{ isAccountDisabled: boolean }>("student.getLayoutScope");
      isAccountDisabled = scope.isAccountDisabled;
    } catch {
      // Scope resolution errors handled individually on pages
    }
  }

  return (
    <AuthSessionProvider session={session}>
      <div className="min-h-screen overflow-x-hidden bg-slate-950 text-slate-100 flex flex-col font-sans pb-20 md:pb-6">
        {/* Mobile-First Student PWA Top Bar */}
        <PwaHeader
          role={session.user.role === "PARENT" ? "PARENT" : "STUDENT"}
          roleLabel={session.user.role === "PARENT" ? "Parent Companion" : "Student Companion"}
          accentColor={session.user.role === "PARENT" ? "emerald" : "indigo"}
          schoolName={schoolName}
          icon={<GraduationCap className={session.user.role === "PARENT" ? "w-4 h-4 text-emerald-400" : "w-4 h-4 text-indigo-400"} />}
          userSession={session}
        />

        {/* Disabled Account Notice Banner (BR9) */}
        {isAccountDisabled && (
          <div className="max-w-3xl w-full mx-auto p-4">
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-amber-200">Account Access Suspended</h2>
                <p className="text-xs text-amber-300/80 mt-0.5">
                  Your student portal login has been temporarily disabled by the school office. Your academic and attendance records remain preserved. Please contact your class teacher or administration.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Main Content Area (Max-w-3xl for optimal mobile/tablet reading) */}
        <main className="flex-1 max-w-3xl w-full mx-auto p-4">{children}</main>

        {/* Bottom Thumb-Zone Navigation */}
        <BottomNav items={STUDENT_NAV_ITEMS} />
      </div>
    </AuthSessionProvider>
  );
}
