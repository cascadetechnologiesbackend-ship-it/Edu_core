import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function GET(req: Request) {
  return await proxyBackendRequest(req, "/api/import-export/template");
}
