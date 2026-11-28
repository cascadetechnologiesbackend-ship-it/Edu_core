import { db } from "@/db";
import { admissionApplications } from "@/db/schema";
import { desc, eq, and, sql } from "drizzle-orm";
import Link from "next/link";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { decryptData } from "@/lib/encryption";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { assertQueryBudget } from "@schoolmitra/database";

export default async function AdmissionsDashboard({
  searchParams,
}: {
  searchParams?: { filter?: string };
}) {
  const ctx = await requireAuth();
  const access = assertRouteAccess(ctx.role, "/admissions", { id: ctx.userId, email: ctx.email });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);
  const activeFilter =
    searchParams?.filter === "mid-year" || searchParams?.filter === "dropbox-pending"
      ? searchParams.filter
      : "all";

  const whereClause =
    activeFilter === "mid-year"
      ? and(
          eq(admissionApplications.schoolId, school.id),
          eq(admissionApplications.isMidYear, true),
        )
      : activeFilter === "dropbox-pending"
        ? and(
            eq(admissionApplications.schoolId, school.id),
            eq(admissionApplications.isMidYear, true),
            eq(
              admissionApplications.sdmsDropboxStatus,
              "PENDING_PREVIOUS_SCHOOL_RELEASE",
            ),
          )
        : eq(admissionApplications.schoolId, school.id);

  const [applications, [statsResult]] = await withDataPhaseTiming(
    "/admissions",
    () =>
      assertQueryBudget(
        async () => {
          const applicationsPromise = db.query.admissionApplications.findMany({
            where: whereClause,
            orderBy: [desc(admissionApplications.createdAt)],
            limit: 50,
          });

          const statsPromise = db
            .select({
              total: sql<number>`COUNT(*)::int`,
              rte: sql<number>`COUNT(*) FILTER (WHERE ${admissionApplications.isRteApplicant} = true)::int`,
              midYear: sql<number>`COUNT(*) FILTER (WHERE ${admissionApplications.isMidYear} = true)::int`,
              dropboxPending: sql<number>`COUNT(*) FILTER (WHERE ${admissionApplications.isMidYear} = true AND ${admissionApplications.sdmsDropboxStatus} = 'PENDING_PREVIOUS_SCHOOL_RELEASE')::int`,
            })
            .from(admissionApplications)
            .where(eq(admissionApplications.schoolId, school.id));

          return Promise.all([applicationsPromise, statsPromise]);
        },
        { maxQueries: 5, label: "Admissions Dashboard" },
      ),
  );

  const totalApps = statsResult?.total ?? 0;
  const rteApps = statsResult?.rte ?? 0;
  const midYearApps = statsResult?.midYear ?? 0;
  const dropboxPendingApps = statsResult?.dropboxPending ?? 0;
  const rtePercentage =
    totalApps > 0 ? Math.round((rteApps / totalApps) * 100) : 0;

  return (
    <div className="p-3 sm:p-4 md:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Admissions
          </h1>
          <p className="text-muted-foreground text-xs sm:text-sm mt-0.5">
            Manage student applications and enrolments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          <Link href="/admissions/waitlist" prefetch={false} className="w-full sm:w-auto">
            <button className="w-full sm:w-auto min-h-[44px] bg-card hover:bg-muted/60 text-foreground font-semibold py-2.5 px-4 rounded-xl border border-border/60 shadow-xs transition-all active:scale-95 flex items-center justify-center text-sm cursor-pointer">
              Manage Waitlist
            </button>
          </Link>
          <Link href="/admissions/mid-year/new" prefetch={false} className="w-full sm:w-auto">
            <button className="w-full sm:w-auto min-h-[44px] bg-card hover:bg-muted/60 text-foreground font-semibold py-2.5 px-4 rounded-xl border border-border/60 shadow-xs transition-all active:scale-95 flex items-center justify-center text-sm cursor-pointer">
              + Mid-Year Transfer
            </button>
          </Link>
          <Link href="/admissions/new" className="w-full sm:w-auto">
            <button className="w-full sm:w-auto min-h-[44px] bg-[#007AFF] dark:bg-[#0A84FF] hover:bg-[#0068DB] dark:hover:bg-[#0071E3] text-white font-semibold py-2.5 px-5 rounded-xl shadow-sm transition-all active:scale-95 flex items-center justify-center text-sm cursor-pointer">
              + New Admission
            </button>
          </Link>
        </div>
      </div>

      {/* Quick Filters */}
      <div className="flex flex-wrap items-center gap-2" role="navigation" aria-label="Application Filters">
        <Link
          href="/admissions"
          prefetch={false}
          className={`min-h-[36px] inline-flex items-center px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
            activeFilter === "all"
              ? "bg-[#007AFF] text-white border-[#007AFF]"
              : "bg-card text-foreground border-border/60 hover:bg-muted/60"
          }`}
        >
          All Applications ({totalApps})
        </Link>
        <Link
          href="/admissions?filter=mid-year"
          prefetch={false}
          className={`min-h-[36px] inline-flex items-center px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
            activeFilter === "mid-year"
              ? "bg-[#007AFF] text-white border-[#007AFF]"
              : "bg-card text-foreground border-border/60 hover:bg-muted/60"
          }`}
        >
          Mid-year ({midYearApps})
        </Link>
        <Link
          href="/admissions?filter=dropbox-pending"
          prefetch={false}
          className={`min-h-[36px] inline-flex items-center px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
            activeFilter === "dropbox-pending"
              ? "bg-amber-600 text-white border-amber-600"
              : "bg-card text-foreground border-border/60 hover:bg-muted/60"
          }`}
        >
          SDMS Dropbox Pending ({dropboxPendingApps})
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 sm:gap-6">
        <div className="bg-card rounded-2xl p-4 sm:p-6 shadow-sm border border-border/40">
          <h3 className="text-xs sm:text-sm font-medium text-muted-foreground">
            Total Applications
          </h3>
          <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-foreground mt-2">
            {totalApps}
          </p>
        </div>
        <div className="bg-card rounded-2xl p-4 sm:p-6 shadow-sm border border-border/40">
          <h3 className="text-xs sm:text-sm font-medium text-muted-foreground">
            RTE 25% Quota Tracker
          </h3>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-foreground">
              {rteApps}
            </p>
            <p className="text-xs sm:text-sm text-muted-foreground font-medium font-mono tabular-nums">
              ({rtePercentage}% of total)
            </p>
          </div>
          <div className="w-full bg-muted rounded-full h-2.5 mt-4 overflow-hidden">
            <div
              className={`h-2.5 rounded-full transition-all ${rtePercentage >= 25 ? "bg-[#34C759] dark:bg-[#30D158]" : "bg-[#007AFF] dark:bg-[#0A84FF]"}`}
              style={{ width: `${Math.min(rtePercentage, 100)}%` }}
            ></div>
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            {rtePercentage >= 25
              ? "Quota met or exceeded"
              : "Below 25% mandate"}
          </p>
        </div>
      </div>

      <div className="bg-card rounded-2xl shadow-sm border border-border/40 overflow-hidden">
        {/* Desktop Table View (>= 768px) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-muted/60 text-muted-foreground border-b border-border/40">
              <tr>
                <th className="px-6 py-3 font-semibold text-xs tracking-wider uppercase">App No</th>
                <th className="px-6 py-3 font-semibold text-xs tracking-wider uppercase">Applicant Name</th>
                <th className="px-6 py-3 font-semibold text-xs tracking-wider uppercase">Grade</th>
                <th className="px-6 py-3 font-semibold text-xs tracking-wider uppercase">Parent Contact</th>
                <th className="px-6 py-3 font-semibold text-xs tracking-wider uppercase">Date</th>
                <th className="px-6 py-3 font-semibold text-xs tracking-wider uppercase">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {applications.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-8 text-center text-muted-foreground">
                    No admission applications found.
                  </td>
                </tr>
              ) : (
                applications.map((app) => (
                  <tr
                    key={app.id}
                    className="hover:bg-muted/30 transition-colors"
                  >
                    <td className="px-6 py-4 font-medium">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/admissions/${app.id}`}
                          prefetch={false}
                          className="text-[#007AFF] dark:text-[#0A84FF] hover:underline font-semibold font-mono"
                        >
                          {app.applicationNumber}
                        </Link>
                        {app.isMidYear && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25">
                            Mid-Year
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-foreground font-medium">
                      {decryptData(app.applicantNameEncrypted)}
                    </td>
                    <td className="px-6 py-4 text-muted-foreground">
                      {app.gradeAppliedFor.replace("_", " ")}
                    </td>
                    <td className="px-6 py-4 text-muted-foreground font-mono">
                      {decryptData(app.primaryContactMobileEncrypted)}
                    </td>
                    <td className="px-6 py-4 text-muted-foreground">
                      {app.createdAt?.toLocaleDateString()}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-yellow-500/15 text-yellow-700 dark:text-yellow-400 border border-yellow-500/25">
                          {app.status}
                        </span>
                        {app.isMidYear && (
                          <Link
                            href={`/admissions/${app.id}/tc-verification`}
                            prefetch={false}
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                              app.previousTcVerificationMethod !== "UNVERIFIED"
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25"
                                : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25 hover:underline"
                            }`}
                          >
                            {app.previousTcVerificationMethod !== "UNVERIFIED"
                              ? "TC Verified"
                              : "Verify TC"}
                          </Link>
                        )}
                        {app.sdmsDropboxStatus ===
                          "PENDING_PREVIOUS_SCHOOL_RELEASE" && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/25">
                            Dropbox Pending
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card View (< 768px per UX-R47) */}
        <div className="block md:hidden p-3 space-y-3">
          {applications.length === 0 ? (
            <div className="p-8 text-center text-muted-foreground text-sm">
              No admission applications found.
            </div>
          ) : (
            applications.map((app) => (
              <div
                key={app.id}
                className="p-4 bg-muted/20 rounded-2xl border border-border/40 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="font-semibold text-sm text-foreground">
                      {decryptData(app.applicantNameEncrypted)}
                    </h4>
                    <p className="font-mono text-xs text-[#007AFF] dark:text-[#0A84FF] font-medium mt-0.5">
                      {app.applicationNumber}
                    </p>
                  </div>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-yellow-500/15 text-yellow-700 dark:text-yellow-400 border border-yellow-500/25 flex-shrink-0">
                    {app.status}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
                  <span className="px-2 py-0.5 rounded-md bg-muted text-foreground font-medium">
                    Grade: {app.gradeAppliedFor.replace("_", " ")}
                  </span>
                  {app.isMidYear && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25">
                      Mid-Year
                    </span>
                  )}
                  {app.sdmsDropboxStatus === "PENDING_PREVIOUS_SCHOOL_RELEASE" && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/25">
                      Dropbox Pending
                    </span>
                  )}
                  <span>Contact: {decryptData(app.primaryContactMobileEncrypted)}</span>
                  <span>{app.createdAt?.toLocaleDateString()}</span>
                </div>

                <div className="flex gap-2 mt-1">
                  <Link
                    href={`/admissions/${app.id}`}
                    prefetch={false}
                    className="flex-1 min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] hover:bg-[#0068DB] dark:hover:bg-[#0071E3] text-white font-semibold text-xs transition-all active:scale-95 shadow-sm"
                  >
                    Review Application →
                  </Link>
                  {app.isMidYear && (
                    <Link
                      href={`/admissions/${app.id}/tc-verification`}
                      prefetch={false}
                      className="min-h-[44px] px-3 flex items-center justify-center rounded-xl border border-border/60 bg-card text-foreground font-semibold text-xs"
                    >
                      Verify TC
                    </Link>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
