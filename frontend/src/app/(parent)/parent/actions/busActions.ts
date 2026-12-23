"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface RequestStopChangeInput {
  studentId: string;
  busPassId: string;
  requestedStopId: string;
  reason: string;
}

export interface StopChangeItem {
  id: string;
  studentId: string;
  busPassId: string;
  requestedStopId: string;
  requestedStopName: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  effectiveDate: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export async function requestStopChange(
  input: RequestStopChangeInput,
): Promise<{
  success: boolean;
  requestId?: string | undefined;
  error?: string | undefined;
}> {
  const res = await serverTrpcMutation<{
    success: boolean;
    requestId?: string;
    error?: string;
  }>("parent.requestStopChange", input);
  if (res.success) {
    revalidatePath("/parent/dashboard");
    revalidatePath("/parent/bus");
    revalidatePath("/parent/more");
  }
  return res;
}

export async function getStopChangeRequests(
  studentId: string,
): Promise<{ success: boolean; requests: StopChangeItem[]; error?: string }> {
  return await serverTrpcQuery("parent.getStopChangeRequests", { studentId });
}

export async function decideStopChangeRequest(input: {
  requestId: string;
  status: "APPROVED" | "REJECTED";
  effectiveDate?: string;
  decisionNote?: string;
}): Promise<{ success: boolean; error?: string }> {
  const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
    "parent.decideStopChangeRequest",
    input,
  );
  if (res.success) {
    revalidatePath("/parent/dashboard");
    revalidatePath("/parent/bus");
    revalidatePath("/parent/more");
  }
  return res;
}
