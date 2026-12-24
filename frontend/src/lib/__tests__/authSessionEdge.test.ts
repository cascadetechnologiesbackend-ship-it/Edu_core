import { describe, it, expect } from "vitest";
import { SignJWT } from "jose";
import { verifySessionJwt } from "../authSessionEdge";

const TEST_SECRET_STR =
  "schoolmitra-erp-auth-secret-fallback-key-min-64-characters-long-key!!";
process.env.AUTH_SECRET = TEST_SECRET_STR;
const TEST_SECRET = new TextEncoder().encode(TEST_SECRET_STR);

describe("authSessionEdge HS512 + legacy HS256 parity", () => {
  it("verifies newly minted HS512 session JWTs", async () => {
    const token = await new SignJWT({
      sub: "u-1",
      email: "admin@school.edu",
      role: "SCHOOL_ADMIN",
      schoolId: "s-1",
      sessionVersion: 2,
    })
      .setProtectedHeader({ alg: "HS512" })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(TEST_SECRET);

    const verified = await verifySessionJwt(token);
    expect(verified?.user.id).toBe("u-1");
    expect(verified?.user.role).toBe("SCHOOL_ADMIN");
  });

  it("verifies legacy HS256 session JWTs during rolling migration", async () => {
    const token = await new SignJWT({
      sub: "u-2",
      email: "teacher@school.edu",
      role: "TEACHER",
      schoolId: "s-1",
      sessionVersion: 1,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(TEST_SECRET);

    const verified = await verifySessionJwt(token);
    expect(verified?.user.id).toBe("u-2");
    expect(verified?.user.role).toBe("TEACHER");
  });
});
