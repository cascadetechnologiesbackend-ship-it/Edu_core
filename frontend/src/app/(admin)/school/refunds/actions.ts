"use server";

import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export interface RefundRequestPayload {
  feePaymentId: string;
  refundAmount: number;
  reason: string;
}

export async function searchPaidPaymentsForRefundAction(query?: string) {
  try {
    return await serverTrpcQuery<{
      success: boolean;
      results?: any[];
      message?: string;
    }>("fees.searchPaidPaymentsForRefund", { query });
  } catch (error: any) {
    return {
      success: false,
      results: [],
      message: error?.message || "Failed to search paid payments.",
    };
  }
}

export async function requestFeeRefund(payload: RefundRequestPayload) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      message: string;
    }>("fees.requestFeeRefund", payload);
    safeRevalidateFinancePaths(["/school/refunds"]);
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to submit refund request.",
    };
  }
}

export async function approveFeeRefund(refundId: string) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      message?: string;
    }>("fees.approveFeeRefund", { refundId });
    safeRevalidateFinancePaths(["/school/refunds"]);
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Approval failed.",
    };
  }
}

export async function rejectFeeRefund(refundId: string, reason?: string) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      message?: string;
    }>("fees.rejectFeeRefund", { refundId, reason });
    safeRevalidateFinancePaths(["/school/refunds"]);
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to reject refund.",
    };
  }
}

export async function processFeeRefund(refundId: string, bankAccountId?: string) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      message: string;
    }>("fees.processFeeRefund", { refundId, bankAccountId });
    safeRevalidateFinancePaths(["/school/refunds"]);
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to process refund.",
    };
  }
}
