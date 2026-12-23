"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function createExpenseVoucher(formData: FormData) {
  const expenseHeadId = ((formData.get("expenseHeadId") as string) || "").trim();
  const bankAccountId = ((formData.get("bankAccountId") as string) || "").trim() || null;
  const vendorName = ((formData.get("vendorName") as string) || "").trim() || null;
  const amount = ((formData.get("amount") as string) || "").trim();
  const paymentMode = ((formData.get("paymentMode") as string) || "").trim() || "CASH";
  const transactionReference =
    ((formData.get("transactionReference") as string) || "").trim() || null;
  const remarks = ((formData.get("remarks") as string) || "").trim() || null;
  const entryDate = ((formData.get("entryDate") as string) || "").trim() || undefined;
  const status = ((formData.get("status") as string) || "").trim() || "APPROVED";

  const res = await serverTrpcMutation<{
    success: true;
    id: string;
    voucherNumber: string;
  }>("accounting.createExpenseVoucher", {
    expenseHeadId,
    bankAccountId,
    vendorName,
    amount,
    paymentMode,
    transactionReference,
    remarks,
    ...(entryDate ? { entryDate } : {}),
    status,
  });

  revalidatePath("/school/accounts/expenses");
  revalidatePath("/school/accounting/dashboard");
  revalidatePath("/school/accounts/bank-accounts");
  return res;
}

export async function approveExpenseVoucher(voucherId: string) {
  const res = await serverTrpcMutation<{ success: true }>(
    "accounting.approveExpenseVoucher",
    { voucherId },
  );
  revalidatePath("/school/accounts/expenses");
  revalidatePath("/school/accounting/dashboard");
  revalidatePath("/school/accounts/bank-accounts");
  return res;
}
