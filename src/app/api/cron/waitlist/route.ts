import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/apiAuth";
import { processDailyWaitlistAcrossSchools } from "@/lib/waitlistService";
import { recordWorkerHeartbeat } from "@schoolmitra/backend/workers/financeAutomation";

export const dynamic = "force-dynamic";

export const POST = withCronAuth(async () => {
  await recordWorkerHeartbeat("waitlist-cron", "RUNNING").catch(() => {});
  const summary = await processDailyWaitlistAcrossSchools(new Date());
  await recordWorkerHeartbeat("waitlist-cron", "IDLE").catch(() => {});

  return NextResponse.json({
    success: true,
    message: `Processed ${summary.schoolsProcessed} schools: ${summary.totalExpired} expired, ${summary.totalOffered} offered.`,
    data: {
      schoolsProcessed: summary.schoolsProcessed,
      totalExpired: summary.totalExpired,
      totalOffered: summary.totalOffered,
    },
  });
});
