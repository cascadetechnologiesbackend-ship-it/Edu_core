import { redirect } from "next/navigation";
import { getBackendServerAuth } from "@/lib/serverApiClient";

export interface PlatformAdminContext {
  userId: string;
  schoolId: null;
  role: "SUPER_ADMIN";
  email: string;
}

/**
 * Enforces strict platform SUPER_ADMIN access on Server Component pages under
 * `/super-admin/*`. Every platform page must invoke this guard before loading data.
 */
export async function requireSuperAdminPlatformPage(
  callbackPath: string = "/super-admin/dashboard",
): Promise<PlatformAdminContext> {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const auth = await getBackendServerAuth();

  if (!auth?.user?.id) {
    redirect(
      `${basePath}/login?callbackUrl=${encodeURIComponent(`${basePath}${callbackPath}`)}`,
    );
  }

  if (auth.impersonation || auth.user.role !== "SUPER_ADMIN") {
    redirect(`${basePath}/dashboard`);
  }

  return {
    userId: auth.user.id,
    schoolId: null,
    role: "SUPER_ADMIN",
    email: auth.user.email,
  };
}
