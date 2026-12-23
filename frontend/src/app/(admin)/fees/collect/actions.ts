"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function processManualPayment(formData: FormData) {
  try {
    const invoiceId = String(formData.get("invoiceId") || "").trim();
    const amountPaid = String(formData.get("amountPaid") || "0").trim();
    const paymentMethod = String(formData.get("paymentMethod") || "CASH").trim();
    const transactionReference =
      String(formData.get("transactionReference") || "").trim() || null;
    const remarks = String(formData.get("remarks") || "").trim() || null;

    const result = await serverTrpcMutation<{
      success: true;
      message: string;
      receiptNumber?: string;
    }>("fees.processManualPayment", {
      invoiceId,
      amountPaid,
      paymentMethod,
      transactionReference,
      remarks,
    });

    safeRevalidateFinancePaths(["/fees/collect"]);
    return result;
  } catch (error: any) {
    return {
      success: false as const,
      message: error?.message || "Payment failed.",
    };
  }
}
