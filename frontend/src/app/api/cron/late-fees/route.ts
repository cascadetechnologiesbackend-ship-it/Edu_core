import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/apiAuth";
import { runDailyLateFeeWorker } from "@schoolmitra/backend/workers/feeLateFeeWorker";

export const POST = withCronAuth(async () => {
  const summary = await runDailyLateFeeWorker(new Date());

  return NextResponse.json({
    success: true,
    message: `Applied late fees to ${summary.totalLateFeesApplied} invoices and defaulted ${summary.totalPlansDefaulted} installment plans across ${summary.schoolsProcessed} schools.`,
    data: summary,
  });
});
