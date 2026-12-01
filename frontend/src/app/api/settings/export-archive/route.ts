import { NextResponse } from "next/server";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { listDataExportJobsWithProgress } from "@schoolmitra/backend/lib/dataExportService";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
    const access = assertRouteAccess(ctx.role, "/settings/data-export", {
      id: ctx.userId,
      email: ctx.email,
      schoolId: ctx.schoolId ?? undefined,
    });
    if (!access.allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const school = await requireSchool(ctx);
    const jobs = await listDataExportJobsWithProgress(school.id, {
      userId: ctx.userId,
      role: ctx.role,
      email: ctx.email,
    });

    return NextResponse.json(
      { jobs },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err: any) {
    const msg = err?.message || "Failed to fetch export jobs";
    const status = msg.includes("Unauthorized")
      ? 401
      : msg.includes("Forbidden")
        ? 403
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
