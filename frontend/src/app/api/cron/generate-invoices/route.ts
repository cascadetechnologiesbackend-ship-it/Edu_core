import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return await proxyBackendRequest(req, "/api/cron/generate-invoices");
}
