"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  saveClassSubjectLanguageAction,
  upsertCurriculumMappingAction,
} from "./actions";

interface Props {
  initialData: {
    mappings: Array<{
      id: string;
      board: string;
      gradeLevel: number;
      subjectId: string;
      externalCode: string;
      title: string;
      textbook: string | null;
      edition: string | null;
      competencyTags: string[];
    }>;
    subjectRows: Array<{ id: string; name: string; code: string | null }>;
    classRows: Array<{ id: string; displayName: string; gradeLevel: string | null }>;
    csRows: Array<{
      id: string;
      classId: string;
      subjectId: string;
      languageRole: string;
      medium: string | null;
      electiveBlockGroup: string | null;
    }>;
  };
}

export default function CurriculumClient({ initialData }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [board, setBoard] = useState<"CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB">("CBSE");
  const [gradeLevel, setGradeLevel] = useState(6);
  const [subjectId, setSubjectId] = useState(initialData.subjectRows[0]?.id || "");
  const [externalCode, setExternalCode] = useState("");
  const [title, setTitle] = useState("");
  const [textbook, setTextbook] = useState("");
  const [edition, setEdition] = useState("");
  const [tagsRaw, setTagsRaw] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const subjectMap = new Map(initialData.subjectRows.map((s) => [s.id, s.name]));
  const classMap = new Map(initialData.classRows.map((c) => [c.id, c.displayName]));

  function handleAddMapping(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      try {
        await upsertCurriculumMappingAction({
          board,
          gradeLevel,
          subjectId,
          externalCode,
          title,
          textbook: textbook || null,
          edition: edition || null,
          competencyTags: tagsRaw
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
        });
        setExternalCode("");
        setTitle("");
        setMessage("Curriculum mapping saved.");
        router.refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Failed to save mapping.");
      }
    });
  }

  function handleSaveLang(
    csId: string,
    languageRole: "FIRST" | "SECOND" | "THIRD" | "ELECTIVE" | "NONE",
    medium: string | null,
    electiveBlockGroup: string | null,
  ) {
    setMessage(null);
    startTransition(async () => {
      try {
        const res = await saveClassSubjectLanguageAction({
          classSubjectId: csId,
          languageRole,
          medium,
          electiveBlockGroup,
        });
        if (res.validation.warnings.length > 0) {
          setMessage(`Saved with warning: ${res.validation.warnings.join(" ")}`);
        } else {
          setMessage("Language & medium configuration saved.");
        }
        router.refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Failed to save language rule.");
      }
    });
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Map the curriculum</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Configure board chapter codes, textbook editions, competency tags, and three-language roles.
        </p>
      </div>

      {message && (
        <div className="rounded-lg border bg-card p-3 text-sm">{message}</div>
      )}

      <form
        onSubmit={handleAddMapping}
        className="rounded-xl border bg-card p-5 grid grid-cols-1 md:grid-cols-4 gap-3"
      >
        <select
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={board}
          onChange={(e) => setBoard(e.target.value as typeof board)}
        >
          <option value="CBSE">CBSE</option>
          <option value="ICSE">ICSE</option>
          <option value="STATE_BOARD">STATE_BOARD</option>
          <option value="IGCSE">IGCSE</option>
          <option value="IB">IB</option>
        </select>
        <input
          type="number"
          min={0}
          max={12}
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={gradeLevel}
          onChange={(e) => setGradeLevel(Number(e.target.value))}
          placeholder="Grade (0-12)"
        />
        <select
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={subjectId}
          onChange={(e) => setSubjectId(e.target.value)}
        >
          {initialData.subjectRows.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <input
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={externalCode}
          onChange={(e) => setExternalCode(e.target.value)}
          placeholder="Chapter / Unit Code (e.g. NCERT-6-SCI-01)"
          required
        />
        <input
          className="rounded-md border px-3 py-2 text-sm bg-background md:col-span-2"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Curriculum Title"
          required
        />
        <input
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={textbook}
          onChange={(e) => setTextbook(e.target.value)}
          placeholder="Textbook (e.g. NCERT)"
        />
        <input
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={edition}
          onChange={(e) => setEdition(e.target.value)}
          placeholder="Edition (e.g. 2026)"
        />
        <input
          className="rounded-md border px-3 py-2 text-sm bg-background md:col-span-3"
          value={tagsRaw}
          onChange={(e) => setTagsRaw(e.target.value)}
          placeholder="Competency tags (comma separated)"
        />
        <button
          type="submit"
          disabled={isPending || !subjectId}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          {isPending ? "Saving..." : "Add Mapping"}
        </button>
      </form>

      <div className="rounded-xl border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold">Language Formula & Medium Allocation</h2>
        <div className="divide-y">
          {initialData.csRows.map((cs) => (
            <div key={cs.id} className="py-2.5 flex items-center justify-between gap-4 text-sm">
              <div>
                <span className="font-medium">{classMap.get(cs.classId) || "Class"}</span>
                {" — "}
                <span>{subjectMap.get(cs.subjectId) || "Subject"}</span>
                {cs.electiveBlockGroup && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    Block: {cs.electiveBlockGroup}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <select
                  defaultValue={cs.languageRole}
                  onChange={(e) =>
                    handleSaveLang(
                      cs.id,
                      e.target.value as "FIRST" | "SECOND" | "THIRD" | "ELECTIVE" | "NONE",
                      cs.medium,
                      cs.electiveBlockGroup,
                    )
                  }
                  className="rounded border px-2 py-1 text-xs bg-background"
                >
                  <option value="NONE">NONE</option>
                  <option value="FIRST">FIRST</option>
                  <option value="SECOND">SECOND</option>
                  <option value="THIRD">THIRD</option>
                  <option value="ELECTIVE">ELECTIVE</option>
                </select>
                <span className="text-xs text-muted-foreground">
                  {cs.medium || "English"}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold">
          Mapped Curriculum Units ({initialData.mappings.length})
        </h2>
        <div className="divide-y text-sm">
          {initialData.mappings.map((m) => (
            <div key={m.id} className="py-2 flex items-center justify-between">
              <div>
                <span className="font-mono text-xs mr-2">{m.externalCode}</span>
                <span className="font-medium">{m.title}</span>
                <span className="text-xs text-muted-foreground ml-2">
                  ({m.board} · Grade {m.gradeLevel} · {subjectMap.get(m.subjectId) || ""})
                </span>
              </div>
              <div className="text-xs text-muted-foreground">
                {m.textbook || ""} {m.edition ? `(${m.edition})` : ""}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
