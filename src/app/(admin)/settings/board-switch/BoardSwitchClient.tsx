"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { executeBoardSwitchAction, previewBoardSwitchAction } from "./actions";

interface Props {
  currentBoard: string;
  futureYears: Array<{ id: string; label: string; startDate: string; endDate: string }>;
  canApprove: boolean;
}

export default function BoardSwitchClient({
  currentBoard,
  futureYears,
  canApprove,
}: Props) {
  const router = useRouter();
  const [targetYearId, setTargetYearId] = useState(futureYears[0]?.id || "");
  const [targetBoard, setTargetBoard] = useState<
    "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB"
  >("ICSE");
  const [diff, setDiff] = useState<{
    newExamTypes: string[];
    newCocurricular: string[];
    termCount: number;
    blueprintVersion: string;
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handlePreview() {
    if (!targetYearId) return;
    setMessage(null);
    startTransition(async () => {
      const res = await previewBoardSwitchAction({
        targetAcademicYearId: targetYearId,
        targetBoard,
      });
      if (res.success) {
        setDiff(res.diff);
      } else {
        setMessage(res.error);
      }
    });
  }

  function handleExecute() {
    if (!targetYearId) return;
    setMessage(null);
    startTransition(async () => {
      const res = await executeBoardSwitchAction({
        targetAcademicYearId: targetYearId,
        targetBoard,
      });
      if (res.success) {
        setMessage(
          `Board switch to ${targetBoard} scheduled for ${res.scheduled.targetAcademicYearLabel}. Active year untouched.`,
        );
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Change the school board
        </h1>
        <p className="text-sm text-slate-600">
          Schedule a board transition strictly for a future academic year. Current board ({currentBoard}) and active-year data remain untouched.
        </p>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Target Future Academic Year
            </label>
            <select
              value={targetYearId}
              onChange={(e) => setTargetYearId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            >
              {futureYears.length === 0 ? (
                <option value="">No future inactive academic years found</option>
              ) : (
                futureYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.label} ({y.startDate} to {y.endDate})
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Target Board
            </label>
            <select
              value={targetBoard}
              onChange={(e) =>
                setTargetBoard(
                  e.target.value as
                    | "CBSE"
                    | "ICSE"
                    | "STATE_BOARD"
                    | "IGCSE"
                    | "IB",
                )
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            >
              {["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"].map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={isPending || !targetYearId}
            onClick={handlePreview}
            className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
          >
            Preview Blueprint Diff
          </button>
          {canApprove && (
            <button
              type="button"
              disabled={isPending || !targetYearId || !diff}
              onClick={handleExecute}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium disabled:opacity-50"
            >
              Approve & Schedule Switch
            </button>
          )}
        </div>

        {diff && (
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-sm space-y-2">
            <div className="font-semibold text-slate-900">
              Diff Preview (Blueprint v{diff.blueprintVersion})
            </div>
            <div>New Exam Types: {diff.newExamTypes.join(", ") || "None"}</div>
            <div>
              New Co-Curricular Areas: {diff.newCocurricular.join(", ") || "None"}
            </div>
            <div>Term Plan Count: {diff.termCount}</div>
          </div>
        )}
      </div>
    </div>
  );
}
