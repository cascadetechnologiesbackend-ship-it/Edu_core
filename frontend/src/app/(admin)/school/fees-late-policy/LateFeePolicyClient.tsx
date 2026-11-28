"use client";

import React, { useState } from "react";
import { updateLateFeePolicyAction } from "./actions";

export default function LateFeePolicyClient({
  initialPolicy,
  feeHeads,
}: {
  initialPolicy: {
    graceDays: number;
    mode: "FLAT" | "PERCENT";
    value: number;
    cap: number;
    appliesToHeadIds: string[];
  };
  feeHeads: Array<{ id: string; name: string; headType: string }>;
}) {
  const [graceDays, setGraceDays] = useState(initialPolicy.graceDays);
  const [mode, setMode] = useState<"FLAT" | "PERCENT">(initialPolicy.mode);
  const [value, setValue] = useState(initialPolicy.value);
  const [cap, setCap] = useState(initialPolicy.cap);
  const [appliesToHeadIds, setAppliesToHeadIds] = useState<string[]>(
    initialPolicy.appliesToHeadIds,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  function toggleHead(id: string) {
    setAppliesToHeadIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const res = await updateLateFeePolicyAction({
      graceDays,
      mode,
      value,
      cap,
      appliesToHeadIds,
    });
    setBusy(false);
    setMessage(res.success ? "Late fee policy saved." : res.error);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Configure late fee policy
        </h1>
        <p className="text-sm text-slate-600">
          Single-accrual late fee configuration applied daily after due date + grace days.
        </p>
      </div>

      {message && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
          {message}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-6"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-medium text-slate-700">
              Grace Period (Days)
            </label>
            <input
              type="number"
              min={0}
              max={90}
              value={graceDays}
              onChange={(e) => setGraceDays(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as "FLAT" | "PERCENT")}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="FLAT">Flat Amount (₹)</option>
              <option value="PERCENT">Percentage of Balance (%)</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">
              {mode === "FLAT" ? "Flat Fee (₹)" : "Percentage (%)"}
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={value}
              onChange={(e) => setValue(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">
              Maximum Cap (₹)
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={cap}
              onChange={(e) => setCap(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <span className="block text-sm font-medium text-slate-700 mb-2">
            Applicable Fee Heads (leave empty for all heads)
          </span>
          <div className="flex flex-wrap gap-2">
            {feeHeads.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => toggleHead(h.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  appliesToHeadIds.includes(h.id)
                    ? "border-blue-600 bg-blue-50 text-blue-800"
                    : "border-slate-300 bg-white text-slate-700"
                }`}
              >
                {h.name}
              </button>
            ))}
          </div>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
        >
          {busy ? "Saving..." : "Save Late Fee Policy"}
        </button>
      </form>
    </div>
  );
}
