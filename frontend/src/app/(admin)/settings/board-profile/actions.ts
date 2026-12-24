import { trpcMutation } from "@/lib/apiClient";
import type { BoardProfileInput } from "@schoolmitra/validators";

export async function saveBoardProfileAction(
  input: BoardProfileInput,
): Promise<{ success: true } | { success: false; error: string }> {
  try {
    return await trpcMutation("settings.boardProfile.saveBoardProfile", input);
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to save board profile",
    };
  }
}

export async function saveClassBoardAction(input: {
  classId: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
}): Promise<{ success: true } | { success: false; error: string }> {
  try {
    return await trpcMutation("settings.boardProfile.saveClassBoard", input);
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save class board",
    };
  }
}
