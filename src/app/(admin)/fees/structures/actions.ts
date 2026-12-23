"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export interface SaveFeeHeadPayload {
  id?: string;
  name: string;
  code: string;
  priority: number;
  description?: string;
  category: "RECURRING" | "ONE_TIME" | "REFUNDABLE";
  headType: any;
  discountEligible: boolean;
  lateFineEligible: boolean;
  isRefundable: boolean;
  isTaxable?: boolean;
  gstPercentage?: string;
  prorationMode?: "NONE" | "MONTHLY" | "TERMWISE" | "FULL_YEAR";
}

export interface MatrixEntryPayload {
  classId: string;
  feeHeadId: string;
  term: "ANNUAL" | "MONTHLY" | "QUARTERLY" | "HALF_YEARLY" | "ONE_TIME";
  amount: string;
  dueDate: string;
}

export async function seedStarterPackFeeHeads() {
  try {
    const res = await serverTrpcMutation<{ success: boolean; message: string }>(
      "fees.seedStarterPackFeeHeads",
    );
    revalidatePath("/fees/structures");
    revalidatePath("/school/fee-structures");
    safeRevalidateFinancePaths();
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to load starter pack.",
    };
  }
}

export async function saveFeeHead(payload: SaveFeeHeadPayload) {
  try {
    const res = await serverTrpcMutation<{ success: boolean; message?: string }>(
      "fees.saveFeeHead",
      payload,
    );
    revalidatePath("/fees/structures");
    revalidatePath("/school/fee-structures");
    safeRevalidateFinancePaths();
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to save fee head.",
    };
  }
}

export async function deleteFeeHead(headId: string) {
  try {
    const res = await serverTrpcMutation<{ success: boolean; message?: string }>(
      "fees.deleteFeeHead",
      { headId },
    );
    revalidatePath("/fees/structures");
    revalidatePath("/school/fee-structures");
    safeRevalidateFinancePaths();
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to delete fee head.",
    };
  }
}

export async function savePricingMatrix(payload: {
  academicYearId: string;
  entries: MatrixEntryPayload[];
}) {
  try {
    const res = await serverTrpcMutation<{ success: boolean; message?: string }>(
      "fees.savePricingMatrix",
      payload,
    );
    revalidatePath("/fees/structures");
    revalidatePath("/school/fee-structures");
    safeRevalidateFinancePaths();
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to save fee pricing matrix.",
    };
  }
}

export async function cloneCohortFeeStructures(payload: {
  sourceYearId: string;
  targetYearId: string;
  percentageUplift: number;
}) {
  try {
    const res = await serverTrpcMutation<{ success: boolean; message?: string }>(
      "fees.cloneCohortFeeStructures",
      payload,
    );
    revalidatePath("/fees/structures");
    revalidatePath("/school/fee-structures");
    safeRevalidateFinancePaths();
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to clone cohort fee structures.",
    };
  }
}
