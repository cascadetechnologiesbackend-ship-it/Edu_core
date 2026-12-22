import { headers } from "next/headers";
import { db } from "@/db";
import { schools } from "@/db/schema";
import { eq, or } from "drizzle-orm";
import { notFound } from "next/navigation";
import { cache as reactCache } from "react";

export {
  TenantSecurityService,
  withTenant,
  withAuthContext,
  withPlatformContext,
  type TenantCapability,
  type TenantTransaction,
} from "@schoolmitra/database/tenant";

const safeCache =
  typeof reactCache === "function"
    ? reactCache
    : <T extends (...args: any[]) => any>(fn: T): T => fn;

/**
 * Resolves the active tenant school from the request headers' subdomain.
 * Wrapped in React cache() to deduplicate queries within a single RSC request.
 */
export const getActiveTenant = safeCache(async () => {
  const host = headers().get("host") || "";
  const parts = host.split(".");
  let tenant = "";

  const isCloudDeploymentDomain =
    host.endsWith(".vercel.app") ||
    host.endsWith(".onrender.com") ||
    host.endsWith(".railway.app") ||
    host.endsWith(".amazonaws.com");

  if (host.includes("localhost") || host.includes("127.0.0.1")) {
    if (parts.length > 1 && parts[0] !== "localhost" && parts[0] !== "127") {
      tenant = parts[0] || "";
    }
  } else if (!isCloudDeploymentDomain && parts.length > 2) {
    tenant = parts[0] || "";
  }

  if (!tenant || tenant === "www") {
    return null;
  }

  const cleanTenant = tenant.toLowerCase().trim();
  const school = await db.query.schools.findFirst({
    where: or(
      eq(schools.slug, cleanTenant),
      eq(schools.udiseCode, cleanTenant),
    ),
  });

  if (!school) {
    notFound();
  }

  return school;
});

/**
 * Resolves tenant school from a session-provided schoolId.
 */
export async function getTenantFromSession(schoolId: string | null | undefined) {
  if (!schoolId) return null;

  const school = await db.query.schools.findFirst({
    where: eq(schools.id, schoolId),
  });

  return school ?? null;
}
