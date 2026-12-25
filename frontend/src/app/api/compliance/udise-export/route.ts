import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return proxyBackendRequest(req, "/api/compliance/udise-export");
}
