"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  generateExamScheduleAction,
  decideProposalAction,
  submitForApprovalAction,
} from "./actions";

interface ProposalRow {
  id: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  proposedDate: string;
  proposedStartTime: string;
  durationMinutes: number;
  status: string;
}

export default function ExamScheduleGeneratorClient({
  examId,
  examName,
  examSeriesType,
  approvalStatus,
  rejectionReason,
  proposals,
  snapshot,
}: {
  examId: string;
  examName: string;
  examSeriesType: string;
  approvalStatus: string;
  rejectionReason: string | null;
  proposals: ProposalRow[];
  snapshot: Record<string, any> | null;
}) {
  const router = useRouter();
  const [minGapDays, setMinGapDays] = useState(1);
  const [defaultStartTime, setDefaultStartTime] = useState("09:00");
  const [defaultDurationMinutes, setDefaultDurationMinutes] = useState(180);
  const [cwsnTurnaroundBufferMinutes, setCwsnTurnaroundBufferMinutes] = useState(15);
  const [lockOnPublish, setLockOnPublish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<any[] | null>(null);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const isFrozen = ["SUBMITTED_FOR_APPROVAL", "APPROVED", "PUBLISHED"].includes(
    approvalStatus,
  );

  async function handleGenerate() {
    setBusy(true);
    setBanner(null);
    const res = await generateExamScheduleAction({
      examId,
      minGapDays,
      defaultStartTime,
      defaultDurationMinutes,
      requiredInvigilatorsPerRoom: 1,
      cwsnTurnaroundBufferMinutes,
    });
    setBusy(false);
    if (!res.success) {
      setBanner({ type: "err", text: res.error });
      return;
    }
    setReport(res.proposals);
    setBanner({
      type: "ok",
      text: `Generated ${res.proposals.length} proposals (${res.conflictsCount} with warnings).`,
    });
    router.refresh();
  }

  async function handleDecide(proposalId: string, decision: "ACCEPTED" | "REJECTED") {
    setBusy(true);
    const res = await decideProposalAction(examId, proposalId, decision);
    setBusy(false);
    if (!res.success) {
      setBanner({ type: "err", text: res.error });
      return;
    }
    router.refresh();
  }

  async function handleSubmit() {
    setBusy(true);
    setBanner(null);
    const res = await submitForApprovalAction(examId, lockOnPublish);
    setBusy(false);
    if (!res.success) {
      setBanner({ type: "err", text: res.error });
      return;
    }
    setBanner({
      type: "ok",
      text: `Submitted for Principal approval (${res.snapshot.papersCount} papers, ${res.snapshot.attendanceBelow75Count} students below 75% attendance).`,
    });
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/exams/schedule" className="text-sm text-blue-700 hover:underline">
            &larr; Back to Exam Schedules
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            Generate Exam Schedule — {examName}
          </h1>
          <p className="text-xs text-slate-600">
            Series: {examSeriesType} | Approval Status: <strong>{approvalStatus}</strong>
          </p>
        </div>

        <Link
          href={`/exams/schedule/datesheet/${examId}`}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          Printable Datesheet &amp; PDF
        </Link>
      </div>

      {rejectionReason && approvalStatus === "REJECTED" && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800">
          <strong>Returned by Principal:</strong> {rejectionReason}
        </div>
      )}

      {snapshot?.attendanceBelow75Count !== undefined && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <strong>75% Attendance Pre-Warning:</strong> {snapshot.attendanceBelow75Count} students
          currently fall below CBSE&apos;s 75% attendance threshold.
        </div>
      )}

      {banner && (
        <div
          className={`rounded-lg border p-3 text-sm ${
            banner.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900"
              : "border-red-300 bg-red-50 text-red-800"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">
          Generator Parameters &amp; CWSN Turnaround Buffer
        </h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <label className="block text-xs font-medium text-slate-700">Min Gap Days</label>
            <input
              type="number"
              min={0}
              max={14}
              value={minGapDays}
              onChange={(e) => setMinGapDays(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Start Time</label>
            <input
              type="time"
              value={defaultStartTime}
              onChange={(e) => setDefaultStartTime(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Duration (min)</label>
            <input
              type="number"
              min={30}
              max={360}
              value={defaultDurationMinutes}
              onChange={(e) => setDefaultDurationMinutes(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              CWSN Turnaround Buffer (min)
            </label>
            <input
              type="number"
              min={0}
              max={60}
              value={cwsnTurnaroundBufferMinutes}
              onChange={(e) => setCwsnTurnaroundBufferMinutes(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            disabled={busy || isFrozen}
            onClick={handleGenerate}
            className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {busy ? "Generating..." : "Generate schedule"}
          </button>

          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={lockOnPublish}
              onChange={(e) => setLockOnPublish(e.target.checked)}
            />
            Lock exam on Principal publish
          </label>

          <button
            type="button"
            disabled={busy || isFrozen}
            onClick={handleSubmit}
            className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            Submit for approval
          </button>
        </div>
      </div>

      {report && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 text-xs">
          <p className="font-semibold text-blue-900 mb-2">
            Latest Solver Buffer &amp; Invigilator Summary
          </p>
          <ul className="space-y-1 text-slate-700">
            {report.map((r, i) => (
              <li key={i}>
                {r.className} {r.subjectCode} ({r.proposedDate}): effective CWSN window{" "}
                {r.effectiveDurationWithCwsnMinutes} min, invigilators {r.invigilatorAvailableCount}/
                {r.invigilatorRequiredCount}
                {r.hasConflict ? ` — ${r.conflictNotes.join("; ")}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 text-left text-xs text-slate-600">
              <th className="border-b border-slate-200 p-3">Class</th>
              <th className="border-b border-slate-200 p-3">Subject</th>
              <th className="border-b border-slate-200 p-3">Date &amp; Time</th>
              <th className="border-b border-slate-200 p-3">Status</th>
              <th className="border-b border-slate-200 p-3">Action</th>
            </tr>
          </thead>
          <tbody>
            {proposals.map((p) => (
              <tr key={p.id} className="border-b border-slate-100">
                <td className="p-3 font-medium">{p.className}</td>
                <td className="p-3">
                  {p.subjectName} ({p.subjectCode})
                </td>
                <td className="p-3">
                  {p.proposedDate} {p.proposedStartTime} ({p.durationMinutes}m)
                </td>
                <td className="p-3 text-xs font-semibold">{p.status}</td>
                <td className="p-3 space-x-2">
                  <button
                    type="button"
                    disabled={busy || isFrozen}
                    onClick={() => handleDecide(p.id, "ACCEPTED")}
                    className="rounded border border-emerald-300 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    disabled={busy || isFrozen}
                    onClick={() => handleDecide(p.id, "REJECTED")}
                    className="rounded border border-red-300 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    Reject
                  </button>
                </td>
              </tr>
            ))}
            {proposals.length === 0 && (
              <tr>
                <td colSpan={5} className="p-6 text-center text-slate-500">
                  Click &ldquo;Generate schedule&rdquo; to create exam schedule proposals.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
