import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function POST(
  req: Request,
  { params }: { params: { schoolSlug: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/verify-tc/${encodeURIComponent(params.schoolSlug)}`,
  );
}
