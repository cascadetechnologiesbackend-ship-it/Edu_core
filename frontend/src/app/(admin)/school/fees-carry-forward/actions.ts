"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function processFeesCarryForward(payload: {
  fromAcademicYearId: string;
  toAcademicYearId: string;
  studentIds: string[];
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    count: number;
  }>("fees.processFeesCarryForward", payload);

  revalidatePath("/school/fees-carry-forward");
  safeRevalidateFinancePaths();
  return res;
}
