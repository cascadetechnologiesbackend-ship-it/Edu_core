import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import AttendanceManager from "./AttendanceManager";
import {
  StaffAttendanceManager,
  type StaffAttendanceRow,
} from "./StaffAttendanceManager";
import { PunchOverrideReviewPanel } from "@/components/attendance/PunchOverrideReviewPanel";
import { AttendanceAndGeofenceSettingsCard } from "@/components/attendance/AttendanceAndGeofenceSettingsCard";
import { withDataPhaseTiming } from "@/lib/serverTiming";

export const metadata: Metadata = {
  title: "Attendance Monitor",
  description: "Mark and view student and staff attendance.",
};

interface AttendanceMonitorPageData {
  todayStr: string;
  isAdminOrPrincipal: boolean;
  markedSectionsCount: number;
  pendingSectionsCount: number;
  staffRows: StaffAttendanceRow[];
  initialSections: any[];
  initialStudents: any[];
}

export default async function AttendancePage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/attendance", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const resolvedParams = searchParams ? await searchParams : {};
  const activeTab =
    resolvedParams.tab === "staff"
      ? "staff"
      : resolvedParams.tab === "settings"
        ? "settings"
        : "students";

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    "0",
  )}-${String(now.getDate()).padStart(2, "0")}`;

  const data = await withDataPhaseTiming("/attendance", async () =>
    serverTrpcQuery<AttendanceMonitorPageData>("attendance.getMonitorPageData", {
      tab: activeTab,
      dateStr: todayStr,
    }),
  );

  const {
    isAdminOrPrincipal,
    markedSectionsCount,
    pendingSectionsCount,
    staffRows,
    initialSections,
    initialStudents,
  } = data;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
            {activeTab === "staff" ? "Staff Attendance" : "Student Attendance"}
          </h1>
          <p className="text-gray-500 mt-1">
            {activeTab === "staff"
              ? "View and mark daily attendance for teaching and non-teaching staff."
              : "Select section and date to mark or update student attendance."}
          </p>
        </div>

        {isAdminOrPrincipal && (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-1">
            <Link
              href="/attendance"
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === "students"
                  ? "bg-semantic-interactive text-white"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Student Attendance
            </Link>
            <Link
              href="/attendance?tab=staff"
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === "staff"
                  ? "bg-semantic-interactive text-white"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Staff Attendance
            </Link>
            <Link
              href="/attendance?tab=settings"
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === "settings"
                  ? "bg-semantic-interactive text-white"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Modes &amp; Geofence
            </Link>
          </div>
        )}
      </div>

      {isAdminOrPrincipal && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-border/60 bg-card p-3.5">
            <p className="text-xs text-muted-foreground">Sections Marked Today</p>
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
              {markedSectionsCount}
            </p>
          </div>
          <div className="rounded-xl border border-border/60 bg-card p-3.5">
            <p className="text-xs text-muted-foreground">Sections Pending Today</p>
            <p
              className={`text-2xl font-bold mt-0.5 ${
                pendingSectionsCount > 0
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-emerald-600 dark:text-emerald-400"
              }`}
            >
              {pendingSectionsCount}
            </p>
          </div>
        </div>
      )}

      {activeTab === "settings" && isAdminOrPrincipal ? (
        <AttendanceAndGeofenceSettingsCard />
      ) : activeTab === "staff" && isAdminOrPrincipal ? (
        <div className="space-y-4">
          <PunchOverrideReviewPanel />
          <StaffAttendanceManager dateStr={todayStr} initialRows={staffRows} />
        </div>
      ) : (
        <AttendanceManager
          initialSections={initialSections}
          initialStudents={initialStudents}
          initialSelectedSection={initialSections[0]?.id || ""}
          initialSelectedDate={todayStr}
        />
      )}
    </div>
  );
}
