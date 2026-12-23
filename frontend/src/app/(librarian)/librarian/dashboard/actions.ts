"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";

export interface LibrarianDashboardMetrics {
  totalCopies: number;
  availableCopies: number;
  currentlyIssued: number;
  overdueCount: number;
  distinctCategoriesCount: number;
  topCategories: Array<{ category: string; count?: number }>;
}

export async function getLibrarianDashboardMetricsAction(): Promise<
  | { success: true; metrics: LibrarianDashboardMetrics; error?: undefined }
  | { success: false; metrics: null; error: string }
> {
  try {
    const { metrics } = await serverTrpcQuery<{
      schoolName: string;
      metrics: LibrarianDashboardMetrics;
    }>("library.getDashboardMetrics");
    return { success: true, metrics };
  } catch (err) {
    return {
      success: false,
      metrics: null,
      error: err instanceof Error ? err.message : "FORBIDDEN",
    };
  }
}
