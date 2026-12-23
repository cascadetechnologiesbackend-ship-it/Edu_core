"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function approveAndCommitRolloverAction(runId: string) {
  const res = await serverTrpcMutation<any>("principal.approveAndCommitRollover", {
    runId,
  });
  revalidatePath("/principal/rollover-approvals");
  revalidatePath("/academics/rollover");
  return res;
}

export async function rollbackRolloverAction(
  runId: string,
  confirmNewYearLabel: string,
) {
  const res = await serverTrpcMutation<any>("principal.rollbackRollover", {
    runId,
    confirmNewYearLabel,
  });
  revalidatePath("/principal/rollover-approvals");
  revalidatePath("/academics/rollover");
  return res;
}
