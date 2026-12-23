import { Metadata } from "next";
import { redirect } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import { TeacherPTMClient } from "./TeacherPTMClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "PTM Slot Schedule | Educator PWA",
  description: "View booked parent slots and mark meetings completed.",
};

export default async function TeacherPTMPage() {
  let ptmEventSummaries: any[] = [];
  let initialSlots: any[] = [];
  let firstEventId = "";

  try {
    const data = await serverTrpcQuery<{
      ptmEventSummaries: any[];
      firstEventId: string;
      initialSlots: any[];
    }>("teacher.getPtmPage");
    ptmEventSummaries = data.ptmEventSummaries || [];
    firstEventId = data.firstEventId || "";
    initialSlots = data.initialSlots || [];
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.includes("UNAUTHORIZED") || msg.includes("401")) {
      redirect("/login");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-black tracking-tight text-foreground">
          Parent-Teacher Meeting Schedule
        </h1>
        <p className="text-xs text-muted-foreground mt-0.5">
          Manage individual parent appointment slots and record meeting notes.
        </p>
      </div>

      <TeacherPTMClient
        events={ptmEventSummaries}
        initialEventId={firstEventId}
        initialSlots={initialSlots}
      />
    </div>
  );
}
