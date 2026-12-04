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
import Link from "next/link";
import BottomNav from "@/components/layout/BottomNav";
import PwaHeader from "@/components/layout/PwaHeader";
import { BookOpen, FileText, ArrowRight } from "lucide-react";
import { getCachedSchool } from "@/lib/schoolCache";

import { SessionProvider } from "next-auth/react";
import { ExamTelemetryProvider } from "@/components/telemetry/ExamTelemetryProvider";
import { getMyOnboardingDocumentsStatus } from "@/app/actions/profile";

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

  const onboardingDocStatus =
    session.user.role === "TEACHER"
      ? await getMyOnboardingDocumentsStatus().catch(() => null)
      : null;
  const requiresOnboardingDocs = Boolean(
    onboardingDocStatus?.hasStaffRecord && !onboardingDocStatus.isOnboardingComplete
  );

  const uploadedMandatoryCount = onboardingDocStatus
    ? 4 - onboardingDocStatus.missingMandatoryTypes.length
    : 0;

  return (
    <SessionProvider session={session} basePath={authBasePath}>
      <div className="min-h-screen overflow-x-hidden bg-background text-foreground flex flex-col font-sans pb-20 md:pb-6">
        {/* Mobile-First PWA Header */}
        <PwaHeader
          role="TEACHER"
          roleLabel="Educator Workspace"
          accentColor="emerald"
          schoolName={schoolName}
          icon={<BookOpen className="w-4 h-4 text-foreground" />}
          userSession={session}
        />

        {/* Main Content Area (Optimized for Mobile & Tablet Thumb Zone) */}
        <ExamTelemetryProvider>
          <main className="flex-1 max-w-3xl w-full mx-auto p-4 space-y-4">
            {requiresOnboardingDocs && (
              <Link
                href="/teacher/profile#onboarding-documents"
                className="flex items-center justify-between gap-3 rounded-md bg-card border border-border px-4 py-3 hover:bg-accent/40 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-sm bg-muted border border-border flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4 text-foreground" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-foreground truncate">
                      Onboarding Documents ({uploadedMandatoryCount} of 4 uploaded)
                    </p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      Upload your KYC &amp; qualification records anytime from your profile
                    </p>
                  </div>
                </div>
                <span className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-semantic-interactive">
                  Upload
                  <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </Link>
            )}
            {children}
          </main>
        </ExamTelemetryProvider>

        {/* Persistent Bottom Navigation */}
        <BottomNav items={TEACHER_NAV_ITEMS} />
      </div>
    </SessionProvider>
  );
}
