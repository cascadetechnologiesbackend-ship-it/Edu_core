"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";
import type {
  DryRunPreviewResult,
  ProvisionResult,
  TopUpResult,
} from "@/types/provisioning";

export type { DryRunPreviewResult, ProvisionResult, TopUpResult };

export interface SchoolFormInput {
  name: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  udiseCode?: string | null;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
  principalName: string;
  establishedYear: number;
  schoolType?: "PRIMARY" | "SECONDARY" | "SENIOR_SECONDARY" | "INTEGRATED";
  website?: string;
  slug?: string;
  academicYearLabel?: string;
}

export async function startImpersonationAction(formData: FormData) {
  const schoolId = String(formData.get("schoolId") || "").trim();
  const res = await serverTrpcMutation<{
    success: true;
    token: string;
    schoolName: string;
  }>("platform.startImpersonation", { schoolId });

  const isHttps = (
    process.env.AUTH_URL ||
    process.env.NEXTAUTH_URL ||
    ""
  ).startsWith("https://");
  const cookieStore = cookies();
  cookieStore.set("sm_impersonation", res.token, {
    path: "/",
    maxAge: 3600,
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
  });

  redirect("/dashboard");
}

export async function toggleSchoolStatusAction(formData: FormData): Promise<{
  success: boolean;
  status?: string;
  error?: string;
}> {
  const schoolId = String(formData.get("schoolId") || "");
  const currentStatus = String(formData.get("currentStatus") || "");
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      status?: string;
      error?: string;
    }>("platform.toggleSchoolStatus", { schoolId, currentStatus });
    if (res.success) revalidatePath("/super-admin/schools");
    return res;
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to toggle status" };
  }
}

export async function createSchoolAction(data: SchoolFormInput): Promise<{
  success: boolean;
  school?: any;
  error?: string;
}> {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      school?: any;
      error?: string;
    }>("platform.createSchool", data);
    if (res.success) revalidatePath("/super-admin/schools");
    return res;
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to create school" };
  }
}

export async function updateSchoolAction(
  schoolId: string,
  data: Partial<SchoolFormInput>,
): Promise<{
  success: boolean;
  school?: any;
  error?: string;
}> {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      school?: any;
      error?: string;
    }>("platform.updateSchool", { schoolId, data });
    if (res.success) revalidatePath("/super-admin/schools");
    return res;
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to update school" };
  }
}

export async function deleteSchoolAction(
  schoolId: string,
  confirmSchoolName: string,
) {
  try {
    const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
      "platform.deleteSchool",
      { schoolId, confirmSchoolName },
    );
    if (res.success) revalidatePath("/super-admin/schools");
    return res;
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to delete school" };
  }
}

export async function dryRunProvisionSchoolAction(
  schoolId: string,
  blueprintId: string,
): Promise<DryRunPreviewResult> {
  return await serverTrpcMutation<DryRunPreviewResult>(
    "platform.dryRunProvisionSchool",
    { schoolId, blueprintId },
  );
}

export async function provisionSchoolAction(
  schoolId: string,
  blueprintId: string,
  notes?: string,
) {
  const res = await serverTrpcMutation<ProvisionResult>(
    "platform.provisionSchool",
    { schoolId, blueprintId, notes },
  );
  if (res.success) revalidatePath("/super-admin/schools");
  return res;
}

export async function getSchoolProvisionStatusAction(schoolId: string) {
  return await serverTrpcQuery<{
    isProvisioned: boolean;
    provision: any;
  }>("platform.getSchoolProvisionStatus", { schoolId });
}

export async function topUpSchoolProvisionAction(
  schoolId: string,
  blueprintId?: string,
): Promise<TopUpResult> {
  const res = await serverTrpcMutation<TopUpResult>(
    "platform.topUpSchoolProvision",
    { schoolId, blueprintId },
  );
  if (res.success) revalidatePath("/super-admin/schools");
  return res;
}
