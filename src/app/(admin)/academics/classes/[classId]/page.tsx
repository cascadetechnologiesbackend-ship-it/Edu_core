import { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import ClassHubClient from "./ClassHubClient";

export async function generateMetadata({
  params,
}: {
  params: { classId: string };
}): Promise<Metadata> {
  try {
    const cls = await serverTrpcQuery<{ displayName?: string } | null>(
      "academics.classSetup.getWithDetails",
      { classId: params.classId },
    );
    return {
      title: cls?.displayName ? `${cls.displayName} — Class Hub` : "Class Hub",
    };
  } catch {
    return { title: "Class Hub" };
  }
}

export default async function ClassHubPage({
  params,
}: {
  params: { classId: string };
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id || !auth?.user?.schoolId) {
    redirect("/login");
  }

  const role = auth.user.role;
  const isAdmin = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(role);
  const isHrManager = role === "HR_MANAGER";
  const canAssignTeachers = isAdmin || isHrManager;
  const isTeacher = role === "TEACHER";

  const [data, weekdayBellMeta, saturdayBellMeta] = await Promise.all([
    serverTrpcQuery<any>("academics.classSetup.getClassHubPageData", {
      classId: params.classId,
    }),
    serverTrpcQuery<{ periods: any[]; source: "CLASS_CUSTOM" | "SCHOOL_DEFAULT" }>(
      "timetable.getBellScheduleWithMeta",
      { classId: params.classId, dayPattern: "WEEKDAY" },
    ).catch(() => ({ periods: [], source: "SCHOOL_DEFAULT" as const })),
    serverTrpcQuery<{ periods: any[]; source: "CLASS_CUSTOM" | "SCHOOL_DEFAULT" }>(
      "timetable.getBellScheduleWithMeta",
      { classId: params.classId, dayPattern: "SATURDAY" },
    ).catch(() => ({ periods: [], source: "SCHOOL_DEFAULT" as const })),
  ]);

  if (!data || !data.cls || !data.overview) {
    notFound();
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6">
      <ClassHubClient
        cls={data.cls as any}
        overview={data.overview}
        activeYearName={data.activeYearName}
        bellPeriods={weekdayBellMeta.periods as any}
        saturdayBellPeriods={saturdayBellMeta.periods as any}
        bellScheduleSource={weekdayBellMeta.source}
        isFiveDayBoard={data.isFiveDayBoard}
        allSubjects={data.allSubjects as any}
        allTeachers={data.allTeachers as any}
        rooms={data.roomsList as any}
        teachersError={data.teachersError}
        diagnostics={data.diagnostics}
        initialTimetable={data.timetable}
        initialAssignments={data.classAssignments}
        initialLessonPlans={data.classLessons}
        initialAssessments={data.classAssessments}
        rosterStudents={data.rosterStudents}
        classExams={data.classExams}
        isAdmin={isAdmin}
        canManageClassStructure={isAdmin}
        canAssignTeachers={canAssignTeachers}
        isTeacher={isTeacher}
        userId={auth.user.id}
      />
    </div>
  );
}
