"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
export type WaitlistDisplayStatus =
  | "WAITING"
  | "OFFERED"
  | "ACCEPTED"
  | "EXPIRED"
  | "WITHDRAWN"
  | string;

export interface WaitlistGradeSummary {
  gradeLevel: string;
  totalCapacity: number;
  activeEnrolledCount: number;
  liveOffersCount: number;
  waitingCount: number;
  openSeats: number;
}

export interface WaitlistEntryItem {
  id: string;
  applicationId: string;
  applicationNumber: string;
  applicantName: string;
  parentMobile: string;
  gradeAppliedFor: string;
  rank: number;
  category: string;
  status: WaitlistDisplayStatus;
  isActive: boolean;
  offeredAt: string | null;
  offerExpiresAt: string | null;
  acceptedAt: string | null;
  createdAt: string;
  applicationStatus: string;
  entranceScore: string | null;
  interviewScore: string | null;
  preferredClassId: string | null;
  preferredSectionId: string | null;
}

export interface WaitlistEligibleApplication {
  applicationId: string;
  applicationNumber: string;
  applicantName: string;
  gradeAppliedFor: string;
  status: string;
}

export interface WaitlistConsoleData {
  academicYearId: string | null;
  waitlistOfferExpiryDays: number;
  gradeSummaries: WaitlistGradeSummary[];
  entries: WaitlistEntryItem[];
  eligibleApplications: WaitlistEligibleApplication[];
}

import {
  addToWaitlistAction,
  expireWaitlistOfferAction,
  offerWaitlistSeatAction,
} from "../[id]/actions";

function formatOfferCountdown(
  status: WaitlistDisplayStatus,
  offerExpiresAt: string | null,
): string {
  if (status === "ACCEPTED") return "Enrolled";
  if (status === "WAITING") return "Awaiting seat";
  if (status === "EXPIRED") {
    return offerExpiresAt
      ? `Expired (${offerExpiresAt.slice(0, 10)})`
      : "Expired";
  }
  if (!offerExpiresAt) return "Active offer";
  const diffMs = new Date(offerExpiresAt).getTime() - Date.now();
  if (diffMs <= 0) return "Expired";
  const days = Math.ceil(diffMs / 86_400_000);
  if (days <= 1) return "Expires within 24h";
  return `${days} days remaining`;
}

export function WaitlistClient({
  initialData,
  initialGrade,
}: {
  initialData: WaitlistConsoleData;
  initialGrade: string;
}) {
  const router = useRouter();
  const [isHindi, setIsHindi] = useState(false);
  const [gradeFilter, setGradeFilter] = useState(initialGrade || "ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | WaitlistDisplayStatus>("ALL");
  const [selectedAppId, setSelectedAppId] = useState(
    initialData.eligibleApplications[0]?.applicationId || "",
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const gradeOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of initialData.gradeSummaries) set.add(s.gradeLevel);
    for (const e of initialData.entries) set.add(e.gradeAppliedFor);
    return Array.from(set).sort();
  }, [initialData.gradeSummaries, initialData.entries]);

  const filteredEntries = useMemo(() => {
    return initialData.entries.filter((e) => {
      if (gradeFilter !== "ALL" && e.gradeAppliedFor !== gradeFilter) return false;
      if (statusFilter !== "ALL" && e.status !== statusFilter) return false;
      return true;
    });
  }, [initialData.entries, gradeFilter, statusFilter]);

  const filteredSummaries = useMemo(() => {
    if (gradeFilter === "ALL") return initialData.gradeSummaries;
    return initialData.gradeSummaries.filter((g) => g.gradeLevel === gradeFilter);
  }, [initialData.gradeSummaries, gradeFilter]);

  const handleAddToWaitlist = async () => {
    if (!selectedAppId) return;
    setBusyId("ADD");
    setFeedback(null);
    try {
      const res = await addToWaitlistAction(selectedAppId);
      if (res.success) {
        setFeedback({
          type: "success",
          text: `Added application to waitlist at Rank #${res.rank}.`,
        });
        router.refresh();
      } else {
        setFeedback({ type: "error", text: res.message || "Unable to waitlist application." });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleOfferSeat = async (waitlistId: string) => {
    setBusyId(waitlistId);
    setFeedback(null);
    try {
      const res = await offerWaitlistSeatAction(waitlistId);
      if (res.success) {
        const expLabel = res.offerExpiresAt
          ? res.offerExpiresAt.slice(0, 10)
          : "upcoming";
        setFeedback({
          type: "success",
          text: `Seat offer issued (expires ${expLabel}).${
            res.seatAvailabilityWarning
              ? " Note: Grade capacity currently shows 0 open seats."
              : ""
          }`,
        });
        router.refresh();
      } else {
        setFeedback({ type: "error", text: res.message || "Offer failed." });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleExpireOffer = async (waitlistId: string) => {
    setBusyId(waitlistId);
    setFeedback(null);
    try {
      const res = await expireWaitlistOfferAction(waitlistId);
      if (res.success) {
        setFeedback({
          type: "success",
          text: "Waitlist offer expired and application marked WITHDRAWN.",
        });
        router.refresh();
      } else {
        setFeedback({ type: "error", text: res.message || "Expiry failed." });
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border/40 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <Link
              href="/admissions"
              prefetch={false}
              className="hover:text-foreground transition-colors"
            >
              Admissions
            </Link>
            <span>/</span>
            <span>Waitlist</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Manage the admission waitlist
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            {isHindi
              ? `सीट रिक्त होने पर प्रतीक्षा सूची में आगे बढ़ाएं (ऑफ़र वैधता: ${initialData.waitlistOfferExpiryDays} दिन)।`
              : `Promote ranked applicants to seat offers and expire stale offers (${initialData.waitlistOfferExpiryDays}-day offer expiry window).`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsHindi((v) => !v)}
            style={{ touchAction: "manipulation" }}
            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-border bg-card text-xs font-semibold text-foreground hover:bg-muted/50 cursor-pointer"
          >
            {isHindi ? "English" : "हिन्दी"}
          </button>
          <Link
            href="/admissions"
            prefetch={false}
            className="min-h-[40px] inline-flex items-center px-3.5 py-2 rounded-xl border border-border bg-card hover:bg-muted/50 text-xs font-semibold text-foreground"
          >
            Back to Admissions
          </Link>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-800 dark:text-emerald-200"
              : "border-red-200 bg-red-50 text-red-700 dark:bg-red-950/30 dark:border-red-800 dark:text-red-300"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Seat Availability Strip */}
      {filteredSummaries.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {filteredSummaries.map((g) => (
            <div
              key={g.gradeLevel}
              className="rounded-2xl border border-border/40 bg-card p-4 space-y-1 shadow-xs"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-foreground">
                  {g.gradeLevel.replace("_", " ")}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold font-mono ${
                    g.openSeats > 0
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {g.openSeats} open
                </span>
              </div>
              <p className="text-xs text-muted-foreground font-mono">
                Cap {g.totalCapacity} &bull; Enrolled {g.activeEnrolledCount} &bull; Live Offers {g.liveOffersCount} &bull; Waiting {g.waitingCount}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Filters & Enqueue Control */}
      <div className="rounded-2xl border border-border/40 bg-card p-4 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">
              Grade Filter
            </label>
            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value)}
              className="rounded-xl border border-border bg-muted/20 px-3 py-2 text-sm text-foreground min-h-[40px]"
            >
              <option value="ALL">All Grades</option>
              {gradeOptions.map((g) => (
                <option key={g} value={g}>
                  {g.replace("_", " ")}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">
              Status
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="rounded-xl border border-border bg-muted/20 px-3 py-2 text-sm text-foreground min-h-[40px]"
            >
              <option value="ALL">All Statuses</option>
              <option value="WAITING">WAITING</option>
              <option value="OFFERED">OFFERED</option>
              <option value="EXPIRED">EXPIRED</option>
              <option value="ACCEPTED">ACCEPTED</option>
            </select>
          </div>
        </div>

        {initialData.eligibleApplications.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Place Eligible Application on Waitlist
              </label>
              <select
                value={selectedAppId}
                onChange={(e) => setSelectedAppId(e.target.value)}
                className="rounded-xl border border-border bg-muted/20 px-3 py-2 text-sm text-foreground min-h-[40px] max-w-xs"
              >
                {initialData.eligibleApplications.map((a) => (
                  <option key={a.applicationId} value={a.applicationId}>
                    {a.applicationNumber} — {a.applicantName} ({a.gradeAppliedFor.replace("_", " ")})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => void handleAddToWaitlist()}
              disabled={busyId === "ADD" || !selectedAppId}
              style={{ touchAction: "manipulation" }}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#007AFF] hover:bg-[#0068DB] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {busyId === "ADD" ? "Adding..." : "+ Add to Waitlist"}
            </button>
          </div>
        )}
      </div>

      {/* Waitlist Table */}
      <div className="rounded-2xl border border-border/40 bg-card overflow-x-auto shadow-xs">
        <table className="w-full text-sm text-left">
          <thead className="bg-muted/30 border-b border-border/40 text-xs text-muted-foreground">
            <tr>
              <th className="py-3 px-4">Rank</th>
              <th className="py-3 px-4">Application</th>
              <th className="py-3 px-4">Applicant</th>
              <th className="py-3 px-4">Grade</th>
              <th className="py-3 px-4">Category</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4">Offer Window</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredEntries.length === 0 ? (
              <tr>
                <td
                  colSpan={8}
                  className="py-10 px-4 text-center text-sm text-muted-foreground"
                >
                  No waitlist entries match this grade filter.
                </td>
              </tr>
            ) : (
              filteredEntries.map((entry) => {
                const badgeClass =
                  entry.status === "OFFERED"
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : entry.status === "ACCEPTED"
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : entry.status === "EXPIRED"
                        ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                        : "bg-blue-500/15 text-blue-700 dark:text-blue-300";

                return (
                  <tr
                    key={entry.id}
                    className="border-b border-border/25 last:border-0 hover:bg-muted/15"
                  >
                    <td className="py-3 px-4 font-mono font-bold">#{entry.rank}</td>
                    <td className="py-3 px-4 font-mono text-xs">
                      <Link
                        href={`/admissions/${entry.applicationId}`}
                        prefetch={false}
                        className="text-[#007AFF] hover:underline"
                      >
                        {entry.applicationNumber}
                      </Link>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-medium text-foreground block">
                        {entry.applicantName}
                      </span>
                      {entry.parentMobile && (
                        <span className="font-mono text-xs text-muted-foreground">
                          {entry.parentMobile}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">{entry.gradeAppliedFor.replace("_", " ")}</td>
                    <td className="py-3 px-4 text-xs">{entry.category}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${badgeClass}`}
                      >
                        {entry.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-muted-foreground">
                      {formatOfferCountdown(entry.status, entry.offerExpiresAt)}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      {entry.status === "WAITING" && (
                        <button
                          type="button"
                          onClick={() => void handleOfferSeat(entry.id)}
                          disabled={busyId === entry.id}
                          style={{ touchAction: "manipulation" }}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#007AFF] hover:bg-[#0068DB] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          {busyId === entry.id ? "Offering..." : "Offer Seat"}
                        </button>
                      )}
                      {entry.status === "OFFERED" && (
                        <>
                          <Link
                            href={`/admissions/${entry.applicationId}`}
                            prefetch={false}
                            className="inline-flex items-center px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground"
                          >
                            Enroll →
                          </Link>
                          <button
                            type="button"
                            onClick={() => void handleExpireOffer(entry.id)}
                            disabled={busyId === entry.id}
                            style={{ touchAction: "manipulation" }}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                          >
                            {busyId === entry.id ? "Expiring..." : "Expire Offer"}
                          </button>
                        </>
                      )}
                      {(entry.status === "EXPIRED" || entry.status === "ACCEPTED") && (
                        <Link
                          href={`/admissions/${entry.applicationId}`}
                          prefetch={false}
                          className="text-xs text-muted-foreground hover:text-foreground underline"
                        >
                          View Application
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
