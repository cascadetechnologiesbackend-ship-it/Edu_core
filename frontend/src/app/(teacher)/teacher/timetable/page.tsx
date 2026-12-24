import { redirect } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import TeacherTimetableClient from "./TeacherTimetableClient";

export const dynamic = "force-dynamic";

export default async function TeacherTimetablePage() {
  let data: any;
  try {
    data = await serverTrpcQuery("teacher.getWeeklyTimetable");
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.includes("UNAUTHORIZED") || msg.includes("401")) {
      redirect("/login");
    }
    if (msg.includes("FORBIDDEN") || msg.includes("403")) {
      redirect("/login");
    }
    throw err;
  }

  return (
    <TeacherTimetableClient
      targetDate={data.targetDate}
      periods={data.periods}
      substitutions={data.substitutions}
      currentUserId={data.currentUserId}
    />
  );
}
