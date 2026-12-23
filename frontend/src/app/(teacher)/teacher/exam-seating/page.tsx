export const dynamic = "force-dynamic";

import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import { SeatingGridView } from "@/components/exams/SeatingGridView";
import { CalendarCheck, Building2 } from "lucide-react";

export default async function TeacherExamSeatingPage({
  searchParams,
}: {
  searchParams: { scheduleId?: string };
}) {
  let data: any;
  try {
    data = await serverTrpcQuery(
      "teacher.getExamSeating",
      searchParams.scheduleId ? { scheduleId: searchParams.scheduleId } : undefined,
    );
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.includes("UNAUTHORIZED") || msg.includes("401")) {
      redirect("/login");
    }
    throw err;
  }

  const {
    scheduleList,
    selectedScheduleId,
    selectedGrid,
    highlightUserId,
  } = data;

  return (
    <div className="space-y-5">
      <div className="glass-surface rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-foreground flex items-center gap-2">
              <Building2 className="w-5 h-5 text-emerald-400" />
              Exam Invigilation &amp; Room Seating
            </h1>
            <p className="text-xs text-muted-foreground">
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
          <div className="rounded-xl border border-border bg-muted/40 p-6 text-center text-xs text-muted-foreground">
            No published exam seating schedules available right now.
          </div>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {scheduleList.map((item: any) => {
              const active = item.scheduleId === selectedScheduleId;
              return (
                <Link
                  key={item.scheduleId}
                  href={`/teacher/exam-seating?scheduleId=${item.scheduleId}`}
                  prefetch={false}
                  className={`shrink-0 rounded-xl border px-3 py-2 text-xs transition ${
                    active
                      ? "border-emerald-500 bg-emerald-950/50 text-foreground"
                      : "border-border bg-muted/40 text-foreground/80 hover:border-border"
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <CalendarCheck className="w-3.5 h-3.5 text-emerald-400" />
                    {item.subjectName} ({item.className})
                  </div>
                  <div className="text-[11px] text-muted-foreground">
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
          highlightUserId={highlightUserId}
          allowNoticeBoardToggle={false}
        />
      ) : null}
    </div>
  );
}
