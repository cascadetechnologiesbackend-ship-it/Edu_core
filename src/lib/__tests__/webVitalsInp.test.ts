import { describe, it, expect } from "vitest";
import {
  webVitalsBatchSchema,
  metricItemSchema,
  containsProhibitedPii,
  normalizeTelemetryRoute,
  recordFieldMetric,
  getFieldMetricsSummary,
} from "../webVitals";

describe("Web Vitals INP Enforcement & Schema Validation", () => {
  it("validates INP metric with interaction attribution (PF-R26)", () => {
    const validInp = {
      id: "inp-test-01",
      name: "INP",
      value: 64.2,
      route: "/dashboard",
      timestamp: Date.now(),
      attribution: {
        interactionTarget: "button#save-attendance",
        interactionType: "pointerdown",
      },
    };

    const parsed = metricItemSchema.safeParse(validInp);
    expect(parsed.success).toBe(true);
  });

  it("strictly rejects deprecated FID metric per rulebook (INP, never FID)", () => {
    const deprecatedFid = {
      id: "fid-test-01",
      name: "FID",
      value: 12.5,
      route: "/dashboard",
      timestamp: Date.now(),
    };

    const parsed = metricItemSchema.safeParse(deprecatedFid);
    expect(parsed.success).toBe(false);
  });

  it("validates all required Core Web Vitals (LCP, INP, CLS, TTFB, FCP)", () => {
    const validNames = ["LCP", "INP", "CLS", "TTFB", "FCP"];
    for (const name of validNames) {
      const metric = {
        id: `m-${name}`,
        name,
        value: 100,
        route: "/dashboard",
        timestamp: Date.now(),
      };
      const parsed = metricItemSchema.safeParse(metric);
      expect(parsed.success).toBe(true);
    }
  });

  it("enforces PF-R111: detects PII in metric payloads", () => {
    expect(containsProhibitedPii({ studentId: "stu_123" })).toBe(true);
    expect(containsProhibitedPii({ student_id: "stu_123" })).toBe(true);
    expect(containsProhibitedPii({ aadhaar: "999988887777" })).toBe(true);
    expect(containsProhibitedPii({ studentName: "Aarav" })).toBe(true);
    expect(containsProhibitedPii({ schoolId: "sch_1", role: "ADMIN", route: "/dashboard" })).toBe(false);
  });
});


describe("P0 CWV Normalization & Navigation Timing Metrics", () => {
  it("normalizes UUID and numeric segments to prevent high-cardinality and PII leaks", () => {
    expect(
      normalizeTelemetryRoute("/students/a1111111-1111-4111-8111-111111111111/fees?tab=ledger")
    ).toBe("/students/[id]/fees");
    expect(normalizeTelemetryRoute("/receipts/987654/download#top")).toBe("/receipts/[num]/download");
    expect(normalizeTelemetryRoute("exams/dashboard")).toBe("/exams/dashboard");
  });

  it("accepts NAV_COLD, NAV_WARM, and HYDRATION_ERROR in metricItemSchema", () => {
    for (const metricName of ["NAV_COLD", "NAV_WARM", "HYDRATION_ERROR"] as const) {
      const parsed = metricItemSchema.safeParse({
        id: `m-${metricName}`,
        name: metricName,
        value: metricName === "HYDRATION_ERROR" ? 1 : 42.5,
        route: "/students/[id]",
        timestamp: Date.now(),
      });
      expect(parsed.success).toBe(true);
    }
  });

  it("aggregates normalized metrics and computes percentiles cleanly", () => {
    const uniqRoute = `/telemetry-test-${Date.now()}/11111111-1111-4111-8111-111111111111`;
    recordFieldMetric(uniqRoute, "NAV_WARM", 35, "high");
    recordFieldMetric(uniqRoute, "NAV_WARM", 95, "high");
    const summary = getFieldMetricsSummary();
    const row = summary.find((s) => s.key.endsWith(":NAV_WARM") && s.key.includes("[id]"));
    expect(row).toBeDefined();
    expect(row!.count).toBeGreaterThanOrEqual(2);
    expect(row!.p95).toBeGreaterThanOrEqual(row!.p50);
  });
});
