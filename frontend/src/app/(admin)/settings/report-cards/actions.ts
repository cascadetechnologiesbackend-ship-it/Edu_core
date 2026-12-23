import { trpcMutation } from "@/lib/apiClient";

export async function saveReportCardTemplateAction(input: {
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  classCategory: string;
  templateKey:
    | "CBSE_9PT_COSCHOLASTIC"
    | "ICSE_PERCENTAGE_PROJECT"
    | "STATE_MARKS_DIVISION"
    | "IGCSE_GRADES_COURSEWORK"
    | "IB_CRITERION_DP"
    | "PARAKH_HPC"
    | "CUSTOM";
  layoutJson: Record<string, unknown>;
  isDefault: boolean;
}): Promise<{ success: true } | { success: false; error: string }> {
  try {
    return await trpcMutation("settings.reportCards.save", input);
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save template",
    };
  }
}
