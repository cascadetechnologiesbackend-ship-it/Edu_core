"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface AcknowledgeNoticeResult {
  success: boolean;
  acknowledgedAt?: string;
  error?: string;
  alreadyAcknowledged?: boolean;
}

export async function acknowledgeNotice(
  noticeId: string,
  source: "FEED" | "PORTAL" = "FEED",
): Promise<AcknowledgeNoticeResult> {
  const res = await serverTrpcMutation<AcknowledgeNoticeResult>(
    "parent.acknowledgeNotice",
    { noticeId, source },
  );
  if (res.success) {
    revalidatePath("/parent/dashboard");
    revalidatePath("/parent/more");
  }
  return res;
}

export async function getNoticeAcknowledgmentStatus(noticeId: string) {
  return await serverTrpcQuery<{
    acknowledged: boolean;
    acknowledgedAt: string | null;
    source: string | null;
  }>("parent.getNoticeAcknowledgmentStatus", { noticeId });
}
