import { describe, it, expect } from "vitest";
import { canRoleAccessRoute } from "@schoolmitra/validators";

describe("Wave 2: Specialist Role Portal RBAC Boundaries", () => {
  it("allows each specialist role to access its own portal prefix", () => {
    expect(canRoleAccessRoute("HR_MANAGER", "/hr-manager/manage")).toBe(true);
    expect(canRoleAccessRoute("LIBRARIAN", "/librarian/manage")).toBe(true);
    expect(canRoleAccessRoute("TRANSPORT_MANAGER", "/transport-manager/manage")).toBe(true);
    expect(canRoleAccessRoute("DRIVER", "/driver/dashboard")).toBe(true);
  });

  it("denies cross-domain specialist portal access (fail-closed)", () => {
    expect(canRoleAccessRoute("LIBRARIAN", "/hr-manager/manage")).toBe(false);
    expect(canRoleAccessRoute("HR_MANAGER", "/transport-manager/manage")).toBe(false);
    expect(canRoleAccessRoute("TRANSPORT_MANAGER", "/librarian/manage")).toBe(false);
    expect(canRoleAccessRoute("DRIVER", "/hr-manager/manage")).toBe(false);
  });
});
