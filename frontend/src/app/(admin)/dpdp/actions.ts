"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export type DpdpActionResult = {
  success: boolean;
  message?: string;
};

export async function toggleLegalHold(
  recordId: string,
  targetTable: "students" | "staff",
  hold: boolean,
): Promise<DpdpActionResult> {
  try {
    const res = await serverTrpcMutation<DpdpActionResult>("adminOps.toggleLegalHold", {
      recordId,
      targetTable,
      hold,
    });
    if (res.success) revalidatePath("/dpdp");
    return res;
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function createVendor(input: {
  vendorName: string;
  vendorType: string;
  dataShared: string[];
  purposeOfSharing: string;
  dpaStatus: "SIGNED" | "PENDING" | "EXPIRED";
  dpaExpiresAt?: string;
  contactEmail?: string;
  privacyPolicyUrl?: string;
}): Promise<DpdpActionResult> {
  try {
    const res = await serverTrpcMutation<DpdpActionResult>("adminOps.createVendor", input);
    if (res.success) revalidatePath("/dpdp");
    return res;
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function updateVendorDpaStatus(
  vendorId: string,
  status: string,
  expiry?: string,
): Promise<DpdpActionResult> {
  try {
    const res = await serverTrpcMutation<DpdpActionResult>("adminOps.updateVendorDpaStatus", {
      vendorId,
      status,
      ...(expiry !== undefined ? { expiry } : {}),
    });
    if (res.success) revalidatePath("/dpdp");
    return res;
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function publishPrivacyNoticeAction(input: {
  version: string;
  titleEn: string;
  titleHi: string;
  contentEn: string;
  contentHi: string;
  changedPurposeIds: string[];
}): Promise<DpdpActionResult> {
  try {
    const res = await serverTrpcMutation<DpdpActionResult>("adminOps.publishPrivacyNotice", input);
    if (res.success) {
      revalidatePath("/dpdp");
      revalidatePath("/portal/consent");
    }
    return res;
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function reportDataBreach(input: {
  description: string;
  affectedRecordsCount: number;
  affectedDataCategories: string[];
  containmentActions: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
}): Promise<DpdpActionResult> {
  try {
    const res = await serverTrpcMutation<DpdpActionResult>("adminOps.reportDataBreach", input);
    if (res.success) revalidatePath("/dpdp");
    return res;
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function markBreachBoardNotified(breachId: string): Promise<DpdpActionResult> {
  try {
    const res = await serverTrpcMutation<DpdpActionResult>("adminOps.markBreachBoardNotified", {
      breachId,
    });
    if (res.success) revalidatePath("/dpdp");
    return res;
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function markBreachParentsNotified(breachId: string): Promise<DpdpActionResult> {
  try {
    const res = await serverTrpcMutation<DpdpActionResult>("adminOps.markBreachParentsNotified", {
      breachId,
    });
    if (res.success) revalidatePath("/dpdp");
    return res;
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function resolveRightsRequest(
  id: string,
  approve: boolean,
  responseDetails: string,
): Promise<DpdpActionResult> {
  try {
    const res = await serverTrpcMutation<DpdpActionResult>("adminOps.resolveRightsRequest", {
      id,
      approve,
      responseDetails,
    });
    if (res.success) revalidatePath("/dpdp");
    return res;
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function resolveGrievance(id: string, responseDetails: string): Promise<DpdpActionResult> {
  try {
    const res = await serverTrpcMutation<DpdpActionResult>("adminOps.resolveGrievance", {
      id,
      responseDetails,
    });
    if (res.success) revalidatePath("/dpdp");
    return res;
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export type RetentionActionResult = DpdpActionResult & {
  softDeletedCount?: number;
  hardPurgedCount?: number;
};

export async function triggerManualRetentionRun(): Promise<RetentionActionResult> {
  try {
    return await serverTrpcMutation<RetentionActionResult>("adminOps.triggerManualRetentionRun");
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}
