import { db, withTenant } from "@/db";
import {
  auditLogs,
  bankAccounts,
  payrollRuns,
  rteReimbursementClaims,
  schools,
} from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { fromPaise, toPaise } from "./feeAssignmentEngine";
import {
  SYSTEM_ACCOUNT_CODES,
  assertAcademicYearNotLocked,
  getAccumulatedDepreciationChartAccountId,
  getBankAccountChartAccountId,
  getCashMainChartAccountId,
  getCautionDepositChartAccountId,
  getCautionForfeitedIncomeChartAccountId,
  getCreditorsControlChartAccountId,
  getDepreciationExpenseChartAccountId,
  getEmployerStatutoryExpenseChartAccountId,
  getEpfPayableChartAccountId,
  getEsiPayableChartAccountId,
  getFeeRevenueClearingChartAccountId,
  getGstInputChartAccountId,
  getGstOutputChartAccountId,
  getLibraryFineIncomeChartAccountId,
  getPtPayableChartAccountId,
  getRteReceivableChartAccountId,
  getSalaryExpenseChartAccountId,
  getSalaryPayableChartAccountId,
  getStaffLoanReceivableChartAccountId,
  getStudentReceivableChartAccountId,
  getTdsPayableChartAccountId,
  resolveOrProvisionSystemAccountByCode,
} from "./chartOfAccountsEngine";
import { postSystemVoucher } from "./voucherPostingService";

export type FeeAccountingMode = "RECEIPT_BASIS" | "ACCRUAL_ON_INVOICE";

export interface SchoolAccountingSettings {
  feeAccountingMode: FeeAccountingMode;
  autoPostErpVouchers: boolean;
}

const DEFAULT_SETTINGS: SchoolAccountingSettings = {
  feeAccountingMode: "RECEIPT_BASIS",
  autoPostErpVouchers: true,
};

function canRunGlPosting(txOrDb: any): boolean {
  return Boolean(
    txOrDb &&
      typeof txOrDb.query?.chartOfAccounts?.findFirst === "function" &&
      typeof txOrDb.query?.vouchers?.findFirst === "function",
  );
}

/**
 * Reads Tally / Accounting mode settings stored on `schools.featureFlags.accounting`.
 * Safe inside unit-test mocks lacking `schools.findFirst`.
 */
export async function getSchoolAccountingSettings(
  schoolId: string,
  txOrDb?: any,
): Promise<SchoolAccountingSettings> {
  const client = txOrDb || db;
  if (!client?.query?.schools?.findFirst) {
    return { ...DEFAULT_SETTINGS };
  }
  const row = await client.query.schools.findFirst({
    where: eq(schools.id, schoolId),
    columns: { featureFlags: true },
  });
  const flags =
    row?.featureFlags && typeof row.featureFlags === "object"
      ? (row.featureFlags as Record<string, any>)
      : {};
  const acc =
    flags.accounting && typeof flags.accounting === "object"
      ? (flags.accounting as Record<string, any>)
      : {};

  return {
    feeAccountingMode:
      acc.feeAccountingMode === "ACCRUAL_ON_INVOICE"
        ? "ACCRUAL_ON_INVOICE"
        : "RECEIPT_BASIS",
    autoPostErpVouchers: acc.autoPostErpVouchers !== false,
  };
}

export async function updateSchoolAccountingSettings(
  schoolId: string,
  input: SchoolAccountingSettings,
  actor: { userId: string; email: string; role: string },
): Promise<SchoolAccountingSettings> {
  if (!["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(actor.role)) {
    throw new Error(
      "FORBIDDEN: Only Super Admin, School Admin, or Principal may change accounting policy.",
    );
  }

  const normalized: SchoolAccountingSettings = {
    feeAccountingMode:
      input.feeAccountingMode === "ACCRUAL_ON_INVOICE"
        ? "ACCRUAL_ON_INVOICE"
        : "RECEIPT_BASIS",
    autoPostErpVouchers: Boolean(input.autoPostErpVouchers),
  };

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { featureFlags: true },
    });
    const currentFlags =
      existing?.featureFlags && typeof existing.featureFlags === "object"
        ? { ...(existing.featureFlags as Record<string, any>) }
        : {};

    currentFlags.accounting = {
      ...(currentFlags.accounting && typeof currentFlags.accounting === "object"
        ? currentFlags.accounting
        : {}),
      ...normalized,
      updatedAt: new Date().toISOString(),
    };

    await tx
      .update(schools)
      .set({
        featureFlags: currentFlags,
        updatedAt: new Date(),
      })
      .where(eq(schools.id, schoolId));

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "schools",
      recordId: schoolId,
      purposeId: "school_accounting_settings",
      ipAddress: "0.0.0.0",
      userAgent: "ErpAccountingPostingService",
      metadata: normalized,
    });

    return normalized;
  });
}

// ─── 1. HR Payroll Accrual Voucher (PAYROLL) ─────────────────────────────────

export async function postPayrollApprovalVoucher(
  schoolId: string,
  runId: string,
  actorUserId: string,
  txOrDb?: any,
) {
  const exec = async (tx: any) => {
    if (!canRunGlPosting(tx)) return null;
    const settings = await getSchoolAccountingSettings(schoolId, tx);
    if (!settings.autoPostErpVouchers) return null;

    const run = await tx.query.payrollRuns.findFirst({
      where: and(eq(payrollRuns.id, runId), eq(payrollRuns.schoolId, schoolId)),
      with: { payslips: true },
    });
    if (!run || !run.payslips?.length) return null;

    let grossP = 0n;
    let epfEmpP = 0n;
    let epfErP = 0n;
    let esiP = 0n;
    let ptP = 0n;
    let tdsP = 0n;
    let loanP = 0n;

    for (const slip of run.payslips) {
      grossP += toPaise(slip.grossSalary);
      epfEmpP += toPaise(slip.pfEmployee);
      epfErP += toPaise(slip.pfEmployer);
      esiP += toPaise(slip.esi);
      ptP += toPaise(slip.professionalTax);
      tdsP += toPaise(slip.tds);
      loanP += toPaise(slip.loanDeduction);
    }

    if (grossP <= 0n) return null;

    const deductionsToStatutoryAndLoan = epfEmpP + esiP + ptP + tdsP + loanP;
    const netSalaryPayableP =
      grossP > deductionsToStatutoryAndLoan ? grossP - deductionsToStatutoryAndLoan : 0n;

    const [
      salaryExpId,
      employerStatExpId,
      salaryPayableId,
      epfPayableId,
      esiPayableId,
      ptPayableId,
      tdsPayableId,
      staffLoanId,
    ] = await Promise.all([
      getSalaryExpenseChartAccountId(schoolId, tx),
      getEmployerStatutoryExpenseChartAccountId(schoolId, tx),
      getSalaryPayableChartAccountId(schoolId, tx),
      getEpfPayableChartAccountId(schoolId, tx),
      getEsiPayableChartAccountId(schoolId, tx),
      getPtPayableChartAccountId(schoolId, tx),
      getTdsPayableChartAccountId(schoolId, tx),
      getStaffLoanReceivableChartAccountId(schoolId, tx),
    ]);

    const lines: Array<{
      accountId: string;
      debitAmount?: string;
      creditAmount?: string;
      particulars: string;
    }> = [
      {
        accountId: salaryExpId,
        debitAmount: fromPaise(grossP),
        particulars: `Gross Staff Salaries (${run.month})`,
      },
    ];

    if (epfErP > 0n) {
      lines.push({
        accountId: employerStatExpId,
        debitAmount: fromPaise(epfErP),
        particulars: `Employer PF Contribution (${run.month})`,
      });
    }

    if (netSalaryPayableP > 0n) {
      lines.push({
        accountId: salaryPayableId,
        creditAmount: fromPaise(netSalaryPayableP),
        particulars: `Net Staff Salary Payable (${run.month})`,
      });
    }

    const totalEpfP = epfEmpP + epfErP;
    if (totalEpfP > 0n) {
      lines.push({
        accountId: epfPayableId,
        creditAmount: fromPaise(totalEpfP),
        particulars: `EPF Payable Employee + Employer (${run.month})`,
      });
    }
    if (esiP > 0n) {
      lines.push({
        accountId: esiPayableId,
        creditAmount: fromPaise(esiP),
        particulars: `ESI Payable (${run.month})`,
      });
    }
    if (ptP > 0n) {
      lines.push({
        accountId: ptPayableId,
        creditAmount: fromPaise(ptP),
        particulars: `Professional Tax Payable (${run.month})`,
      });
    }
    if (tdsP > 0n) {
      lines.push({
        accountId: tdsPayableId,
        creditAmount: fromPaise(tdsP),
        particulars: `TDS Sec 192 Salary Deduction (${run.month})`,
      });
    }
    if (loanP > 0n) {
      lines.push({
        accountId: staffLoanId,
        creditAmount: fromPaise(loanP),
        particulars: `Staff Loan / Advance EMI Recovery (${run.month})`,
      });
    }

    return postSystemVoucher({
      schoolId,
      voucherType: "JOURNAL",
      voucherDate: new Date(),
      narration: `Monthly Payroll Accrual & Statutory Deductions for ${run.month}`,
      partyType: "STAFF",
      sourceType: "PAYROLL",
      sourceId: run.id,
      actorUserId,
      lines,
      tx,
    });
  };

  return txOrDb ? exec(txOrDb) : withTenant(schoolId, exec);
}

// ─── 2. Library Late Fine Receipt (LIBRARY_FINE) ──────────────────────────────

export async function postLibraryFineReceiptVoucher(
  schoolId: string,
  input: {
    fineId: string;
    issueId: string;
    amount: number | string;
    bankAccountId?: string | null;
    narration?: string;
  },
  actorUserId: string,
  txOrDb?: any,
) {
  const exec = async (tx: any) => {
    if (!canRunGlPosting(tx)) return null;
    const settings = await getSchoolAccountingSettings(schoolId, tx);
    if (!settings.autoPostErpVouchers) return null;

    const amtP = toPaise(input.amount);
    if (amtP <= 0n) return null;
    const amtStr = fromPaise(amtP);

    const [drAccountId, crAccountId] = await Promise.all([
      input.bankAccountId
        ? getBankAccountChartAccountId(schoolId, input.bankAccountId, tx)
        : getCashMainChartAccountId(schoolId, tx),
      getLibraryFineIncomeChartAccountId(schoolId, tx),
    ]);

    return postSystemVoucher({
      schoolId,
      voucherType: "RECEIPT",
      voucherDate: new Date(),
      narration: input.narration || `Library Overdue Fine Collected (#${input.issueId.slice(0, 8)})`,
      partyType: "STUDENT",
      sourceType: "LIBRARY_FINE",
      sourceId: input.fineId,
      bankAccountId: input.bankAccountId || null,
      actorUserId,
      lines: [
        {
          accountId: drAccountId,
          debitAmount: amtStr,
          particulars: "Library Fine Cash/Bank Receipt",
        },
        {
          accountId: crAccountId,
          creditAmount: amtStr,
          particulars: "Library Fines & Late Return Income (4050)",
        },
      ],
      tx,
    });
  };

  return txOrDb ? exec(txOrDb) : withTenant(schoolId, exec);
}

// ─── 3. RTE Reimbursement Accrual & Settlement (RTE_REIMBURSEMENT) ───────────

export async function postRteClaimAccrualVoucher(
  schoolId: string,
  input: {
    claimId: string;
    studentId: string;
    amount: number | string;
    academicYearId?: string | null;
  },
  actorUserId?: string | null,
  txOrDb?: any,
) {
  const exec = async (tx: any) => {
    if (!canRunGlPosting(tx)) return null;
    const settings = await getSchoolAccountingSettings(schoolId, tx);
    if (!settings.autoPostErpVouchers) return null;

    const amtP = toPaise(input.amount);
    if (amtP <= 0n) return null;
    const amtStr = fromPaise(amtP);

    const [rteRecId, grantIncomeId] = await Promise.all([
      getRteReceivableChartAccountId(schoolId, tx),
      resolveOrProvisionSystemAccountByCode(
        schoolId,
        SYSTEM_ACCOUNT_CODES.GRANTS_DONATIONS_INCOME,
        tx,
      ),
    ]);

    return postSystemVoucher({
      schoolId,
      academicYearId: input.academicYearId ?? null,
      voucherType: "JOURNAL",
      voucherDate: new Date(),
      narration: `RTE 25% Quota Tuition Reimbursement Receivable Accrued`,
      partyType: "GOVERNMENT_RTE",
      partyId: input.studentId,
      sourceType: "RTE_REIMBURSEMENT",
      sourceId: input.claimId,
      actorUserId: actorUserId || null,
      lines: [
        {
          accountId: rteRecId,
          debitAmount: amtStr,
          particulars: "State RTE Reimbursement Receivable (1210)",
        },
        {
          accountId: grantIncomeId,
          creditAmount: amtStr,
          particulars: "Government RTE Grant Income (4060)",
        },
      ],
      tx,
    });
  };

  return txOrDb ? exec(txOrDb) : withTenant(schoolId, exec);
}

export async function postRteClaimSettlementVoucher(
  schoolId: string,
  input: {
    claimId: string;
    receivedAmount: number | string;
    bankAccountId?: string | null;
    referenceNumber?: string | null;
  },
  actorUserId: string,
  txOrDb?: any,
) {
  const exec = async (tx: any) => {
    if (!canRunGlPosting(tx)) return null;
    const amtP = toPaise(input.receivedAmount);
    if (amtP <= 0n) throw new Error("RTE settlement amount must be positive.");
    const amtStr = fromPaise(amtP);

    const claim = await tx.query.rteReimbursementClaims.findFirst({
      where: and(
        eq(rteReimbursementClaims.id, input.claimId),
        eq(rteReimbursementClaims.schoolId, schoolId),
      ),
    });
    if (!claim) throw new Error("RTE reimbursement claim not found.");

    const [drId, crId] = await Promise.all([
      input.bankAccountId
        ? getBankAccountChartAccountId(schoolId, input.bankAccountId, tx)
        : getCashMainChartAccountId(schoolId, tx),
      getRteReceivableChartAccountId(schoolId, tx),
    ]);

    const posted = await postSystemVoucher({
      schoolId,
      academicYearId: claim.academicYearId,
      voucherType: "RECEIPT",
      voucherDate: new Date(),
      narration: `State RTE Reimbursement Grant Received${input.referenceNumber ? ` (Ref: ${input.referenceNumber})` : ""}`,
      partyType: "GOVERNMENT_RTE",
      partyId: claim.studentId,
      sourceType: "RTE_REIMBURSEMENT",
      sourceId: `${claim.id}:${input.referenceNumber || Date.now()}`,
      bankAccountId: input.bankAccountId || null,
      instrumentNumber: input.referenceNumber || null,
      actorUserId,
      lines: [
        {
          accountId: drId,
          debitAmount: amtStr,
          particulars: "Bank/Cash Receipt from State RTE Treasury",
        },
        {
          accountId: crId,
          creditAmount: amtStr,
          particulars: "Clear RTE Reimbursement Receivable (1210)",
        },
      ],
      tx,
    });

    await tx
      .update(rteReimbursementClaims)
      .set({
        claimStatus: "SETTLED",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(rteReimbursementClaims.id, claim.id),
          eq(rteReimbursementClaims.schoolId, schoolId),
        ),
      );

    if (input.bankAccountId && !posted?.alreadyExisted) {
      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} + ${amtStr}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(bankAccounts.id, input.bankAccountId),
            eq(bankAccounts.schoolId, schoolId),
          ),
        );
    }

    return posted;
  };

  return txOrDb ? exec(txOrDb) : withTenant(schoolId, exec);
}

// ─── 4. Inventory Purchase & Fixed Asset Depreciation (INVENTORY) ─────────────

export async function postPurchaseOrderOrAssetVoucher(
  schoolId: string,
  input: {
    referenceId: string;
    mode: "PURCHASE_EXPENSE" | "FIXED_ASSET";
    baseAmount: number | string;
    gstInputAmount?: number | string;
    tdsAmount?: number | string;
    fixedAssetCode?: "1500" | "1510" | "1520" | "1530";
    vendorId?: string | null;
    vendorName?: string | null;
    billReference?: string | null;
    costCentreId?: string | null;
    narration: string;
  },
  actorUserId: string,
  txOrDb?: any,
) {
  const exec = async (tx: any) => {
    if (!canRunGlPosting(tx)) return null;
    const baseP = toPaise(input.baseAmount);
    const gstP = toPaise(input.gstInputAmount || 0);
    const tdsP = toPaise(input.tdsAmount || 0);
    if (baseP <= 0n) throw new Error("Purchase base amount must be positive.");

    const netCreditorP = baseP + gstP - tdsP;
    if (netCreditorP < 0n) {
      throw new Error("TDS deduction cannot exceed invoice gross total.");
    }

    const debitCoaCode =
      input.mode === "FIXED_ASSET"
        ? input.fixedAssetCode || SYSTEM_ACCOUNT_CODES.FIXED_ASSET_FURNITURE
        : SYSTEM_ACCOUNT_CODES.CAMPUS_UTILITIES_EXPENSE;

    const [debitId, gstInId, tdsPayId, creditorId] = await Promise.all([
      resolveOrProvisionSystemAccountByCode(schoolId, debitCoaCode, tx),
      gstP > 0n ? getGstInputChartAccountId(schoolId, tx) : Promise.resolve(""),
      tdsP > 0n ? getTdsPayableChartAccountId(schoolId, tx) : Promise.resolve(""),
      getCreditorsControlChartAccountId(schoolId, tx),
    ]);

    const lines: Array<{
      accountId: string;
      costCentreId?: string | null;
      debitAmount?: string;
      creditAmount?: string;
      particulars: string;
    }> = [
      {
        accountId: debitId,
        costCentreId: input.costCentreId || null,
        debitAmount: fromPaise(baseP),
        particulars: input.narration,
      },
    ];

    if (gstP > 0n) {
      lines.push({
        accountId: gstInId,
        debitAmount: fromPaise(gstP),
        particulars: "GST Input Tax Credit (1300)",
      });
    }
    if (tdsP > 0n) {
      lines.push({
        accountId: tdsPayId,
        creditAmount: fromPaise(tdsP),
        particulars: "TDS Deducted on Vendor Invoice (2400)",
      });
    }
    if (netCreditorP > 0n) {
      lines.push({
        accountId: creditorId,
        creditAmount: fromPaise(netCreditorP),
        particulars: `Payable to ${input.vendorName || "Vendor"} (2200)`,
      });
    }

    return postSystemVoucher({
      schoolId,
      voucherType: "PURCHASE",
      voucherDate: new Date(),
      narration: input.narration,
      partyType: "VENDOR",
      partyId: input.vendorId || null,
      sourceType: "INVENTORY",
      sourceId: input.referenceId,
      costCentreId: input.costCentreId || null,
      billReference: input.billReference || null,
      actorUserId,
      lines,
      tx,
    });
  };

  return txOrDb ? exec(txOrDb) : withTenant(schoolId, exec);
}

export async function postFixedAssetDepreciationVoucher(
  schoolId: string,
  input: {
    runKey: string;
    depreciationAmount: number | string;
    periodDate?: string;
    narration?: string;
  },
  actorUserId: string,
  txOrDb?: any,
) {
  const exec = async (tx: any) => {
    if (!canRunGlPosting(tx)) return null;
    const amtP = toPaise(input.depreciationAmount);
    if (amtP <= 0n) throw new Error("Depreciation amount must be positive.");
    const amtStr = fromPaise(amtP);
    const vDate = input.periodDate ? new Date(input.periodDate) : new Date();
    await assertAcademicYearNotLocked(schoolId, vDate, tx);

    const [depExpId, accDepId] = await Promise.all([
      getDepreciationExpenseChartAccountId(schoolId, tx),
      getAccumulatedDepreciationChartAccountId(schoolId, tx),
    ]);

    return postSystemVoucher({
      schoolId,
      voucherType: "JOURNAL",
      voucherDate: vDate,
      narration:
        input.narration?.trim() ||
        `Fixed Asset Depreciation Provision (${input.runKey})`,
      partyType: "OTHER",
      sourceType: "INVENTORY",
      sourceId: input.runKey,
      actorUserId,
      lines: [
        {
          accountId: depExpId,
          debitAmount: amtStr,
          particulars: "Depreciation Expense (5500)",
        },
        {
          accountId: accDepId,
          creditAmount: amtStr,
          particulars: "Accumulated Depreciation Reserve (1590)",
        },
      ],
      tx,
    });
  };

  return txOrDb ? exec(txOrDb) : withTenant(schoolId, exec);
}

// ─── 5. Optional Accrual-on-Invoice & Late Fee Accrual ────────────────────────

export async function postFeeInvoiceAccrualVoucher(
  schoolId: string,
  input: {
    invoiceId: string;
    studentId: string;
    invoiceNumber: string;
    netAmount: number | string;
    taxAmount?: number | string;
    isRefundable?: boolean;
    academicYearId?: string | null;
  },
  actorUserId?: string | null,
  txOrDb?: any,
) {
  const exec = async (tx: any) => {
    if (!canRunGlPosting(tx)) return null;
    const settings = await getSchoolAccountingSettings(schoolId, tx);
    if (!settings.autoPostErpVouchers || settings.feeAccountingMode !== "ACCRUAL_ON_INVOICE") {
      return null;
    }

    const netP = toPaise(input.netAmount);
    const taxP = toPaise(input.taxAmount || 0);
    if (netP <= 0n) return null;
    const revenueOrDepositP = netP > taxP ? netP - taxP : 0n;

    const [receivableId, creditHeadId, gstOutId] = await Promise.all([
      getStudentReceivableChartAccountId(schoolId, tx),
      input.isRefundable
        ? getCautionDepositChartAccountId(schoolId, tx)
        : getFeeRevenueClearingChartAccountId(schoolId, tx),
      taxP > 0n ? getGstOutputChartAccountId(schoolId, tx) : Promise.resolve(""),
    ]);

    const lines: Array<{
      accountId: string;
      debitAmount?: string;
      creditAmount?: string;
      particulars: string;
    }> = [
      {
        accountId: receivableId,
        debitAmount: fromPaise(netP),
        particulars: `Student Receivable Raised (${input.invoiceNumber})`,
      },
    ];

    if (revenueOrDepositP > 0n) {
      lines.push({
        accountId: creditHeadId,
        creditAmount: fromPaise(revenueOrDepositP),
        particulars: input.isRefundable
          ? `Caution Deposit Billed (${input.invoiceNumber})`
          : `Accrued Fee Revenue (${input.invoiceNumber})`,
      });
    }
    if (taxP > 0n) {
      lines.push({
        accountId: gstOutId,
        creditAmount: fromPaise(taxP),
        particulars: `GST Output Payable (${input.invoiceNumber})`,
      });
    }

    return postSystemVoucher({
      schoolId,
      academicYearId: input.academicYearId ?? null,
      voucherType: "SALES",
      voucherDate: new Date(),
      narration: `Fee Demand Accrual Invoice #${input.invoiceNumber}`,
      partyType: "STUDENT",
      partyId: input.studentId,
      sourceType: "FEE_PAYMENT",
      sourceId: input.invoiceId,
      actorUserId: actorUserId || null,
      lines,
      tx,
    });
  };

  return txOrDb ? exec(txOrDb) : withTenant(schoolId, exec);
}

export async function postLateFeeAccrualVoucher(
  schoolId: string,
  input: {
    invoiceId: string;
    studentId: string;
    invoiceNumber: string;
    lateFeeAmount: number | string;
    academicYearId?: string | null;
  },
  actorUserId?: string | null,
  txOrDb?: any,
) {
  const exec = async (tx: any) => {
    if (!canRunGlPosting(tx)) return null;
    const settings = await getSchoolAccountingSettings(schoolId, tx);
    if (!settings.autoPostErpVouchers || settings.feeAccountingMode !== "ACCRUAL_ON_INVOICE") {
      return null;
    }

    const amtP = toPaise(input.lateFeeAmount);
    if (amtP <= 0n) return null;
    const amtStr = fromPaise(amtP);

    const [receivableId, feeRevId] = await Promise.all([
      getStudentReceivableChartAccountId(schoolId, tx),
      getFeeRevenueClearingChartAccountId(schoolId, tx),
    ]);

    return postSystemVoucher({
      schoolId,
      academicYearId: input.academicYearId ?? null,
      voucherType: "DEBIT_NOTE",
      voucherDate: new Date(),
      narration: `Late Fee Assessment Accrual on Invoice #${input.invoiceNumber}`,
      partyType: "STUDENT",
      partyId: input.studentId,
      sourceType: "LATE_FEE_ACCRUAL",
      sourceId: input.invoiceId,
      actorUserId: actorUserId || null,
      lines: [
        {
          accountId: receivableId,
          debitAmount: amtStr,
          particulars: `Late Fee Receivable (${input.invoiceNumber})`,
        },
        {
          accountId: feeRevId,
          creditAmount: amtStr,
          particulars: `Late Fee Income (${input.invoiceNumber})`,
        },
      ],
      tx,
    });
  };

  return txOrDb ? exec(txOrDb) : withTenant(schoolId, exec);
}

// ─── 6. TC Final Settlement (TC_SETTLEMENT) ───────────────────────────────────

export async function postTcExitSettlementVoucher(
  schoolId: string,
  input: {
    tcId: string;
    studentId: string;
    tcNumber: string;
    cautionRefundAmount?: number | string;
    cautionForfeitAmount?: number | string;
    cappedFeeWaiverAmount?: number | string;
    bankAccountId?: string | null;
  },
  actorUserId: string,
  txOrDb?: any,
) {
  const exec = async (tx: any) => {
    if (!canRunGlPosting(tx)) return null;
    const settings = await getSchoolAccountingSettings(schoolId, tx);
    if (!settings.autoPostErpVouchers) return null;

    const results: Array<{ kind: string; voucherNumber: string }> = [];
    const refundP = toPaise(input.cautionRefundAmount || 0);
    const forfeitP = toPaise(input.cautionForfeitAmount || 0);
    const cappedP = toPaise(input.cappedFeeWaiverAmount || 0);

    if (refundP > 0n) {
      const [cautionId, bankOrCashId] = await Promise.all([
        getCautionDepositChartAccountId(schoolId, tx),
        input.bankAccountId
          ? getBankAccountChartAccountId(schoolId, input.bankAccountId, tx)
          : getCashMainChartAccountId(schoolId, tx),
      ]);
      const amtStr = fromPaise(refundP);
      const res = await postSystemVoucher({
        schoolId,
        voucherType: "PAYMENT",
        voucherDate: new Date(),
        narration: `TC Final Settlement Caution Deposit Refund (${input.tcNumber})`,
        partyType: "STUDENT",
        partyId: input.studentId,
        sourceType: "TC_SETTLEMENT",
        sourceId: input.tcId,
        bankAccountId: input.bankAccountId || null,
        actorUserId,
        lines: [
          {
            accountId: cautionId,
            debitAmount: amtStr,
            particulars: `Caution Deposit Settled (${input.tcNumber})`,
          },
          {
            accountId: bankOrCashId,
            creditAmount: amtStr,
            particulars: `Caution Deposit Refund Paid (${input.tcNumber})`,
          },
        ],
        tx,
      });
      if (res?.voucher?.voucherNumber) {
        results.push({ kind: "CAUTION_REFUND", voucherNumber: res.voucher.voucherNumber });
      }
      if (input.bankAccountId && !res?.alreadyExisted) {
        await tx
          .update(bankAccounts)
          .set({
            currentBalance: sql`${bankAccounts.currentBalance} - ${amtStr}`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(bankAccounts.id, input.bankAccountId),
              eq(bankAccounts.schoolId, schoolId),
            ),
          );
      }
    }

    if (forfeitP > 0n) {
      const [cautionId, forfeitIncId] = await Promise.all([
        getCautionDepositChartAccountId(schoolId, tx),
        getCautionForfeitedIncomeChartAccountId(schoolId, tx),
      ]);
      const amtStr = fromPaise(forfeitP);
      const res = await postSystemVoucher({
        schoolId,
        voucherType: "JOURNAL",
        voucherDate: new Date(),
        narration: `TC Caution Deposit Forfeited / Adjusted (${input.tcNumber})`,
        partyType: "STUDENT",
        partyId: input.studentId,
        sourceType: "TC_SETTLEMENT",
        sourceId: input.tcId,
        actorUserId,
        lines: [
          {
            accountId: cautionId,
            debitAmount: amtStr,
            particulars: `Caution Deposit Adjusted (${input.tcNumber})`,
          },
          {
            accountId: forfeitIncId,
            creditAmount: amtStr,
            particulars: `Caution Deposit Forfeited Income (5600)`,
          },
        ],
        tx,
      });
      if (res?.voucher?.voucherNumber) {
        results.push({ kind: "CAUTION_FORFEIT", voucherNumber: res.voucher.voucherNumber });
      }
    }

    if (cappedP > 0n && settings.feeAccountingMode === "ACCRUAL_ON_INVOICE") {
      const [feeRevId, receivableId] = await Promise.all([
        getFeeRevenueClearingChartAccountId(schoolId, tx),
        getStudentReceivableChartAccountId(schoolId, tx),
      ]);
      const amtStr = fromPaise(cappedP);
      const res = await postSystemVoucher({
        schoolId,
        voucherType: "CREDIT_NOTE",
        voucherDate: new Date(),
        narration: `RTE Act Sec 5 Exit Fee Waiver Write-Off (${input.tcNumber})`,
        partyType: "STUDENT",
        partyId: input.studentId,
        sourceType: "TC_SETTLEMENT",
        sourceId: input.tcId,
        actorUserId,
        lines: [
          {
            accountId: feeRevId,
            debitAmount: amtStr,
            particulars: `Statutory Exit Fee Cap Waiver (${input.tcNumber})`,
          },
          {
            accountId: receivableId,
            creditAmount: amtStr,
            particulars: `Write-Off Student Receivable (${input.tcNumber})`,
          },
        ],
        tx,
      });
      if (res?.voucher?.voucherNumber) {
        results.push({ kind: "EXIT_WAIVER", voucherNumber: res.voucher.voucherNumber });
      }
    }

    return results;
  };

  return txOrDb ? exec(txOrDb) : withTenant(schoolId, exec);
}
