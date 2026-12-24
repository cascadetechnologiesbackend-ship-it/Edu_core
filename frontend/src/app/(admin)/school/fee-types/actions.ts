"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function createFeeHead(formData: FormData): Promise<void> {
  const name = String(formData.get("name") || "").trim();
  const code = String(formData.get("code") || "").trim() || null;
  const description = String(formData.get("description") || "").trim() || null;
  const category = String(formData.get("category") || "RECURRING").trim();
  const headType = String(formData.get("headType") || "MISCELLANEOUS").trim();
  const priority = String(formData.get("priority") || "1").trim();
  const discountEligible = formData.get("discountEligible") === "on";
  const lateFineEligible = formData.get("lateFineEligible") === "on";
  const isRefundable = formData.get("isRefundable") === "on";
  const isTaxable = formData.get("isTaxable") === "on";
  const gstPercentage = String(formData.get("gstPercentage") || "0").trim();

  await serverTrpcMutation("fees.createFeeHead", {
    name,
    code,
    description,
    category,
    headType,
    priority,
    discountEligible,
    lateFineEligible,
    isRefundable,
    isTaxable,
    gstPercentage,
  });

  revalidatePath("/school/fee-types");
  safeRevalidateFinancePaths();
}

export async function toggleFeeHeadStatus(id: string): Promise<void> {
  await serverTrpcMutation("fees.toggleFeeHeadStatus", { id });
  revalidatePath("/school/fee-types");
  safeRevalidateFinancePaths();
}
