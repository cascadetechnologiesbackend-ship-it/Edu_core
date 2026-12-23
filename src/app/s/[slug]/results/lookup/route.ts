import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function POST(
  req: Request,
  { params }: { params: { slug: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/s/${encodeURIComponent(params.slug)}/results/lookup`,
  );
}
