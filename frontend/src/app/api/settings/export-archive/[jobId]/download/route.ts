import { NextResponse } from "next/server";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import {
  getExportDownloadUrl,
  prepareExportDownloadStream,
  verifyExportReadyForDownload,
} from "@schoolmitra/backend/lib/dataExportService";

export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapErrorStatus(msg: string): number {
  if (msg.includes("Unauthorized")) return 401;
  if (msg.includes("Forbidden") || msg.includes("Access Denied")) return 403;
  if (msg.includes("expired")) return 410;
  if (msg.includes("not found")) return 404;
  return 400;
}

async function authorizeDownloadRequest(jobId: string) {
  if (!jobId || !UUID_REGEX.test(jobId)) {
    throw new Error("Export job not found.");
  }
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/settings/data-export", {
    id: ctx.userId,
    email: ctx.email,
    schoolId: ctx.schoolId ?? undefined,
  });
  if (!access.allowed) {
    throw new Error("Forbidden: Access denied to archive download.");
  }
  const school = await requireSchool(ctx);
  return {
    schoolId: school.id,
    actor: {
      userId: ctx.userId,
      role: ctx.role,
      email: ctx.email,
    },
  };
}

export async function HEAD(
  _req: Request,
  context: { params: { jobId: string } },
) {
  try {
    const { schoolId, actor } = await authorizeDownloadRequest(context.params.jobId);
    const meta = await verifyExportReadyForDownload(
      schoolId,
      context.params.jobId,
      actor,
    );
    const headers: Record<string, string> = {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${meta.fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (typeof meta.fileSizeBytes === "number" && meta.fileSizeBytes >= 0) {
      headers["Content-Length"] = String(meta.fileSizeBytes);
    }
    return new NextResponse(null, { status: 200, headers });
  } catch (err: any) {
    const msg = err?.message || "Export download preflight failed";
    return NextResponse.json({ error: msg }, { status: mapErrorStatus(msg) });
  }
}

export async function GET(
  req: Request,
  context: { params: { jobId: string } },
) {
  try {
    const { schoolId, actor } = await authorizeDownloadRequest(context.params.jobId);
    const url = new URL(req.url);

    if (url.searchParams.get("format") === "json") {
      const meta = await getExportDownloadUrl(
        schoolId,
        context.params.jobId,
        actor,
      );
      return NextResponse.json(meta, {
        headers: { "Cache-Control": "no-store" },
      });
    }

    const { stream, contentLength, fileName } = await prepareExportDownloadStream(
      schoolId,
      context.params.jobId,
      actor,
      { auditDownload: true },
    );

    const headers: Record<string, string> = {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (typeof contentLength === "number" && contentLength >= 0) {
      headers["Content-Length"] = String(contentLength);
    }

    return new Response(stream, { status: 200, headers });
  } catch (err: any) {
    const msg = err?.message || "Failed to download export archive";
    return NextResponse.json({ error: msg }, { status: mapErrorStatus(msg) });
  }
}
