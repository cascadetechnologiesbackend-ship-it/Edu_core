import { NextRequest } from "next/server";
import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return await proxyBackendRequest(req, "/api/report-cards/generate-bulk");
}

export async function GET(req: NextRequest) {
  return await proxyBackendRequest(req, "/api/report-cards/generate-bulk");
}
