import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return await proxyBackendRequest(req, "/api/cron/export-cleanup");
}

export async function GET(req: Request) {
  return await proxyBackendRequest(req, "/api/cron/export-cleanup");
}
