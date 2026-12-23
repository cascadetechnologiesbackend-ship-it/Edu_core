export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import { TeacherMessagesClient } from "./TeacherMessagesClient";
import type { ConversationThreadSummary } from "./messagesActions";

export const metadata = {
  title: "Parent Messages | Educator Workspace | SchoolMitra ERP",
  description:
    "Direct academic inquiry threads with enrolled student guardians. Allocation-scoped & DPDP protected.",
};

export default async function TeacherMessagesPage() {
  let res: {
    success: boolean;
    threads: ConversationThreadSummary[];
    currentUserId: string;
    error?: string;
  };
  try {
    res = await serverTrpcQuery("communication.getTeacherConversations");
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.includes("UNAUTHORIZED") || msg.includes("401")) {
      redirect("/login");
    }
    throw err;
  }

  return (
    <TeacherMessagesClient
      initialThreads={res.threads || []}
      currentUserId={res.currentUserId}
    />
  );
}
