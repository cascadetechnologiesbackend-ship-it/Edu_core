import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function GET(
  req: Request,
  { params }: { params: { id: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/receipt/${encodeURIComponent(params.id)}`,
  );
}
