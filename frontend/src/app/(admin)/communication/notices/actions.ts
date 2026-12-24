"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";
import type {
  NoticeParentRecipient,
  NoticeAcknowledgmentReport,
  BulkReminderResult,
} from "@/lib/noticeAcknowledgmentEngine";

export type {
  NoticeParentRecipient,
  NoticeAcknowledgmentReport,
  BulkReminderResult,
};

export async function getNoticeAcknowledgmentReport(
  noticeId: string,
): Promise<{ success: boolean; report?: NoticeAcknowledgmentReport; error?: string }> {
  try {
    return await serverTrpcQuery<{
      success: boolean;
      report?: NoticeAcknowledgmentReport;
      error?: string;
    }>("adminOps.getNoticeAcknowledgmentReport", { noticeId });
  } catch (error: any) {
    console.error("[getNoticeAcknowledgmentReport] Error:", error);
    return {
      success: false,
      error: error?.message || "Failed to load notice acknowledgment report.",
    };
  }
}

export async function bulkRemindUnacknowledgedParents(
  noticeId: string,
): Promise<BulkReminderResult> {
  try {
    const res = await serverTrpcMutation<BulkReminderResult>(
      "adminOps.bulkRemindUnacknowledgedParents",
      { noticeId },
    );
    if (res.success) {
      revalidatePath(`/admin/communication/notices/${noticeId}/acknowledgments`);
    }
    return res;
  } catch (error: any) {
    console.error("[bulkRemindUnacknowledgedParents] Error:", error);
    return {
      success: false,
      totalTargeted: 0,
      remindedCount: 0,
      queuedForMorningCount: 0,
      skippedDailyCapCount: 0,
      error: error?.message || "Failed to dispatch reminders.",
    };
  }
}

export async function createOrUpdateNotice(input: {
  id?: string;
  title: string;
  content: string;
  audienceType: "ALL" | "PARENTS" | "TEACHERS" | "STUDENTS" | "STAFF" | "CLASS" | "SECTION";
  audienceFilter?: unknown;
  decisionOverride?: "CONFIRMED_SEND" | "MASKED";
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    blocked?: boolean;
    decision?: string;
    requiresConfirmation?: boolean;
    riskLevel?: string;
    detectedTypes?: string[];
    error?: string;
    message?: string;
    noticeId?: string;
  }>("adminOps.createOrUpdateNotice", input);

  if (res.success) {
    revalidatePath("/communication/notices");
  }
  return res;
}
