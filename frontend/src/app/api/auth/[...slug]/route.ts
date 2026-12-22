import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

async function handleProxy(
  req: Request,
  context: { params: { slug?: string[] } },
) {
  const segments = context.params?.slug ?? [];
  const targetPath = `/api/auth/${segments.join("/")}`;
  return await proxyBackendRequest(req, targetPath);
}

export async function GET(req: Request, context: { params: { slug?: string[] } }) {
  return await handleProxy(req, context);
}

export async function POST(req: Request, context: { params: { slug?: string[] } }) {
  return await handleProxy(req, context);
}

export async function PUT(req: Request, context: { params: { slug?: string[] } }) {
  return await handleProxy(req, context);
}

export async function PATCH(req: Request, context: { params: { slug?: string[] } }) {
  return await handleProxy(req, context);
}

export async function DELETE(req: Request, context: { params: { slug?: string[] } }) {
  return await handleProxy(req, context);
}
