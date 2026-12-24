"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function provisionNewSchool(formData: FormData) {
  try {
    const name = (formData.get("name") as string) || "";
    const udiseCode = (formData.get("udiseCode") as string) || "";
    const adminEmail = ((formData.get("adminEmail") as string) || "").trim().toLowerCase();
    const adminPassword = (formData.get("adminPassword") as string) || "";
    const adminFirstName = (formData.get("adminFirstName") as string)?.trim() || "School";
    const adminLastName =
      (formData.get("adminLastName") as string)?.trim() || "Administrator";
    const adminPhone = (formData.get("adminPhone") as string)?.trim() || null;

    const res = await serverTrpcMutation<{
      success: boolean;
      schoolId?: string;
      message?: string;
    }>("platform.provisionNewSchoolOnboard", {
      name,
      udiseCode,
      adminEmail,
      adminPassword,
      adminFirstName,
      adminLastName,
      adminPhone,
    });
    if (res.success) {
      revalidatePath("/platform/schools");
    }
    return res;
  } catch (error: any) {
    return { success: false, message: error?.message || "Provisioning failed" };
  }
}
