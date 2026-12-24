import { SignJWT, jwtVerify } from "jose";
import { getJwtSecret } from "./jwtSecret";

export interface SessionUser {
  id: string;
  email: string;
  name?: string | null;
  schoolId: string | null;
  role: string;
  mustChangePassword?: boolean;
  sessionVersion?: number;
  isDemo?: boolean;
  isImpersonating?: boolean;
  impersonatedBySuperAdminId?: string;
}

export interface AuthSession {
  user: SessionUser;
}

export const SESSION_COOKIE_NAME = "schoolmitra_session";
const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours

export const SESSION_JWT_ALG = "HS512" as const;
const SESSION_ALLOWED_ALGS = ["HS512", "HS256"];

export async function signSessionToken(
  user: SessionUser,
  ttlSeconds = SESSION_TTL_SECONDS,
): Promise<string> {
  return await new SignJWT({
    sub: user.id,
    email: user.email,
    name: user.name ?? null,
    schoolId: user.schoolId ?? null,
    role: user.role,
    mustChangePassword: Boolean(user.mustChangePassword),
    sessionVersion: user.sessionVersion ?? 1,
    isDemo: Boolean(user.isDemo),
  })
    .setProtectedHeader({ alg: SESSION_JWT_ALG })
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(getJwtSecret());
}

export async function verifySessionToken(
  token: string | null | undefined,
): Promise<AuthSession | null> {
  if (!token || typeof token !== "string") return null;
  try {
    const { payload } = await jwtVerify(token, getJwtSecret(), {
      algorithms: SESSION_ALLOWED_ALGS,
    });
    const id = typeof payload.sub === "string" ? payload.sub : "";
    const email = typeof payload.email === "string" ? payload.email : "";
    const role = typeof payload.role === "string" ? payload.role : "";
    if (!id || !email || !role) return null;

    return {
      user: {
        id,
        email,
        name: typeof payload.name === "string" ? payload.name : null,
        schoolId: typeof payload.schoolId === "string" ? payload.schoolId : null,
        role,
        mustChangePassword: Boolean(payload.mustChangePassword),
        sessionVersion:
          typeof payload.sessionVersion === "number" ? payload.sessionVersion : 1,
        isDemo: Boolean(payload.isDemo),
      },
    };
  } catch {
    return null;
  }
}
