import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: { id: string } },
) {
  return proxyBackendRequest(
    req,
    `/api/students/${encodeURIComponent(params.id)}/annexure-1-pdf`,
  );
}
