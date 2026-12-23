"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface RequestProfileChangeInput {
  studentId: string;
  field: "address" | "phone" | "demographics" | "medical";
  newValue: Record<string, unknown> | string;
  reason?: string | undefined;
}

export interface ProfileChangeItem {
  id: string;
  studentId: string;
  parentUserId: string;
  field: string;
  oldValue: Record<string, unknown> | string | null;
  newValue: Record<string, unknown> | string;
  status: "PENDING" | "APPLIED" | "REJECTED";
  decisionReason: string | null;
  summaryText: string;
  diffItems: Array<{ label: string; from: string; to: string }>;
  decidedAt: string | null;
  createdAt: string;
}

export async function requestProfileChange(
  input: RequestProfileChangeInput,
): Promise<{
  success: boolean;
  requestId?: string | undefined;
  error?: string | undefined;
}> {
  const res = await serverTrpcMutation<{
    success: boolean;
    requestId?: string;
    error?: string;
  }>("parent.requestProfileChange", input);
  if (res.success) {
    revalidatePath("/parent");
    revalidatePath(`/parent/student/${input.studentId}`);
  }
  return res;
}

export async function getProfileChangeRequests(studentId: string): Promise<{
  success: boolean;
  data?: ProfileChangeItem[] | undefined;
  error?: string | undefined;
}> {
  return await serverTrpcQuery("parent.getProfileChangeRequests", { studentId });
}

export async function decideProfileChangeRequest(input: {
  requestId: string;
  status: "APPLIED" | "REJECTED";
  reason?: string | undefined;
}): Promise<{ success: boolean; error?: string | undefined }> {
  const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
    "parent.decideProfileChangeRequest",
    input,
  );
  if (res.success) {
    revalidatePath("/parent");
  }
  return res;
}
