"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function cancelTransaction(
  input: FormData | { paymentId: string; reason: string },
) {
  try {
    const isFormData = input instanceof FormData;
    const paymentId = isFormData
      ? String(input.get("paymentId") || "").trim()
      : input.paymentId;
    const reason = isFormData
      ? String(input.get("reason") || "").trim()
      : input.reason;

    const res = await serverTrpcMutation<{
      success: boolean;
      message: string;
    }>("fees.cancelTransaction", { paymentId, reason });

    safeRevalidateFinancePaths(["/school/transactions"]);
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to cancel transaction.",
    };
  }
}
