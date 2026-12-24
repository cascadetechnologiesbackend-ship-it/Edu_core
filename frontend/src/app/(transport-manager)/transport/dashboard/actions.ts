"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";

export interface TransportDashboardMetrics {
  activeVehiclesCount: number;
  pickupStopsCount: number;
  optedInStudentsCount: number;
  expiringDocsCount?: number;
  totalVehiclesCount?: number;
}

export async function getTransportDashboardMetricsAction(): Promise<
  | { success: true; metrics: TransportDashboardMetrics; error?: undefined }
  | { success: false; metrics: null; error: string }
> {
  try {
    const { metrics } = await serverTrpcQuery<{
      schoolName: string;
      metrics: TransportDashboardMetrics;
    }>("transport.getDashboardMetrics");
    return { success: true, metrics };
  } catch (err) {
    return {
      success: false,
      metrics: null,
      error: err instanceof Error ? err.message : "FORBIDDEN",
    };
  }
}
