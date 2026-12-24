import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockSessionRef } = vi.hoisted(() => ({
  mockSessionRef: {
    current: {
      id: "u-1",
      role: "PRINCIPAL",
      schoolId: "school-A",
    },
  },
}));

vi.mock("@/lib/serverApiClient", () => ({
  getBackendServerAuth: vi.fn(async () => ({
    user: mockSessionRef.current,
    school: { id: mockSessionRef.current.schoolId, name: "School A" },
  })),
  serverTrpcQuery: vi.fn(async (procedure: string) => {
    const user = mockSessionRef.current;
    if (procedure === "library.getDashboardMetrics") {
      if (!["SUPER_ADMIN", "SCHOOL_ADMIN", "LIBRARIAN"].includes(user.role)) {
        throw new Error(`FORBIDDEN: Role ${user.role} is not permitted`);
      }
      return { schoolName: "School A", metrics: {} };
    }
    if (procedure === "transport.getDashboardMetrics") {
      if (!["SUPER_ADMIN", "SCHOOL_ADMIN", "TRANSPORT_MANAGER"].includes(user.role)) {
        throw new Error(`FORBIDDEN: Role ${user.role} is not permitted`);
      }
      return { schoolName: "School A", metrics: {} };
    }
    if (procedure === "principal.getDashboardMetrics") {
      if (!["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(user.role)) {
        throw new Error(`FORBIDDEN: Role ${user.role} is not permitted`);
      }
      return {
        success: true,
        schoolName: "School A",
        metrics: { activeSectionsCount: 2 },
      };
    }
    return {};
  }),
}));

import { getPrincipalDashboardMetricsAction } from "../app/(principal)/principal/dashboard/actions";
import { getLibrarianDashboardMetricsAction } from "../app/(librarian)/librarian/dashboard/actions";
import { getTransportDashboardMetricsAction } from "../app/(transport-manager)/transport/dashboard/actions";

describe("Sprint S23: Frontend Server Action RBAC Fail-Closed Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthorized roles from calling Principal Dashboard action", async () => {
    const unauthorizedRoles = ["PARENT", "STUDENT", "TEACHER", "DRIVER", "LIBRARIAN", "TRANSPORT_MANAGER"];
    for (const role of unauthorizedRoles) {
      mockSessionRef.current = { id: "unauth-user", role, schoolId: "school-A" };
      const res = await getPrincipalDashboardMetricsAction();
      expect(res.success).toBe(false);
      expect(res.metrics).toBeNull();
      expect(res.error).toContain("FORBIDDEN");
    }
  });

  it("permits authorized roles to call Principal Dashboard action", async () => {
    for (const role of ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]) {
      mockSessionRef.current = { id: "auth-user", role, schoolId: "school-A" };
      const res = await getPrincipalDashboardMetricsAction();
      expect(res.success).toBe(true);
      expect(res.metrics?.activeSectionsCount).toBe(2);
    }
  });

  it("rejects unauthorized roles from calling Librarian and Transport Dashboard actions", async () => {
    for (const role of ["PARENT", "STUDENT", "TEACHER", "DRIVER", "PRINCIPAL", "TRANSPORT_MANAGER"]) {
      mockSessionRef.current = { id: "unauth-user", role, schoolId: "school-A" };
      const res = await getLibrarianDashboardMetricsAction();
      expect(res.success).toBe(false);
      expect(res.error).toContain("FORBIDDEN");
    }
    for (const role of ["PARENT", "STUDENT", "TEACHER", "DRIVER", "PRINCIPAL", "LIBRARIAN"]) {
      mockSessionRef.current = { id: "unauth-user", role, schoolId: "school-A" };
      const res = await getTransportDashboardMetricsAction();
      expect(res.success).toBe(false);
      expect(res.error).toContain("FORBIDDEN");
    }
  });
});
