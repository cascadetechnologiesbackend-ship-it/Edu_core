"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";

export async function syncGatewayOrderStatus(logId: string) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      message: string;
      status?: string;
    }>("fees.syncGatewayOrderStatus", { logId });
    safeRevalidateFinancePaths(["/school/online-payments"]);
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      message: error?.message || "Gateway sync failed.",
    };
  }
}

export async function reconcileOnlinePayment(logId: string) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      message: string;
    }>("fees.reconcileOnlinePayment", { logId });
    safeRevalidateFinancePaths(["/school/online-payments"]);
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      message: error?.message || "Failed to settle payment.",
    };
  }
}

export async function reverseOnlinePayment(logId: string, reason: string) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      message: string;
    }>("fees.reverseOnlinePayment", { logId, reason });
    safeRevalidateFinancePaths(["/school/online-payments"]);
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      message: error?.message || "Failed to reverse payment.",
    };
  }
}
