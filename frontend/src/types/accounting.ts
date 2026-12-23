export type FeeAccountingMode = "RECEIPT_BASIS" | "ACCRUAL_ON_INVOICE";

export interface SchoolAccountingSettings {
  feeAccountingMode: FeeAccountingMode;
  autoPostErpVouchers: boolean;
}

export interface CoaDirectoryItem {
  id: string;
  code: string;
  name: string;
  type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
  subGroup: string;
  parentCode: string | null;
  normalSide: "DEBIT" | "CREDIT";
  isSystem: boolean;
  isActive: boolean;
  isPettyCash: boolean;
  gstApplicability: string;
  hsnSacCode: string | null;
  gstRate: string;
  tdsSection: string | null;
  description: string | null;
  totalDebits: string;
  totalCredits: string;
  closingBalance: string;
}

export interface ChequeInstrumentView {
  id: string;
  direction: string;
  chequeNumber: string;
  chequeDate: string;
  isPostDated: boolean;
  bankName: string | null;
  drawnOnBank: string | null;
  amount: string;
  partyType: string | null;
  partyId: string | null;
  partyName: string | null;
  studentFeeInvoiceIds: string[];
  bankAccountId: string | null;
  bankAccountLabel: string | null;
  voucherId: string | null;
  paymentId: string | null;
  status: string;
  bounceReason: string | null;
  bankCharges: string;
  bouncePenaltyInvoiceId: string | null;
  depositedAt: string | null;
  clearedAt: string | null;
  bouncedAt: string | null;
}

export interface AccountingVendorView {
  id: string;
  vendorCode: string;
  name: string;
  legalName: string | null;
  category: string;
  gstin: string | null;
  pan: string | null;
  tdsApplicable: boolean;
  defaultTdsSection: string | null;
  defaultTdsRate: string;
  creditDays: number;
  contactPhone: string | null;
  contactEmail: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  openingBalance: string;
  outstandingBalance: string;
  isActive: boolean;
}

export interface CostCentreSummaryView {
  id: string;
  code: string;
  name: string;
  category: string;
  isActive: boolean;
  totalIncome: string;
  totalExpense: string;
  netSurplus: string;
  lineCount: number;
}

export interface DayBookRow {
  ledgerTransactionId: string;
  transactionDate: string;
  transactionNumber: string;
  voucherId: string | null;
  voucherNumber: string | null;
  voucherType: string | null;
  voucherStatus: string | null;
  accountId: string | null;
  accountCode: string;
  accountName: string;
  side: "DEBIT" | "CREDIT";
  debitAmount: string;
  creditAmount: string;
  runningDebitTotal: string;
  runningCreditTotal: string;
  narration: string;
  preparedByName: string;
}

export interface LedgerStatementLine {
  id: string;
  date: string;
  transactionNumber: string;
  voucherId: string | null;
  voucherNumber: string | null;
  description: string;
  debitAmount: string;
  creditAmount: string;
  runningBalance: string;
}

export interface SubLedgerPartyRow {
  partyId: string;
  partyType: "STUDENT" | "GOVERNMENT_RTE" | "VENDOR";
  partyLabel: string;
  referenceCode: string;
  bucket0_30: string;
  bucket31_60: string;
  bucket61_90: string;
  bucket90Plus: string;
  totalOutstanding: string;
  items: Array<{
    documentId: string;
    documentNumber: string;
    dueDate: string;
    ageDays: number;
    amount: string;
  }>;
}

export interface YearEndClosingPreview {
  fiscalPeriodId: string;
  financialYearStart: string;
  financialYearEnd: string;
  status: string;
  pendingApprovalCount: number;
  isReadyToClose: boolean;
  revenueAccountsCount: number;
  expenseAccountsCount: number;
  totalRevenue: string;
  totalExpense: string;
  netSurplus: string;
  closingAccounts: Array<{
    accountId: string;
    code: string;
    name: string;
    type: "REVENUE" | "EXPENSE";
    netBalancePaise: string;
    netBalanceFormatted: string;
  }>;
  carriedForwardAccountsCount: number;
}

export interface AccountReportRow {
  accountId: string;
  code: string;
  name: string;
  type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
  parentCode?: string | null;
  debitTotal: number;
  creditTotal: number;
  netDebit: number;
  netCredit: number;
  balance: number;
}

export interface TrialBalanceReport {
  schoolId: string;
  schoolName: string;
  startDate?: string | undefined;
  endDate?: string | undefined;
  generatedAt: string;
  rows: AccountReportRow[];
  totalDebits: number;
  totalCredits: number;
  isBalanced: boolean;
  discrepancy: number;
}

export interface IncomeExpenditureReport {
  schoolId: string;
  schoolName: string;
  startDate?: string | undefined;
  endDate?: string | undefined;
  generatedAt: string;
  incomeRows: AccountReportRow[];
  expenditureRows: AccountReportRow[];
  totalIncome: number;
  totalExpenditure: number;
  netSurplus: number;
  isSurplus: boolean;
}

export interface BalanceSheetReport {
  schoolId: string;
  schoolName: string;
  asOfDate: string;
  generatedAt: string;
  assetRows: AccountReportRow[];
  liabilityRows: AccountReportRow[];
  equityRows: AccountReportRow[];
  totalAssets: number;
  totalLiabilities: number;
  baseEquity: number;
  currentPeriodSurplus: number;
  totalEquityAndSurplus: number;
  totalLiabilitiesAndEquity: number;
  tieOutDifference: number;
  isTiedOut: boolean;
}

export interface ConcessionSummaryRow {
  policyName: string;
  concessionType: string;
  term: string;
  classId?: string | null;
  className: string;
  studentCount: number;
  grossAmount: number;
  concessionAmount: number;
  netRealized: number;
  realizationRate: number;
}

export interface ConcessionPolicyBreakdown {
  policyName: string;
  concessionType: string;
  concessionAmount: number;
  studentCount: number;
  percentageOfTotal: number;
}

export interface ConcessionSummaryReport {
  schoolId: string;
  schoolName: string;
  academicYearId?: string | null;
  academicYearName: string;
  generatedAt: string;
  rows: ConcessionSummaryRow[];
  totalGross: number;
  totalConcessions: number;
  totalNetRealized: number;
  totalBeneficiaries: number;
  overallRealizationRate: number;
  policyBreakdown: ConcessionPolicyBreakdown[];
}

export interface ReceiptsPaymentsHeadRow {
  accountId: string;
  code: string;
  name: string;
  subGroup: string;
  amount: string;
}

export interface ReceiptsAndPaymentsReport {
  startDate: string;
  endDate: string;
  openingCashBalance: string;
  openingBankBalance: string;
  openingTotal: string;
  closingCashBalance: string;
  closingBankBalance: string;
  closingTotal: string;
  receiptRows: ReceiptsPaymentsHeadRow[];
  paymentRows: ReceiptsPaymentsHeadRow[];
  totalReceipts: string;
  totalPayments: string;
  grandTotalReceiptSide: string;
  grandTotalPaymentSide: string;
  isTiedOut: boolean;
}
