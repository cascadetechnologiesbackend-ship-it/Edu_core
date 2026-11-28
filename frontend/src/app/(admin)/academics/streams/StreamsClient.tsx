"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { upsertStreamAction } from "./actions";

interface Props {
  initialStreams: Array<{
    id: string;
    code: string;
    name: string;
    description: string | null;
    eligibilityRulesJson: Record<string, unknown>;
    subjects: Array<{ subjectId: string; isCore: boolean }>;
  }>;
  subjects: Array<{ id: string; name: string; code: string | null }>;
}

export default function StreamsClient({ initialStreams, subjects }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [minPct, setMinPct] = useState(60);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  const subjectMap = new Map(subjects.map((s) => [s.id, s.name]));

  function toggleSubject(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      try {
        await upsertStreamAction({
          code,
          name,
          minAggregatePercent: minPct,
          subjects: selectedIds.map((subjectId) => ({ subjectId, isCore: true })),
        });
        setCode("");
        setName("");
        setSelectedIds([]);
        setMessage("Stream saved.");
        router.refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Failed to save stream.");
      }
    });
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Manage senior secondary streams
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Define Class 11-12 streams, core/elective subject combinations, and Class 10 eligibility thresholds.
        </p>
      </div>

      {message && <div className="rounded-lg border bg-card p-3 text-sm">{message}</div>}

      <form onSubmit={handleSave} className="rounded-xl border bg-card p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            className="rounded-md border px-3 py-2 text-sm bg-background"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Code (e.g. SCI-PCM)"
            required
          />
          <input
            className="rounded-md border px-3 py-2 text-sm bg-background"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Stream Name (e.g. Science PCM)"
            required
          />
          <input
            type="number"
            min={0}
            max={100}
            className="rounded-md border px-3 py-2 text-sm bg-background"
            value={minPct}
            onChange={(e) => setMinPct(Number(e.target.value))}
            placeholder="Min Class 10 Aggregate %"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {subjects.map((sub) => (
            <label
              key={sub.id}
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs cursor-pointer"
            >
              <input
                type="checkbox"
                checked={selectedIds.includes(sub.id)}
                onChange={() => toggleSubject(sub.id)}
              />
              {sub.name}
            </label>
          ))}
        </div>

        <button
          type="submit"
          disabled={isPending}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          {isPending ? "Saving..." : "Save Stream"}
        </button>
      </form>

      <div className="space-y-3">
        {initialStreams.map((st) => (
          <div key={st.id} className="rounded-xl border bg-card p-4">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-sm">
                {st.code} — {st.name}
              </div>
              <div className="text-xs text-muted-foreground">
                Min Aggregate:{" "}
                {typeof st.eligibilityRulesJson?.minAggregatePercent === "number"
                  ? `${st.eligibilityRulesJson.minAggregatePercent}%`
                  : "None"}
              </div>
            </div>
            <div className="text-xs text-muted-foreground mt-1.5">
              Subjects:{" "}
              {st.subjects
                .map((s) => subjectMap.get(s.subjectId) || s.subjectId)
                .join(", ") || "None"}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
