import { redirect } from "next/navigation";
import { requireAuth, type AuthContext } from "@/lib/serverAuth";

/**
 * Enforces strict platform SUPER_ADMIN access on Server Component pages under
 * `/super-admin/*`. Because Next.js App Router renders layouts and nested page
 * components concurrently, every platform page must invoke this guard before
 * running any database queries.
 */
export async function requireSuperAdminPlatformPage(
  callbackPath: string = "/super-admin/dashboard",
): Promise<AuthContext> {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

  try {
    return await requireAuth(["SUPER_ADMIN"]);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.startsWith("UNAUTHORIZED")) {
      redirect(
        `${basePath}/login?callbackUrl=${encodeURIComponent(`${basePath}${callbackPath}`)}`,
      );
    }
    // FORBIDDEN (e.g. active school impersonation or non-SUPER_ADMIN school user)
    redirect(`${basePath}/dashboard`);
  }
}
