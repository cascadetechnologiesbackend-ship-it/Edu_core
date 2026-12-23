"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";

export type FeeInvoiceStatus =
  | "PAID"
  | "PARTIAL"
  | "PENDING"
  | "OVERDUE"
  | "WAIVED"
  | "CANCELLED";

export interface StudentFeeInvoiceItem {
  id: string;
  invoiceNumber: string;
  term: string;
  dueDate: string;
  totalAmount: number;
  paidAmount: number;
  balanceAmount: number;
  lateFeeAmount: number;
  status: FeeInvoiceStatus;
}

export interface StudentFeePaymentItem {
  id: string;
  receiptNumber: string;
  invoiceId: string;
  paymentDate: string;
  amount: number;
  paymentMode: string;
  transactionRef: string | null;
  status: string;
}

export interface StudentFeesData {
  success: boolean;
  student: {
    studentId: string;
    studentName: string;
    className: string;
    sectionName: string;
    academicYearLabel: string;
  };
  totalBilled: number;
  totalPaid: number;
  totalOutstanding: number;
  invoices: StudentFeeInvoiceItem[];
  payments: StudentFeePaymentItem[];
  error?: string;
}

export async function getStudentFeesAction(
  studentIdParam?: string,
): Promise<StudentFeesData> {
  try {
    return await serverTrpcQuery<StudentFeesData>("student.getFees", {
      studentId: studentIdParam ?? null,
    });
  } catch (err: any) {
    return {
      success: false,
      student: {
        studentId: "",
        studentName: "",
        className: "",
        sectionName: "",
        academicYearLabel: "",
      },
      totalBilled: 0,
      totalPaid: 0,
      totalOutstanding: 0,
      invoices: [],
      payments: [],
      error: err?.message || "Failed to load fee invoices",
    };
  }
}
