import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function POST(
  req: Request,
  { params }: { params: { id: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/teacher/substitutions/${encodeURIComponent(params.id)}/decline`,
  );
}
