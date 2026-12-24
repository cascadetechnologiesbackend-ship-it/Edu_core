export const dynamic = "force-dynamic";

import React from "react";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { ParentMessagesClient } from "./ParentMessagesClient";

export const metadata = {
  title: "Teacher Communication | SchoolMitra ERP",
  description: "Direct moderated messaging with child's teachers.",
};

export default async function ParentMessagesPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id || !auth?.school?.id) {
    redirect("/login");
  }

  const [convRes, teachersRes] = await Promise.all([
    serverTrpcQuery<{ success: boolean; threads: any[] }>(
      "communication.getParentConversations",
    ),
    serverTrpcQuery<{ success: boolean; teachers: any[] }>(
      "communication.resolveChildTeachers",
    ),
  ]);

  return (
    <div className="py-2">
      <ParentMessagesClient
        initialThreads={convRes.threads || []}
        availableTeachers={teachersRes.teachers || []}
        currentUserId={auth.user.id}
      />
    </div>
  );
}
