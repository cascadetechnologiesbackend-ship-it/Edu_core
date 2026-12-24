"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface SubmitDocumentInput {
  requestId: string;
  studentId: string;
  fileKey: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface StudentDocumentItem {
  id: string;
  studentId: string;
  documentType: string;
  title: string;
  description: string | null;
  status: "PENDING" | "SUBMITTED" | "VERIFIED" | "REJECTED" | "EXPIRED";
  fileName: string | null;
  fileSizeBytes: number | null;
  dueAt: string | null;
  expiresAt: string | null;
  rejectionReason: string | null;
  verificationNote: string | null;
  uploadedAt: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

export async function submitDocumentRequest(
  input: SubmitDocumentInput,
): Promise<{
  success: boolean;
  requestId?: string | undefined;
  error?: string | undefined;
}> {
  const res = await serverTrpcMutation<{
    success: boolean;
    requestId?: string;
    error?: string;
  }>("parent.submitDocumentRequest", input);
  if (res.success) {
    revalidatePath("/parent");
    revalidatePath(`/parent/student/${input.studentId}`);
  }
  return res;
}

export async function getDocumentRequests(studentId: string): Promise<{
  success: boolean;
  data?: StudentDocumentItem[] | undefined;
  error?: string | undefined;
}> {
  return await serverTrpcQuery("parent.getDocumentRequests", { studentId });
}

export async function verifyDocumentRequest(input: {
  requestId: string;
  status: "VERIFIED" | "REJECTED";
  note?: string | undefined;
  expiresAt?: string | Date | undefined;
}): Promise<{ success: boolean; error?: string | undefined }> {
  const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
    "parent.verifyDocumentRequest",
    {
      requestId: input.requestId,
      status: input.status,
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.expiresAt !== undefined
        ? {
            expiresAt:
              input.expiresAt instanceof Date
                ? input.expiresAt.toISOString()
                : input.expiresAt,
          }
        : {}),
    },
  );
  if (res.success) {
    revalidatePath("/parent");
  }
  return res;
}
