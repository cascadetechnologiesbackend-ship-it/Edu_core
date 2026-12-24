import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function GET(req: Request) {
  return await proxyBackendRequest(req, "/api/webhooks/whatsapp");
}

export async function POST(req: Request) {
  return await proxyBackendRequest(req, "/api/webhooks/whatsapp");
}
