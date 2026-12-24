"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function assignFeeStructure(formData: FormData): Promise<void> {
  const academicYearId = String(formData.get("academicYearId") || "").trim();
  const classId = String(formData.get("classId") || "").trim();
  const feeHeadId = String(formData.get("feeHeadId") || "").trim();
  const term = String(formData.get("term") || "ANNUAL").trim();
  const amount = String(formData.get("amount") || "0").trim();
  const dueDate = String(formData.get("dueDate") || "").trim();
  const lateFeeAmount = String(formData.get("lateFeeAmount") || "0").trim();
  const autoGenerateInvoices = formData.get("autoGenerateInvoices") === "on";

  await serverTrpcMutation("fees.assignFeeStructure", {
    academicYearId,
    classId,
    feeHeadId,
    term,
    amount,
    dueDate,
    lateFeeAmount,
    autoGenerateInvoices,
  });

  safeRevalidateFinancePaths(["/school/assign-fees", "/school/fee-structures"]);
}
