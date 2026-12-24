import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return await proxyBackendRequest(req, "/api/accounting/export");
}
