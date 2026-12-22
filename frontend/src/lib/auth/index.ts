import { getCachedSession } from "@/lib/serverAuth";

/**
 * Strangler compatibility shim for unmigrated Checkpoints 2–7 routes/actions
 * that still call `await auth()`. Reads and verifies the Fastify-issued
 * `schoolmitra_session` HttpOnly cookie with zero NextAuth runtime dependency.
 */
export async function auth() {
  return await getCachedSession();
}
