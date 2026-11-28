"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { processSchoolFeeReminders } from "@schoolmitra/backend/workers/feeReminderWorker";

export async function triggerFeeRemindersAction() {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    const sent = await processSchoolFeeReminders(school.id);
    revalidatePath("/school/defaulter-list");
    return { success: true as const, sent, skipped: 0 };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to send fee reminders",
    };
  }
}
