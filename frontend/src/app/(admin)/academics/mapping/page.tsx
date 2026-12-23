import { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import SubjectMappingTab from "../SubjectMappingTab";

export const metadata: Metadata = {
  title: "Subject Mapping Matrix | SchoolMitra ERP",
  description:
    "Curriculum mapping matrix: attach and manage subjects and teachers across classrooms",
};

export default async function SubjectMappingPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/academics", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const isAdmin = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(
    auth.user.role,
  );

  const data = await serverTrpcQuery<{
    teachers: any[];
    classroomsList: any[];
    subjectsList: any[];
    mappingsList: any[];
    teacherMaxPeriodsPerWeek: number;
  }>("academics.getMappingPageData");

  return (
    <div className="space-y-6 max-w-[1280px] mx-auto px-4 md:px-6">
      <div className="border-b border-gray-100 dark:border-border/40 pb-4">
        <nav className="flex items-center gap-1.5 text-xs text-gray-400 dark:text-gray-500 mb-1">
          <Link href="/dashboard" className="hover:text-primary transition">
            Home
          </Link>
          <ChevronRight className="w-3.5 h-3.5" />
          <Link href="/academics" className="hover:text-primary transition">
            Academics
          </Link>
          <ChevronRight className="w-3.5 h-3.5" />
          <span className="text-gray-700 dark:text-gray-300 font-medium">
            Subject Matrix
          </span>
        </nav>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mt-2">
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 dark:text-white tracking-tight">
              Curriculum Subject Mapping
            </h1>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Class × Subject allocation workbench. Configure core and elective
              subject distribution.
            </p>
          </div>
        </div>
      </div>

      <SubjectMappingTab
        mappings={data.mappingsList as any}
        classrooms={data.classroomsList as any}
        subjects={data.subjectsList as any}
        teachers={data.teachers}
        teacherMaxPeriodsPerWeek={data.teacherMaxPeriodsPerWeek}
        isAdmin={isAdmin}
      />
    </div>
  );
}
