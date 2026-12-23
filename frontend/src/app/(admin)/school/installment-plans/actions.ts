"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function createInstallmentPlanAction(input: {
  studentId: string;
  invoiceId: string;
  totalInstallments: number;
  dueDates: string[];
}) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      requiresPrincipalApproval: boolean;
    }>("fees.createInstallmentPlan", input);
    safeRevalidateFinancePaths(["/school/installment-plans"]);
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || "Failed to create installment plan.",
    };
  }
}

export async function decideInstallmentPlanAction(input: {
  planId: string;
  decision: "APPROVE" | "REJECT";
}) {
  try {
    const res = await serverTrpcMutation<{ success: true }>(
      "fees.decideInstallmentPlan",
      input,
    );
    safeRevalidateFinancePaths(["/school/installment-plans"]);
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || "Failed to record decision.",
    };
  }
}
