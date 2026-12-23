"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function triggerFeeRemindersAction() {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      sent: number;
      skipped: number;
    }>("fees.triggerFeeReminders");
    revalidatePath("/school/defaulter-list");
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || "Failed to trigger fee reminders.",
    };
  }
}
