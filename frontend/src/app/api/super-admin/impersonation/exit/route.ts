import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function POST(req: Request) {
  return await proxyBackendRequest(req, "/api/super-admin/impersonation/exit");
}
