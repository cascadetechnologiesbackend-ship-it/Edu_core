"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export async function generateConsentChangeOtp(
  studentId: string,
  purposeId: string,
) {
  return await serverTrpcMutation<{ success: boolean; message?: string }>(
    "parent.generateConsentChangeOtp",
    { studentId, purposeId },
  );
}

export async function submitConsentChange(input: {
  studentId: string;
  purposeId: string;
  granted: boolean;
  otpCode: string;
  withdrawalReason?: string;
}) {
  const res = await serverTrpcMutation<{ success: boolean; message?: string }>(
    "parent.submitConsentChange",
    input,
  );
  if (res.success) {
    revalidatePath("/portal/consent");
  }
  return res;
}

export type RightsRequestActionResult = {
  success: boolean;
  ticketNumber?: string;
  message?: string;
};

export async function raiseRightsRequest(input: {
  studentId: string;
  requestType: "ACCESS" | "CORRECTION" | "ERASURE" | "NOMINATION";
  description: string;
}): Promise<RightsRequestActionResult> {
  const res = await serverTrpcMutation<RightsRequestActionResult>(
    "parent.raiseRightsRequest",
    input,
  );
  if (res.success) {
    revalidatePath("/portal/rights");
  }
  return res;
}

export async function raiseGrievanceTicket(input: {
  subject: string;
  description: string;
}): Promise<RightsRequestActionResult> {
  const res = await serverTrpcMutation<RightsRequestActionResult>(
    "parent.raiseGrievanceTicket",
    input,
  );
  if (res.success) {
    revalidatePath("/portal/rights");
  }
  return res;
}

export type FetchStudentCompleteDataResult = {
  success: boolean;
  data?: any;
  message?: string;
};

export async function fetchStudentCompleteData(
  studentId: string,
): Promise<FetchStudentCompleteDataResult> {
  return await serverTrpcQuery<FetchStudentCompleteDataResult>(
    "parent.fetchStudentCompleteData",
    { studentId },
  );
}

export async function getParentStudentFeeLedgerAction(studentId: string) {
  return await serverTrpcQuery<{
    success: boolean;
    data?: any;
    message?: string;
  }>("parent.getParentStudentFeeLedger", { studentId });
}

export type CheckParentConsentResult = {
  success: boolean;
  needsConsent: boolean;
  students?: Array<{ id: string; admissionNumber: string; displayName: string }>;
  purposes?: Array<{
    id: string;
    purposeId: string;
    labelEn: string;
    labelHi: string;
    descriptionEn: string;
    descriptionHi: string;
    mandatory: boolean;
  }>;
  privacyNoticeVersion?: string;
  reason?: string;
  message?: string;
};

export async function checkParentConsentStatus(): Promise<CheckParentConsentResult> {
  return await serverTrpcQuery<CheckParentConsentResult>(
    "parent.checkParentConsentStatus",
  );
}

export async function submitParentLoginConsent(input: {
  consents: Array<{
    studentId: string;
    purposeId: string;
    granted: boolean;
  }>;
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    count?: number;
    message?: string;
  }>("parent.submitParentLoginConsent", input);
  if (res.success) {
    revalidatePath("/portal");
    revalidatePath("/portal/consent");
    revalidatePath("/parent/dashboard");
  }
  return res;
}

export type UploadDocumentResult = {
  success: boolean;
  message?: string;
};

export type FetchParentDocumentsResult = {
  success: boolean;
  students?: Array<{ id: string; admissionNumber: string; displayName: string }>;
  selectedStudentId?: string;
  documents?: any[];
  message?: string;
};

export async function uploadParentStudentDocument(input: {
  studentId: string;
  documentType: string;
  s3Key: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
}): Promise<UploadDocumentResult> {
  const res = await serverTrpcMutation<UploadDocumentResult>(
    "parent.uploadParentStudentDocument",
    input,
  );
  if (res.success) {
    revalidatePath("/parent/documents");
  }
  return res;
}

export async function fetchParentStudentDocuments(
  studentId?: string,
): Promise<FetchParentDocumentsResult> {
  return await serverTrpcQuery<FetchParentDocumentsResult>(
    "parent.fetchParentStudentDocuments",
    studentId !== undefined ? { studentId } : undefined,
  );
}
