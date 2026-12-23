"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function createFeeDiscount(formData: FormData) {
  try {
    const name = String(formData.get("name") || "").trim();
    const code = String(formData.get("code") || "").trim() || null;
    const discountType = String(formData.get("discountType") || "PERCENTAGE").trim();
    const discountValue = String(formData.get("discountValue") || "0").trim();
    const appliesToRaw = String(formData.get("appliesToFeeHeadId") || "").trim();
    const appliesToFeeHeadId =
      appliesToRaw && appliesToRaw !== "ALL" ? appliesToRaw : null;
    const requiresApproval = formData.get("requiresApproval") === "on";
    const description = String(formData.get("description") || "").trim() || null;

    const res = await serverTrpcMutation<{
      success: boolean;
      message: string;
    }>("fees.createFeeDiscount", {
      name,
      code,
      discountType,
      discountValue,
      appliesToFeeHeadId,
      requiresApproval,
      description,
    });

    revalidatePath("/school/fees-discount");
    safeRevalidateFinancePaths();
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to create discount policy.",
    };
  }
}

export async function toggleFeeDiscount(id: string) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      message: string;
    }>("fees.toggleFeeDiscount", { id });
    revalidatePath("/school/fees-discount");
    safeRevalidateFinancePaths();
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to toggle discount status.",
    };
  }
}

export async function allocateStudentConcession(payload: {
  studentId: string;
  academicYearId: string;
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
      success: boolean;
      message?: string;
    }>("fees.allocateStudentConcession", payload);
    revalidatePath("/school/fees-discount");
    safeRevalidateFinancePaths();
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to allocate concession.",
    };
  }
}

export async function approveStudentConcession(concessionId: string) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      message?: string;
    }>("fees.approveStudentConcession", { concessionId });
    revalidatePath("/school/fees-discount");
    safeRevalidateFinancePaths();
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to approve concession.",
    };
  }
}

export async function getStaffWardConcessionSuggestions() {
  try {
    return await serverTrpcQuery<any>(
      "fees.getStaffWardConcessionSuggestions",
    );
  } catch (error: any) {
    return {
      success: false,
      suggestions: [],
      message: error?.message || "Failed to fetch staff ward suggestions.",
    };
  }
}
