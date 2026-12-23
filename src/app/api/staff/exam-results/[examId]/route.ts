import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function GET(
  req: Request,
  { params }: { params: { examId: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/staff/exam-results/${encodeURIComponent(params.examId)}`,
  );
}
