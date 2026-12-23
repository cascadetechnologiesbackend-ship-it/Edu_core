"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function createBankAccount(formData: FormData) {
  const bankName = ((formData.get("bankName") as string) || "").trim();
  const accountName = ((formData.get("accountName") as string) || "").trim();
  const accountNumber = ((formData.get("accountNumber") as string) || "").trim();
  const ifscCode = ((formData.get("ifscCode") as string) || "").trim().toUpperCase() || null;
  const branchName = ((formData.get("branchName") as string) || "").trim() || null;
  const openingBalance = ((formData.get("openingBalance") as string) || "").trim() || "0";

  const res = await serverTrpcMutation<{ success: true; id: string }>(
    "accounting.createBankAccount",
    {
      bankName,
      accountName,
      accountNumber,
      ifscCode,
      branchName,
      openingBalance,
    },
  );
  revalidatePath("/school/accounts/bank-accounts");
  revalidatePath("/school/accounting/dashboard");
  return res;
}

export async function toggleBankAccountStatus(id: string, isActive: boolean) {
  const res = await serverTrpcMutation<{ success: true }>(
    "accounting.toggleBankAccountStatus",
    { id, isActive },
  );
  revalidatePath("/school/accounts/bank-accounts");
  return res;
}
