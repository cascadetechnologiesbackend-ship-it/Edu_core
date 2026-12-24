import { NextRequest } from "next/server";
import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  return await proxyBackendRequest(
    req,
    `/api/report-cards/${encodeURIComponent(params.id)}/download`,
  );
}
