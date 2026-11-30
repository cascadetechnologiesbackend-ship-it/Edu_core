import { z } from "zod";
import pino from "pino";

export const vitalsLogger = pino({
  level: process.env["LOG_LEVEL"] || "info",
  ...(process.env["NODE_ENV"] === "development" && {
    transport: {
      target: "pino-pretty",
      options: { colorize: true },
    },
  }),
}).child({ context: "web-vitals" });

export const metricItemSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.enum(["LCP", "INP", "CLS", "TTFB", "FCP", "NAV_COLD", "NAV_WARM", "HYDRATION_ERROR"]),
  value: z.number().nonnegative(),
  route: z.string().min(1).max(200),
  timestamp: z.number().positive(),
  attribution: z.any().optional(),
});

export const batchSchema = z.object({
  appVersion: z.string().min(1).max(50),
  deviceTier: z.enum(["low", "mid", "high", "unknown"]),
  connectionType: z.string().min(1).max(50),
  role: z.string().min(1).max(50),
  schoolId: z.string().nullable().optional(),
  metrics: z.array(metricItemSchema).min(1).max(20),
});

export type WebVitalsBatchPayload = z.infer<typeof batchSchema>;

/**
 * Checks for prohibited student identifiers or PII per PF-R111.
 * Returns true if sensitive student data is found.
 */
export function containsProhibitedPii(data: unknown): boolean {
  const serialized = JSON.stringify(data).toLowerCase();
  return (
    serialized.includes("studentid") ||
    serialized.includes("student_id") ||
    serialized.includes("aadhaar") ||
    serialized.includes("studentname") ||
    serialized.includes("admissionnumber")
  );
}

// In-memory rolling metrics store for field monitoring
interface MetricAggregate {
  count: number;
  values: number[];
}
const fieldMetricsStore = new Map<string, MetricAggregate>();
const fieldMetricsByDeviceStore = new Map<string, MetricAggregate>();

const UUID_SEGMENT_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Parameterize dynamic UUID and numeric path segments before bucketing web vitals (DPDP PF-R111).
 */
export function normalizeTelemetryRoute(route: string): string {
  const withoutQuery = (route || "/").split("?")[0]?.split("#")[0] || "/";
  const normalized = withoutQuery
    .replace(UUID_SEGMENT_RE, "[id]")
    .replace(/\/(\d+)(?=\/|$)/g, "/[num]");
  return normalized.startsWith("/") ? normalized : `/${normalized}`;
}

function appendBoundedMetric(store: Map<string, MetricAggregate>, key: string, value: number): void {
  const existing = store.get(key) || { count: 0, values: [] };
  if (existing.values.length >= 200) existing.values.shift();
  existing.values.push(value);
  existing.count++;
  store.set(key, existing);
}

export function recordFieldMetric(
  route: string,
  metricName: string,
  value: number,
  deviceTier?: string
): void {
  const safeRoute = normalizeTelemetryRoute(route);
  appendBoundedMetric(fieldMetricsStore, `${safeRoute}:${metricName}`, value);
  if (deviceTier) {
    appendBoundedMetric(fieldMetricsByDeviceStore, `${safeRoute}:${metricName}:${deviceTier}`, value);
  }
}

export function getFieldMetricStats(route: string, metricName: string) {
  const safeRoute = normalizeTelemetryRoute(route);
  const key = `${safeRoute}:${metricName}`;
  const agg = fieldMetricsStore.get(key);
  if (!agg || agg.values.length === 0) return null;

  const sorted = [...agg.values].sort((a, b) => a - b);
  const count = sorted.length;
  const p75Index = Math.ceil(0.75 * count) - 1;
  const p95Index = Math.ceil(0.95 * count) - 1;

  return {
    count,
    p75: sorted[Math.max(0, p75Index)] ?? 0,
    p95: sorted[Math.max(0, p95Index)] ?? 0,
    min: sorted[0] ?? 0,
    max: sorted[count - 1] ?? 0,
  };
}

export function resetFieldMetrics(): void {
  fieldMetricsStore.clear();
  fieldMetricsByDeviceStore.clear();
}

/**
 * Long Animation Frames (LoAF) API Observer (Spec 2.1)
 * Tracks dropped frames (>50ms) and breaks down script duration, style/layout, and paint.
 */
export function initLongAnimationFrameObserver(onReport?: (loaf: any) => void) {
  if (typeof window === "undefined" || !("PerformanceObserver" in window)) return;

  try {
    const supportedTypes = PerformanceObserver.supportedEntryTypes || [];
    if (!supportedTypes.includes("long-animation-frame")) {
      return;
    }

    const observer = new PerformanceObserver((entryList) => {
      for (const entry of entryList.getEntries()) {
        const loaf = entry as any;
        const record = {
          duration: loaf.duration,
          blockingDuration: loaf.blockingDuration,
          renderStart: loaf.renderStart,
          styleAndLayoutStart: loaf.styleAndLayoutStart,
          scripts: loaf.scripts?.map((s: any) => ({
            invoker: s.invoker,
            duration: s.duration,
            sourceURL: s.sourceURL,
            sourceFunctionName: s.sourceFunctionName,
          })),
          route: window.location.pathname,
          timestamp: Date.now(),
        };

        if (onReport) {
          onReport(record);
        } else if (process.env.NODE_ENV === "development") {
          console.warn(`[LoAF Dropped Frame] ${record.duration.toFixed(1)}ms on ${record.route}`, record);
        }
      }
    });

    observer.observe({ type: "long-animation-frame", buffered: true });
  } catch (err) {
    // Graceful fallback for browsers without LoAF
  }
}

