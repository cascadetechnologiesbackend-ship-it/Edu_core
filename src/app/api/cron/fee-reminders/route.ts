import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/apiAuth";
import { runDailyFeeReminderWorker } from "@schoolmitra/backend/workers/feeReminderWorker";

export const POST = withCronAuth(async () => {
  const summary = await runDailyFeeReminderWorker(new Date());
  return NextResponse.json({
    success: true,
    message: `Processed ${summary.schoolsProcessed} schools: ${summary.totalRemindersSent} neutral fee reminders dispatched.`,
    data: summary,
  });
});
