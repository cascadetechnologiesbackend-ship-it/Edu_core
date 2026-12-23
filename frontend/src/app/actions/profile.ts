"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import type { SelfProfileUpdateInput } from "@schoolmitra/validators";
import { getBackendInternalUrl } from "@/lib/apiClient";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface CompletenessItem {
  key: string;
  label: string;
  weight: number;
  isComplete: boolean;
}

export interface CompletenessResult {
  percent: number;
  completedWeight: number;
  totalWeight: number;
  missing: string[];
  completed: string[];
  items: CompletenessItem[];
}

export interface DecryptedSelfProfile {
  id: string;
  personId: string;
  role: string;
  email: string;
  schoolId: string | null;
  firstName: string;
  middleName?: string | null | undefined;
  lastName: string;
  mobile: string;
  gender: string;
  dateOfBirth?: string | null | undefined;
  aadhaarLast4?: string | null | undefined;
  photoS3Key?: string | null | undefined;
  avatarUrl?: string | null | undefined;
  address?: string | null | undefined;
  emergencyContact?: string | null | undefined;
  bloodGroup?: string | null | undefined;
  preferredLanguage: string;
  prefersDarkMode: boolean;
  mustChangePassword: boolean;
  isEmailVerified: boolean;
  isMobileVerified: boolean;
}

export interface ReadOnlyProfileDetails {
  designationName?: string | undefined;
  departmentName?: string | undefined;
  employeeCode?: string | undefined;
  joiningDate?: string | undefined;
  contractType?: string | undefined;
  admissionNumber?: string | undefined;
  className?: string | undefined;
  sectionName?: string | undefined;
  rollNumber?: string | undefined;
  licenceNumber?: string | undefined;
  assignedVehicle?: string | undefined;
  classTeacherName?: string | undefined;
  classTeacherDesignation?: string | undefined;
}

export interface SelfProfileResult {
  success: boolean;
  profile?: DecryptedSelfProfile | undefined;
  completeness?: CompletenessResult | undefined;
  readOnlyDetails?: ReadOnlyProfileDetails | undefined;
  error?: string | undefined;
}

export interface OnboardingDocRow {
  id: string;
  documentType: string;
  fileName: string;
  fileS3Key: string;
  createdAt: string;
}

export interface OnboardingDocumentsStatus {
  hasStaffRecord: boolean;
  staffId: string | null;
  schoolId: string | null;
  documents: OnboardingDocRow[];
  uploadedTypes: string[];
  missingMandatoryTypes: string[];
  isOnboardingComplete: boolean;
}

export async function getSelfProfileAction(): Promise<SelfProfileResult> {
  try {
    return await serverTrpcQuery<SelfProfileResult>("account.getSelfProfile");
  } catch (err: any) {
    console.error("[PROFILE ACTION] getSelfProfileAction error:", err);
    return { success: false, error: err?.message || "Failed to retrieve profile" };
  }
}

export async function updateSelfProfileAction(
  data: SelfProfileUpdateInput,
): Promise<{ success: boolean; error?: string }> {
  return await serverTrpcMutation<{ success: boolean; error?: string }>(
    "account.updateSelfProfile",
    data,
  );
}

export async function uploadAvatarAction(
  formData: FormData,
): Promise<{ success: boolean; avatarUrl?: string; s3Key?: string; error?: string }> {
  try {
    const cookieHeader = cookies()
      .getAll()
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
    const res = await fetch(`${getBackendInternalUrl()}/api/profile/avatar`, {
      method: "POST",
      headers: cookieHeader ? { cookie: cookieHeader } : {},
      body: formData,
      cache: "no-store",
    });
    const data = (await res.json().catch(() => null)) as {
      success?: boolean;
      avatarUrl?: string;
      s3Key?: string;
      error?: string;
    } | null;
    if (!data) {
      return { success: false, error: "Invalid response from upload service" };
    }
    return {
      success: Boolean(data.success),
      ...(data.avatarUrl !== undefined ? { avatarUrl: data.avatarUrl } : {}),
      ...(data.s3Key !== undefined ? { s3Key: data.s3Key } : {}),
      ...(data.error !== undefined ? { error: data.error } : {}),
    };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to upload avatar" };
  }
}

export async function getMyOnboardingDocumentsStatus(): Promise<OnboardingDocumentsStatus> {
  return await serverTrpcQuery<OnboardingDocumentsStatus>("account.getMyOnboardingDocumentsStatus");
}

export async function saveMyStaffDocument(input: {
  documentType: string;
  fileName: string;
  fileS3Key: string;
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    staffId?: string;
    document?: OnboardingDocRow;
  }>("account.saveMyStaffDocument", input);
  if (res.success) {
    revalidatePath("/teacher");
    revalidatePath("/teacher/profile");
    if (res.staffId) revalidatePath(`/hr/staff/${res.staffId}`);
  }
  return res;
}

export async function deleteMyStaffDocument(docId: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    staffId?: string;
  }>("account.deleteMyStaffDocument", { docId });
  if (res.success) {
    revalidatePath("/teacher");
    revalidatePath("/teacher/profile");
    if (res.staffId) revalidatePath(`/hr/staff/${res.staffId}`);
  }
  return res;
}

export async function getMyStaffDocumentPreviewUrl(docId: string) {
  return await serverTrpcQuery<{
    success: boolean;
    url?: string;
    fileName?: string;
    error?: string;
  }>("account.getMyStaffDocumentPreviewUrl", { docId });
}
