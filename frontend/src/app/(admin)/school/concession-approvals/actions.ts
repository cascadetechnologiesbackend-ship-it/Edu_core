"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function requestConcessionAction(input: {
  studentId: string;
  academicYearId: string;
  concessionCategory: "GENERAL" | "RTE_STATUTORY" | "SIBLING" | "STAFF_WARD" | "SCHOLARSHIP";
  concessionType:
    | "STAFF_WARD"
    | "SIBLING"
    | "RTE_FREE"
    | "MERIT_SCHOLARSHIP"
    | "CUSTOM"
    | "MANAGEMENT_QUOTA";
  concessionName: string;
  appliesTo?: string;
  discountPercentage?: number | null;
  discountAmount?: number | null;
}) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      approvalStatus: string;
    }>("fees.requestConcession", input);
    safeRevalidateFinancePaths(["/school/concession-approvals"]);
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || "Failed to request concession.",
    };
  }
}

export async function decideConcessionAction(input: {
  concessionId: string;
  decision: "APPROVED" | "REJECTED";
  decisionNotes?: string;
}) {
  try {
    const res = await serverTrpcMutation<{ success: true }>(
      "fees.decideConcession",
      input,
    );
    safeRevalidateFinancePaths(["/school/concession-approvals"]);
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || "Failed to record decision.",
    };
  }
}

export async function settleRteClaimFromApprovalsAction(input: {
  claimId: string;
  receivedAmount: number;
  bankAccountId?: string | null;
  referenceNumber?: string | null;
}) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      message?: string;
    }>("fees.settleRteClaimFromApprovals", input);
    revalidatePath("/school/concession-approvals");
    safeRevalidateFinancePaths();
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || "Failed to settle RTE claim.",
    };
  }
}
