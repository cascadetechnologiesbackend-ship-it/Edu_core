import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import BellScheduleClient from "./BellScheduleClient";

export const metadata: Metadata = {
  title: "Bell Schedule Studio",
  description:
    "Configure class-wise weekday and Saturday half-day bell schedules.",
};

export default async function BellSchedulePage({
  searchParams,
}: {
  searchParams?:
    | Promise<{ classId?: string; dayPattern?: string }>
    | { classId?: string; dayPattern?: string };
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id || !auth?.user?.schoolId) {
    redirect("/login");
  }

  const resolvedParams = searchParams
    ? await Promise.resolve(searchParams)
    : {};
  const isAdmin = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(
    auth.user.role,
  );

  const data = await serverTrpcQuery<{
    initialPeriods: any[];
    initialSource: "CLASS_CUSTOM" | "SCHOOL_DEFAULT";
    initialClassId: string | null;
    initialDayPattern: "WEEKDAY" | "SATURDAY";
    classes: any[];
    schoolBoard: string;
  }>("timetable.getBellSchedulePageData", {
    ...(resolvedParams.classId ? { classId: resolvedParams.classId } : {}),
    ...(resolvedParams.dayPattern
      ? { dayPattern: resolvedParams.dayPattern }
      : {}),
  });

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <BellScheduleClient
        initialPeriods={data.initialPeriods as any}
        initialSource={data.initialSource}
        initialClassId={data.initialClassId}
        initialDayPattern={data.initialDayPattern}
        classes={data.classes}
        schoolBoard={data.schoolBoard}
        isAdmin={isAdmin}
      />
    </div>
  );
}
