import { trpcMutation, trpcQuery } from "@/lib/apiClient";
import { rolloverConfigSchema } from "@schoolmitra/validators";

export async function runReadyCheckAction(fromYearId: string) {
  return await trpcQuery<any>("academics.rollover.runReadyCheck", {
    fromYearId,
  });
}

export async function runRolloverDryRunAction(
  fromYearId: string,
  config: {
    toYearLabel: string;
    startDate: string;
    endDate: string;
    feeUpliftPercent: number;
    successiveSchoolUdiseCode?: string | null;
  },
) {
  const parsed = rolloverConfigSchema.parse(config);
  return await trpcMutation<any>("academics.rollover.runDryRun", {
    fromYearId,
    config: parsed,
  });
}

export async function executeRolloverFromConsoleAction(runId: string) {
  return await trpcMutation<any>("academics.rollover.execute", { runId });
}

export async function downloadUdiseProgressionXlsxAction(runId: string) {
  return await trpcMutation<string>("academics.rollover.downloadUdiseXlsx", {
    runId,
  });
}

export async function createPreRolloverSnapshotAction(runId: string) {
  return await trpcMutation<{ jobId: string; checksumSha256: string }>(
    "academics.rollover.createPreRolloverSnapshot",
    { runId },
  );
}
