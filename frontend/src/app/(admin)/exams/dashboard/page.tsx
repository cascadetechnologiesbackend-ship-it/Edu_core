import { BoardTermPlanCard } from "./BoardTermPlanCard";
import { ExamAttendanceTrendCard, type ExamAttendanceMetricItem } from "./ExamAttendanceTrendCard";
import Link from "next/link";
import {
  Calendar,
  Lock,
  FileCheck2,
  GraduationCap,
  PlusCircle,
  Clock,
  Sparkles,
  BookOpen,
  ArrowRight,
  ShieldCheck,
  Award,
  SlidersHorizontal,
  Activity,
} from "lucide-react";
import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";

export const metadata: Metadata = {
  title: "Exams Dashboard | SchoolMitra ERP",
  description: "Six-stage examination lifecycle operations command center",
};

export const dynamic = "force-dynamic";

export default async function ExamsDashboardPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const data = await withDataPhaseTiming("/exams/dashboard", async () => {
    return await serverTrpcQuery<{
      activeYear: { id: string; label: string } | null;
      board: string;
      hasBoardDefaults: boolean;
      examsList: any[];
      totalSchedules: number;
      lockedMarksCount: number;
      releasedResultsCount: number;
      attendanceTrendMetrics: ExamAttendanceMetricItem[];
      totalAbsents: number;
      totalLeaves: number;
      totalPresent: number;
    }>("exams.getDashboardData");
  });

  const {
    activeYear,
    board,
    hasBoardDefaults,
    examsList,
    totalSchedules,
    lockedMarksCount,
    releasedResultsCount,
    attendanceTrendMetrics,
    totalAbsents,
    totalLeaves,
    totalPresent,
  } = data;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-8">
      {/* Header and Title */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/40 pb-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#5856D6] dark:text-[#BF5AF2] mb-1">
            <GraduationCap className="w-4 h-4" />
            <span>Academic Assessment Engine</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
            Examinations Operations
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Active Year:{" "}
            <span className="font-semibold text-foreground">
              {activeYear?.label ?? "No active academic year configured"}
            </span>{" "}
            • Six-stage assessment lifecycle management
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/exams/usage"
            data-ux-id="btn_view_usage"
            data-ux-label="Usage & Heat Map"
            className="inline-flex items-center gap-2 bg-card border border-border/40 text-foreground hover:bg-muted/40 px-3.5 py-2.5 rounded-xl font-medium text-xs min-h-[44px] transition-all shadow-xs"
          >
            <Activity className="w-4 h-4 text-emerald-500" />
            <span>Usage & Heat Map</span>
          </Link>
          <Link
            href="/exams/manage"
            data-ux-id="btn_quick_create_exam"
            data-ux-label="New Exam Setup"
            className="inline-flex items-center gap-2 bg-[#5856D6] dark:bg-[#BF5AF2] text-white dark:text-black hover:opacity-90 px-4 py-2.5 rounded-xl font-bold text-xs min-h-[44px] transition-all shadow-xs cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            <span>New Exam Setup</span>
          </Link>
          <Link
            href="/exams/schedule"
            data-ux-id="btn_view_schedule"
            data-ux-label="Datesheets"
            className="inline-flex items-center gap-2 bg-card border border-border/40 text-foreground hover:bg-muted/40 px-4 py-2.5 rounded-xl font-medium text-xs min-h-[44px] transition-all shadow-xs"
          >
            <Calendar className="w-4 h-4 text-muted-foreground" />
            <span>Datesheets</span>
          </Link>
        </div>
      </div>

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {/* Total Exams */}
        <div 
          data-ux-id="card_active_exams"
          data-ux-label="Active Exams KPI"
          className="bg-card border border-border/40 hover:border-purple-500/40 rounded-2xl p-5 shadow-xs cursor-pointer transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Total Exams
            </span>
            <div className="p-2 rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-400">
              <BookOpen className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-foreground font-mono tabular-nums">
              {examsList.length}
            </span>
            <span className="text-xs text-muted-foreground">configured in year</span>
          </div>
        </div>

        {/* Active Schedules */}
        <div 
          data-ux-id="card_pending_marks"
          data-ux-label="Active Schedules KPI"
          className="bg-card border border-border/40 hover:border-emerald-500/40 rounded-2xl p-5 shadow-xs cursor-pointer transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Active Schedules
            </span>
            <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Clock className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-foreground font-mono tabular-nums">
              {totalSchedules}
            </span>
            <span className="text-xs text-muted-foreground">subject datesheets</span>
          </div>
        </div>

        {/* Marks Locked Subjects */}
        <div 
          data-ux-id="card_pending_marks"
          data-ux-label="Marks Locked KPI"
          className="bg-card border border-border/40 hover:border-amber-500/40 rounded-2xl p-5 shadow-xs cursor-pointer transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Marks Locked
            </span>
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
              <Lock className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-foreground font-mono tabular-nums">
              {lockedMarksCount}
            </span>
            <span className="text-xs text-muted-foreground">subjects frozen</span>
          </div>
        </div>

        {/* Results Released */}
        <div 
          data-ux-id="card_published_results"
          data-ux-label="Results Released KPI"
          className="bg-card border border-border/40 hover:border-[#00A3C4]/40 rounded-2xl p-5 shadow-xs cursor-pointer transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Results Released
            </span>
            <div className="p-2 rounded-xl bg-[#00A3C4]/15 text-[#00A3C4] dark:bg-[#64D2FF]/20 dark:text-[#64D2FF]">
              <ShieldCheck className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-foreground font-mono tabular-nums">
              {releasedResultsCount}
            </span>
            <span className="text-xs text-muted-foreground">live published setups</span>
          </div>
        </div>
      </div>

      {/* Lifecycle Navigation Stage Bar */}
      <div className="bg-card border border-purple-500/30 text-foreground rounded-2xl p-6 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[#5856D6] dark:text-[#BF5AF2] text-xs font-semibold uppercase tracking-wider">
              <Sparkles className="w-4 h-4" />
              <span>Full Six-Stage Workflow</span>
            </div>
            <h2 className="text-xl font-bold text-foreground">Examination Operations Pipeline</h2>
            <p className="text-xs text-muted-foreground max-w-xl">
              Navigate seamlessly across stages: setup exam components, schedule datesheets, configure admit cards, record and lock component marks, generate frozen snapshots, and publish reports.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
            <Link
              href="/exams/manage"
              className="flex flex-col items-center justify-center p-3 rounded-xl bg-muted/40 hover:bg-muted/70 transition-all text-center border border-border/40 min-h-[64px]"
            >
              <SlidersHorizontal className="w-5 h-5 text-[#5856D6] dark:text-[#BF5AF2] mb-1" />
              <span className="text-xs font-semibold text-foreground">1. Setup</span>
            </Link>
            <Link
              href="/exams/schedule"
              className="flex flex-col items-center justify-center p-3 rounded-xl bg-muted/40 hover:bg-muted/70 transition-all text-center border border-border/40 min-h-[64px]"
            >
              <Calendar className="w-5 h-5 text-[#5856D6] dark:text-[#BF5AF2] mb-1" />
              <span className="text-xs font-semibold text-foreground">2. Schedule</span>
            </Link>
            <Link
              href="/exams/admit-cards"
              className="flex flex-col items-center justify-center p-3 rounded-xl bg-muted/40 hover:bg-muted/70 transition-all text-center border border-border/40 min-h-[64px]"
            >
              <FileCheck2 className="w-5 h-5 text-[#5856D6] dark:text-[#BF5AF2] mb-1" />
              <span className="text-xs font-semibold text-foreground">3. Admit Cards</span>
            </Link>
            <Link
              href="/exams/marks"
              className="flex flex-col items-center justify-center p-3 rounded-xl bg-muted/40 hover:bg-muted/70 transition-all text-center border border-border/40 min-h-[64px]"
            >
              <Lock className="w-5 h-5 text-[#5856D6] dark:text-[#BF5AF2] mb-1" />
              <span className="text-xs font-semibold text-foreground">4. Marks & Lock</span>
            </Link>
            <Link
              href="/exams/results"
              className="flex flex-col items-center justify-center p-3 rounded-xl bg-muted/40 hover:bg-muted/70 transition-all text-center border border-border/40 col-span-2 sm:col-span-1 min-h-[64px]"
            >
              <Award className="w-5 h-5 text-[#5856D6] dark:text-[#BF5AF2] mb-1" />
              <span className="text-xs font-semibold text-foreground">5 & 6. Results</span>
            </Link>
          </div>
        </div>
      </div>

      {/* UX-P10 & UX-P09: Board Term Plan Action Card & Confirmation Drawer */}
      <BoardTermPlanCard
        board={board}
        hasExams={examsList.length > 0}
        hasBoardDefaults={hasBoardDefaults}
        activeYearLabel={activeYear?.label}
      />

      {/* S11 Layer 2: Guide Attendance Trend Chart */}
      <ExamAttendanceTrendCard
        metrics={attendanceTrendMetrics}
        totalAbsents={totalAbsents}
        totalLeaves={totalLeaves}
        totalPresent={totalPresent}
      />

      {/* Active Exams Table */}
      <div className="bg-card rounded-2xl border border-border/40 shadow-xs overflow-hidden">
        <div className="p-5 border-b border-border/40 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-lg text-foreground">
              Configured Examinations
            </h3>
            <p className="text-xs text-muted-foreground">
              Exams registered for the current academic session
            </p>
          </div>
          <Link
            href="/exams/manage"
            className="text-xs font-semibold text-[#5856D6] dark:text-[#BF5AF2] hover:underline flex items-center gap-1"
          >
            <span>Manage All Configuration</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {examsList.length === 0 ? (
          <div className="p-12 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center mx-auto">
              <BookOpen className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h4 className="font-semibold text-foreground">
                No examinations found
              </h4>
              <p className="text-sm text-muted-foreground max-w-sm mx-auto">
                No exams have been configured for the current session. Create your first exam using the setup wizard.
              </p>
            </div>
            <Link
              href="/exams/manage"
              className="inline-flex items-center gap-2 bg-[#5856D6] dark:bg-[#BF5AF2] text-white dark:text-black px-4 py-2 rounded-xl font-bold text-xs shadow-xs min-h-[44px] transition-colors"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Create First Exam</span>
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/60 text-xs font-semibold uppercase tracking-wider text-muted-foreground border-b border-border/40">
                <tr>
                  <th className="px-6 py-3.5">Exam Name</th>
                  <th className="px-6 py-3.5">Type & Weightage</th>
                  <th className="px-6 py-3.5">Date Range</th>
                  <th className="px-6 py-3.5">Class Scope</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Lifecycle Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {examsList.map((exam) => {
                  const startDateStr = new Date(exam.startDate).toLocaleDateString(
                    "en-IN",
                    { day: "numeric", month: "short", year: "numeric" },
                  );
                  const endDateStr = new Date(exam.endDate).toLocaleDateString(
                    "en-IN",
                    { day: "numeric", month: "short", year: "numeric" },
                  );
                  const scopedClassesCount = exam.classScopes?.length || 0;

                  return (
                    <tr
                      key={exam.id}
                      className="hover:bg-muted/30 transition-colors"
                    >
                      <td className="px-6 py-4 font-semibold text-foreground">
                        {exam.name}
                      </td>
                      <td className="px-6 py-4">
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/25">
                          {exam.examType?.name ?? "General"}
                          {exam.examType?.weightagePercent
                            ? ` (${exam.examType.weightagePercent}%)`
                            : ""}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-muted-foreground whitespace-nowrap font-mono text-xs">
                        {startDateStr} – {endDateStr}
                      </td>
                      <td className="px-6 py-4 text-muted-foreground">
                        {scopedClassesCount > 0 ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                            {scopedClassesCount} classes scoped
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            All Classes
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        {exam.isLocked ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-500/15 text-red-700 dark:text-red-400 border border-red-500/25">
                            <Lock className="w-3 h-3" />
                            Locked
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Link
                            href={`/exams/schedule?examId=${exam.id}`}
                            prefetch={false}
                            className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-border/40 hover:bg-muted/40 text-foreground transition-colors min-h-[36px] inline-flex items-center"
                          >
                            Schedule
                          </Link>
                          <Link
                            href={`/exams/${exam.id}/seating`}
                            prefetch={false}
                            className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-border/40 hover:bg-muted/40 text-foreground transition-colors min-h-[36px] inline-flex items-center"
                          >
                            Room Seating
                          </Link>
                          <Link
                            href={`/exams/admit-cards?examId=${exam.id}`}
                            prefetch={false}
                            className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-border/40 hover:bg-muted/40 text-foreground transition-colors min-h-[36px] inline-flex items-center"
                          >
                            Admit Cards
                          </Link>
                          <Link
                            href={`/exams/marks?examId=${exam.id}`}
                            className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-purple-500/15 text-purple-700 dark:text-purple-300 hover:bg-purple-500/25 transition-colors min-h-[36px] inline-flex items-center border border-purple-500/30"
                          >
                            Marks
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
