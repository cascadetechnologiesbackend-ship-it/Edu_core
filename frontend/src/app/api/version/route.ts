import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function parseTargetRoles(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return ["ALL"];
  const parsed = raw
    .split(",")
    .map((r) => r.trim().toUpperCase())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : ["ALL"];
}

export async function GET() {
  return NextResponse.json(
    {
      version: process.env.NEXT_PUBLIC_APP_VERSION || "11.68.0",
      buildId:
        process.env.NEXT_PUBLIC_BUILD_ID ||
        process.env.RENDER_GIT_COMMIT ||
        process.env.VERCEL_GIT_COMMIT_SHA ||
        "dev",
      targetRoles: parseTargetRoles(process.env.UPDATE_TARGET_ROLES),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}
