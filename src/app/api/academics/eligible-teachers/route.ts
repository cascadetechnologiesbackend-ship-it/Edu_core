import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return await proxyBackendRequest(request, "/api/academics/eligible-teachers");
}
