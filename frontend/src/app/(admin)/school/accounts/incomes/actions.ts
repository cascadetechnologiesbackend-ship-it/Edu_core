"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function createIncomeVoucher(formData: FormData) {
  const incomeHeadId = ((formData.get("incomeHeadId") as string) || "").trim();
  const bankAccountId = ((formData.get("bankAccountId") as string) || "").trim() || null;
  const amount = ((formData.get("amount") as string) || "").trim();
  const paymentMode = ((formData.get("paymentMode") as string) || "").trim() || "CASH";
  const paymentSource = ((formData.get("paymentSource") as string) || "").trim() || null;
  const transactionReference =
    ((formData.get("transactionReference") as string) || "").trim() || null;
  const remarks = ((formData.get("remarks") as string) || "").trim() || null;
  const entryDate = ((formData.get("entryDate") as string) || "").trim() || undefined;

  const res = await serverTrpcMutation<{
    success: true;
    id: string;
    voucherNumber: string;
  }>("accounting.createIncomeVoucher", {
    incomeHeadId,
    bankAccountId,
    amount,
    paymentMode,
    paymentSource,
    transactionReference,
    remarks,
    ...(entryDate ? { entryDate } : {}),
  });

  revalidatePath("/school/accounts/incomes");
  revalidatePath("/school/accounting/dashboard");
  revalidatePath("/school/accounts/bank-accounts");
  return res;
}
