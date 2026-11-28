import { z } from "zod";

export const voucherTypeSchema = z.enum([
  "RECEIPT",
  "PAYMENT",
  "CONTRA",
  "JOURNAL",
  "CREDIT_NOTE",
  "DEBIT_NOTE",
  "SALES",
  "PURCHASE",
]);

export const voucherPartyTypeSchema = z.enum([
  "STUDENT",
  "VENDOR",
  "STAFF",
  "GOVERNMENT_RTE",
  "OTHER",
]);

export const voucherSourceTypeSchema = z.enum([
  "MANUAL",
  "FEE_PAYMENT",
  "PAYROLL",
  "REFUND",
  "TC_SETTLEMENT",
  "BOARD_EXAM_FEE",
  "RTE_REIMBURSEMENT",
  "LIBRARY_FINE",
  "INVENTORY",
  "LATE_FEE_ACCRUAL",
  "ADJUSTMENT",
]);

export const voucherLineInputSchema = z
  .object({
    accountId: z.string().uuid(),
    debitAmount: z.coerce.number().min(0).default(0),
    creditAmount: z.coerce.number().min(0).default(0),
    taxRate: z.coerce.number().min(0).max(100).default(0),
    taxAmount: z.coerce.number().min(0).default(0),
    particulars: z.string().trim().max(300).optional(),
  })
  .superRefine((line, ctx) => {
    const hasDebit = line.debitAmount > 0 && line.creditAmount === 0;
    const hasCredit = line.creditAmount > 0 && line.debitAmount === 0;
    if (!hasDebit && !hasCredit) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Each voucher line must have exactly one positive side (debit or credit).",
      });
    }
  });

export const createManualVoucherSchema = z.object({
  academicYearId: z.string().uuid().optional().nullable(),
  voucherType: voucherTypeSchema,
  voucherDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
  narration: z.string().trim().min(3).max(500),
  partyType: voucherPartyTypeSchema.optional().nullable(),
  partyId: z.string().uuid().optional().nullable(),
  amount: z.coerce.number().positive(),
  tdsRate: z.coerce.number().min(0).max(100).default(0),
  bankAccountId: z.string().uuid().optional().nullable(),
  submitForApproval: z.boolean().default(true),
  attachments: z.array(z.string().max(500)).default([]),
  lines: z.array(voucherLineInputSchema).min(2),
});

export type CreateManualVoucherInput = z.infer<typeof createManualVoucherSchema>;
export type VoucherLineInput = z.infer<typeof voucherLineInputSchema>;

export const createFiscalPeriodSchema = z.object({
  financialYearStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  financialYearEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
