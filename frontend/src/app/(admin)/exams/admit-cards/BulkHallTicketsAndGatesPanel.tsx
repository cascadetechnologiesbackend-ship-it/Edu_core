"use client";

import React, { useEffect, useState, useTransition } from "react";
import {
  CheckCircle2,
  Download,
  FileArchive,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  Play,
  Loader2,
  Users,
} from "lucide-react";
import {
  evaluateClassEligibilityAction,
  getHallTicketZipDownloadUrlAction,
  listHallTicketJobsAction,
  recordAttendanceCondonationAction,
  retryFailedHallTicketRowsAction,
  startBulkHallTicketJobAction,
} from "../actions/seatingActions";
import type { HallTicketEligibilityResult } from "@/lib/hallTicketEligibility";

export interface BulkHallTicketJobItem {
  id: string;
  classId: string;
  status: "QUEUED" | "PROCESSING" | "DONE" | "FAILED";
  totalStudents: number;
  processedCount: number;
  failedCount: number;
  zipS3Key: string | null;
  errorLog: unknown;
  createdAt: string;
}

export interface AdmitCardHoldDetail {
  id: string;
  holdCategory: "FEE_DUES" | "ATTENDANCE_BELOW_75" | "OTHER";
  reason: string;
  attendancePercentage: string | null;
  condonationStatus:
    | "NONE"
    | "SCHOOL_INTERNAL_APPROVED"
    | "BOARD_CONDONATION_REF_LOGGED";
  condonationRef: string | null;
  releasedAt: string | null;
}

export function BulkHallTicketsAndGatesPanel({
  examId,
  isBoardExam,
  isPrincipalOrSuperAdmin,
  classes,
  initialJobs,
  students,
  onEligibilityLoaded,
}: {
  examId: string;
  isBoardExam: boolean;
  isPrincipalOrSuperAdmin: boolean;
  classes: Array<{ id: string; displayName: string }>;
  initialJobs: BulkHallTicketJobItem[];
  students: Array<{
    id: string;
    name: string;
    admissionNumber: string;
    classId: string | null;
    className: string;
    holds?: AdmitCardHoldDetail[];
  }>;
  onEligibilityLoaded?: (items: HallTicketEligibilityResult[]) => void;
}) {
  const [selectedClassId, setSelectedClassId] = useState(classes[0]?.id ?? "");
  const [jobs, setJobs] = useState<BulkHallTicketJobItem[]>(initialJobs);
  const [eligibilityRows, setEligibilityRows] = useState<
    HallTicketEligibilityResult[]
  >([]);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  // Condonation Modal State (Principal-only)
  const [condonationStudent, setCondonationStudent] = useState<{
    studentId: string;
    name: string;
    attendancePct: number | null;
  } | null>(null);
  const [condonationStatus, setCondonationStatus] = useState<
    "SCHOOL_INTERNAL_APPROVED" | "BOARD_CONDONATION_REF_LOGGED"
  >(isBoardExam ? "BOARD_CONDONATION_REF_LOGGED" : "SCHOOL_INTERNAL_APPROVED");
  const [condonationRef, setCondonationRef] = useState("");
  const [condonationReason, setCondonationReason] = useState("");

  const hasActiveJob = jobs.some(
    (j) => j.status === "QUEUED" || j.status === "PROCESSING",
  );

  useEffect(() => {
    if (!hasActiveJob || !examId) return;
    const timer = setInterval(() => {
      void listHallTicketJobsAction({ examId }).then((res) => {
        if (res.success) {
          setJobs(
            res.data.map((j) => ({
              id: j.id,
              classId: j.classId,
              status: j.status,
              totalStudents: j.totalStudents,
              processedCount: j.processedCount,
              failedCount: j.failedCount,
              zipS3Key: j.zipS3Key ?? null,
              errorLog: j.errorLog,
              createdAt:
                j.createdAt instanceof Date
                  ? j.createdAt.toISOString()
                  : String(j.createdAt),
            })),
          );
        }
      });
    }, 2500);
    return () => clearInterval(timer);
  }, [hasActiveJob, examId]);

  const classNameMap = new Map(classes.map((c) => [c.id, c.displayName]));

  const handleEvaluateClass = (persistHolds: boolean) => {
    if (!selectedClassId || !examId) return;
    setStatusMessage(null);
    startTransition(async () => {
      const res = await evaluateClassEligibilityAction({
        examId,
        classId: selectedClassId,
        persistHolds,
      });
      if (!res.success) {
        setStatusMessage({ type: "error", text: res.message });
        return;
      }
      setEligibilityRows(res.data);
      onEligibilityLoaded?.(res.data);
      const blocked = res.data.filter((r) => !r.eligible).length;
      setStatusMessage({
        type: "success",
        text: `Evaluated ${res.data.length} students (${res.data.length - blocked} eligible, ${blocked} held/blocked).`,
      });
    });
  };

  const handleStartBulkZip = () => {
    if (!selectedClassId || !examId) return;
    setStatusMessage(null);
    startTransition(async () => {
      const res = await startBulkHallTicketJobAction({
        examId,
        classId: selectedClassId,
      });
      if (!res.success) {
        setStatusMessage({ type: "error", text: res.message });
        return;
      }
      setJobs((prev) => [
        {
          id: res.data.id,
          classId: res.data.classId,
          status: res.data.status,
          totalStudents: res.data.totalStudents,
          processedCount: res.data.processedCount,
          failedCount: res.data.failedCount,
          zipS3Key: res.data.zipS3Key ?? null,
          errorLog: res.data.errorLog,
          createdAt: new Date(res.data.createdAt).toISOString(),
        },
        ...prev,
      ]);
      setStatusMessage({
        type: "success",
        text: "Bulk Hall Ticket PDF ZIP job started cleanly.",
      });
    });
  };

  const handleDownloadZip = (jobId: string) => {
    setStatusMessage(null);
    startTransition(async () => {
      const res = await getHallTicketZipDownloadUrlAction({ jobId });
      if (!res.success) {
        setStatusMessage({ type: "error", text: res.message });
        return;
      }
      window.open(res.data.url, "_blank", "noopener,noreferrer");
    });
  };

  const handleRetryFailed = (jobId: string) => {
    setStatusMessage(null);
    startTransition(async () => {
      const res = await retryFailedHallTicketRowsAction({ jobId });
      if (!res.success) {
        setStatusMessage({ type: "error", text: res.message });
        return;
      }
      setStatusMessage({
        type: "success",
        text: "Retry queued to rebuild complete class ZIP after clearing holds.",
      });
      const listRes = await listHallTicketJobsAction({ examId });
      if (listRes.success) {
        setJobs(
          listRes.data.map((j) => ({
            id: j.id,
            classId: j.classId,
            status: j.status,
            totalStudents: j.totalStudents,
            processedCount: j.processedCount,
            failedCount: j.failedCount,
            zipS3Key: j.zipS3Key ?? null,
            errorLog: j.errorLog,
            createdAt: new Date(j.createdAt).toISOString(),
          })),
        );
      }
    });
  };

  const handleSubmitCondonation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!condonationStudent) return;
    setStatusMessage(null);
    startTransition(async () => {
      const res = await recordAttendanceCondonationAction({
        examId,
        studentId: condonationStudent.studentId,
        condonationStatus,
        condonationRef:
          condonationStatus === "BOARD_CONDONATION_REF_LOGGED"
            ? condonationRef
            : null,
        condonationReason,
      });
      if (!res.success) {
        setStatusMessage({ type: "error", text: res.message });
        return;
      }
      setCondonationStudent(null);
      setCondonationRef("");
      setCondonationReason("");
      setStatusMessage({
        type: "success",
        text: "Attendance condonation recorded & audit-logged.",
      });
      if (selectedClassId) {
        handleEvaluateClass(false);
      }
    });
  };

  const lowAttendanceOrHeldStudents = eligibilityRows.filter(
    (r) =>
      r.attendanceStatus === "BELOW_THRESHOLD" ||
      r.attendanceStatus === "CONDONED" ||
      !r.eligible,
  );
  const studentNameMap = new Map(students.map((s) => [s.id, s.name]));

  return (
    <div className="bg-card rounded-2xl border border-gray-200 dark:border-border/40 p-6 shadow-xs space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 dark:border-border/40 pb-4">
        <div className="flex items-center gap-2">
          <FileArchive className="w-5 h-5 text-indigo-500" />
          <div>
            <h2 className="font-bold text-base text-gray-900 dark:text-white">
              Hall Ticket PDFs, Eligibility &amp; Bulk ZIP Generator
            </h2>
            <p className="text-xs text-gray-500">
              Batch-evaluate 75% attendance + fee gates per class, record Principal/Board condonation, and generate 1-hour S3 class ZIP bundles.
            </p>
          </div>
        </div>
        {isBoardExam ? (
          <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 text-xs font-bold">
            Board-Mapped Exam (Board Condonation Ref Required)
          </span>
        ) : null}
      </div>

      {statusMessage ? (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center gap-2 ${
            statusMessage.type === "error"
              ? "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
              : "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
          }`}
        >
          {statusMessage.type === "error" ? (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      ) : null}

      <div className="flex flex-col md:flex-row md:items-end gap-3">
        <div className="flex-1 max-w-xs">
          <label className="block text-xs font-semibold text-gray-700 dark:text-muted-foreground mb-1">
            Target Class
          </label>
          <select
            value={selectedClassId}
            onChange={(e) => setSelectedClassId(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-slate-900 text-sm dark:text-white"
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          disabled={isPending || !selectedClassId}
          onClick={() => handleEvaluateClass(true)}
          className="h-10 px-4 rounded-xl border border-indigo-300 text-indigo-700 dark:border-indigo-700 dark:text-indigo-300 text-xs font-bold hover:bg-indigo-50 dark:hover:bg-indigo-950/40 inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Users className="w-4 h-4" />
          Evaluate Eligibility &amp; Sync Holds
        </button>

        <button
          type="button"
          disabled={isPending || !selectedClassId}
          onClick={handleStartBulkZip}
          className="h-10 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Play className="w-4 h-4" />
          Generate Bulk Hall Tickets (ZIP)
        </button>
      </div>

      {/* Evaluated Class Attendance / Hold Chips */}
      {lowAttendanceOrHeldStudents.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
            Attendance &amp; Eligibility Exceptions ({lowAttendanceOrHeldStudents.length})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {lowAttendanceOrHeldStudents.map((r) => (
              <div
                key={r.studentId}
                className="rounded-xl border border-gray-200 dark:border-border/40 p-3 flex items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-bold text-gray-900 dark:text-white truncate">
                    {studentNameMap.get(r.studentId) || r.admissionNumber || r.studentId}
                  </div>
                  <div className="text-[11px] text-gray-500">
                    Attendance:{" "}
                    {r.attendancePercentage != null
                      ? `${r.attendancePercentage.toFixed(1)}%`
                      : "NO_ATTENDANCE_DATA"}{" "}
                    &bull; Due: ₹{r.unpaidBalance.toFixed(2)}
                  </div>
                  <div className="flex items-center gap-1 flex-wrap">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.eligible
                          ? r.watermarkTexts.length > 0
                            ? "bg-amber-100 text-amber-800"
                            : "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      {r.eligible
                        ? r.watermarkTexts.length > 0
                          ? r.watermarkTexts.join(", ")
                          : "CLEAR"
                        : r.blockedCategories.join(", ")}
                    </span>
                    {r.condonationStatus !== "NONE" ? (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                        {r.condonationStatus}
                        {r.condonationRef ? ` (${r.condonationRef})` : ""}
                      </span>
                    ) : null}
                  </div>
                </div>

                {isPrincipalOrSuperAdmin &&
                r.attendanceStatus === "BELOW_THRESHOLD" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCondonationStatus(
                        isBoardExam
                          ? "BOARD_CONDONATION_REF_LOGGED"
                          : "SCHOOL_INTERNAL_APPROVED",
                      );
                      setCondonationStudent({
                        studentId: r.studentId,
                        name:
                          studentNameMap.get(r.studentId) ||
                          r.admissionNumber ||
                          "Student",
                        attendancePct: r.attendancePercentage,
                      });
                    }}
                    className="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Condone Attendance
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Bulk Jobs Progress List */}
      {jobs.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
            Bulk ZIP Generation Jobs ({jobs.length})
          </h3>
          <div className="space-y-2">
            {jobs.map((job) => (
              <div
                key={job.id}
                className="rounded-xl border border-gray-200 dark:border-border/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-gray-900 dark:text-white">
                      {classNameMap.get(job.classId) || "Class"}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        job.status === "DONE"
                          ? "bg-emerald-100 text-emerald-800"
                          : job.status === "FAILED"
                            ? "bg-rose-100 text-rose-800"
                            : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {(job.status === "QUEUED" || job.status === "PROCESSING") && (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      )}
                      {job.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-gray-500">
                    Processed: {job.processedCount}/{job.totalStudents} &bull;{" "}
                    Held/Failed: {job.failedCount}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {job.failedCount > 0 ? (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleRetryFailed(job.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-400 text-amber-700 dark:text-amber-300 font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry Failed &amp; Rebuild ZIP
                    </button>
                  ) : null}

                  {job.status === "DONE" && job.zipS3Key ? (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleDownloadZip(job.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download ZIP (1h)
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Principal / Board Attendance Condonation Modal */}
      {condonationStudent ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-card rounded-2xl border border-gray-200 dark:border-border/40 max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-gray-900 dark:text-white">
              Principal Attendance Condonation
            </h3>
            <p className="text-xs text-gray-600 dark:text-gray-300">
              Student: <strong>{condonationStudent.name}</strong> (
              {condonationStudent.attendancePct != null
                ? `${condonationStudent.attendancePct.toFixed(1)}%`
                : "N/A"}
              )
            </p>
            <form onSubmit={handleSubmitCondonation} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">
                  Condonation Mode
                </label>
                <select
                  value={condonationStatus}
                  onChange={(e) =>
                    setCondonationStatus(
                      e.target.value as
                        | "SCHOOL_INTERNAL_APPROVED"
                        | "BOARD_CONDONATION_REF_LOGGED",
                    )
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-gray-300 dark:border-border/40 bg-white dark:bg-slate-900"
                >
                  {!isBoardExam ? (
                    <option value="SCHOOL_INTERNAL_APPROVED">
                      Principal Internal Condonation (SCHOOL_INTERNAL_APPROVED)
                    </option>
                  ) : null}
                  <option value="BOARD_CONDONATION_REF_LOGGED">
                    Board / RO Condonation Ref Logged (BOARD_CONDONATION_REF_LOGGED)
                  </option>
                </select>
              </div>

              {condonationStatus === "BOARD_CONDONATION_REF_LOGGED" ? (
                <div>
                  <label className="block font-semibold mb-1">
                    Board / RO Approval Reference *
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="e.g., CBSE/RO-DEL/2026/COND-418"
                    value={condonationRef}
                    onChange={(e) => setCondonationRef(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-gray-300 dark:border-border/40 bg-white dark:bg-slate-900"
                  />
                </div>
              ) : null}

              <div>
                <label className="block font-semibold mb-1">
                  Justification / Medical Reason *
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  placeholder="Enter documented medical/special leave reason..."
                  value={condonationReason}
                  onChange={(e) => setCondonationReason(e.target.value)}
                  className="w-full p-2.5 rounded-lg border border-gray-300 dark:border-border/40 bg-white dark:bg-slate-900"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCondonationStudent(null)}
                  className="px-3.5 py-2 rounded-lg border border-gray-300 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
                >
                  Approve Condonation
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
