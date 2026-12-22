import { describe, it, expect } from "vitest";
import { authConfig } from "../auth/auth.config";

describe("Public Verification Route Accessibility via Auth Middleware", () => {
  it("permits unauthenticated access to /claim-account and /claim-student-account", () => {
    const authorizedFn = authConfig.callbacks?.authorized;
    expect(authorizedFn).toBeDefined();

    const reqParent = {
      nextUrl: new URL("http://localhost:3000/claim-account?token=abc123def456"),
      headers: new Headers(),
    };
    const allowedParent = (authorizedFn as any)({ auth: null, request: reqParent });
    expect(allowedParent).toBe(true);

    const reqStudent = {
      nextUrl: new URL("http://localhost:3000/claim-student-account?token=xyz789"),
      headers: new Headers(),
    };
    const allowedStudent = (authorizedFn as any)({ auth: null, request: reqStudent });
    expect(allowedStudent).toBe(true);
  });
});
