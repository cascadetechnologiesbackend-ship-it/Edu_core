"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export type FeeQueryStatusFilter =
  | "ALL"
  | "OPEN"
  | "ANSWERED"
  | "RESOLVED"
  | "ESCALATED"
  | "SLA_BREACHED";

export interface AdminFeeQueryItem {
  id: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceBalance: number;
  category: string;
  message: string;
  status: string;
  answer: string | null;
  answeredAt: string | null;
  escalatedAt: string | null;
  createdAt: string;
  hoursElapsed: number;
  answeredByName?: string | null | undefined;
}

export async function getAdminFeeQueries(filter: FeeQueryStatusFilter = "ALL") {
  try {
    return await serverTrpcQuery<{
      success: true;
      queries: AdminFeeQueryItem[];
      counts: {
        all: number;
        open: number;
        slaBreached: number;
        answered: number;
        resolved: number;
        escalated: number;
      };
      error?: undefined;
    }>("fees.getAdminFeeQueries", { filter });
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || "Failed to load fee queries.",
    };
  }
}

export async function answerAdminFeeQuery(payload: {
  queryId: string;
  answer: string;
}) {
  try {
    const res = await serverTrpcMutation<{ success: true; error?: undefined }>(
      "fees.answerAdminFeeQuery",
      payload,
    );
    revalidatePath("/fees/queries");
    revalidatePath("/parent/fees");
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || "Failed to record answer.",
    };
  }
}

export async function escalateAdminFeeQuery(payload: {
  queryId: string;
  note?: string;
}) {
  try {
    const res = await serverTrpcMutation<{ success: true; error?: undefined }>(
      "fees.escalateAdminFeeQuery",
      payload,
    );
    revalidatePath("/fees/queries");
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || "Failed to escalate query.",
    };
  }
}
