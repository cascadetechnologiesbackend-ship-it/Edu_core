"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";
import {
  calculatePaymentAllocation,
  type InvoiceAllocationTarget,
  type InvoiceAllocationResult,
  type PaymentAllocationPlan,
} from "@/lib/feeAllocationEngine";

export {
  calculatePaymentAllocation,
  type InvoiceAllocationTarget,
  type InvoiceAllocationResult,
  type PaymentAllocationPlan,
};

export type FeeQueryCategory =
  | "BREAKDOWN"
  | "LATE_FEE"
  | "WAIVER_REQUEST"
  | "DOUBLE_PAYMENT"
  | "OTHER";

export interface CreateFeeQueryInput {
  studentId: string;
  invoiceId: string;
  category: FeeQueryCategory;
  message: string;
}

export async function createFeeQuery(input: CreateFeeQueryInput) {
  const res = await serverTrpcMutation<{
    success: boolean;
    query?: any;
    error?: string;
  }>("parent.createFeeQuery", input);
  if (res.success) {
    revalidatePath("/parent/dashboard");
    revalidatePath("/parent/fees");
  }
  return res;
}

export async function resolveFeeQuery(queryId: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    message?: string;
    error?: string;
  }>("parent.resolveFeeQuery", { queryId });
  if (res.success) {
    revalidatePath("/parent/dashboard");
    revalidatePath("/parent/fees");
  }
  return res;
}

export async function escalateFeeQuery(queryId: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    message?: string;
    error?: string;
  }>("parent.escalateFeeQuery", { queryId });
  if (res.success) {
    revalidatePath("/parent/dashboard");
    revalidatePath("/parent/fees");
  }
  return res;
}

export async function prepareCombinedSiblingPayment(invoiceIds: string[]) {
  return await serverTrpcMutation<{
    success: boolean;
    totalRequired?: number;
    allocationPlan?: PaymentAllocationPlan;
    error?: string;
  }>("parent.prepareCombinedSiblingPayment", { invoiceIds });
}
