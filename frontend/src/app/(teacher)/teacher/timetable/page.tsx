import { redirect } from "next/navigation";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getTeacherWeeklyTimetable } from "@schoolmitra/backend/lib/timetableGenerator";
import TeacherTimetableClient from "./TeacherTimetableClient";

export const dynamic = "force-dynamic";

export default async function TeacherTimetablePage() {
  const ctx = await requireAuth([
    "TEACHER",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "SUPER_ADMIN",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/teacher/timetable", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);
  const data = await getTeacherWeeklyTimetable(school.id, ctx.userId);

  return (
    <TeacherTimetableClient
      targetDate={data.targetDate}
      periods={data.periods}
      substitutions={data.substitutions}
      currentUserId={ctx.userId}
    />
  );
}
