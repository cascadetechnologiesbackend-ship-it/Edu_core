import { describe, it, expect } from "vitest";
import { isPublicAnalyticsRoute } from "@/components/analytics/ClarityScript";
import fs from "node:fs";
import path from "node:path";

describe("Phase P1 Shell Security, Clarity Restriction & SSR Integrity", () => {
  it("allows Clarity strictly on unauthenticated public routes and disables it on all portals", () => {
    expect(isPublicAnalyticsRoute("/")).toBe(true);
    expect(isPublicAnalyticsRoute("/login")).toBe(true);
    expect(isPublicAnalyticsRoute("/onboard")).toBe(true);
    expect(isPublicAnalyticsRoute("/forgot-password")).toBe(true);
    expect(isPublicAnalyticsRoute("/apply/demo-cbse")).toBe(true);
    expect(isPublicAnalyticsRoute("/verify-tc/demo-cbse")).toBe(true);
    expect(isPublicAnalyticsRoute("/s/demo-cbse/results")).toBe(true);

    // Must be disabled on ALL authenticated portals
    expect(isPublicAnalyticsRoute("/dashboard")).toBe(false);
    expect(isPublicAnalyticsRoute("/students")).toBe(false);
    expect(isPublicAnalyticsRoute("/school/fees-dashboard")).toBe(false);
    expect(isPublicAnalyticsRoute("/teacher/dashboard")).toBe(false);
    expect(isPublicAnalyticsRoute("/parent/dashboard")).toBe(false);
    expect(isPublicAnalyticsRoute("/student/dashboard")).toBe(false);
    expect(isPublicAnalyticsRoute("/accountant/vouchers")).toBe(false);
    expect(isPublicAnalyticsRoute("/super-admin/dashboard")).toBe(false);
    expect(isPublicAnalyticsRoute(null)).toBe(false);
  });

  it("removes external blocking Google Fonts stylesheet links from root layout", () => {
    const layoutSource = fs.readFileSync(
      path.resolve(__dirname, "../app/layout.tsx"),
      "utf-8"
    );
    const globalsSource = fs.readFileSync(
      path.resolve(__dirname, "../app/globals.css"),
      "utf-8"
    );
    expect(layoutSource).not.toContain("next/font/google");
    expect(layoutSource).not.toContain("fonts.googleapis.com");
    expect(layoutSource).not.toContain("fonts.gstatic.com");
    expect(globalsSource).toContain("--font-inter:");
  });

  it("routes all role layouts through Fastify backend auth/cached school lookup rather than raw uncached schools queries", () => {
    const layoutPaths = [
      "../app/(admin)/layout.tsx",
      "../app/(accountant)/layout.tsx",
      "../app/(teacher)/layout.tsx",
      "../app/(parent)/layout.tsx",
      "../app/(student)/layout.tsx",
      "../app/(driver)/layout.tsx",
      "../app/(librarian)/layout.tsx",
      "../app/(principal)/layout.tsx",
      "../app/(transport-manager)/layout.tsx",
    ];
    for (const rel of layoutPaths) {
      const src = fs.readFileSync(path.resolve(__dirname, rel), "utf-8");
      expect(src).toContain("getBackendServerAuth");
      expect(src).not.toContain("db.query.schools.findFirst");
    }
  });
});
