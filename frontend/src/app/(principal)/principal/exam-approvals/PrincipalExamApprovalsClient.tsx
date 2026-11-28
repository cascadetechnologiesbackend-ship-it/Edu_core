"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { decideExamApprovalAction } from "./actions";

interface ExamApprovalQueueItem {
  id: string;
  name: string;
  examSeriesType: string;
  approvalStatus: string;
  submittedAt: string | null;
  scheduledApprovalAt: string | null;
  snapshot: {
    papersCount?: number;
    startDate?: string;
    endDate?: string;
    attendanceBelow75Count?: number;
    cwsnStudentsCount?: number;
  };
}

export default function PrincipalExamApprovalsClient({
  items,
}: {
  items: ExamApprovalQueueItem[];
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [scheduleDateTimes, setScheduleDateTimes] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function handleApproveNow(examId: string) {
    setBusyId(examId);
    setBanner(null);
    const res = await decideExamApprovalAction({ examId, action: "APPROVE_NOW" });
    setBusyId(null);
    if (!res.success) {
      setBanner({ type: "err", text: res.error });
      return;
    }
    setBanner({ type: "ok", text: res.finishedMessage });
    router.refresh();
  }

  async function handleSchedule(examId: string) {
    const dt = scheduleDateTimes[examId];
    if (!dt) {
      setBanner({ type: "err", text: "Please select a future date and time." });
      return;
    }
    setBusyId(examId);
    setBanner(null);
    const iso = new Date(dt).toISOString();
    const res = await decideExamApprovalAction({
      examId,
      action: "SCHEDULE",
      scheduledApprovalAt: iso,
    });
    setBusyId(null);
    if (!res.success) {
      setBanner({ type: "err", text: res.error });
      return;
    }
    setBanner({ type: "ok", text: res.finishedMessage });
    router.refresh();
  }

  async function handleReject(examId: string) {
    const reason = window.prompt("Rejection reason (min 5 characters):");
    if (!reason) return;
    setBusyId(examId);
    setBanner(null);
    const res = await decideExamApprovalAction({
      examId,
      action: "REJECT",
      rejectionReason: reason,
    });
    setBusyId(null);
    if (!res.success) {
      setBanner({ type: "err", text: res.error });
      return;
    }
    setBanner({ type: "ok", text: res.finishedMessage });
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Approve exam schedules</h1>
        <p className="text-sm text-slate-600">
          Review submitted datesheet snapshots, CWSN room buffers, and 75% attendance pre-warnings before publishing.
        </p>
      </div>

      {banner && (
        <div
          className={`rounded-lg border p-4 text-sm ${
            banner.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900"
              : "border-red-300 bg-red-50 text-red-800"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="space-y-4">
        {items.map((item) => (
          <div
            key={item.id}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{item.name}</h2>
                <p className="text-xs text-slate-500">
                  Series: {item.examSeriesType} | Status: {item.approvalStatus}
                  {item.scheduledApprovalAt
                    ? ` | Scheduled: ${item.scheduledApprovalAt.slice(0, 16)}`
                    : ""}
                </p>
              </div>
              <Link
                href={`/exams/schedule/datesheet/${item.id}`}
                className="text-xs font-semibold text-blue-700 hover:underline"
              >
                Preview Datesheet &amp; PDF
              </Link>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-slate-500">Scheduled Papers</p>
                <p className="text-base font-bold text-slate-900">
                  {item.snapshot.papersCount ?? 0}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-slate-500">Exam Window</p>
                <p className="font-semibold text-slate-900">
                  {item.snapshot.startDate || "—"} to {item.snapshot.endDate || "—"}
                </p>
              </div>
              <div className="rounded-lg bg-amber-50 p-3">
                <p className="text-amber-700">&lt;75% Attendance Risk</p>
                <p className="text-base font-bold text-amber-900">
                  {item.snapshot.attendanceBelow75Count ?? 0} students
                </p>
              </div>
              <div className="rounded-lg bg-blue-50 p-3">
                <p className="text-blue-700">CWSN Candidates</p>
                <p className="text-base font-bold text-blue-900">
                  {item.snapshot.cwsnStudentsCount ?? 0}
                </p>
              </div>
            </div>

            {item.approvalStatus === "SUBMITTED_FOR_APPROVAL" && (
              <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleApproveNow(item.id)}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  Approve &amp; Publish Now
                </button>

                <div className="flex items-center gap-2">
                  <input
                    type="datetime-local"
                    value={scheduleDateTimes[item.id] || ""}
                    onChange={(e) =>
                      setScheduleDateTimes((prev) => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }))
                    }
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => handleSchedule(item.id)}
                    className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                  >
                    Schedule Approval
                  </button>
                </div>

                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleReject(item.id)}
                  className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  Reject with Reason
                </button>
              </div>
            )}
          </div>
        ))}

        {items.length === 0 && (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No exam schedules pending Principal approval.
          </div>
        )}
      </div>
    </div>
  );
}
