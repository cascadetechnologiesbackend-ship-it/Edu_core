"use server";

import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";
import { safeRevalidateFinancePaths } from "@/lib/revalidateFinancePaths";
import type { StudentFeeCard } from "@schoolmitra/validators";

export interface InvoiceCollectionItem {
  invoiceId: string;
  amountPaid: number;
  discountAdjustment?: number | undefined;
  lateFeeAdjustment?: number | undefined;
}

export interface MultiInvoiceCollectionPayload {
  studentId: string;
  items: InvoiceCollectionItem[];
  paymentMethod: "CASH" | "UPI" | "CHEQUE" | "DD" | "NEFT" | "RTGS" | "ONLINE";
  bankAccountId?: string | null | undefined;
  transactionReference?: string | null | undefined;
  remarks?: string | null | undefined;
  idempotencyKey?: string | undefined;
  chequeDate?: string | null | undefined;
  drawnOnBank?: string | null | undefined;
  isPostDated?: boolean | undefined;
}

export interface StudentFinancialSummary {
  totalBilled: number;
  totalPaid: number;
  totalConcessions: number;
  totalRefunded: number;
  totalOutstanding: number;
  overdueAmount: number;
  creditBalance: number;
  recentPayments: Array<{
    id: string;
    receiptNumber: string;
    receiptGroupId: string | null;
    amountPaid: number;
    paymentMethod: string;
    paymentDate: string;
    transactionReference: string | null;
  }>;
}

export async function searchStudentsAction(
  query?: string,
  options?: { offset?: number; limit?: number },
) {
  try {
    return await serverTrpcQuery<{
      success: true;
      students: StudentFeeCard[];
      hasMore?: boolean;
      message?: string;
    }>("fees.searchStudentsForFees", {
      query,
      offset: options?.offset,
      limit: options?.limit,
    });
  } catch (error: any) {
    return {
      success: false as const,
      students: [] as StudentFeeCard[],
      hasMore: false,
      message: error?.message || "Failed to search students.",
    };
  }
}

export async function getStudentFeeCardAction(studentId: string) {
  try {
    return await serverTrpcQuery<{
      success: true;
      feeCard: StudentFeeCard;
      summary: StudentFinancialSummary;
      message?: string;
    }>("fees.getStudentFeeCard", { studentId });
  } catch (error: any) {
    return {
      success: false as const,
      message: error?.message || "Failed to load student fee card.",
    };
  }
}

export async function getStudentInvoicesAction(studentId: string) {
  try {
    return await serverTrpcQuery<{
      success: true;
      invoices: any[];
      message?: string;
    }>("fees.getStudentInvoices", { studentId });
  } catch (error: any) {
    return {
      success: false as const,
      invoices: [],
      message: error?.message || "Failed to load student invoices.",
    };
  }
}

export async function processCounterCollection(
  input: FormData | MultiInvoiceCollectionPayload,
) {
  try {
    let payload: MultiInvoiceCollectionPayload;

    if (typeof FormData !== "undefined" && input instanceof FormData) {
      const itemsRaw = input.get("items");
      const items: InvoiceCollectionItem[] =
        typeof itemsRaw === "string" && itemsRaw.trim()
          ? JSON.parse(itemsRaw)
          : [
              {
                invoiceId: String(input.get("invoiceId") || "").trim(),
                amountPaid: Number(input.get("amountPaid") || 0),
                discountAdjustment: Number(input.get("discountAdjustment") || 0) || undefined,
                lateFeeAdjustment: Number(input.get("lateFeeAdjustment") || 0) || undefined,
              },
            ];

      const idempotencyKey = String(input.get("idempotencyKey") || "").trim();
      payload = {
        studentId: String(input.get("studentId") || "").trim(),
        items,
        paymentMethod: (String(input.get("paymentMethod") || "CASH").trim() as any) || "CASH",
        bankAccountId: String(input.get("bankAccountId") || "").trim() || null,
        transactionReference: String(input.get("transactionReference") || "").trim() || null,
        remarks: String(input.get("remarks") || "").trim() || null,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        chequeDate: String(input.get("chequeDate") || "").trim() || null,
        drawnOnBank: String(input.get("drawnOnBank") || "").trim() || null,
        isPostDated: input.get("isPostDated") === "true" || input.get("isPostDated") === "on",
      };
    } else {
      payload = input as MultiInvoiceCollectionPayload;
    }

    const result = await serverTrpcMutation<{
      success: true;
      message?: string;
      receiptNumber?: string;
      date?: string;
      items?: any[];
      totalAmountPaid?: number;
      paymentMethod?: string;
      transactionReference?: string | null;
      paymentId?: string;
      receiptData?: any;
    }>("fees.processCounterCollection", payload);

    safeRevalidateFinancePaths();
    return result;
  } catch (error: any) {
    return {
      success: false as const,
      message: error?.message || "Failed to collect payment.",
    };
  }
}
