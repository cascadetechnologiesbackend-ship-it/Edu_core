import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MapPin, UserCheck, Users } from "lucide-react";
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
    <div className="space-y-5 max-w-7xl mx-auto">
      {/* Unified Header */}
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
          {activeTab === "settings"
            ? "Attendance Modes & Geofence"
            : activeTab === "staff"
              ? "Staff Attendance"
              : "Student Attendance"}
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground">
          {activeTab === "settings"
            ? "Configure wing-wise attendance modes, campus GPS coordinates, and punch-in radius."
            : activeTab === "staff"
              ? "Review GPS punch-in overrides and mark daily attendance for teaching and non-teaching staff."
              : "Select section and date to mark or update student attendance."}
        </p>
      </div>

      {/* Prominent Full-Width Apple HIG Segmented Tab Bar */}
      {isAdminOrPrincipal && (
        <nav
          aria-label="Attendance sections"
          className="flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-border/60 bg-card/90 backdrop-blur-sm p-1.5 shadow-xs"
        >
          <Link
            href="/attendance"
            data-tour-id="cta-tab-student-attendance"
            className={`inline-flex items-center justify-center gap-2 flex-1 sm:flex-initial px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition min-h-[40px] ${
              activeTab === "students"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
            }`}
          >
            <Users className="w-4 h-4 shrink-0" />
            <span>Student Attendance</span>
          </Link>
          <Link
            href="/attendance?tab=staff"
            data-tour-id="cta-tab-staff-attendance"
            className={`inline-flex items-center justify-center gap-2 flex-1 sm:flex-initial px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition min-h-[40px] ${
              activeTab === "staff"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
            }`}
          >
            <UserCheck className="w-4 h-4 shrink-0" />
            <span>Staff Attendance</span>
          </Link>
          <Link
            href="/attendance?tab=settings"
            data-tour-id="cta-tab-modes-geofence"
            className={`inline-flex items-center justify-center gap-2 flex-1 sm:flex-initial px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition min-h-[40px] ${
              activeTab === "settings"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
            }`}
          >
            <MapPin className="w-4 h-4 shrink-0" />
            <span>Modes &amp; Geofence</span>
          </Link>
        </nav>
      )}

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
