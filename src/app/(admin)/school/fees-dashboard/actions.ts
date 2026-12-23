"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function toggleAcademicYearFiscalLockAction(payload: {
  academicYearId: string;
  isLocked: boolean;
  reason: string;
}) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      message: string;
    }>("fees.toggleAcademicYearFiscalLock", payload);
    safeRevalidateFinancePaths(["/school/fees-dashboard", "/school/accounting/dashboard"]);
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to update fiscal lock status.",
    };
  }
}
