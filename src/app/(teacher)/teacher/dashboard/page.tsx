export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import { TeacherFeedContainer } from "@/components/teacher/TeacherFeedContainer";

export const metadata = {
  title: "Educator Feed | SchoolMitra ERP",
  description:
    "High-intent event-driven operating feed for daily roll calls, grading, and timetable.",
};

export default async function TeacherDashboardPage({
  searchParams,
}: {
  searchParams?: { locale?: string; previewTeacherId?: string };
}) {
  const locale = searchParams?.locale || "en";
  const now = new Date();

  let data: any;
  try {
    data = await serverTrpcQuery("teacher.getDashboardData", {
      locale,
      ...(searchParams?.previewTeacherId
        ? { previewTeacherId: searchParams.previewTeacherId }
        : {}),
    });
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.includes("UNAUTHORIZED") || msg.includes("401")) {
      redirect("/login");
    }
    throw err;
  }

  return (
    <TeacherFeedContainer
      initialCards={data.initialCards}
      teacherName={data.teacherProfile.teacherName}
      schoolName={data.teacherProfile.schoolName}
      sectionsTaught={data.teacherProfile.sectionsTaught}
      subjectsTaught={data.teacherProfile.subjectsTaught}
      isClassTeacher={data.teacherProfile.isClassTeacher}
      classTeacherSectionName={data.teacherProfile.classTeacherSectionName}
      locale={locale}
      now={now}
      daySummary={data.daySummary}
      dayCompleteSummary={data.dayCompleteSummary}
      isWorkingDay={data.isWorkingDay}
      isRestDay={data.isRestDay}
      calendarEventTitle={data.calendarEventTitle}
      isSetupMissing={data.isSetupMissing}
      missingAllocationsSummary={data.missingAllocationsSummary}
      isDayComplete={data.isDayComplete}
      previewContext={data.previewContext}
      isDemo={Boolean(data.isDemo)}
      tenantScope={data.tenantScope}
    />
  );
}
