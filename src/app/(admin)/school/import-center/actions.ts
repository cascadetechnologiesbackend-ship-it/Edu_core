"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

function safeRevalidate(path: string) {
  try {
    revalidatePath(path);
  } catch {}
}

export interface DryRunValidationResult {
  rowNumber: number;
  admissionNumber: string;
  studentName?: string | undefined;
  amount: number;
  isValid: boolean;
  error?: string | undefined;
}

export interface DryRunValidationSummary {
  totalRows: number;
  validRowsCount: number;
  invalidRowsCount: number;
  duplicatesCount?: number;
  canCommit: boolean;
  rows: Array<{
    rowNumber: number;
    identifier: string;
    displayName: string;
    classSection?: string;
    isValid: boolean;
    isDuplicate?: boolean;
    error?: string;
    actionableFix?: string;
    status?: "NEW" | "UPDATE_MERGE" | "SKIP_DUPLICATE" | "ERROR";
    normalizedData?: Record<string, any>;
  }>;
  rejectedRowsCsv: string;
}

export interface ImportCommitResult {
  success: boolean;
  totalProcessed: number;
  createdCount: number;
  skippedCount: number;
  duplicatesMergedCount?: number | undefined;
  errors: string[];
  rejectedRowsCsv: string;
  message?: string | undefined;
  finishedState?:
    | {
        title: string;
        message: string;
        nextActionLabel: string;
        nextActionHref: string;
      }
    | undefined;
}

export async function validateHistoricalFeeBalances(
  academicYearId: string,
  rows: {
    admissionNumber: string;
    grossAmount: number;
    dueDate?: string | undefined;
  }[],
) {
  return await serverTrpcMutation<{
    success: boolean;
    totalCount?: number;
    validCount?: number;
    invalidCount?: number;
    results: DryRunValidationResult[];
    summary?: DryRunValidationSummary;
    message?: string;
  }>("adminOps.validateHistoricalFeeBalances", { academicYearId, rows });
}

export async function importHistoricalFeeBalances(
  academicYearId: string,
  rows: {
    admissionNumber: string;
    grossAmount: number;
    dueDate?: string | undefined;
  }[],
) {
  const res = await serverTrpcMutation<{
    success: boolean;
    count: number;
    skippedCount: number;
    errors: string[];
    rejectedRowsCsv: string;
    message?: string;
    finishedState?: ImportCommitResult["finishedState"];
  }>("adminOps.importHistoricalFeeBalances", { academicYearId, rows });
  safeRevalidate("/school/import-center");
  safeRevalidate("/school/due-fees");
  return res;
}

export async function validateStudentImportAction(
  rows: Record<string, string>[],
): Promise<DryRunValidationSummary> {
  return await serverTrpcMutation<DryRunValidationSummary>("adminOps.validateStudentImport", { rows });
}

export async function commitStudentImportAction(
  rows: Record<string, string>[],
  options?: { allOrNothing?: boolean; resilient?: boolean },
): Promise<ImportCommitResult> {
  const res = await serverTrpcMutation<ImportCommitResult>("adminOps.commitStudentImport", {
    rows,
    ...(options ? { options } : {}),
  });
  safeRevalidate("/school/import-center");
  safeRevalidate("/students");
  return res;
}

export async function validateStaffImportAction(
  rows: Record<string, string>[],
): Promise<DryRunValidationSummary> {
  return await serverTrpcMutation<DryRunValidationSummary>("adminOps.validateStaffImport", { rows });
}

export async function commitStaffImportAction(
  rows: Record<string, string>[],
  options?: { allOrNothing?: boolean; resilient?: boolean },
): Promise<ImportCommitResult> {
  const res = await serverTrpcMutation<ImportCommitResult>("adminOps.commitStaffImport", {
    rows,
    ...(options ? { options } : {}),
  });
  safeRevalidate("/school/import-center");
  safeRevalidate("/hr");
  return res;
}
