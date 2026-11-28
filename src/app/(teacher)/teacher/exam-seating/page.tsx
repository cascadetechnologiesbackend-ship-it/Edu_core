export const dynamic = "force-dynamic";

import React from "react";
import Link from "next/link";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { withTenant } from "@/lib/tenant";
import {
  examRoomAllocations,
  examRoomInvigilators,
} from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { getSeatingGrid } from "@/lib/examSeatingEngine";
import { SeatingGridView } from "@/components/exams/SeatingGridView";
import { CalendarCheck, Building2 } from "lucide-react";

const ALLOWED_ROLES = [
  "TEACHER",
  "PRINCIPAL",
  "SCHOOL_ADMIN",
  "SUPER_ADMIN",
] as const;

export default async function TeacherExamSeatingPage({
  searchParams,
}: {
  searchParams: { scheduleId?: string };
}) {
  const ctx = await requireAuth(ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  const data = await withTenant(school.id, async (tx) => {
    const publishedAllocs = await tx.query.examRoomAllocations.findMany({
      where: and(
        eq(examRoomAllocations.schoolId, school.id),
        eq(examRoomAllocations.isCurrent, true),
        eq(examRoomAllocations.status, "PUBLISHED"),
      ),
      with: {
        schedule: { with: { exam: true, subject: true, class: true } },
        room: true,
        invigilators: true,
      },
      orderBy: [desc(examRoomAllocations.updatedAt)],
    });

    const myDuties = await tx.query.examRoomInvigilators.findMany({
      where: and(
        eq(examRoomInvigilators.schoolId, school.id),
        eq(examRoomInvigilators.userId, ctx.userId),
      ),
      columns: { allocationId: true, role: true },
    });

    return { publishedAllocs, myDuties };
  });

  const dutyRoleByAlloc = new Map(
    data.myDuties.map((d) => [d.allocationId, d.role]),
  );

  // Deduplicate schedules with published seating
  const scheduleMap = new Map<
    string,
    {
      scheduleId: string;
      examName: string;
      subjectName: string;
      className: string;
      examDate: string;
      startTime: string;
      hasMyDuty: boolean;
      myDutyRole?: string | undefined;
    }
  >();

  for (const alloc of data.publishedAllocs) {
    const sched = alloc.schedule;
    if (!sched) continue;
    const prev = scheduleMap.get(sched.id);
    const dutyRole = dutyRoleByAlloc.get(alloc.id);
    if (!prev) {
      scheduleMap.set(sched.id, {
        scheduleId: sched.id,
        examName: sched.exam?.name || "Examination",
        subjectName: sched.subject?.name || "Subject",
        className: sched.class?.displayName || "Class",
        examDate: sched.examDate,
        startTime: sched.startTime,
        hasMyDuty: Boolean(dutyRole),
        myDutyRole: dutyRole,
      });
    } else if (dutyRole && !prev.hasMyDuty) {
      prev.hasMyDuty = true;
      prev.myDutyRole = dutyRole;
    }
  }

  const scheduleList = Array.from(scheduleMap.values()).sort((a, b) =>
    a.examDate.localeCompare(b.examDate),
  );

  const selectedScheduleId =
    (searchParams.scheduleId &&
      scheduleMap.has(searchParams.scheduleId) &&
      searchParams.scheduleId) ||
    scheduleList.find((s) => s.hasMyDuty)?.scheduleId ||
    scheduleList[0]?.scheduleId ||
    null;

  const selectedGrid = selectedScheduleId
    ? await getSeatingGrid({
        schoolId: school.id,
        scheduleId: selectedScheduleId,
        mode: "INVIGILATOR",
        publishedOnly: true,
      })
    : null;

  return (
    <div className="space-y-5">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-white flex items-center gap-2">
              <Building2 className="w-5 h-5 text-emerald-400" />
              Exam Invigilation &amp; Room Seating
            </h1>
            <p className="text-xs text-slate-400">
              Read-only published exam room plans and your assigned invigilation rooms
            </p>
          </div>
          <Link
            href="/teacher/work"
            prefetch={false}
            className="text-xs font-semibold text-emerald-400 hover:underline"
          >
            &larr; Work Hub
          </Link>
        </div>

        {scheduleList.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
            No published exam seating schedules available right now.
          </div>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {scheduleList.map((item) => {
              const active = item.scheduleId === selectedScheduleId;
              return (
                <Link
                  key={item.scheduleId}
                  href={`/teacher/exam-seating?scheduleId=${item.scheduleId}`}
                  prefetch={false}
                  className={`shrink-0 rounded-xl border px-3 py-2 text-xs transition ${
                    active
                      ? "border-emerald-500 bg-emerald-950/50 text-white"
                      : "border-slate-800 bg-slate-950/50 text-slate-300 hover:border-slate-700"
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <CalendarCheck className="w-3.5 h-3.5 text-emerald-400" />
                    {item.subjectName} ({item.className})
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {item.examDate} &bull; {item.startTime}
                    {item.hasMyDuty ? ` • Duty: ${item.myDutyRole}` : ""}
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>

      {selectedGrid ? (
        <SeatingGridView
          grid={selectedGrid}
          highlightUserId={ctx.userId}
          allowNoticeBoardToggle={false}
        />
      ) : null}
    </div>
  );
}
