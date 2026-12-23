"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function createFeeConcession(formData: FormData) {
  try {
    const academicYearId = String(formData.get("academicYearId") || "").trim();
    const studentId = String(formData.get("studentId") || "").trim();
    const concessionType = String(formData.get("concessionType") || "CUSTOM").trim();
    const concessionName = String(formData.get("concessionName") || "").trim();
    const appliesTo = String(formData.get("appliesTo") || "ALL").trim();
    const discountPercentageRaw = formData.get("discountPercentage");
    const discountAmountRaw = formData.get("discountAmount");

    const discountPercentage =
      discountPercentageRaw !== null && String(discountPercentageRaw).trim() !== ""
        ? String(discountPercentageRaw).trim()
        : null;
    const discountAmount =
      discountAmountRaw !== null && String(discountAmountRaw).trim() !== ""
        ? String(discountAmountRaw).trim()
        : null;

    const result = await serverTrpcMutation<{
      success: boolean;
      message: string;
    }>("fees.createLegacyFeeConcession", {
      academicYearId,
      studentId,
      concessionType,
      concessionName,
      appliesTo,
      discountPercentage,
      discountAmount,
    });

    safeRevalidateFinancePaths(["/fees/concessions", "/school/fees-discount"]);
    return result;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to save concession.",
    };
  }
}
