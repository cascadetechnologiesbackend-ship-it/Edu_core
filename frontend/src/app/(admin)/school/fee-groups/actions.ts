"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function createFeeGroup(formData: FormData): Promise<void> {
  const name = String(formData.get("name") || "").trim();
  const description = String(formData.get("description") || "").trim() || null;
  const academicYearId = String(formData.get("academicYearId") || "").trim();
  const feeHeadIds = formData
    .getAll("feeHeadIds")
    .map((v) => String(v))
    .filter(Boolean);

  await serverTrpcMutation("fees.createFeeGroup", {
    name,
    description,
    academicYearId,
    feeHeadIds,
  });

  revalidatePath("/school/fee-groups");
}

export async function deleteFeeGroup(groupId: string): Promise<void> {
  await serverTrpcMutation("fees.deleteFeeGroup", { groupId });
  revalidatePath("/school/fee-groups");
}
