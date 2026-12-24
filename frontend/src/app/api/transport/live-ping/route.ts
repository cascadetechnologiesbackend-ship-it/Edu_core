import { NextRequest } from "next/server";
import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return await proxyBackendRequest(req, "/api/transport/live-ping");
}
