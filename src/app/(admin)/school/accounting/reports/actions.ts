"use server";

import type {
  BalanceSheetReport,
  IncomeExpenditureReport,
  TrialBalanceReport,
} from "@/types/accounting";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface ReportFilterInput {
  startDate?: string | undefined;
  endDate?: string | undefined;
  asOfDate?: string | undefined;
}

export async function getTrialBalanceAction(
  filters?: ReportFilterInput,
): Promise<{ success: boolean; data?: TrialBalanceReport; message?: string }> {
  try {
    const res = await serverTrpcQuery<{ report: TrialBalanceReport }>(
      "accounting.getTrialBalance",
      filters || {},
    );
    return { success: true, data: res.report };
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to generate Trial Balance",
    };
  }
}

export async function getIncomeExpenditureAction(
  filters?: ReportFilterInput,
): Promise<{ success: boolean; data?: IncomeExpenditureReport; message?: string }> {
  try {
    const res = await serverTrpcQuery<{ report: IncomeExpenditureReport }>(
      "accounting.getIncomeExpenditure",
      filters || {},
    );
    return { success: true, data: res.report };
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to generate Income & Expenditure statement",
    };
  }
}

export async function getBalanceSheetAction(
  filters?: ReportFilterInput,
): Promise<{ success: boolean; data?: BalanceSheetReport; message?: string }> {
  try {
    const res = await serverTrpcQuery<{ report: BalanceSheetReport }>(
      "accounting.getBalanceSheet",
      { asOfDate: filters?.asOfDate || filters?.endDate },
    );
    return { success: true, data: res.report };
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to generate Balance Sheet",
    };
  }
}

export interface ExportReportParams {
  reportType: "TRIAL_BALANCE" | "INCOME_EXPENDITURE" | "BALANCE_SHEET";
  startDate?: string | undefined;
  endDate?: string | undefined;
  asOfDate?: string | undefined;
}

export async function exportFinancialReportExcelAction(
  params: ExportReportParams,
): Promise<{ success: boolean; base64?: string; filename?: string; message?: string }> {
  try {
    return await serverTrpcMutation("accounting.exportFinancialReportExcel", params);
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to export report",
    };
  }
}
