"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function createExpenseHead(formData: FormData) {
  const name = ((formData.get("name") as string) || "").trim();
  const code = ((formData.get("code") as string) || "").trim().toUpperCase() || null;
  const description = ((formData.get("description") as string) || "").trim() || null;
  const res = await serverTrpcMutation<{ success: true }>(
    "accounting.createExpenseHead",
    { name, code, description },
  );
  revalidatePath("/school/accounts/expense-heads");
  revalidatePath("/school/accounts/expenses");
  revalidatePath("/school/accounting/ledgers");
  return res;
}

export async function toggleExpenseHeadStatus(id: string, isActive: boolean) {
  const res = await serverTrpcMutation<{ success: true }>(
    "accounting.toggleExpenseHeadStatus",
    { id, isActive },
  );
  revalidatePath("/school/accounts/expense-heads");
  revalidatePath("/school/accounting/ledgers");
  return res;
}
