import { describe, it, expect } from "vitest";
import { evaluateMiddlewareRequest } from "../authSessionEdge";

describe("Public Verification Route Accessibility via Auth Middleware", () => {
  it("permits unauthenticated access to /claim-account and /claim-student-account", () => {
    const parentDecision = evaluateMiddlewareRequest({
      pathname: "/claim-account",
      session: null,
    });
    expect(parentDecision).toEqual({ action: "allow" });

    const studentDecision = evaluateMiddlewareRequest({
      pathname: "/claim-student-account",
      session: null,
    });
    expect(studentDecision).toEqual({ action: "allow" });
  });

  it("redirects unauthenticated requests to protected routes to /login", () => {
    const protectedDecision = evaluateMiddlewareRequest({
      pathname: "/dashboard",
      session: null,
    });
    expect(protectedDecision).toEqual({ action: "redirect", location: "/login" });
  });

  it("forces users with mustChangePassword=true to /force-password-change", () => {
    const forcedDecision = evaluateMiddlewareRequest({
      pathname: "/dashboard",
      session: {
        user: {
          id: "u-1",
          userId: "u-1",
          email: "principal@school.edu",
          schoolId: "s-1",
          role: "PRINCIPAL",
          mustChangePassword: true,
        },
      },
    });
    expect(forcedDecision).toEqual({
      action: "redirect",
      location: "/force-password-change",
    });
  });
});
