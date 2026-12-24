"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function generateChallan(formData: FormData) {
  try {
    const invoiceId = String(formData.get("invoiceId") || "").trim();
    const dueDate = String(formData.get("dueDate") || "").trim();
    const res = await serverTrpcMutation<{
      success: boolean;
      message: string;
    }>("fees.generateChallan", { invoiceId, dueDate });
    safeRevalidateFinancePaths(["/school/fee-challans"]);
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to generate challan.",
    };
  }
}

export async function clearChallan(formData: FormData) {
  try {
    const challanId = String(formData.get("challanId") || "").trim();
    const referenceNumber =
      String(formData.get("referenceNumber") || "").trim() || null;
    const res = await serverTrpcMutation<{
      success: boolean;
      message: string;
    }>("fees.clearChallan", { challanId, referenceNumber });
    safeRevalidateFinancePaths(["/school/fee-challans"]);
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to clear challan.",
    };
  }
}
