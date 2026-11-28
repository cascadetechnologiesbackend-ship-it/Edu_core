"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { confirmBoardRollAction, runLocAuditAction } from "./actions";

interface RegView {
  id: string;
  studentName: string;
  admissionNumber: string;
  board: string;
  registrationType: string;
  status: string;
  penNumberSnapshot: string | null;
  apaarReportingStatus: string;
  attendancePercentage: string;
  attendanceGatePassed: boolean;
  boardRollNumber: string | null;
  feeVoucherId: string | null;
}

interface Props {
  academicYears: Array<{ id: string; label: string; isActive: boolean }>;
  classes: Array<{ id: string; displayName: string }>;
  registrations: RegView[];
}

export default function LocRegistrationClient({
  academicYears,
  classes,
  registrations,
}: Props) {
  const router = useRouter();
  const [ayId, setAyId] = useState(
    academicYears.find((y) => y.isActive)?.id || academicYears[0]?.id || "",
  );
  const [classId, setClassId] = useState(classes[0]?.id || "");
  const [regType, setRegType] = useState<
    | "CLASS_9_11_REG"
    | "CLASS_10_LOC"
    | "CLASS_12_LOC"
    | "CLASS_X_SECOND_BOARD"
    | "CLASS_XII_SUPPLEMENTARY"
  >("CLASS_10_LOC");
  const [rollInputs, setRollInputs] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleAudit() {
    if (!ayId || !classId) return;
    setMessage(null);
    startTransition(async () => {
      const res = await runLocAuditAction({
        academicYearId: ayId,
        classId,
        registrationType: regType,
      });
      if (res.success) {
        setMessage(`LOC pre-submission audit completed for ${res.count} candidate(s).`);
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  function handleConfirm(regId: string) {
    const roll = rollInputs[regId]?.trim();
    if (!roll) return;
    setMessage(null);
    startTransition(async () => {
      const res = await confirmBoardRollAction({
        registrationId: regId,
        boardRollNumber: roll,
      });
      if (res.success) {
        setMessage(`Confirmed board roll number ${roll}.`);
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Manage board registrations &amp; LOC
        </h1>
        <p className="text-sm text-slate-600">
          Run pre-submission audits (PEN, 75% attendance, APAAR consent status) and confirm board roll numbers.
        </p>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap gap-3 items-center">
        <select
          value={ayId}
          onChange={(e) => setAyId(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
        >
          {academicYears.map((y) => (
            <option key={y.id} value={y.id}>
              {y.label}
            </option>
          ))}
        </select>
        <select
          value={classId}
          onChange={(e) => setClassId(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
        >
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.displayName}
            </option>
          ))}
        </select>
        <select
          value={regType}
          onChange={(e) => setRegType(e.target.value as typeof regType)}
          className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
        >
          <option value="CLASS_9_11_REG">Class 9 / 11 Registration</option>
          <option value="CLASS_10_LOC">Class 10 LOC</option>
          <option value="CLASS_12_LOC">Class 12 LOC</option>
          <option value="CLASS_X_SECOND_BOARD">Class X Second Board</option>
          <option value="CLASS_XII_SUPPLEMENTARY">Class XII Supplementary</option>
        </select>
        <button
          type="button"
          disabled={isPending || !ayId || !classId}
          onClick={handleAudit}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium"
        >
          {isPending ? "Auditing..." : "Run LOC Pre-Submission Audit"}
        </button>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-medium">Candidate</th>
              <th className="px-4 py-3 font-medium">Type</th>
              <th className="px-4 py-3 font-medium">PEN</th>
              <th className="px-4 py-3 font-medium">APAAR Status</th>
              <th className="px-4 py-3 font-medium">Attendance</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Board Roll</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {registrations.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-2.5">
                  <div className="font-medium text-slate-900">{r.studentName}</div>
                  <div className="text-xs text-slate-500">{r.admissionNumber}</div>
                </td>
                <td className="px-4 py-2.5 text-xs">{r.registrationType}</td>
                <td className="px-4 py-2.5 font-mono text-xs">
                  {r.penNumberSnapshot || "MISSING"}
                </td>
                <td className="px-4 py-2.5 text-xs">{r.apaarReportingStatus}</td>
                <td className="px-4 py-2.5 text-xs">
                  {r.attendancePercentage}%{" "}
                  {r.attendanceGatePassed ? "✅" : "⚠️ <75%"}
                </td>
                <td className="px-4 py-2.5 text-xs font-medium">{r.status}</td>
                <td className="px-4 py-2.5">
                  {r.boardRollNumber ? (
                    <span className="font-mono text-xs font-semibold">
                      {r.boardRollNumber}
                    </span>
                  ) : (
                    <div className="flex gap-1">
                      <input
                        type="text"
                        placeholder="Roll No"
                        value={rollInputs[r.id] || ""}
                        onChange={(e) =>
                          setRollInputs({ ...rollInputs, [r.id]: e.target.value })
                        }
                        className="px-2 py-1 rounded border border-slate-300 text-xs w-24"
                      />
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleConfirm(r.id)}
                        className="px-2 py-1 rounded bg-emerald-600 text-white text-xs"
                      >
                        Confirm
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
