import { trpcMutation } from "@/lib/apiClient";

export async function previewBoardSwitchAction(input: {
  targetAcademicYearId: string;
  targetBoard: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
}): Promise<{ success: true; diff: any } | { success: false; error: string }> {
  try {
    return await trpcMutation("settings.boardSwitch.preview", input);
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to preview board switch",
    };
  }
}

export async function executeBoardSwitchAction(input: {
  targetAcademicYearId: string;
  targetBoard: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
}): Promise<
  { success: true; scheduled: any } | { success: false; error: string }
> {
  try {
    return await trpcMutation("settings.boardSwitch.execute", input);
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to schedule board switch",
    };
  }
}
