export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import { getCachedSession } from "@/lib/serverAuth";

export const metadata: Metadata = {
  title: {
    default: "Teacher Workspace",
    template: "%s | Teacher | SchoolMitra ERP",
  },
  description: "Educator workspace for attendance, marks entry, lesson plans, homework, and payroll.",
};
import { redirect } from "next/navigation";
import BottomNav from "@/components/layout/BottomNav";
import PwaHeader from "@/components/layout/PwaHeader";
import { BookOpen } from "lucide-react";
import { getCachedSchool } from "@/lib/schoolCache";

import { SessionProvider } from "next-auth/react";
import { ExamTelemetryProvider } from "@/components/telemetry/ExamTelemetryProvider";

const TEACHER_NAV_ITEMS = [
  { label: "Today", href: "/teacher/dashboard", icon: "LayoutDashboard" },
  { label: "Classes", href: "/teacher/classes", icon: "BookOpen" },
  { label: "Work", href: "/teacher/work", icon: "Briefcase" },
  { label: "Gradebook", href: "/teacher/grading", icon: "FileSpreadsheet" },
  { label: "More", href: "/teacher/more", icon: "MoreHorizontal" },
];

export default async function TeacherLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getCachedSession();

  if (!session?.user) {
    redirect("/login?error=SessionExpired");
  }

  // Ensure role is teacher or administrator previewing teacher portal
  const allowed = ["TEACHER", "SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"];
  if (!allowed.includes(session.user.role)) {
    const { assertRouteAccess } = await import("@/lib/routeGuards");
    const access = assertRouteAccess(session.user.role, "/teacher", {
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
        {/* Mobile-First PWA Header */}
        <PwaHeader
          role="TEACHER"
          roleLabel="Educator Workspace"
          accentColor="emerald"
          schoolName={schoolName}
          icon={<BookOpen className="w-4 h-4 text-emerald-400" />}
          userSession={session}
        />

        {/* Main Content Area (Optimized for Mobile & Tablet Thumb Zone) */}
        <ExamTelemetryProvider>
          <main className="flex-1 max-w-3xl w-full mx-auto p-4">{children}</main>
        </ExamTelemetryProvider>

        {/* Persistent Bottom Navigation */}
        <BottomNav items={TEACHER_NAV_ITEMS} />
      </div>
    </SessionProvider>
  );
}
