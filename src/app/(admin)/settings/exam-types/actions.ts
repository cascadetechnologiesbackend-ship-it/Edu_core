import { trpcMutation } from "@/lib/apiClient";

export async function createExamType(
  formData: FormData,
): Promise<{ success: boolean; message?: string }> {
  try {
    const weightage = formData.get("weightagePercent");
    return await trpcMutation("settings.examTypes.create", {
      name: String(formData.get("name") || ""),
      code: String(formData.get("code") || ""),
      examType: String(formData.get("examType") || "UNIT_TEST") as
        | "UNIT_TEST"
        | "HALF_YEARLY"
        | "ANNUAL"
        | "PRE_BOARD",
      weightagePercent: parseFloat(String(weightage ?? "0")) || 0,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, message };
  }
}

export async function deleteExamType(
  id: string,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("settings.examTypes.delete", { id });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, message };
  }
}
