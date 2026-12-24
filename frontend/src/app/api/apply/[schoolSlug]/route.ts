import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function POST(
  req: Request,
  { params }: { params: { schoolSlug: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/apply/${encodeURIComponent(params.schoolSlug)}`,
  );
}
