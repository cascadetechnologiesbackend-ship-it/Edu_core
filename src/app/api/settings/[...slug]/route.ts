import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

async function handler(
  req: Request,
  context: { params: { slug?: string[] } },
) {
  const slug = context.params?.slug || [];
  return await proxyBackendRequest(req, `/api/settings/${slug.join("/")}`);
}

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const DELETE = handler;
