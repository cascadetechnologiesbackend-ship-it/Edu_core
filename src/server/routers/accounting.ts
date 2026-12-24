import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  createTRPCRouter,
  accountantProcedure,
  adminProcedure,
  principalProcedure,
} from "../trpc";
import {
  createManualVoucherSchema,
  updateDraftVoucherSchema,
} from "@schoolmitra/validators";
import {
  exportConcessionSummaryXlsxForActor,
  exportFinancialReportExcelForActor,
} from "@/lib/accounting/accountingExportService";
import {
  approveExpenseVoucherForActor,
  approveVoucherForActor,
  autoMatchBrsForActor,
  bounceChequeForActor,
  cancelVoucherForActor,
  clearChequeForActor,
  clearPostDatedVoucherForActor,
  confirmManualReconciliationForActor,
  createAdjustingJournalVoucherForActor,
  createBankAccountForActor,
  createContraEntryForActor,
  createCostCentreForActor,
  createExpenseHeadForActor,
  createExpenseVoucherForActor,
  createGeneralJournalVoucherForActor,
  createIncomeHeadForActor,
  createIncomeVoucherForActor,
  createLedgerAccountForActor,
  createManualVoucherForActor,
  createVendorForActor,
  deleteBudgetForActor,
  depositChequeForActor,
  editDraftVoucherForActor,
  executeYearEndClosingForActor,
  getBankReconciliationDataForActor,
  getChartOfAccountsForJVForActor,
  getJournalVouchersForActor,
  getQuickVoucherFormOptionsForActor,
  importBankStatementForActor,
  manualMatchBrsForActor,
  matchBankStatementForActor,
  postBrsAdjustmentForActor,
  postOpeningBalancesForActor,
  recordAssetOrPurchaseVoucherForActor,
  recordPettyCashExpenseForActor,
  rejectVoucherForActor,
  replenishPettyCashForActor,
  runFixedAssetDepreciationForActor,
  settleRteClaimForActor,
  toggleBankAccountStatusForActor,
  toggleCostCentreForActor,
  toggleExpenseHeadStatusForActor,
  toggleIncomeHeadStatusForActor,
  updateAccountingSettingsForActor,
  updateLedgerAccountForActor,
  updatePettyCashSettingsForActor,
  updateVendorForActor,
  upsertBudgetForActor,
} from "@/lib/accounting/accountingOperationsService";
import {
  getAccountantDashboardPageDataForActor,
  getAccountsDashboardPageDataForActor,
  getBalanceSheetForActor,
  getBankAccountsPageDataForActor,
  getConcessionSummaryPageDataForActor,
  getConcessionSummaryReportForActor,
  getExpenseHeadsPageDataForActor,
  getExpensesPageDataForActor,
  getIncomeExpenditureForActor,
  getIncomeHeadsPageDataForActor,
  getIncomesPageDataForActor,
  getTrialBalanceForActor,
  loadApprovalsPageDataForActor,
  loadBrsPageDataForActor,
  loadBudgetsPageDataForActor,
  loadChequesPageDataForActor,
  loadCoaDirectoryPageDataForActor,
  loadCostCentresPageDataForActor,
  loadDayBookPageDataForActor,
  loadLedgerPageDataForActor,
  loadPettyCashPageDataForActor,
  loadReceiptsPaymentsPageDataForActor,
  loadReportsPageDataForActor,
  loadSubLedgersPageDataForActor,
  loadVendorsPageDataForActor,
  loadVoucherAuditPageDataForActor,
  loadVouchersPageDataForActor,
  loadYearEndClosingPageDataForActor,
} from "@/lib/accounting/accountingPagesService";

export const accountingRouter = createTRPCRouter({
  // ─── Page Loaders ──────────────────────────────────────────────────────────
  loadVouchersPage: accountantProcedure
    .input(z.object({ routePath: z.string() }))
    .query(({ input }) => loadVouchersPageDataForActor(input.routePath)),

  loadApprovalsPage: principalProcedure
    .input(z.object({ routePath: z.string() }))
    .query(({ input }) => loadApprovalsPageDataForActor(input.routePath)),

  loadDayBookPage: accountantProcedure
    .input(
      z.object({
        routePath: z.string(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
      }),
    )
    .query(({ input }) =>
      loadDayBookPageDataForActor(input.routePath, input.startDate, input.endDate),
    ),

  loadCoaDirectoryPage: accountantProcedure
    .input(z.object({ routePath: z.string() }))
    .query(({ input }) => loadCoaDirectoryPageDataForActor(input.routePath)),

  loadVendorsPage: accountantProcedure
    .input(z.object({ routePath: z.string() }))
    .query(({ input }) => loadVendorsPageDataForActor(input.routePath)),

  loadCostCentresPage: accountantProcedure
    .input(z.object({ routePath: z.string() }))
    .query(({ input }) => loadCostCentresPageDataForActor(input.routePath)),

  loadBudgetsPage: accountantProcedure
    .input(z.object({ routePath: z.string(), ayId: z.string().optional() }))
    .query(({ input }) => loadBudgetsPageDataForActor(input.routePath, input.ayId)),

  loadLedgerPage: accountantProcedure
    .input(
      z.object({
        routePath: z.string(),
        accountId: z.string(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
      }),
    )
    .query(({ input }) =>
      loadLedgerPageDataForActor(
        input.routePath,
        input.accountId,
        input.startDate,
        input.endDate,
      ),
    ),

  loadSubLedgersPage: accountantProcedure
    .input(z.object({ routePath: z.string() }))
    .query(({ input }) => loadSubLedgersPageDataForActor(input.routePath)),

  loadBrsPage: accountantProcedure
    .input(z.object({ routePath: z.string(), bankAccountId: z.string().optional() }))
    .query(({ input }) => loadBrsPageDataForActor(input.routePath, input.bankAccountId)),

  loadReportsPage: accountantProcedure
    .input(
      z.object({
        routePath: z.string(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
      }),
    )
    .query(({ input }) =>
      loadReportsPageDataForActor(input.routePath, input.startDate, input.endDate),
    ),

  loadReceiptsPaymentsPage: accountantProcedure
    .input(
      z.object({
        routePath: z.string(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
      }),
    )
    .query(({ input }) =>
      loadReceiptsPaymentsPageDataForActor(
        input.routePath,
        input.startDate,
        input.endDate,
      ),
    ),

  loadYearEndClosingPage: principalProcedure
    .input(z.object({ routePath: z.string() }))
    .query(({ input }) => loadYearEndClosingPageDataForActor(input.routePath)),

  loadVoucherAuditPage: accountantProcedure
    .input(z.object({ routePath: z.string() }))
    .query(({ input }) => loadVoucherAuditPageDataForActor(input.routePath)),

  loadChequesPage: accountantProcedure
    .input(z.object({ routePath: z.string() }))
    .query(({ input }) => loadChequesPageDataForActor(input.routePath)),

  loadPettyCashPage: accountantProcedure
    .input(z.object({ routePath: z.string() }))
    .query(({ input }) => loadPettyCashPageDataForActor(input.routePath)),

  getAccountsDashboard: accountantProcedure.query(() =>
    getAccountsDashboardPageDataForActor(),
  ),

  getAccountantDashboard: accountantProcedure
    .input(z.object({ ayId: z.string().optional() }).optional())
    .query(({ input }) => getAccountantDashboardPageDataForActor(input?.ayId)),

  getBankAccountsPage: accountantProcedure.query(() =>
    getBankAccountsPageDataForActor(),
  ),

  getExpenseHeadsPage: accountantProcedure.query(() =>
    getExpenseHeadsPageDataForActor(),
  ),

  getExpensesPage: accountantProcedure.query(() => getExpensesPageDataForActor()),

  getIncomeHeadsPage: accountantProcedure.query(() =>
    getIncomeHeadsPageDataForActor(),
  ),

  getIncomesPage: accountantProcedure.query(() => getIncomesPageDataForActor()),

  getTrialBalance: accountantProcedure
    .input(
      z
        .object({ startDate: z.string().optional(), endDate: z.string().optional() })
        .optional(),
    )
    .query(({ input }) => getTrialBalanceForActor(input)),

  getIncomeExpenditure: accountantProcedure
    .input(
      z
        .object({ startDate: z.string().optional(), endDate: z.string().optional() })
        .optional(),
    )
    .query(({ input }) => getIncomeExpenditureForActor(input)),

  getBalanceSheet: accountantProcedure
    .input(z.object({ asOfDate: z.string().optional() }).optional())
    .query(({ input }) => getBalanceSheetForActor(input)),

  getConcessionSummaryPage: accountantProcedure
    .input(z.object({ academicYearId: z.string().nullable().optional() }).optional())
    .query(({ input }) => getConcessionSummaryPageDataForActor(input?.academicYearId)),

  getConcessionSummaryReport: accountantProcedure
    .input(z.object({ academicYearId: z.string().nullable().optional() }).optional())
    .query(({ input }) => getConcessionSummaryReportForActor(input?.academicYearId)),

  exportFinancialReportExcel: adminProcedure
    .input(
      z.object({
        reportType: z.enum(["TRIAL_BALANCE", "INCOME_EXPENDITURE", "BALANCE_SHEET"]),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        asOfDate: z.string().optional(),
      }),
    )
    .mutation(({ input }) => exportFinancialReportExcelForActor(input)),

  exportConcessionSummaryXlsx: adminProcedure
    .input(z.object({ academicYearId: z.string().nullable().optional() }).optional())
    .mutation(({ input }) =>
      exportConcessionSummaryXlsxForActor(input?.academicYearId),
    ),

  // ─── Vouchers & Approvals ──────────────────────────────────────────────────
  createManualVoucher: accountantProcedure
    .input(createManualVoucherSchema)
    .mutation(({ input }) => createManualVoucherForActor(input)),

  editDraftVoucher: accountantProcedure
    .input(updateDraftVoucherSchema)
    .mutation(({ input }) => editDraftVoucherForActor(input)),

  approveVoucher: principalProcedure
    .input(
      z.object({
        voucherId: z.string(),
        bankAccountId: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      try {
        return await approveVoucherForActor(input.voucherId, input.bankAccountId);
      } catch (err: any) {
        const msg = err?.message || "Failed to approve voucher";
        if (/not found/i.test(msg)) {
          throw new TRPCError({ code: "NOT_FOUND", message: msg });
        }
        if (/forbidden/i.test(msg)) {
          throw new TRPCError({ code: "FORBIDDEN", message: msg });
        }
        throw err;
      }
    }),

  clearPostDatedVoucher: principalProcedure
    .input(z.object({ voucherId: z.string(), clearingDate: z.string().optional() }))
    .mutation(({ input }) =>
      clearPostDatedVoucherForActor(input.voucherId, input.clearingDate),
    ),

  rejectVoucher: principalProcedure
    .input(z.object({ voucherId: z.string(), reason: z.string() }))
    .mutation(({ input }) => rejectVoucherForActor(input.voucherId, input.reason)),

  cancelVoucher: principalProcedure
    .input(z.object({ voucherId: z.string(), reason: z.string() }))
    .mutation(({ input }) => cancelVoucherForActor(input.voucherId, input.reason)),

  getQuickVoucherFormOptions: accountantProcedure.query(() =>
    getQuickVoucherFormOptionsForActor(),
  ),

  // ─── BRS & Year-End Closing ────────────────────────────────────────────────
  importBankStatement: accountantProcedure
    .input(
      z.object({
        bankAccountId: z.string(),
        fileName: z.string(),
        fileBase64: z.string(),
      }),
    )
    .mutation(({ input }) => importBankStatementForActor(input)),

  autoMatchBrs: accountantProcedure
    .input(z.object({ bankAccountId: z.string() }))
    .mutation(({ input }) => autoMatchBrsForActor(input.bankAccountId)),

  manualMatchBrs: accountantProcedure
    .input(z.object({ itemId: z.string(), ledgerTransactionId: z.string() }))
    .mutation(({ input }) =>
      manualMatchBrsForActor(input.itemId, input.ledgerTransactionId),
    ),

  postBrsAdjustment: accountantProcedure
    .input(
      z.object({
        itemId: z.string(),
        contraAccountId: z.string(),
        narration: z.string().optional(),
        costCentreId: z.string().optional(),
      }),
    )
    .mutation(({ input }) => postBrsAdjustmentForActor(input)),

  executeYearEndClosing: principalProcedure
    .input(
      z.object({
        fiscalPeriodId: z.string(),
        nextPeriodStart: z.string(),
        nextPeriodEnd: z.string(),
      }),
    )
    .mutation(({ input }) => executeYearEndClosingForActor(input)),

  // ─── Chart of Accounts, Vendors, Cost Centres, Budgets ────────────────────
  createLedgerAccount: accountantProcedure
    .input(
      z.object({
        code: z.string(),
        name: z.string(),
        type: z.enum(["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"]),
        subGroup: z.string().nullable().optional(),
        parentCode: z.string().nullable().optional(),
        gstApplicability: z.string().optional(),
        hsnSacCode: z.string().nullable().optional(),
        gstRate: z.number().optional(),
        tdsSection: z.string().nullable().optional(),
        isPettyCash: z.boolean().optional(),
        description: z.string().nullable().optional(),
      }),
    )
    .mutation(({ input }) => createLedgerAccountForActor(input)),

  updateLedgerAccount: adminProcedure
    .input(
      z.object({
        accountId: z.string(),
        name: z.string().optional(),
        subGroup: z.string().nullable().optional(),
        parentCode: z.string().nullable().optional(),
        gstApplicability: z.string().optional(),
        hsnSacCode: z.string().nullable().optional(),
        gstRate: z.number().optional(),
        tdsSection: z.string().nullable().optional(),
        isPettyCash: z.boolean().optional(),
        description: z.string().nullable().optional(),
        isActive: z.boolean().optional(),
      }),
    )
    .mutation(({ input: { accountId, ...rest } }) =>
      updateLedgerAccountForActor(accountId, rest),
    ),

  postOpeningBalances: adminProcedure
    .input(
      z.object({
        voucherDate: z.string(),
        narration: z.string().optional(),
        entries: z.array(
          z.object({
            accountId: z.string(),
            side: z.enum(["DEBIT", "CREDIT"]),
            amount: z.number(),
          }),
        ),
        autoBalanceWithOpeningEquity: z.boolean().optional(),
      }),
    )
    .mutation(({ input }) => postOpeningBalancesForActor(input)),

  createVendor: accountantProcedure
    .input(
      z.object({
        vendorCode: z.string(),
        name: z.string(),
        legalName: z.string().nullable().optional(),
        category: z.string().optional(),
        gstin: z.string().nullable().optional(),
        pan: z.string().nullable().optional(),
        tdsApplicable: z.boolean().optional(),
        defaultTdsSection: z.string().nullable().optional(),
        defaultTdsRate: z.number().optional(),
        creditDays: z.number().optional(),
        contactPhone: z.string().nullable().optional(),
        contactEmail: z.string().nullable().optional(),
        bankAccountNumber: z.string().nullable().optional(),
        bankIfsc: z.string().nullable().optional(),
        openingBalance: z.number().optional(),
      }),
    )
    .mutation(({ input }) => createVendorForActor(input)),

  updateVendor: accountantProcedure
    .input(
      z.object({
        vendorId: z.string(),
        name: z.string().optional(),
        legalName: z.string().nullable().optional(),
        category: z.string().optional(),
        gstin: z.string().nullable().optional(),
        pan: z.string().nullable().optional(),
        tdsApplicable: z.boolean().optional(),
        defaultTdsSection: z.string().nullable().optional(),
        defaultTdsRate: z.number().optional(),
        creditDays: z.number().optional(),
        contactPhone: z.string().nullable().optional(),
        contactEmail: z.string().nullable().optional(),
        bankAccountNumber: z.string().nullable().optional(),
        bankIfsc: z.string().nullable().optional(),
        isActive: z.boolean().optional(),
      }),
    )
    .mutation(({ input: { vendorId, ...rest } }) => {
      const clean = Object.fromEntries(
        Object.entries(rest).filter(([, v]) => v !== undefined),
      );
      return updateVendorForActor(vendorId, clean);
    }),

  createCostCentre: accountantProcedure
    .input(z.object({ code: z.string(), name: z.string(), category: z.string() }))
    .mutation(({ input }) => createCostCentreForActor(input)),

  toggleCostCentre: adminProcedure
    .input(z.object({ costCentreId: z.string(), isActive: z.boolean() }))
    .mutation(({ input }) =>
      toggleCostCentreForActor(input.costCentreId, input.isActive),
    ),

  upsertBudget: adminProcedure
    .input(
      z.object({
        academicYearId: z.string(),
        accountId: z.string(),
        budgetAmount: z.number(),
      }),
    )
    .mutation(({ input }) => upsertBudgetForActor(input)),

  deleteBudget: adminProcedure
    .input(z.object({ academicYearId: z.string(), accountId: z.string() }))
    .mutation(({ input }) =>
      deleteBudgetForActor(input.academicYearId, input.accountId),
    ),

  // ─── Cheques, Petty Cash, ERP Settings, Assets, RTE ────────────────────────
  depositCheque: accountantProcedure
    .input(z.object({ chequeId: z.string(), bankAccountId: z.string().nullable() }))
    .mutation(({ input }) =>
      depositChequeForActor(input.chequeId, input.bankAccountId),
    ),

  clearCheque: accountantProcedure
    .input(z.object({ chequeId: z.string(), clearingDate: z.string().optional() }))
    .mutation(({ input }) => clearChequeForActor(input.chequeId, input.clearingDate)),

  bounceCheque: accountantProcedure
    .input(
      z.object({
        chequeId: z.string(),
        reason: z.string(),
        bankCharges: z.number().optional(),
        penaltyFeeAmount: z.number().optional(),
        penaltyDueDate: z.string().optional(),
      }),
    )
    .mutation(({ input }) => bounceChequeForActor(input)),

  replenishPettyCash: accountantProcedure
    .input(
      z.object({
        bankAccountId: z.string(),
        amount: z.number(),
        voucherDate: z.string().optional(),
        narration: z.string().optional(),
      }),
    )
    .mutation(({ input }) => replenishPettyCashForActor(input)),

  recordPettyCashExpense: accountantProcedure
    .input(
      z.object({
        expenseAccountId: z.string(),
        amount: z.number(),
        payeeName: z.string(),
        billReference: z.string().optional(),
        costCentreId: z.string().optional(),
        voucherDate: z.string().optional(),
        narration: z.string(),
      }),
    )
    .mutation(({ input }) => recordPettyCashExpenseForActor(input)),

  updatePettyCashSettings: adminProcedure
    .input(z.object({ floatLimit: z.number(), custodianName: z.string() }))
    .mutation(({ input }) => updatePettyCashSettingsForActor(input)),

  updateAccountingSettings: adminProcedure
    .input(
      z.object({
        feeAccountingMode: z.enum(["RECEIPT_BASIS", "ACCRUAL_ON_INVOICE"]),
        autoPostErpVouchers: z.boolean(),
      }),
    )
    .mutation(({ input }) => updateAccountingSettingsForActor(input)),

  runFixedAssetDepreciation: accountantProcedure
    .input(
      z.object({
        runKey: z.string(),
        depreciationAmount: z.number(),
        periodDate: z.string().optional(),
        narration: z.string().optional(),
      }),
    )
    .mutation(({ input }) => runFixedAssetDepreciationForActor(input)),

  recordAssetOrPurchaseVoucher: accountantProcedure
    .input(
      z.object({
        referenceId: z.string(),
        mode: z.enum(["PURCHASE_EXPENSE", "FIXED_ASSET"]),
        baseAmount: z.number(),
        gstInputAmount: z.number().optional(),
        tdsAmount: z.number().optional(),
        fixedAssetCode: z.enum(["1500", "1510", "1520", "1530"]).optional(),
        vendorId: z.string().nullable().optional(),
        vendorName: z.string().nullable().optional(),
        billReference: z.string().nullable().optional(),
        costCentreId: z.string().nullable().optional(),
        narration: z.string(),
      }),
    )
    .mutation(({ input }) => recordAssetOrPurchaseVoucherForActor(input)),

  settleRteClaim: accountantProcedure
    .input(
      z.object({
        claimId: z.string(),
        receivedAmount: z.number(),
        bankAccountId: z.string().nullable().optional(),
        referenceNumber: z.string().nullable().optional(),
      }),
    )
    .mutation(({ input }) => settleRteClaimForActor(input)),

  // ─── /school/accounts/* Operations ─────────────────────────────────────────
  createBankAccount: adminProcedure
    .input(
      z.object({
        bankName: z.string(),
        accountName: z.string(),
        accountNumber: z.string(),
        ifscCode: z.string().nullable().optional(),
        branchName: z.string().nullable().optional(),
        openingBalance: z.union([z.string(), z.number()]).optional(),
      }),
    )
    .mutation(({ input }) => createBankAccountForActor(input)),

  toggleBankAccountStatus: adminProcedure
    .input(z.object({ id: z.string(), isActive: z.boolean() }))
    .mutation(({ input }) => toggleBankAccountStatusForActor(input.id, input.isActive)),

  createExpenseHead: adminProcedure
    .input(
      z.object({
        name: z.string(),
        code: z.string().nullable().optional(),
        description: z.string().nullable().optional(),
      }),
    )
    .mutation(({ input }) => createExpenseHeadForActor(input)),

  toggleExpenseHeadStatus: adminProcedure
    .input(z.object({ id: z.string(), isActive: z.boolean() }))
    .mutation(({ input }) => toggleExpenseHeadStatusForActor(input.id, input.isActive)),

  createExpenseVoucher: accountantProcedure
    .input(
      z.object({
        expenseHeadId: z.string(),
        bankAccountId: z.string().nullable().optional(),
        vendorName: z.string().nullable().optional(),
        amount: z.union([z.string(), z.number()]),
        paymentMode: z.string().optional(),
        transactionReference: z.string().nullable().optional(),
        remarks: z.string().nullable().optional(),
        entryDate: z.string().optional(),
        status: z.string().optional(),
      }),
    )
    .mutation(({ input }) => createExpenseVoucherForActor(input)),

  approveExpenseVoucher: adminProcedure
    .input(z.object({ voucherId: z.string() }))
    .mutation(({ input }) => approveExpenseVoucherForActor(input.voucherId)),

  createIncomeHead: adminProcedure
    .input(
      z.object({
        name: z.string(),
        code: z.string().nullable().optional(),
        description: z.string().nullable().optional(),
      }),
    )
    .mutation(({ input }) => createIncomeHeadForActor(input)),

  toggleIncomeHeadStatus: adminProcedure
    .input(z.object({ id: z.string(), isActive: z.boolean() }))
    .mutation(({ input }) => toggleIncomeHeadStatusForActor(input.id, input.isActive)),

  createIncomeVoucher: accountantProcedure
    .input(
      z.object({
        incomeHeadId: z.string(),
        bankAccountId: z.string().nullable().optional(),
        amount: z.union([z.string(), z.number()]),
        paymentMode: z.string().optional(),
        paymentSource: z.string().nullable().optional(),
        transactionReference: z.string().nullable().optional(),
        remarks: z.string().nullable().optional(),
        entryDate: z.string().optional(),
      }),
    )
    .mutation(({ input }) => createIncomeVoucherForActor(input)),

  getBankReconciliationData: accountantProcedure
    .input(z.object({ bankAccountId: z.string().optional() }).optional())
    .query(({ input }) => getBankReconciliationDataForActor(input?.bankAccountId)),

  matchBankStatement: accountantProcedure
    .input(
      z.object({
        bankAccountId: z.string(),
        statementRows: z.array(
          z.object({
            id: z.string(),
            date: z.string(),
            description: z.string(),
            refNumber: z.string(),
            withdrawal: z.number(),
            deposit: z.number(),
            balance: z.number(),
          }),
        ),
      }),
    )
    .mutation(({ input }) => matchBankStatementForActor(input)),

  confirmManualReconciliation: accountantProcedure
    .input(
      z.object({
        bankAccountId: z.string(),
        transactionId: z.string(),
        status: z.enum(["RECONCILED", "DISPUTED", "UNRECONCILED"]),
        statementRef: z.string().optional(),
        reason: z.string().optional(),
      }),
    )
    .mutation(({ input }) => confirmManualReconciliationForActor(input)),

  createAdjustingJournalVoucher: adminProcedure
    .input(
      z.object({
        bankAccountId: z.string(),
        type: z.enum(["BANK_CHARGES", "BANK_INTEREST"]),
        amount: z.number(),
        entryDate: z.string().optional(),
        description: z.string(),
        refNumber: z.string().optional(),
      }),
    )
    .mutation(({ input }) => createAdjustingJournalVoucherForActor(input)),

  getJournalVouchers: accountantProcedure
    .input(
      z
        .object({
          sourceType: z.string().optional(),
          startDate: z.string().optional(),
          endDate: z.string().optional(),
        })
        .optional(),
    )
    .query(({ input }) => getJournalVouchersForActor(input)),

  getChartOfAccountsForJV: accountantProcedure.query(() =>
    getChartOfAccountsForJVForActor(),
  ),

  createContraEntry: adminProcedure
    .input(
      z.object({
        transferType: z.enum(["CASH_TO_BANK", "BANK_TO_CASH", "BANK_TO_BANK"]),
        fromBankAccountId: z.string().optional(),
        toBankAccountId: z.string().optional(),
        amount: z.number(),
        entryDate: z.string().optional(),
        description: z.string(),
      }),
    )
    .mutation(({ input }) => createContraEntryForActor(input)),

  createGeneralJournalVoucher: adminProcedure
    .input(
      z.object({
        entries: z.array(
          z.object({
            accountId: z.string(),
            type: z.enum(["DEBIT", "CREDIT"]),
            amount: z.number(),
          }),
        ),
        entryDate: z.string().optional(),
        description: z.string(),
      }),
    )
    .mutation(({ input }) => createGeneralJournalVoucherForActor(input)),
});
