"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  approveMeritListAction,
  createEntranceAssessmentAction,
} from "./actions";

interface Props {
  userRole: string;
  initialData: {
    years: Array<{ id: string; label: string; isActive: boolean }>;
    assessments: Array<{
      id: string;
      title: string;
      gradeLevel: string;
      assessmentDate: string;
      status: string;
    }>;
    apps: Array<{
      id: string;
      applicationNumber: string;
      gradeAppliedFor: string;
      status: string;
      entranceScore: string | null;
      interviewScore: string | null;
      meritRank: number | null;
    }>;
  };
}

export default function EntranceClient({ userRole, initialData }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const activeYear =
    initialData.years.find((y) => y.isActive) || initialData.years[0];
  const [title, setTitle] = useState("");
  const [gradeLevel, setGradeLevel] = useState("CLASS_1");
  const [assessmentDate, setAssessmentDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [message, setMessage] = useState<string | null>(null);

  const canApprove = userRole === "PRINCIPAL" || userRole === "SUPER_ADMIN";

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeYear) return;
    setMessage(null);
    startTransition(async () => {
      try {
        await createEntranceAssessmentAction({
          academicYearId: activeYear.id,
          gradeLevel,
          title,
          assessmentDate,
        });
        setTitle("");
        setMessage("Entrance assessment created.");
        router.refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Failed to create assessment.");
      }
    });
  }

  function handleApprove(assessmentId: string) {
    setMessage(null);
    startTransition(async () => {
      try {
        const res = await approveMeritListAction(assessmentId, 20);
        setMessage(
          `Merit list approved: ${res.offeredCount} offered, ${res.waitlistedCount} waitlisted.`,
        );
        router.refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Failed to approve merit list.");
      }
    });
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Evaluate entrance tests and release merit list
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Score entrance &amp; interview rounds (70/30 default) and release Principal-approved merit offers.
        </p>
      </div>

      {message && <div className="rounded-lg border bg-card p-3 text-sm">{message}</div>}

      <form
        onSubmit={handleCreate}
        className="rounded-xl border bg-card p-4 grid grid-cols-1 md:grid-cols-4 gap-3"
      >
        <input
          className="rounded-md border px-3 py-2 text-sm bg-background md:col-span-2"
          placeholder="Assessment Title (e.g. Class 1 Entrance 2026)"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
        <input
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={gradeLevel}
          onChange={(e) => setGradeLevel(e.target.value)}
        />
        <input
          type="date"
          className="rounded-md border px-3 py-2 text-sm bg-background"
          value={assessmentDate}
          onChange={(e) => setAssessmentDate(e.target.value)}
        />
        <button
          type="submit"
          disabled={isPending || !activeYear}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          {isPending ? "Saving..." : "Create Assessment"}
        </button>
      </form>

      <div className="space-y-3">
        {initialData.assessments.map((a) => (
          <div
            key={a.id}
            className="rounded-xl border bg-card p-4 flex items-center justify-between"
          >
            <div>
              <div className="font-semibold text-sm">{a.title}</div>
              <div className="text-xs text-muted-foreground">
                {a.gradeLevel} · {a.assessmentDate} · Status: {a.status}
              </div>
            </div>
            {canApprove && a.status !== "MERIT_APPROVED" && (
              <button
                type="button"
                disabled={isPending}
                onClick={() => handleApprove(a.id)}
                className="rounded-md bg-emerald-600 text-white px-3 py-1.5 text-xs font-medium"
              >
                Approve &amp; Release Merit List
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
