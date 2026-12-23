"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";
import type { LateFeePolicyInput } from "@schoolmitra/validators";

export async function updateLateFeePolicyAction(input: LateFeePolicyInput) {
  try {
    const res = await serverTrpcMutation<{ success: true }>(
      "fees.updateLateFeePolicy",
      input,
    );
    revalidatePath("/school/fees-late-policy");
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || "Failed to save late fee policy.",
    };
  }
}
