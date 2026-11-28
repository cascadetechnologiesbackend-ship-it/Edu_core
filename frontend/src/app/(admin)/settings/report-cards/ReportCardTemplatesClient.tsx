"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveReportCardTemplateAction } from "./actions";

interface Props {
  defaultBoard: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  templates: Array<{
    id: string;
    board: string;
    classCategory: string;
    templateKey: string;
    isDefault: boolean;
  }>;
}

export default function ReportCardTemplatesClient({
  defaultBoard,
  templates,
}: Props) {
  const router = useRouter();
  const [board, setBoard] = useState(defaultBoard);
  const [classCategory, setClassCategory] = useState("SECONDARY");
  const [templateKey, setTemplateKey] = useState<
    | "CBSE_9PT_COSCHOLASTIC"
    | "ICSE_PERCENTAGE_PROJECT"
    | "STATE_MARKS_DIVISION"
    | "IGCSE_GRADES_COURSEWORK"
    | "IB_CRITERION_DP"
    | "PARAKH_HPC"
    | "CUSTOM"
  >("CBSE_9PT_COSCHOLASTIC");
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const res = await saveReportCardTemplateAction({
        board,
        classCategory,
        templateKey,
        layoutJson: {},
        isDefault: true,
      });
      if (res.success) {
        setMessage("Report card template saved as default.");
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
          Configure report card templates
        </h1>
        <p className="text-sm text-slate-600">
          Assign board and class-category report card PDF templates (including NCERT PARAKH HPC).
        </p>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap gap-3 items-center"
      >
        <select
          value={board}
          onChange={(e) => setBoard(e.target.value as typeof board)}
          className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
        >
          {["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"].map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <select
          value={classCategory}
          onChange={(e) => setClassCategory(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
        >
          {["PRE_PRIMARY", "PRIMARY", "MIDDLE", "SECONDARY", "SENIOR_SECONDARY"].map(
            (c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ),
          )}
        </select>
        <select
          value={templateKey}
          onChange={(e) => setTemplateKey(e.target.value as typeof templateKey)}
          className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
        >
          {[
            "CBSE_9PT_COSCHOLASTIC",
            "ICSE_PERCENTAGE_PROJECT",
            "STATE_MARKS_DIVISION",
            "IGCSE_GRADES_COURSEWORK",
            "IB_CRITERION_DP",
            "PARAKH_HPC",
            "CUSTOM",
          ].map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={isPending}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium"
        >
          {isPending ? "Saving..." : "Set Default Template"}
        </button>
      </form>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-medium">Board</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">Template Key</th>
              <th className="px-4 py-3 font-medium">Default</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {templates.map((t) => (
              <tr key={t.id}>
                <td className="px-4 py-2.5">{t.board}</td>
                <td className="px-4 py-2.5">{t.classCategory}</td>
                <td className="px-4 py-2.5 font-mono text-xs">{t.templateKey}</td>
                <td className="px-4 py-2.5 text-xs">
                  {t.isDefault ? "Default" : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
