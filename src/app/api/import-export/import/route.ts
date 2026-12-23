import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function POST(req: Request) {
  return await proxyBackendRequest(req, "/api/import-export/import");
}
