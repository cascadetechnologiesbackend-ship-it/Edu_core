import { NextRequest } from "next/server";
import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: { examId: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/exams/datesheet/${encodeURIComponent(params.examId)}/pdf`,
  );
}
