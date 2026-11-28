import { db, withTenant } from "@/db";
import {
  exams,
  academicYears,
  classes,
  students,
  feeInvoices,
  examAdmitCardSettings,
  examAdmitCardHolds,
  hallTicketJobs,
  schools,
} from "@/db/schema";
import { eq, and, desc, isNull } from "drizzle-orm";
import { Metadata } from "next";
import { requireAuth } from "@/lib/serverAuth";
import { canCondoneExamAttendance } from "@/lib/examPermissions";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { assertQueryBudget } from "@schoolmitra/database";
import { decryptData } from "@/lib/encryption";
import { AdmitCardClient } from "./AdmitCardClient";
import Link from "next/link";
import { ArrowLeft, FileCheck2 } from "lucide-react";

export const metadata: Metadata = {
  title: "Admit Cards & Hall Tickets | SchoolMitra ERP",
  description: "Configure hall tickets, manage fee clearance gates, and student holds",
};

export default async function AdmitCardsAdminPage({
  searchParams,
}: {
  searchParams: { examId?: string };
}) {
  const ctx = await requireAuth();
  const access = assertRouteAccess(ctx.role, "/exams/admit-cards", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  let schoolId = ctx.schoolId || "";
  if (!schoolId && ctx.role === "SUPER_ADMIN") {
    const activeSchool = await db.query.schools.findFirst({
      where: eq(schools.isActive, true),
      columns: { id: true },
    });
    schoolId = activeSchool?.id || "";
  }

  const data = await withDataPhaseTiming("/exams/admit-cards", async () => {
    return assertQueryBudget(
      async () => {
        return await withTenant(schoolId, async (tx) => {
          const activeYear = await tx.query.academicYears.findFirst({
            where: and(
              eq(academicYears.schoolId, schoolId),
              eq(academicYears.isActive, true),
            ),
          });

          if (!activeYear) {
            return {
              examsList: [],
              selectedExamId: "",
              classList: [],
              settings: null,
              studentsList: [],
            };
          }

          const examsList = await tx.query.exams.findMany({
            where: and(
              eq(exams.schoolId, schoolId),
              eq(exams.academicYearId, activeYear.id),
            ),
            orderBy: (t, { desc }) => [desc(t.startDate)],
          });

          const selectedExamId =
            searchParams.examId && examsList.some((e) => e.id === searchParams.examId)
              ? searchParams.examId
              : examsList[0]?.id || "";

          const classList = await tx.query.classes.findMany({
            where: eq(classes.schoolId, schoolId),
            orderBy: (t, { asc }) => [asc(t.displayName)],
          });

          if (!selectedExamId) {
            return {
              examsList: examsList.map((e) => ({
                id: e.id,
                name: e.name,
                isBoardExam: e.isBoardExam,
              })),
              selectedExamId: "",
              isBoardExam: false,
              classList: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
              settings: null,
              studentsList: [],
              jobsList: [],
            };
          }

          const selectedExamObj = examsList.find((e) => e.id === selectedExamId);

          const [settingsRecord, holdsRecords, rawStudents, rawInvoices, jobsRecords] =
            await Promise.all([
              tx.query.examAdmitCardSettings.findFirst({
                where: and(
                  eq(examAdmitCardSettings.schoolId, schoolId),
                  eq(examAdmitCardSettings.examId, selectedExamId),
                ),
              }),
              tx.query.examAdmitCardHolds.findMany({
                where: and(
                  eq(examAdmitCardHolds.schoolId, schoolId),
                  eq(examAdmitCardHolds.examId, selectedExamId),
                ),
              }),
              tx.query.students.findMany({
                where: and(
                  eq(students.schoolId, schoolId),
                  eq(students.isActive, true),
                ),
                orderBy: (t, { asc }) => [asc(t.rollNumber)],
              }),
              tx.query.feeInvoices.findMany({
                where: and(
                  eq(feeInvoices.schoolId, schoolId),
                  isNull(feeInvoices.deletedAt),
                ),
                columns: {
                  studentId: true,
                  balanceAmount: true,
                },
              }),
              tx.query.hallTicketJobs.findMany({
                where: and(
                  eq(hallTicketJobs.schoolId, schoolId),
                  eq(hallTicketJobs.examId, selectedExamId),
                ),
                orderBy: [desc(hallTicketJobs.createdAt)],
                limit: 15,
              }),
            ]);

          // Build dues lookup
          const studentDueMap = new Map<string, number>();
          for (const inv of rawInvoices) {
            const bal = parseFloat(inv.balanceAmount || "0");
            if (bal > 0) {
              studentDueMap.set(
                inv.studentId,
                (studentDueMap.get(inv.studentId) || 0) + bal,
              );
            }
          }

          // Build holds lookup across multiple hold categories
          const holdsMap = new Map<string, string[]>();
          const holdDetailsMap = new Map<string, typeof holdsRecords>();
          for (const h of holdsRecords) {
            const dets = holdDetailsMap.get(h.studentId) ?? [];
            dets.push(h);
            holdDetailsMap.set(h.studentId, dets);
            if (!h.releasedAt) {
              const reasons = holdsMap.get(h.studentId) ?? [];
              reasons.push(`[${h.holdCategory}] ${h.reason}`);
              holdsMap.set(h.studentId, reasons);
            }
          }

          // Build class lookup
          const classMap = new Map<string, string>();
          for (const c of classList) {
            classMap.set(c.id, c.displayName);
          }

          const formattedSettings = settingsRecord
            ? {
              ...(settingsRecord.id ? { id: settingsRecord.id } : {}),
              isReleased: settingsRecord.isReleased,
              availableFrom: settingsRecord.availableFrom
                ? settingsRecord.availableFrom.toISOString()
                : null,
              availableUntil: settingsRecord.availableUntil
                ? settingsRecord.availableUntil.toISOString()
                : null,
              instructions: settingsRecord.instructions,
              examCentre: settingsRecord.examCentre,
              reportingTime: settingsRecord.reportingTime,
              feeLockMode: settingsRecord.feeLockMode as "OFF" | "SOFT" | "HARD",
              feeLockThresholdAmount: settingsRecord.feeLockThresholdAmount || "0",
              attendanceLockMode: settingsRecord.attendanceLockMode as
                | "OFF"
                | "SOFT"
                | "HARD",
              minAttendancePct: settingsRecord.minAttendancePct || "75.00",
              excludeHeldFromSeating: settingsRecord.excludeHeldFromSeating,
            }
            : null;

          const studentsList = rawStudents.map((st) => {
            const first = decryptData(st.firstNameEncrypted) || "";
            const last = decryptData(st.lastNameEncrypted) || "";
            const fullName = `${first} ${last}`.trim() || "Student";
            const due = studentDueMap.get(st.id) || 0;
            const activeReasons = holdsMap.get(st.id) ?? [];
            const isHeld = activeReasons.length > 0;
            const holdReason = isHeld ? activeReasons.join("; ") : null;
            const className = st.currentClassId
              ? classMap.get(st.currentClassId) || "Unassigned"
              : "Unassigned";

            return {
              id: st.id,
              rollNumber: st.rollNumber,
              admissionNumber: st.admissionNumber,
              name: fullName,
              classId: st.currentClassId,
              className,
              dueAmount: due,
              isHeld,
              holdReason,
              holds: (holdDetailsMap.get(st.id) ?? []).map((h) => ({
                id: h.id,
                holdCategory: h.holdCategory,
                reason: h.reason,
                attendancePercentage: h.attendancePercentage ?? null,
                condonationStatus: h.condonationStatus,
                condonationRef: h.condonationRef ?? null,
                releasedAt: h.releasedAt ? h.releasedAt.toISOString() : null,
              })),
            };
          });

          return {
            examsList: examsList.map((e) => ({
              id: e.id,
              name: e.name,
              isBoardExam: e.isBoardExam,
            })),
            selectedExamId,
            isBoardExam: Boolean(selectedExamObj?.isBoardExam),
            classList: classList.map((c) => ({ id: c.id, displayName: c.displayName })),
            settings: formattedSettings,
            studentsList,
            jobsList: jobsRecords.map((j) => ({
              id: j.id,
              classId: j.classId,
              status: j.status,
              totalStudents: j.totalStudents,
              processedCount: j.processedCount,
              failedCount: j.failedCount,
              zipS3Key: j.zipS3Key ?? null,
              errorLog: j.errorLog,
              createdAt: j.createdAt.toISOString(),
            })),
          };
        });
      },
      { maxQueries: 10 },
    );
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-4 md:p-8">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/40 pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/exams/dashboard"
            className="p-2 rounded-xl bg-card border border-border/40 text-muted-foreground hover:text-white transition"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400">
                <FileCheck2 className="w-5 h-5" />
              </span>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Admit Cards &amp; Hall Tickets
              </h1>
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              Configure download schedules, fee &amp; 75% attendance gates, bulk ZIP generation, and student holds
            </p>
          </div>
        </div>
        {data.selectedExamId ? (
          <Link
            href={`/exams/${data.selectedExamId}/seating`}
            prefetch={false}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-indigo-400/40 bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20 text-xs font-semibold shrink-0"
          >
            Room Seating &amp; Grids &rarr;
          </Link>
        ) : null}
      </div>

      <AdmitCardClient
        exams={data.examsList}
        selectedExamId={data.selectedExamId}
        isBoardExam={Boolean(data.isBoardExam)}
        isPrincipalOrSuperAdmin={canCondoneExamAttendance(ctx.role)}
        classes={data.classList}
        settings={data.settings}
        students={data.studentsList}
        initialJobs={data.jobsList ?? []}
      />
    </div>
  );
}
