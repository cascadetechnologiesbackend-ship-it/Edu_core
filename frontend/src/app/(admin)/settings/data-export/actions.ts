import { trpcQuery, trpcMutation } from "@/lib/apiClient";

export type DataExportMode = "SAFE" | "FULL";

export async function estimateExportAction(
  scopeYears: "ALL" | string[],
): Promise<any> {
  return await trpcMutation("settings.dataExport.estimate", { scopeYears });
}

export async function requestAndStartExportAction(input: {
  mode: DataExportMode;
  purpose?: string;
  scopeYears: "ALL" | string[];
}): Promise<any> {
  return await trpcMutation("settings.dataExport.requestAndStart", input);
}

export async function approveFullExportAction(jobId: string): Promise<any> {
  return await trpcMutation("settings.dataExport.approveFull", { jobId });
}

export async function retryResumeExportAction(jobId: string): Promise<any> {
  return await trpcMutation("settings.dataExport.retryResume", { jobId });
}

export async function cancelExportJobAction(jobId: string): Promise<any> {
  return await trpcMutation("settings.dataExport.cancel", { jobId });
}

export async function getExportDownloadAction(jobId: string): Promise<any> {
  return await trpcQuery("settings.dataExport.getDownloadUrl", { jobId });
}
