"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function createDueSlipBatch(formData: FormData): Promise<void> {
  const rawClassId = String(formData.get("classId") || "").trim();
  const classId = rawClassId && rawClassId !== "ALL" ? rawClassId : null;
  const academicYearId = String(formData.get("academicYearId") || "").trim();

  await serverTrpcMutation("fees.createDueSlipBatch", {
    classId,
    academicYearId,
  });

  revalidatePath("/school/due-slip-history");
  redirect("/school/due-slip-history");
}
