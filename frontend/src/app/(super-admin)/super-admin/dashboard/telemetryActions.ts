"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";

export interface InfrastructureTelemetry {
  timestamp: string;
  uptimeSeconds: number;
  dbLatencyMs: number;
  dbStatus: "HEALTHY" | "DEGRADED" | "UNHEALTHY";
  redisStatus: "HEALTHY" | "DEGRADED" | "UNHEALTHY";
  redisLatencyMs: number;
  ecs: {
    cpuPercent: number;
    memoryPercent: number;
    cluster: string;
    service: string;
  };
  alb: {
    requestCount: number;
    latencyMs: number;
    errors4xx: number;
    errors5xx: number;
  };
  rds: {
    cpuPercent: number;
    connections: number;
    freeStorageGb: number;
  };
  alarms: {
    name: string;
    state: "OK" | "ALARM" | "INSUFFICIENT_DATA";
    metric: string;
  }[];
  awsRegion: string;
  dashboardUrl: string;
}

export async function getInfrastructureTelemetryAction(): Promise<{
  success: boolean;
  data?: InfrastructureTelemetry;
  error?: string;
}> {
  try {
    return await serverTrpcQuery<{
      success: boolean;
      data?: InfrastructureTelemetry;
      error?: string;
    }>("platform.getInfrastructureTelemetry");
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "UNAUTHORIZED",
    };
  }
}
