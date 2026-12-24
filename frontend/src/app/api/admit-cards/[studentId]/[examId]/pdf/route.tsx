import { NextRequest } from "next/server";
import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: { studentId: string; examId: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/admit-cards/${encodeURIComponent(params.studentId)}/${encodeURIComponent(params.examId)}/pdf`,
  );
}
