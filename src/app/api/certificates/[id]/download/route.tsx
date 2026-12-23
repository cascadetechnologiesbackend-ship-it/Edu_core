import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function GET(
  req: Request,
  { params }: { params: { id: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/certificates/${encodeURIComponent(params.id)}/download`,
  );
}
