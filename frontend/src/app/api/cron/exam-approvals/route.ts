import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/apiAuth";
import { processDueExamApprovals } from "@schoolmitra/backend/workers/examApprovalWorker";

export const POST = withCronAuth(async () => {
  const summary = await processDueExamApprovals(new Date());

  return NextResponse.json({
    success: true,
    message: `Processed ${summary.dueCount} scheduled exam approvals (${summary.publishedCount} published, ${summary.skippedCount} skipped).`,
    data: summary,
  });
});
