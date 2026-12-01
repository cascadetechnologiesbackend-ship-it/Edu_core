import { db } from "@/db";
import {
  students,
  exams,
  academicYears,
  schools,
  classes,
  subjects,
  examSchedules,
  examAdmitCardSettings,
  examAdmitCardHolds,
  examRoomAllocations,
  examSeatings,
  feeInvoices,
  auditLogs,
} from "@/db/schema";
import { eq, and, inArray, isNull } from "drizzle-orm";
import { getCachedSession as auth } from "@/lib/serverAuth";
import { decryptData } from "@/lib/encryption";
import { evaluateHallTicketEligibility } from "@/lib/hallTicketEligibility";
import { getClientRequestContext } from "@/lib/requestContext";
import Link from "next/link";
import { FileCheck2 } from "lucide-react";
import {
  PortalAdmitCardView,
  type StudentAdmitCardData,
} from "./PortalAdmitCardView";

export default async function ParentPortalAdmitCardsPage({
  searchParams,
}: {
  searchParams?: { studentId?: string };
}) {
  const session = await auth();

  if (!session?.user?.id) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6 text-center text-xs text-slate-400">
        Please log in to view admit cards.
      </div>
    );
  }

  const userId = session.user.id;
  const role = session.user.role as string;
  const isPrivileged = [
    "ADMIN",
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "TEACHER",
    "ACCOUNTANT",
  ].includes(role);

  // 1. Identify student(s) linked to this user, strictly scoped to session schoolId
  const userSchoolId = session.user.schoolId;
  let myStudents = await db.query.students.findMany({
    where: and(
      eq(students.primaryParentUserId, userId),
      eq(students.isActive, true),
      userSchoolId ? eq(students.schoolId, userSchoolId) : undefined,
    ),
  });

  // If role is STUDENT, also check userId on student
  if (myStudents.length === 0 && role === "STUDENT") {
    myStudents = await db.query.students.findMany({
      where: and(
        eq(students.userId, userId),
        eq(students.isActive, true),
        userSchoolId ? eq(students.schoolId, userSchoolId) : undefined,
      ),
    });
  }

  // Admin preview strictly requires explicit ?studentId= within tenant school
  if (myStudents.length === 0 && isPrivileged && searchParams?.studentId) {
    const preview = await db.query.students.findFirst({
      where: and(
        eq(students.id, searchParams.studentId),
        eq(students.isActive, true),
        userSchoolId ? eq(students.schoolId, userSchoolId) : undefined,
      ),
    });
    if (preview) myStudents = [preview];
  }

  if (myStudents.length === 0) {
    return (
      <div className="space-y-6">
        {/* Navigation Tabs */}
        <div className="space-y-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
              Admit Cards &amp; Hall Tickets
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Download examination hall tickets and verify reporting schedules.
            </p>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar text-xs">
            <Link
              href="/portal"
              className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
            >
              Fees &amp; Dues
            </Link>
            <Link
              href="/portal/report-cards"
              className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
            >
              Report Cards
            </Link>
            <span className="px-3.5 py-2 rounded-xl font-bold bg-indigo-600 text-white shadow-md shadow-indigo-600/30 whitespace-nowrap">
              Admit Cards
            </span>
            <Link
              href="/portal/consent"
              className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
            >
              Consent Center
            </Link>
            <Link
              href="/parent/documents"
              className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
            >
              Documents
            </Link>
            <Link
              href="/portal/rights"
              className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
            >
              Subject Rights
            </Link>
          </div>
        </div>

        <div className="rounded-2xl border border-rose-900/40 bg-rose-950/20 p-6 text-center space-y-2">
          <h2 className="text-base font-bold text-rose-400">Access Restricted</h2>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            No students linked to your account. If you are a parent or student, please contact school administration.
          </p>
        </div>
      </div>
    );
  }

  // 2. Build cards for linked students
  const cards: StudentAdmitCardData[] = [];

  const reqCtx = getClientRequestContext();
  const { insertTenantAuditLogSafely } = await import("@/lib/auditLogger");
  for (const st of myStudents) {
    // Audit log (RLS-safe via withTenant)
    await insertTenantAuditLogSafely({
      schoolId: st.schoolId,
      userId,
      userEmail: session.user.email || "unknown@portal",
      userRole: role || "PARENT",
      action: "READ",
      tableName: "exam_admit_card_settings",
      recordId: st.id,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      metadata: { note: "Student/Parent viewed admit card portal" },
    });

    const school = await db.query.schools.findFirst({
      where: eq(schools.id, st.schoolId),
    });

    // Student name
    const studentFullName = `${decryptData(st.firstNameEncrypted) || ""} ${decryptData(st.lastNameEncrypted) || ""}`.trim() || "Student";

    // Class name
    let className = "Unassigned";
    if (st.currentClassId) {
      const cls = await db.query.classes.findFirst({
        where: eq(classes.id, st.currentClassId),
      });
      if (cls) className = cls.displayName;
    }

    // Active academic year
    const activeYear = await db.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, st.schoolId),
        eq(academicYears.isActive, true),
      ),
    });

    if (!activeYear) continue;

    // Active exams
    const activeExams = await db.query.exams.findMany({
      where: and(
        eq(exams.schoolId, st.schoolId),
        eq(exams.academicYearId, activeYear.id),
      ),
      orderBy: (t, { desc }) => [desc(t.startDate)],
    });

    // Invoices for fee due calculation
    const invoices = await db.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, st.schoolId),
        eq(feeInvoices.studentId, st.id),
        isNull(feeInvoices.deletedAt),
      ),
      columns: {
        balanceAmount: true,
        status: true,
      },
    });

    let dueAmountPaise = 0;
    for (const inv of invoices) {
      if (inv.status === "CANCELLED" || inv.status === "WAIVED") continue;
      const balPaise = Math.round(parseFloat(inv.balanceAmount || "0") * 100);
      if (balPaise > 0) dueAmountPaise += balPaise;
    }
    const dueAmount = dueAmountPaise / 100;

    for (const ex of activeExams) {
      // Admit card settings
      const settings = await db.query.examAdmitCardSettings.findFirst({
        where: and(
          eq(examAdmitCardSettings.schoolId, st.schoolId),
          eq(examAdmitCardSettings.examId, ex.id),
        ),
      });

      // Holds
      const [activeHolds, eligibility, publishedAllocs, studentSeats] =
        await Promise.all([
          db.query.examAdmitCardHolds.findMany({
            where: and(
              eq(examAdmitCardHolds.schoolId, st.schoolId),
              eq(examAdmitCardHolds.examId, ex.id),
              eq(examAdmitCardHolds.studentId, st.id),
              isNull(examAdmitCardHolds.releasedAt),
            ),
          }),
          evaluateHallTicketEligibility(st.schoolId, st.id, ex.id, {
            persistHolds: false,
          }).catch(() => null),
          db.query.examRoomAllocations.findMany({
            where: and(
              eq(examRoomAllocations.schoolId, st.schoolId),
              eq(examRoomAllocations.examId, ex.id),
              eq(examRoomAllocations.isCurrent, true),
              eq(examRoomAllocations.status, "PUBLISHED"),
            ),
            columns: { scheduleId: true, roomId: true },
          }),
          db.query.examSeatings.findMany({
            where: and(
              eq(examSeatings.schoolId, st.schoolId),
              eq(examSeatings.examId, ex.id),
              eq(examSeatings.studentId, st.id),
              eq(examSeatings.isCurrent, true),
            ),
            with: { room: true },
          }),
        ]);
      const hold = activeHolds[0] ?? null;
      const publishedKeys = new Set(
        publishedAllocs.map((a) => `${a.scheduleId}:${a.roomId}`),
      );
      const seatBySchedule = new Map<
        string,
        { roomCode: string; seatNumber: string; hallTicketNumber: string }
      >();
      for (const s of studentSeats) {
        if (!publishedKeys.has(`${s.scheduleId}:${s.roomId}`)) continue;
        seatBySchedule.set(s.scheduleId, {
          roomCode: s.room?.code || "Room",
          seatNumber: s.seatNumber,
          hallTicketNumber: s.hallTicketNumber,
        });
      }
      const hasPublishedSeating = seatBySchedule.size > 0;

      // Schedules for student's class
      let schedulesList: StudentAdmitCardData["schedules"] = [];
      if (st.currentClassId) {
        const rawSchedules = await db.query.examSchedules.findMany({
          where: and(
            eq(examSchedules.schoolId, st.schoolId),
            eq(examSchedules.examId, ex.id),
            eq(examSchedules.classId, st.currentClassId),
          ),
          with: {
            subject: true,
          },
          orderBy: (t, { asc }) => [asc(t.examDate), asc(t.startTime)],
        });

        schedulesList = rawSchedules.map((sc) => {
          const seat = seatBySchedule.get(sc.id);
          return {
            subjectName: sc.subject?.name || "Subject",
            subjectCode: sc.subject?.code || "",
            date: sc.examDate,
            startTime: sc.startTime,
            endTime: sc.durationMinutes
              ? `${Math.floor(sc.durationMinutes / 60)}h ${sc.durationMinutes % 60}m`
              : "",
            room: seat?.roomCode || sc.roomNumber,
            seatNumber: seat?.seatNumber ?? null,
            hallTicketNumber: seat?.hallTicketNumber ?? null,
          };
        });
      }

      const effectiveBlocked = eligibility
        ? !eligibility.eligible
        : Boolean(hold);
      const effectiveHoldReason = eligibility
        ? eligibility.blockedReasons.join("; ") || hold?.reason || null
        : hold?.reason || null;

      cards.push({
        student: {
          id: st.id,
          name: studentFullName,
          rollNumber: st.rollNumber,
          admissionNumber: st.admissionNumber,
          className,
        },
        school: {
          name: school?.name || "School",
          board: school?.board || "CBSE",
          address: school?.address || "School Campus",
          city: school?.city || "",
        },
        exam: {
          id: ex.id,
          name: ex.name,
          startDate: ex.startDate ? new Date(ex.startDate).toISOString() : "",
          endDate: ex.endDate ? new Date(ex.endDate).toISOString() : "",
        },
        settings: settings
          ? {
              availableFrom: settings.availableFrom ? new Date(settings.availableFrom).toISOString() : null,
              availableUntil: settings.availableUntil ? new Date(settings.availableUntil).toISOString() : null,
              feeLockMode: settings.feeLockMode as "OFF" | "SOFT" | "HARD",
              feeLockThresholdAmount: settings.feeLockThresholdAmount || "0",
              instructions: settings.instructions,
              examCentre: settings.examCentre,
              reportingTime: settings.reportingTime,
            }
          : null,
        isHeld: effectiveBlocked,
        holdReason: effectiveHoldReason,
        dueAmount,
        attendancePercentage: eligibility?.attendancePercentage ?? null,
        watermarkTexts: eligibility?.watermarkTexts ?? [],
        hasPublishedSeating,
        pdfDownloadUrl: `/api/admit-cards/${st.id}/${ex.id}/pdf`,
        schedules: schedulesList,
      });
    }
  }

  return (
    <div className="space-y-6">
      {/* ─── 1. Header & Navigation Tabs ──────────────────────────────────────── */}
      <div className="space-y-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
            Examination Hall Tickets
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Download and print official admit cards with exam datesheets and instructions.
          </p>
        </div>

        {/* Dedicated Horizontal Pill Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar text-xs">
          <Link
            href="/portal"
            className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
          >
            Fees &amp; Dues
          </Link>
          <Link
            href="/portal/report-cards"
            className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
          >
            Report Cards
          </Link>
          <span className="px-3.5 py-2 rounded-xl font-bold bg-indigo-600 text-white shadow-md shadow-indigo-600/30 whitespace-nowrap">
            Admit Cards
          </span>
          <Link
            href="/portal/consent"
            className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
          >
            Consent Center
          </Link>
          <Link
            href="/parent/documents"
            className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
          >
            Documents
          </Link>
          <Link
            href="/portal/rights"
            className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
          >
            Subject Rights
          </Link>
        </div>
      </div>

      {/* ─── 2. Admit Cards Roster ───────────────────────────────────────────── */}
      {cards.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center space-y-2">
          <FileCheck2 className="w-8 h-8 text-slate-500 mx-auto" />
          <h3 className="font-semibold text-slate-300 text-sm">
            No Scheduled Examinations Found
          </h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            There are currently no active exams with admit cards available for your enrolled students.
          </p>
        </div>
      ) : (
        <PortalAdmitCardView cards={cards} />
      )}
    </div>
  );
}
