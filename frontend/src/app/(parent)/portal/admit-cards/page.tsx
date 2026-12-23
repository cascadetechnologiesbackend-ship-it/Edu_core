export const dynamic = "force-dynamic";

import Link from "next/link";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import { FileCheck2 } from "lucide-react";
import {
  PortalAdmitCardView,
  type StudentAdmitCardData,
} from "./PortalAdmitCardView";

export default async function ParentPortalAdmitCardsPage({
  searchParams,
}: {
  searchParams?: { studentId?: string };
}) {
  let data: {
    unauthenticated?: boolean;
    restricted?: boolean;
    cards: StudentAdmitCardData[];
  };
  try {
    data = await serverTrpcQuery(
      "parent.getPortalAdmitCardsData",
      searchParams?.studentId ? { studentId: searchParams.studentId } : undefined,
    );
  } catch {
    data = { unauthenticated: true, cards: [] };
  }

  if (data.unauthenticated) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6 text-center text-xs text-slate-400">
        Please log in to view admit cards.
      </div>
    );
  }

  if (data.restricted) {
    return (
      <div className="space-y-6">
        <div className="space-y-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
              Admit Cards &amp; Hall Tickets
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Download examination hall tickets and verify reporting schedules.
            </p>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar text-xs">
            <Link
              href="/portal"
              className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
            >
              Fees &amp; Dues
            </Link>
            <Link
              href="/portal/report-cards"
              className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
            >
              Report Cards
            </Link>
            <span className="px-3.5 py-2 rounded-xl font-bold bg-indigo-600 text-white shadow-md shadow-indigo-600/30 whitespace-nowrap">
              Admit Cards
            </span>
            <Link
              href="/portal/consent"
              className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
            >
              Consent Center
            </Link>
            <Link
              href="/parent/documents"
              className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
            >
              Documents
            </Link>
            <Link
              href="/portal/rights"
              className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
            >
              Subject Rights
            </Link>
          </div>
        </div>
        <div className="rounded-2xl border border-rose-900/40 bg-rose-950/20 p-6 text-center space-y-2">
          <h2 className="text-base font-bold text-rose-400">Access Restricted</h2>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            No students linked to your account. If you are a parent or student,
            please contact school administration.
          </p>
        </div>
      </div>
    );
  }

  const cards = data.cards || [];

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
            Examination Hall Tickets
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Download and print official admit cards with exam datesheets and instructions.
          </p>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar text-xs">
          <Link
            href="/portal"
            className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
          >
            Fees &amp; Dues
          </Link>
          <Link
            href="/portal/report-cards"
            className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
          >
            Report Cards
          </Link>
          <span className="px-3.5 py-2 rounded-xl font-bold bg-indigo-600 text-white shadow-md shadow-indigo-600/30 whitespace-nowrap">
            Admit Cards
          </span>
          <Link
            href="/portal/consent"
            className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
          >
            Consent Center
          </Link>
          <Link
            href="/parent/documents"
            className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
          >
            Documents
          </Link>
          <Link
            href="/portal/rights"
            className="px-3.5 py-2 rounded-xl font-semibold bg-slate-900 border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap transition"
          >
            Subject Rights
          </Link>
        </div>
      </div>

      {cards.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center space-y-2">
          <FileCheck2 className="w-8 h-8 text-slate-500 mx-auto" />
          <h3 className="font-semibold text-slate-300 text-sm">
            No Scheduled Examinations Found
          </h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            There are currently no active exams with admit cards available for your enrolled students.
          </p>
        </div>
      ) : (
        <PortalAdmitCardView cards={cards} />
      )}
    </div>
  );
}
