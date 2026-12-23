"use server";

import type { ConcessionSummaryReport } from "@/types/accounting";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export async function getConcessionSummaryReportAction(
  academicYearId?: string | null,
): Promise<{ success: boolean; data?: ConcessionSummaryReport; message?: string }> {
  try {
    return await serverTrpcQuery("accounting.getConcessionSummaryReport", {
      academicYearId: academicYearId ?? null,
    });
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to generate concession summary report",
    };
  }
}

export async function exportConcessionSummaryXlsxAction(
  academicYearId?: string | null,
): Promise<{ success: boolean; base64?: string; filename?: string; message?: string }> {
  try {
    return await serverTrpcMutation("accounting.exportConcessionSummaryXlsx", {
      academicYearId: academicYearId ?? null,
    });
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to export concession summary report",
    };
  }
}
