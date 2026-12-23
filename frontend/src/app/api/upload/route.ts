import { proxyBackendRequest } from "@/lib/serverApiClient";

export async function POST(req: Request) {
  return await proxyBackendRequest(req, "/api/upload");
}

export async function PUT(req: Request) {
  return await proxyBackendRequest(req, "/api/upload");
}
