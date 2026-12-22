"use client";

import { useEffect, useRef, useCallback } from "react";
import { usePathname } from "next/navigation";
import { useAuthSession } from "@/components/providers/AuthSessionProvider";
import { useReportWebVitals } from "next/web-vitals";

export type DeviceTier = "low" | "mid" | "high";

export function getDeviceTier(): DeviceTier {
  if (typeof window === "undefined") return "mid";
  const nav = navigator as any;
  const memory = nav.deviceMemory; // RAM in GB
  const cores = nav.hardwareConcurrency; // Logical cores

  if ((memory !== undefined && memory < 4) || (cores !== undefined && cores <= 4)) {
    return "low";
  }
  if (memory !== undefined && memory >= 8 && cores !== undefined && cores >= 8) {
    return "high";
  }
  return "mid";
}

export function getConnectionType(): string {
  if (typeof window === "undefined") return "unknown";
  const nav = navigator as any;
  return nav.connection?.effectiveType || "unknown";
}

export interface MetricPayload {
  id: string;
  name: string;
  value: number;
  route: string;
  timestamp: number;
  attribution?: any;
}

export interface WebVitalsBatch {
  appVersion: string;
  deviceTier: DeviceTier;
  connectionType: string;
  role: string;
  schoolId: string;
  metrics: MetricPayload[];
}

export function WebVitalsReporter() {
  const pathname = usePathname();
  const { data: session } = useAuthSession();

  const bufferRef = useRef<MetricPayload[]>([]);
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);

  const role = (session?.user as any)?.role || "ANONYMOUS";
  const schoolId = (session?.user as any)?.schoolId || "PUBLIC";
  const appVersion = process.env.NEXT_PUBLIC_APP_VERSION || "6.0.0";

  const flushBuffer = useCallback(() => {
    if (bufferRef.current.length === 0) return;

    const payload: WebVitalsBatch = {
      appVersion,
      deviceTier: getDeviceTier(),
      connectionType: getConnectionType(),
      role,
      schoolId,
      metrics: [...bufferRef.current],
    };

    bufferRef.current = [];

    if (process.env.NODE_ENV !== "production") return;

    const data = JSON.stringify(payload);
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
    const endpoint = `${basePath}/api/telemetry/vitals`;

    if (typeof navigator !== "undefined" && navigator.sendBeacon) {
      const blob = new Blob([data], { type: "application/json" });
      const sent = navigator.sendBeacon(endpoint, blob);
      if (!sent) {
        fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: data,
          keepalive: true,
        }).catch(() => {});
      }
    } else {
      fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: data,
        keepalive: true,
      }).catch(() => {});
    }
  }, [appVersion, role, schoolId]);

  const visitedRoutesRef = useRef<Set<string>>(new Set());
  const navStartRef = useRef<{ from: string; startedAt: number } | null>(null);
  const currentPathRef = useRef<string>(pathname);
  currentPathRef.current = pathname;

  useEffect(() => {
    if (typeof window === "undefined") return;
    visitedRoutesRef.current.add(currentPathRef.current);

    const onClick = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      const href = anchor.getAttribute("href");
      if (!href || !href.startsWith("/")) return;
      const targetPath = href.split("?")[0]?.split("#")[0] || href;
      if (targetPath !== currentPathRef.current) {
        navStartRef.current = { from: currentPathRef.current, startedAt: performance.now() };
      }
    };

    const onError = (ev: ErrorEvent) => {
      const msg = (ev.message || "").toLowerCase();
      if (msg.includes("hydrat") || msg.includes("#418") || msg.includes("#423") || msg.includes("#425")) {
        bufferRef.current.push({
          id: `hyd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: "HYDRATION_ERROR",
          value: 1,
          route: currentPathRef.current,
          timestamp: Date.now(),
        });
      }
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener("error", onError);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("error", onError);
    };
  }, []);

  useEffect(() => {
    const started = navStartRef.current;
    if (!started || started.from === pathname) {
      visitedRoutesRef.current.add(pathname);
      return;
    }
    const startTs = started.startedAt;
    const isWarm = visitedRoutesRef.current.has(pathname);
    visitedRoutesRef.current.add(pathname);
    navStartRef.current = null;

    let rafId = 0;
    rafId = requestAnimationFrame(() => {
      const elapsedMs = Math.max(0, Math.round((performance.now() - startTs) * 100) / 100);
      bufferRef.current.push({
        id: `nav-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: isWarm ? "NAV_WARM" : "NAV_COLD",
        value: elapsedMs,
        route: pathname,
        timestamp: Date.now(),
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [pathname]);

  useReportWebVitals((metric) => {
    // Drop deprecated FID per performance rulebook (PF-R26: INP, never FID)
    if ((metric.name as string) === "FID") return;

    // Collect Core Web Vitals: LCP, INP, CLS, TTFB, FCP
    const payload: MetricPayload = {
      id: metric.id,
      name: metric.name,
      value: Math.round(metric.value * 100) / 100,
      route: pathname,
      timestamp: Date.now(),
      attribution: (metric as any).attribution,
    };

    bufferRef.current.push(payload);

    // If buffer exceeds threshold, flush on idle
    if (bufferRef.current.length >= 8) {
      flushBuffer();
      return;
    }

    // Schedule idle flush
    if (!timeoutRef.current) {
      if (typeof window !== "undefined" && "requestIdleCallback" in window) {
        (window as any).requestIdleCallback(() => {
          flushBuffer();
          timeoutRef.current = null;
        }, { timeout: 4000 });
      } else {
        timeoutRef.current = setTimeout(() => {
          flushBuffer();
          timeoutRef.current = null;
        }, 4000);
      }
    }
  });

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushBuffer();
      }
    };

    window.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", flushBuffer);

    return () => {
      window.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", flushBuffer);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      flushBuffer();
    };
  }, [flushBuffer]);

  return null;
}
