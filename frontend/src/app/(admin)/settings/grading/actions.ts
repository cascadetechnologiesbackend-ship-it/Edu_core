import { trpcMutation } from "@/lib/apiClient";

type ClassGroupValue =
  | "NURSERY_UKG"
  | "CLASS_1_5"
  | "CLASS_6_8"
  | "CLASS_9_10"
  | "CLASS_11_12";

export async function saveGradeRules(input: {
  classGroup: ClassGroupValue;
  rules: Array<{
    minPercent: number;
    maxPercent: number;
    grade: string;
    gradePoint: number;
    description?: string;
  }>;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("settings.grading.save", input);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, message };
  }
}

export async function seedCBSERules({
  classGroup,
}: {
  classGroup: ClassGroupValue;
}): Promise<{ success: boolean; rules?: any[]; message?: string }> {
  try {
    return await trpcMutation("settings.grading.seedCBSE", { classGroup });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, message };
  }
}
