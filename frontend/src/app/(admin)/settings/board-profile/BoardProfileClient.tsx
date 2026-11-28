"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveBoardProfileAction, saveClassBoardAction } from "./actions";

type BoardType = "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";

interface Props {
  blueprintVersion: string;
  initialProfile: {
    activeBoard: BoardType;
    udiseCode: string;
    affiliationNumber: string;
    boardSchoolCode: string;
    examCenterCode: string;
    indexNumber: string;
    statePortalCode: string;
    cwsnPortalEnabled: boolean;
    classes: Array<{ id: string; displayName: string }>;
    classBoards: Array<{ classId: string; board: BoardType }>;
  };
}

export default function BoardProfileClient({
  blueprintVersion,
  initialProfile,
}: Props) {
  const router = useRouter();
  const [board, setBoard] = useState<BoardType>(initialProfile.activeBoard);
  const [udiseCode, setUdiseCode] = useState(initialProfile.udiseCode);
  const [affiliationNumber, setAffiliationNumber] = useState(
    initialProfile.affiliationNumber,
  );
  const [boardSchoolCode, setBoardSchoolCode] = useState(
    initialProfile.boardSchoolCode,
  );
  const [examCenterCode, setExamCenterCode] = useState(
    initialProfile.examCenterCode,
  );
  const [indexNumber, setIndexNumber] = useState(initialProfile.indexNumber);
  const [statePortalCode, setStatePortalCode] = useState(
    initialProfile.statePortalCode,
  );
  const [cwsnPortalEnabled, setCwsnPortalEnabled] = useState(
    initialProfile.cwsnPortalEnabled,
  );
  const [stateCode, setStateCode] = useState("KA");
  const [languageRuleMode, setLanguageRuleMode] = useState<"WARN" | "BLOCK">("WARN");
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const classOverrideMap = new Map(
    initialProfile.classBoards.map((cb) => [cb.classId, cb.board]),
  );

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const res = await saveBoardProfileAction({
        board,
        udiseCode: udiseCode || null,
        affiliationNumber: affiliationNumber || null,
        boardSchoolCode: boardSchoolCode || null,
        examCenterCode: examCenterCode || null,
        indexNumber: indexNumber || null,
        statePortalCode: statePortalCode || null,
        cwsnPortalEnabled,
        settings: {
          ...(board === "STATE_BOARD" ? { stateCode } : {}),
          languageRuleMode,
        },
      });
      if (res.success) {
        setMessage("Board profile saved and synced with official documents.");
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  function handleClassBoardChange(classId: string, nextBoard: BoardType) {
    setMessage(null);
    startTransition(async () => {
      const res = await saveClassBoardAction({ classId, board: nextBoard });
      if (res.success) {
        setMessage("Class board linkage updated.");
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Configure the school board profile
          </h1>
          <p className="text-sm text-slate-600">
            Official UDISE, affiliation, and board codes rendered on Hall Tickets, Transfer Certificates, and Datesheets.
          </p>
        </div>
        <span className="px-3 py-1 rounded-full text-xs font-medium bg-indigo-50 text-indigo-800">
          Blueprint v{blueprintVersion}
        </span>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="bg-white rounded-xl border border-slate-200 p-6 space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Primary Board
            </label>
            <select
              value={board}
              onChange={(e) => setBoard(e.target.value as BoardType)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            >
              {["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"].map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              11-Digit UDISE+ Code
            </label>
            <input
              type="text"
              value={udiseCode}
              onChange={(e) => setUdiseCode(e.target.value)}
              placeholder="e.g. 29280601234"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Affiliation Number
            </label>
            <input
              type="text"
              value={affiliationNumber}
              onChange={(e) => setAffiliationNumber(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Board School Code
            </label>
            <input
              type="text"
              value={boardSchoolCode}
              onChange={(e) => setBoardSchoolCode(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Exam Center Code
            </label>
            <input
              type="text"
              value={examCenterCode}
              onChange={(e) => setExamCenterCode(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              State Portal Code (e.g. SATS)
            </label>
            <input
              type="text"
              value={statePortalCode}
              onChange={(e) => setStatePortalCode(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Index Number
            </label>
            <input
              type="text"
              value={indexNumber}
              onChange={(e) => setIndexNumber(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div className="flex items-center gap-2 pt-5">
            <input
              id="cwsnPortal"
              type="checkbox"
              checked={cwsnPortalEnabled}
              onChange={(e) => setCwsnPortalEnabled(e.target.checked)}
            />
            <label htmlFor="cwsnPortal" className="text-sm text-slate-700">
              CWSN Portal Filing Enabled
            </label>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Three-Language Formula Mode (Classes 6-8)
            </label>
            <select
              value={languageRuleMode}
              onChange={(e) =>
                setLanguageRuleMode(e.target.value as "WARN" | "BLOCK")
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            >
              <option value="WARN">WARN (Default)</option>
              <option value="BLOCK">BLOCK Invalid Config</option>
            </select>
          </div>
          {board === "STATE_BOARD" && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                State Pack (SSLC / SSC / HSC)
              </label>
              <select
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                <option value="KA">Karnataka (KSEAB / SATS)</option>
                <option value="MH">Maharashtra (MSBSHSE / SARAL)</option>
                <option value="TN">Tamil Nadu (TNDGE / EMIS)</option>
                <option value="UP">Uttar Pradesh (UPMSP)</option>
                <option value="GJ">Gujarat (GSEB)</option>
                <option value="WB">West Bengal (WBBSE)</option>
              </select>
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={isPending}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
        >
          {isPending ? "Saving..." : "Save Board Profile"}
        </button>
      </form>

      <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">
          Per-Class Board Linkage (Multi-Board Schools)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {initialProfile.classes.map((c) => {
            const current = classOverrideMap.get(c.id) || board;
            return (
              <div
                key={c.id}
                className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between"
              >
                <span className="text-sm font-medium text-slate-800">
                  {c.displayName}
                </span>
                <select
                  value={current}
                  disabled={isPending}
                  onChange={(e) =>
                    handleClassBoardChange(c.id, e.target.value as BoardType)
                  }
                  className="px-2.5 py-1 rounded border border-slate-300 text-xs"
                >
                  {["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
