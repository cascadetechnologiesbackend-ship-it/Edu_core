"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function createIncomeHead(formData: FormData) {
  const name = ((formData.get("name") as string) || "").trim();
  const code = ((formData.get("code") as string) || "").trim().toUpperCase() || null;
  const description = ((formData.get("description") as string) || "").trim() || null;
  const res = await serverTrpcMutation<{ success: true }>(
    "accounting.createIncomeHead",
    { name, code, description },
  );
  revalidatePath("/school/accounts/income-heads");
  revalidatePath("/school/accounts/incomes");
  revalidatePath("/school/accounting/ledgers");
  return res;
}

export async function toggleIncomeHeadStatus(id: string, isActive: boolean) {
  const res = await serverTrpcMutation<{ success: true }>(
    "accounting.toggleIncomeHeadStatus",
    { id, isActive },
  );
  revalidatePath("/school/accounts/income-heads");
  revalidatePath("/school/accounting/ledgers");
  return res;
}
