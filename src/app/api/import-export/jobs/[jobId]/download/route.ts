import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function GET(
  req: Request,
  context: { params: { jobId: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/import-export/jobs/${encodeURIComponent(context.params.jobId)}/download`,
  );
}
