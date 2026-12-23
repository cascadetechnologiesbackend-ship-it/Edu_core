export const dynamic = "force-dynamic";

import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function GET(req: Request) {
  return await proxyBackendRequest(req, "/api/parent/feed");
}

export async function POST(req: Request) {
  return await proxyBackendRequest(req, "/api/parent/feed");
}
