import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/apiAuth";
import { purgeExpiredDataExports } from "@schoolmitra/backend/workers/dataExportWorker";
import { recordWorkerHeartbeat } from "@schoolmitra/backend/workers/financeAutomation";

export const dynamic = "force-dynamic";

export const POST = withCronAuth(async () => {
  await recordWorkerHeartbeat("export-cleanup-cron", "RUNNING").catch(() => {});
  const result = await purgeExpiredDataExports();
  await recordWorkerHeartbeat("export-cleanup-cron", "IDLE").catch(() => {});

  return NextResponse.json({
    ok: true,
    expiredCount: result.expiredCount,
    ranAt: new Date().toISOString(),
  });
});

export const GET = POST;
