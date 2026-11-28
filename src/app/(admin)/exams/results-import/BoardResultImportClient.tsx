"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  commitBoardResultImportAction,
  uploadBoardResultFileAction,
} from "./actions";

interface ImportBatchView {
  id: string;
  importBatchId: string;
  fileName: string;
  status: string;
  rowCount: number;
}

interface Props {
  defaultBoard: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  academicYears: Array<{ id: string; label: string; isActive: boolean }>;
  classes: Array<{ id: string; displayName: string }>;
  imports: ImportBatchView[];
  canCommit: boolean;
}

export default function BoardResultImportClient({
  defaultBoard,
  academicYears,
  classes,
  imports,
  canCommit,
}: Props) {
  const router = useRouter();
  const [ayId, setAyId] = useState(
    academicYears.find((y) => y.isActive)?.id || academicYears[0]?.id || "",
  );
  const [classId, setClassId] = useState(classes[0]?.id || "");
  const [gradeNumber, setGradeNumber] = useState(10);
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    setMessage(null);
    startTransition(async () => {
      const res = await uploadBoardResultFileAction(formData);
      if (res.success) {
        setMessage(`Staged ${res.rowCount} board result row(s) for review.`);
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  function handleCommit(importId: string) {
    setMessage(null);
    startTransition(async () => {
      const res = await commitBoardResultImportAction({
        importId,
        board: defaultBoard,
        gradeNumber,
      });
      if (res.success) {
        setMessage(
          `Committed ${res.committedCount} result(s); ${res.compartmentFlaggedCount} flagged for compartment/supplementary.`,
        );
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Import external board results
        </h1>
        <p className="text-sm text-slate-600">
          Upload CSV/XLSX board gazettes, match by Roll/PEN + DOB + Name Hash, and commit (PRINCIPAL / SUPER_ADMIN only).
        </p>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      <form
        onSubmit={handleUpload}
        className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap gap-3 items-center"
      >
        <select
          name="academicYearId"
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
          name="classId"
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
        <input
          type="number"
          min={1}
          max={12}
          value={gradeNumber}
          onChange={(e) => setGradeNumber(Number(e.target.value))}
          className="w-20 px-3 py-2 rounded-lg border border-slate-300 text-sm"
          title="Grade Number (10 or 12)"
        />
        <input type="file" name="file" accept=".csv,.xlsx,.xls" required className="text-sm" />
        <button
          type="submit"
          disabled={isPending}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium"
        >
          {isPending ? "Uploading..." : "Stage Result File"}
        </button>
      </form>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-medium">Batch</th>
              <th className="px-4 py-3 font-medium">File</th>
              <th className="px-4 py-3 font-medium">Rows</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {imports.map((imp) => (
              <tr key={imp.id}>
                <td className="px-4 py-2.5 font-mono text-xs">{imp.importBatchId}</td>
                <td className="px-4 py-2.5">{imp.fileName}</td>
                <td className="px-4 py-2.5">{imp.rowCount}</td>
                <td className="px-4 py-2.5 text-xs font-medium">{imp.status}</td>
                <td className="px-4 py-2.5 text-right">
                  {imp.status !== "COMMITTED" && canCommit && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleCommit(imp.id)}
                      className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-medium"
                    >
                      Commit Results
                    </button>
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
