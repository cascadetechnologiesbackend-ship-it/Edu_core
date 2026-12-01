import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCachedSession } from "@/lib/serverAuth";
import { verifyImpersonationToken } from "@/lib/impersonation";
import { logPlatformAuditEvent } from "@/lib/auditLogger";

export async function POST() {
  const session = await getCachedSession();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "SUPER_ADMIN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const cookieStore = cookies();
  const existingToken = cookieStore.get("sm_impersonation")?.value;
  const parsed = verifyImpersonationToken(existingToken);

  if (parsed?.schoolId && parsed.superAdminId === session.user.id) {
    await logPlatformAuditEvent({
      superAdminId: session.user.id,
      superAdminEmail: session.user.email ?? "",
      action: "EXIT_IMPERSONATION",
      targetSchoolId: parsed.schoolId,
      entityType: "school",
      entityId: parsed.schoolId,
      metadata: {
        schoolName: parsed.schoolName || "School Instance",
      },
    }).catch(() => {});
  }

  const isHttps = (
    process.env.AUTH_URL ||
    process.env.NEXTAUTH_URL ||
    ""
  ).startsWith("https://");

  cookieStore.set("sm_impersonation", "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
  });

  return NextResponse.json({ success: true });
}
