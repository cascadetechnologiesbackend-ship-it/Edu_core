"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function sendDueReminder(invoiceId: string) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      message: string;
    }>("fees.sendDueReminder", { invoiceId });
    revalidatePath("/school/due-fees");
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to dispatch reminder.",
    };
  }
}
