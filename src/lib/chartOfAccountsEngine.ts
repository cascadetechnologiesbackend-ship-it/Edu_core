import { db, withTenant } from "@schoolmitra/database";
import {
  chartOfAccounts,
  bankAccounts,
  incomeHeads,
  expenseHeads,
  academicYears,
  accountLedgerTransactions,
  incomeVouchers,
  expenseVouchers,
  voucherLines,
  auditLogs,
} from "@schoolmitra/database/schema";
import { eq, and, asc, sql, or } from "drizzle-orm";
import { toPaise, fromPaise } from "./feeAssignmentEngine";

export const SYSTEM_ACCOUNT_CODES = {
  CASH_MAIN: "1000",
  PETTY_CASH: "1005",
  CHEQUES_IN_HAND: "1020",
  STUDENT_RECEIVABLE: "1200",
  RTE_RECEIVABLE: "1210",
  STAFF_LOAN_RECEIVABLE: "1220",
  GST_INPUT: "1300",
  FIXED_ASSET_BUILDING: "1500",
  FIXED_ASSET_FURNITURE: "1510",
  FIXED_ASSET_IT_LAB: "1520",
  FIXED_ASSET_VEHICLES: "1530",
  ACCUMULATED_DEPRECIATION: "1590",
  CAUTION_DEPOSIT: "2100",
  STUDENT_FEE_ADVANCES: "2110",
  SUNDRY_CREDITORS: "2200",
  SALARY_PAYABLE: "2300",
  TDS_PAYABLE: "2400",
  EPF_PAYABLE: "2410",
  ESI_PAYABLE: "2420",
  PT_PAYABLE: "2430",
  GST_OUTPUT: "2500",
  OPENING_BALANCE_EQUITY: "3000",
  CORPUS_FUND: "3100",
  BUILDING_FUND: "3110",
  SCHOLARSHIP_FUND: "3120",
  FEE_REVENUE_CLEARING: "4000",
  TRANSPORT_FEE_INCOME: "4020",
  HOSTEL_INCOME: "4030",
  ADMISSION_FEE_INCOME: "4040",
  LIBRARY_FINE_INCOME: "4050",
  GRANTS_DONATIONS_INCOME: "4060",
  BANK_INTEREST_INCOME: "4070",
  SALARY_EXPENSE: "5100",
  EMPLOYER_STATUTORY_EXPENSE: "5110",
  GATEWAY_FEES_EXPENSE: "5200",
  BANK_CHARGES_EXPENSE: "5210",
  TRANSPORT_OPS_EXPENSE: "5300",
  CAMPUS_UTILITIES_EXPENSE: "5400",
  DEPRECIATION_EXPENSE: "5500",
  CAUTION_FORFEITED_INCOME: "5600",
} as const;

export const TALLY_SCHOOL_SUBGROUPS = [
  "Cash-in-Hand",
  "Bank Accounts",
  "Current Assets",
  "Sundry Debtors",
  "Loans & Advances (Asset)",
  "Fixed Assets",
  "Deposits (Liability)",
  "Current Liabilities",
  "Sundry Creditors",
  "Provisions",
  "Duties & Taxes",
  "Capital Account",
  "Reserves & Surplus",
  "Direct Incomes",
  "Indirect Incomes",
  "Direct Expenses",
  "Indirect Expenses",
] as const;

export const TALLY_SCHOOL_TEMPLATE = [
  { code: SYSTEM_ACCOUNT_CODES.CASH_MAIN, name: "Cash-in-Hand (Main Vault)", type: "ASSET" as const, subGroup: "Cash-in-Hand", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.PETTY_CASH, name: "Petty Cash Imprest", type: "ASSET" as const, subGroup: "Cash-in-Hand", isSystem: true, isPettyCash: true },
  { code: SYSTEM_ACCOUNT_CODES.CHEQUES_IN_HAND, name: "Cheques-in-Hand / Undeposited", type: "ASSET" as const, subGroup: "Current Assets", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.STUDENT_RECEIVABLE, name: "Student Receivable", type: "ASSET" as const, subGroup: "Sundry Debtors", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.RTE_RECEIVABLE, name: "RTE Reimbursement Receivable", type: "ASSET" as const, subGroup: "Current Assets", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.STAFF_LOAN_RECEIVABLE, name: "Staff Loans & Advances", type: "ASSET" as const, subGroup: "Loans & Advances (Asset)", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.GST_INPUT, name: "GST Input Tax Credit", type: "ASSET" as const, subGroup: "Duties & Taxes", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.FIXED_ASSET_BUILDING, name: "Land & School Building", type: "ASSET" as const, subGroup: "Fixed Assets", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.FIXED_ASSET_FURNITURE, name: "Classroom Furniture & Fixtures", type: "ASSET" as const, subGroup: "Fixed Assets", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.FIXED_ASSET_IT_LAB, name: "Computer & Science Lab Equipment", type: "ASSET" as const, subGroup: "Fixed Assets", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.FIXED_ASSET_VEHICLES, name: "School Buses & Vehicles", type: "ASSET" as const, subGroup: "Fixed Assets", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.ACCUMULATED_DEPRECIATION, name: "Accumulated Depreciation", type: "LIABILITY" as const, subGroup: "Fixed Assets", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.CAUTION_DEPOSIT, name: "Caution Deposit & Refund Liability", type: "LIABILITY" as const, subGroup: "Deposits (Liability)", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.STUDENT_FEE_ADVANCES, name: "Student Fee Advances", type: "LIABILITY" as const, subGroup: "Current Liabilities", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.SUNDRY_CREDITORS, name: "Sundry Creditors (Vendor Control)", type: "LIABILITY" as const, subGroup: "Sundry Creditors", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.SALARY_PAYABLE, name: "Staff Salary Payable", type: "LIABILITY" as const, subGroup: "Provisions", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.TDS_PAYABLE, name: "TDS Payable (Sec 192/194C/194J)", type: "LIABILITY" as const, subGroup: "Duties & Taxes", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.EPF_PAYABLE, name: "EPF / PF Payable", type: "LIABILITY" as const, subGroup: "Duties & Taxes", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.ESI_PAYABLE, name: "ESI Payable", type: "LIABILITY" as const, subGroup: "Duties & Taxes", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.PT_PAYABLE, name: "Professional Tax Payable", type: "LIABILITY" as const, subGroup: "Duties & Taxes", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.GST_OUTPUT, name: "GST Output Payable", type: "LIABILITY" as const, subGroup: "Duties & Taxes", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.OPENING_BALANCE_EQUITY, name: "Opening Balance Equity", type: "EQUITY" as const, subGroup: "Capital Account", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.CORPUS_FUND, name: "School Trust / Corpus Fund", type: "EQUITY" as const, subGroup: "Capital Account", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.BUILDING_FUND, name: "Building Fund (Earmarked)", type: "EQUITY" as const, subGroup: "Reserves & Surplus", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.SCHOLARSHIP_FUND, name: "Scholarship Endowment Fund", type: "EQUITY" as const, subGroup: "Reserves & Surplus", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.FEE_REVENUE_CLEARING, name: "Fee Revenue Clearing (Exempt)", type: "REVENUE" as const, subGroup: "Direct Incomes", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.TRANSPORT_FEE_INCOME, name: "Transport Fee Income", type: "REVENUE" as const, subGroup: "Direct Incomes", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.HOSTEL_INCOME, name: "Hostel & Boarding Income", type: "REVENUE" as const, subGroup: "Direct Incomes", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.ADMISSION_FEE_INCOME, name: "Admission & Registration Fee", type: "REVENUE" as const, subGroup: "Direct Incomes", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.LIBRARY_FINE_INCOME, name: "Library, Late Fee & Bounce Charges", type: "REVENUE" as const, subGroup: "Indirect Incomes", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.GRANTS_DONATIONS_INCOME, name: "Grants & Recurring Donations", type: "REVENUE" as const, subGroup: "Indirect Incomes", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.BANK_INTEREST_INCOME, name: "Bank Interest & Misc Income", type: "REVENUE" as const, subGroup: "Indirect Incomes", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.CAUTION_FORFEITED_INCOME, name: "Caution Deposit Forfeited / Damage Recovery", type: "REVENUE" as const, subGroup: "Indirect Incomes", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.SALARY_EXPENSE, name: "Teaching & Staff Salaries", type: "EXPENSE" as const, subGroup: "Indirect Expenses", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.EMPLOYER_STATUTORY_EXPENSE, name: "Employer EPF & ESI Contribution", type: "EXPENSE" as const, subGroup: "Indirect Expenses", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.GATEWAY_FEES_EXPENSE, name: "Gateway & Payment Processing Fees", type: "EXPENSE" as const, subGroup: "Indirect Expenses", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.BANK_CHARGES_EXPENSE, name: "Bank & Cheque Bounce Charges", type: "EXPENSE" as const, subGroup: "Indirect Expenses", isSystem: true, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.TRANSPORT_OPS_EXPENSE, name: "Bus Fuel & Fleet Maintenance", type: "EXPENSE" as const, subGroup: "Direct Expenses", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.CAMPUS_UTILITIES_EXPENSE, name: "Electricity, Water & Campus Repairs", type: "EXPENSE" as const, subGroup: "Indirect Expenses", isSystem: false, isPettyCash: false },
  { code: SYSTEM_ACCOUNT_CODES.DEPRECIATION_EXPENSE, name: "Annual Asset Depreciation", type: "EXPENSE" as const, subGroup: "Indirect Expenses", isSystem: true, isPettyCash: false },
] as const;

export function inferDefaultTallySubGroup(
  code: string,
  type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE",
): string {
  const matched = TALLY_SCHOOL_TEMPLATE.find((t) => t.code === code);
  if (matched) return matched.subGroup;
  if (code.startsWith("1010-")) return "Bank Accounts";
  if (code.startsWith("4010-")) return "Indirect Incomes";
  if (code.startsWith("5010-")) return "Indirect Expenses";
  switch (type) {
    case "ASSET":
      return "Current Assets";
    case "LIABILITY":
      return "Current Liabilities";
    case "EQUITY":
      return "Reserves & Surplus";
    case "REVENUE":
      return "Direct Incomes";
    case "EXPENSE":
      return "Indirect Expenses";
  }
}

export type SystemAccountCode =
  (typeof SYSTEM_ACCOUNT_CODES)[keyof typeof SYSTEM_ACCOUNT_CODES];

export interface EnsureAccountsResult {
  cashMainId: string;
  studentReceivableId: string;
  cautionDepositId: string;
  studentFeeAdvancesId: string;
  openingBalanceEquityId: string;
  feeRevenueClearingId: string;
  gatewayFeesExpenseId: string;
}

/**
 * Ensures that a school has the core Chart of Accounts provisioned,
 * including standard system accounts and mirroring of all bank accounts,
 * income heads, and expense heads into double-entry ledger accounts.
 */
export async function ensureSchoolChartOfAccounts(
  schoolId: string,
  executor?: any,
): Promise<EnsureAccountsResult> {
  const client = executor || db;

  // 1. Core System Accounts Template
  const systemAccounts = [
    {
      code: SYSTEM_ACCOUNT_CODES.CASH_MAIN,
      name: "Cash-in-Hand (Main Vault)",
      type: "ASSET" as const,
      isSystem: true,
    },
    {
      code: SYSTEM_ACCOUNT_CODES.STUDENT_RECEIVABLE,
      name: "Student Receivable",
      type: "ASSET" as const,
      isSystem: true,
    },
    {
      code: SYSTEM_ACCOUNT_CODES.CAUTION_DEPOSIT,
      name: "Caution Deposit & Refund Liability",
      type: "LIABILITY" as const,
      isSystem: true,
    },
    {
      code: SYSTEM_ACCOUNT_CODES.STUDENT_FEE_ADVANCES,
      name: "Student Fee Advances",
      type: "LIABILITY" as const,
      isSystem: true,
    },
    {
      code: SYSTEM_ACCOUNT_CODES.OPENING_BALANCE_EQUITY,
      name: "Opening Balance Equity",
      type: "EQUITY" as const,
      isSystem: true,
    },
    {
      code: SYSTEM_ACCOUNT_CODES.FEE_REVENUE_CLEARING,
      name: "Fee Revenue Clearing",
      type: "REVENUE" as const,
      isSystem: true,
    },
    {
      code: SYSTEM_ACCOUNT_CODES.GATEWAY_FEES_EXPENSE,
      name: "Gateway & Payment Processing Fees",
      type: "EXPENSE" as const,
      isSystem: true,
    },
  ];

  // Insert or fetch system accounts
  for (const sysAcc of systemAccounts) {
    const existing = await client.query.chartOfAccounts.findFirst({
      where: and(
        eq(chartOfAccounts.schoolId, schoolId),
        eq(chartOfAccounts.code, sysAcc.code),
      ),
    });

    if (!existing) {
      await client.insert(chartOfAccounts).values({
        schoolId,
        code: sysAcc.code,
        name: sysAcc.name,
        type: sysAcc.type,
        isSystem: true,
        isActive: true,
      });
    }
  }

  // 2. Mirror Bank Accounts -> ASSET (1010-XXXX)
  const schoolBanks = await client.query.bankAccounts.findMany({
    where: eq(bankAccounts.schoolId, schoolId),
  });

  for (const b of schoolBanks) {
    const code = `1010-${b.id.slice(0, 8).toUpperCase()}`;
    const name = `Bank - ${b.bankName} (${b.accountNumber.slice(-4)})`;
    const existing = await client.query.chartOfAccounts.findFirst({
      where: and(
        eq(chartOfAccounts.schoolId, schoolId),
        eq(chartOfAccounts.code, code),
      ),
    });
    if (!existing) {
      await client.insert(chartOfAccounts).values({
        schoolId,
        code,
        name,
        type: "ASSET",
        parentCode: "1000",
        isSystem: false,
        isActive: b.isActive,
      });
    }
  }

  // 3. Mirror Income Heads -> REVENUE (4010-XXXX)
  const schoolIncomeHeads = await client.query.incomeHeads.findMany({
    where: eq(incomeHeads.schoolId, schoolId),
  });

  for (const ih of schoolIncomeHeads) {
    const code = `4010-${ih.id.slice(0, 8).toUpperCase()}`;
    const name = `Income - ${ih.name}`;
    const existing = await client.query.chartOfAccounts.findFirst({
      where: and(
        eq(chartOfAccounts.schoolId, schoolId),
        eq(chartOfAccounts.code, code),
      ),
    });
    if (!existing) {
      await client.insert(chartOfAccounts).values({
        schoolId,
        code,
        name,
        type: "REVENUE",
        parentCode: "4000",
        isSystem: false,
        isActive: ih.isActive,
      });
    }
  }

  // 4. Mirror Expense Heads -> EXPENSE (5010-XXXX)
  const schoolExpenseHeads = await client.query.expenseHeads.findMany({
    where: eq(expenseHeads.schoolId, schoolId),
  });

  for (const eh of schoolExpenseHeads) {
    const code = `5010-${eh.id.slice(0, 8).toUpperCase()}`;
    const name = `Expense - ${eh.name}`;
    const existing = await client.query.chartOfAccounts.findFirst({
      where: and(
        eq(chartOfAccounts.schoolId, schoolId),
        eq(chartOfAccounts.code, code),
      ),
    });
    if (!existing) {
      await client.insert(chartOfAccounts).values({
        schoolId,
        code,
        name,
        type: "EXPENSE",
        isSystem: false,
        isActive: eh.isActive,
      });
    }
  }

  // Retrieve IDs for the 6 core system accounts
  const allAccounts = await client.query.chartOfAccounts.findMany({
    where: eq(chartOfAccounts.schoolId, schoolId),
  });

  const getAccountId = (code: string) => {
    const found = allAccounts.find((a: any) => a.code === code);
    return found ? found.id : "";
  };

  return {
    cashMainId: getAccountId(SYSTEM_ACCOUNT_CODES.CASH_MAIN),
    studentReceivableId: getAccountId(SYSTEM_ACCOUNT_CODES.STUDENT_RECEIVABLE),
    cautionDepositId: getAccountId(SYSTEM_ACCOUNT_CODES.CAUTION_DEPOSIT),
    studentFeeAdvancesId: getAccountId(SYSTEM_ACCOUNT_CODES.STUDENT_FEE_ADVANCES),
    openingBalanceEquityId: getAccountId(SYSTEM_ACCOUNT_CODES.OPENING_BALANCE_EQUITY),
    feeRevenueClearingId: getAccountId(SYSTEM_ACCOUNT_CODES.FEE_REVENUE_CLEARING),
    gatewayFeesExpenseId: getAccountId(SYSTEM_ACCOUNT_CODES.GATEWAY_FEES_EXPENSE),
  };
}

/**
 * Resolves the Chart of Accounts ID for a Bank Account
 */
export async function getBankAccountChartAccountId(
  schoolId: string,
  bankAccountId: string | null | undefined,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  if (!bankAccountId) {
    const defaultCash = await client.query.chartOfAccounts.findFirst({
      where: and(
        eq(chartOfAccounts.schoolId, schoolId),
        eq(chartOfAccounts.code, SYSTEM_ACCOUNT_CODES.CASH_MAIN),
      ),
    });
    return defaultCash?.id || "";
  }

  const code = `1010-${bankAccountId.slice(0, 8).toUpperCase()}`;
  let acc = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, code),
    ),
  });

  if (!acc) {
    const bank = await client.query.bankAccounts.findFirst({
      where: eq(bankAccounts.id, bankAccountId),
    });
    const name = bank
      ? `Bank - ${bank.bankName} (${bank.accountNumber.slice(-4)})`
      : `Bank Account #${bankAccountId.slice(0, 6)}`;
    const [created] = await client
      .insert(chartOfAccounts)
      .values({
        schoolId,
        code,
        name,
        type: "ASSET",
        parentCode: "1000",
        isSystem: false,
        isActive: true,
      })
      .returning();
    return created?.id || "";
  }

  return acc.id;
}

/**
 * Resolves the Chart of Accounts ID for an Income Head
 */
export async function getIncomeHeadChartAccountId(
  schoolId: string,
  incomeHeadId: string,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  const code = `4010-${incomeHeadId.slice(0, 8).toUpperCase()}`;
  let acc = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, code),
    ),
  });

  if (!acc) {
    const head = await client.query.incomeHeads.findFirst({
      where: eq(incomeHeads.id, incomeHeadId),
    });
    const name = head ? `Income - ${head.name}` : "General Income";
    const [created] = await client
      .insert(chartOfAccounts)
      .values({
        schoolId,
        code,
        name,
        type: "REVENUE",
        parentCode: "4000",
        isSystem: false,
        isActive: true,
      })
      .returning();
    return created?.id || "";
  }

  return acc.id;
}

/**
 * Resolves the Chart of Accounts ID for an Expense Head
 */
export async function getExpenseHeadChartAccountId(
  schoolId: string,
  expenseHeadId: string,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  const code = `5010-${expenseHeadId.slice(0, 8).toUpperCase()}`;
  let acc = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, code),
    ),
  });

  if (!acc) {
    const head = await client.query.expenseHeads.findFirst({
      where: eq(expenseHeads.id, expenseHeadId),
    });
    const name = head ? `Expense - ${head.name}` : "General Expense";
    const [created] = await client
      .insert(chartOfAccounts)
      .values({
        schoolId,
        code,
        name,
        type: "EXPENSE",
        isSystem: false,
        isActive: true,
      })
      .returning();
    return created?.id || "";
  }

  return acc.id;
}

/**
 * Asserts that the academic year containing the specified date (or academicYearId)
 * is NOT locked. Throws a 403 Forbidden error if locked.
 */
export async function assertAcademicYearNotLocked(
  schoolId: string,
  academicYearIdOrDate?: string | Date | null,
  executor?: any,
): Promise<void> {
  const client = executor || db;
  if (!academicYearIdOrDate) {
    // Check if current active academic year is locked
    const activeAy = await client.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, schoolId),
        eq(academicYears.isActive, true),
      ),
    });
    if (activeAy?.isLocked) {
      throw new Error(
        `Academic Year (${activeAy.label}) is fiscally locked. Financial modifications are prohibited.`,
      );
    }
    return;
  }

  if (typeof academicYearIdOrDate === "string" && academicYearIdOrDate.length === 36) {
    // Looks like a UUID
    const ay = await client.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, schoolId),
        eq(academicYears.id, academicYearIdOrDate),
      ),
    });
    if (ay?.isLocked) {
      throw new Error(
        `Academic Year (${ay.label}) is fiscally locked. Financial modifications are prohibited.`,
      );
    }
    return;
  }

  // Otherwise interpret as Date
  const dateObj =
    typeof academicYearIdOrDate === "string"
      ? new Date(academicYearIdOrDate)
      : academicYearIdOrDate;

  if (isNaN(dateObj.getTime())) return;

  const targetAy = await client.query.academicYears.findFirst({
    where: and(
      eq(academicYears.schoolId, schoolId),
      sql`${academicYears.startDate} <= ${dateObj}`,
      sql`${academicYears.endDate} >= ${dateObj}`,
    ),
  });

  if (targetAy?.isLocked) {
    throw new Error(
      `Academic Year (${targetAy.label}) is fiscally locked for date ${dateObj.toLocaleDateString("en-IN")}. Financial modifications are prohibited.`,
    );
  }
}

/**
 * Resolves the Chart of Accounts ID for Student Receivable (1200)
 */
export async function getStudentReceivableChartAccountId(
  schoolId: string,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  const acc = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, SYSTEM_ACCOUNT_CODES.STUDENT_RECEIVABLE),
    ),
  });
  if (!acc) {
    const res = await ensureSchoolChartOfAccounts(schoolId, client);
    return res.studentReceivableId;
  }
  return acc.id;
}

/**
 * Resolves the Chart of Accounts ID for Caution Deposit & Refund Liability (2100)
 */
export async function getCautionDepositChartAccountId(
  schoolId: string,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  const acc = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, SYSTEM_ACCOUNT_CODES.CAUTION_DEPOSIT),
    ),
  });
  if (!acc) {
    const res = await ensureSchoolChartOfAccounts(schoolId, client);
    return res.cautionDepositId;
  }
  return acc.id;
}

/**
 * Resolves the Chart of Accounts ID for Student Fee Advances (2110)
 */
export async function getStudentFeeAdvancesChartAccountId(
  schoolId: string,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  const acc = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, SYSTEM_ACCOUNT_CODES.STUDENT_FEE_ADVANCES),
    ),
  });
  if (!acc) {
    const res = await ensureSchoolChartOfAccounts(schoolId, client);
    return res.studentFeeAdvancesId;
  }
  return acc.id;
}

/**
 * Resolves the Chart of Accounts ID for Opening Balance Equity (3000)
 */
export async function getOpeningBalanceEquityChartAccountId(
  schoolId: string,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  const acc = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, SYSTEM_ACCOUNT_CODES.OPENING_BALANCE_EQUITY),
    ),
  });
  if (!acc) {
    const res = await ensureSchoolChartOfAccounts(schoolId, client);
    return res.openingBalanceEquityId;
  }
  return acc.id;
}

/**
 * Resolves the Chart of Accounts ID for Gateway & Payment Processing Fees (5200)
 */
export async function getGatewayFeesExpenseChartAccountId(
  schoolId: string,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  const acc = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, SYSTEM_ACCOUNT_CODES.GATEWAY_FEES_EXPENSE),
    ),
  });
  if (!acc) {
    const res = await ensureSchoolChartOfAccounts(schoolId, client);
    return res.gatewayFeesExpenseId;
  }
  return acc.id;
}

/**
 * Resolves the Chart of Accounts ID for Main Cash-in-Hand (1000)
 */
export async function getCashMainChartAccountId(
  schoolId: string,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  const acc = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, SYSTEM_ACCOUNT_CODES.CASH_MAIN),
    ),
  });
  if (!acc) {
    const res = await ensureSchoolChartOfAccounts(schoolId, client);
    return res.cashMainId;
  }
  return acc.id;
}

/**
 * Resolves the Chart of Accounts ID for Fee Revenue Clearing (4000)
 */
export async function getFeeRevenueClearingChartAccountId(
  schoolId: string,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  const acc = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, SYSTEM_ACCOUNT_CODES.FEE_REVENUE_CLEARING),
    ),
  });
  if (!acc) {
    const res = await ensureSchoolChartOfAccounts(schoolId, client);
    return res.feeRevenueClearingId;
  }
  return acc.id;
}

/**
 * One-time backfill helper for DECIDE-12 Option A:
 * Populates debitAccountId and creditAccountId for existing legacy ledger transactions
 * while leaving existing columns intact.
 */
export async function backfillDoubleEntryLedger(
  schoolId?: string,
  executor?: any,
): Promise<{ updatedCount: number }> {
  const client = executor || db;

  const conditions = [
    or(
      sql`${accountLedgerTransactions.debitAccountId} IS NULL`,
      sql`${accountLedgerTransactions.creditAccountId} IS NULL`,
    ),
  ];
  if (schoolId) {
    conditions.push(eq(accountLedgerTransactions.schoolId, schoolId));
  }

  const pendingRows = await client.query.accountLedgerTransactions.findMany({
    where: and(...conditions),
  });

  let updatedCount = 0;

  for (const row of pendingRows) {
    const sys = await ensureSchoolChartOfAccounts(row.schoolId, client);

    let bankCashChartId: string;
    if (row.bankAccountId) {
      bankCashChartId = await getBankAccountChartAccountId(
        row.schoolId,
        row.bankAccountId,
        client,
      );
    } else {
      bankCashChartId = sys.cashMainId;
    }

    let debitId: string = "";
    let creditId: string = "";

    switch (row.sourceType) {
      case "FEE_COLLECTION": {
        if (row.transactionType === "DEBIT") {
          // Fee Refund Payout restores Student Receivable
          debitId = sys.studentReceivableId;
          creditId = bankCashChartId;
        } else {
          // Fee Collection Deposit
          debitId = bankCashChartId;
          creditId = sys.studentReceivableId;
        }
        break;
      }
      case "INCOME_VOUCHER": {
        debitId = bankCashChartId;
        if (row.sourceId) {
          const voucher = await client.query.incomeVouchers.findFirst({
            where: and(
              eq(incomeVouchers.schoolId, row.schoolId),
              eq(incomeVouchers.id, row.sourceId),
            ),
          });
          if (voucher?.incomeHeadId) {
            creditId = await getIncomeHeadChartAccountId(
              row.schoolId,
              voucher.incomeHeadId,
              client,
            );
          } else {
            creditId = sys.feeRevenueClearingId;
          }
        } else {
          creditId = sys.feeRevenueClearingId;
        }
        break;
      }
      case "EXPENSE_VOUCHER": {
        creditId = bankCashChartId;
        if (row.sourceId) {
          const voucher = await client.query.expenseVouchers.findFirst({
            where: and(
              eq(expenseVouchers.schoolId, row.schoolId),
              eq(expenseVouchers.id, row.sourceId),
            ),
          });
          if (voucher?.expenseHeadId) {
            debitId = await getExpenseHeadChartAccountId(
              row.schoolId,
              voucher.expenseHeadId,
              client,
            );
          } else {
            debitId = sys.gatewayFeesExpenseId;
          }
        } else {
          debitId = sys.gatewayFeesExpenseId;
        }
        break;
      }
      case "OPENING_BALANCE": {
        debitId = bankCashChartId;
        creditId = sys.openingBalanceEquityId;
        break;
      }
      case "MANUAL_ADJUSTMENT": {
        if (row.transactionType === "DEBIT") {
          // Cancellation reversal
          debitId = sys.studentReceivableId;
          creditId = bankCashChartId;
        } else {
          debitId = bankCashChartId;
          creditId = sys.studentReceivableId;
        }
        break;
      }
      default: {
        if (row.transactionType === "CREDIT") {
          debitId = bankCashChartId;
          creditId = sys.feeRevenueClearingId;
        } else {
          debitId = sys.feeRevenueClearingId;
          creditId = bankCashChartId;
        }
        break;
      }
    }

    if (debitId && creditId) {
      await client
        .update(accountLedgerTransactions)
        .set({
          debitAccountId: debitId,
          creditAccountId: creditId,
        })
        .where(eq(accountLedgerTransactions.id, row.id));
      updatedCount++;
    }
  }

  // Preserve valid 2100 Caution Deposit Liability postings; no longer overwrite them with 1200.
  return { updatedCount };
}

/**
 * Ensures full Tally-grade Indian school Chart of Accounts accounts exist for a school.
 */
export async function ensureTallySchoolAccounts(
  schoolId: string,
  executor?: any,
) {
  const client = executor || db;
  await ensureSchoolChartOfAccounts(schoolId, client);

  for (const tpl of TALLY_SCHOOL_TEMPLATE) {
    const existing = await client.query.chartOfAccounts.findFirst({
      where: and(
        eq(chartOfAccounts.schoolId, schoolId),
        eq(chartOfAccounts.code, tpl.code),
      ),
    });
    if (!existing) {
      await client.insert(chartOfAccounts).values({
        schoolId,
        code: tpl.code,
        name: tpl.name,
        type: tpl.type,
        subGroup: tpl.subGroup,
        isSystem: tpl.isSystem,
        isPettyCash: tpl.isPettyCash,
        gstApplicability: "EXEMPT",
        isActive: true,
      });
    } else if (!existing.subGroup && typeof client.update === "function") {
      await client
        .update(chartOfAccounts)
        .set({ subGroup: tpl.subGroup, isPettyCash: tpl.isPettyCash })
        .where(eq(chartOfAccounts.id, existing.id));
    }
  }
}

export async function resolveOrProvisionSystemAccountByCode(
  schoolId: string,
  code: string,
  executor?: any,
): Promise<string> {
  const client = executor || db;
  const existing = await client.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      eq(chartOfAccounts.code, code),
    ),
  });
  if (existing) return existing.id;

  const tpl = TALLY_SCHOOL_TEMPLATE.find((t) => t.code === code);
  if (!tpl) {
    throw new Error(`System COA template missing for code ${code}`);
  }
  const [created] = await client
    .insert(chartOfAccounts)
    .values({
      schoolId,
      code: tpl.code,
      name: tpl.name,
      type: tpl.type,
      subGroup: tpl.subGroup,
      isSystem: tpl.isSystem,
      isPettyCash: tpl.isPettyCash,
      gstApplicability: "EXEMPT",
      isActive: true,
    })
    .returning();
  return created?.id || "";
}

export const getPettyCashChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.PETTY_CASH, executor);

export const getCreditorsControlChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.SUNDRY_CREDITORS, executor);

export const getTdsPayableChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.TDS_PAYABLE, executor);

export const getBankChargesChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.BANK_CHARGES_EXPENSE, executor);

export const getRteReceivableChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.RTE_RECEIVABLE, executor);

export const getSalaryExpenseChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.SALARY_EXPENSE, executor);

export const getEmployerStatutoryExpenseChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.EMPLOYER_STATUTORY_EXPENSE, executor);

export const getSalaryPayableChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.SALARY_PAYABLE, executor);

export const getEpfPayableChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.EPF_PAYABLE, executor);

export const getEsiPayableChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.ESI_PAYABLE, executor);

export const getPtPayableChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.PT_PAYABLE, executor);

export const getStaffLoanReceivableChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.STAFF_LOAN_RECEIVABLE, executor);

export const getGstInputChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.GST_INPUT, executor);

export const getGstOutputChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.GST_OUTPUT, executor);

export const getDepreciationExpenseChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.DEPRECIATION_EXPENSE, executor);

export const getAccumulatedDepreciationChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.ACCUMULATED_DEPRECIATION, executor);

export const getLibraryFineIncomeChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.LIBRARY_FINE_INCOME, executor);

export const getCautionForfeitedIncomeChartAccountId = (schoolId: string, executor?: any) =>
  resolveOrProvisionSystemAccountByCode(schoolId, SYSTEM_ACCOUNT_CODES.CAUTION_FORFEITED_INCOME, executor);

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

export async function getChartOfAccountsTree(schoolId: string): Promise<CoaDirectoryItem[]> {
  return withTenant(schoolId, async (tx) => {
    await ensureTallySchoolAccounts(schoolId, tx);

    const [accounts, txs] = await Promise.all([
      tx.query.chartOfAccounts.findMany({
        where: eq(chartOfAccounts.schoolId, schoolId),
        orderBy: [asc(chartOfAccounts.code)],
      }),
      tx.query.accountLedgerTransactions.findMany({
        where: eq(accountLedgerTransactions.schoolId, schoolId),
        columns: {
          voucherLineId: true,
          sourceType: true,
          transactionType: true,
          amount: true,
          debitAccountId: true,
          creditAccountId: true,
        },
      }),
    ]);

    const debitPaiseMap = new Map<string, bigint>();
    const creditPaiseMap = new Map<string, bigint>();

    for (const row of txs) {
      const amtP = toPaise(row.amount || "0");
      if (
        !row.voucherLineId &&
        row.sourceType === "JOURNAL_VOUCHER" &&
        row.debitAccountId &&
        row.creditAccountId
      ) {
        if (row.transactionType === "DEBIT") {
          debitPaiseMap.set(
            row.debitAccountId,
            (debitPaiseMap.get(row.debitAccountId) ?? 0n) + amtP,
          );
        } else {
          creditPaiseMap.set(
            row.creditAccountId,
            (creditPaiseMap.get(row.creditAccountId) ?? 0n) + amtP,
          );
        }
        continue;
      }
      if (row.debitAccountId) {
        debitPaiseMap.set(
          row.debitAccountId,
          (debitPaiseMap.get(row.debitAccountId) ?? 0n) + amtP,
        );
      }
      if (row.creditAccountId) {
        creditPaiseMap.set(
          row.creditAccountId,
          (creditPaiseMap.get(row.creditAccountId) ?? 0n) + amtP,
        );
      }
    }

    return accounts.map((a) => {
      const drP = debitPaiseMap.get(a.id) ?? 0n;
      const crP = creditPaiseMap.get(a.id) ?? 0n;
      const isDebitNormal = a.type === "ASSET" || a.type === "EXPENSE";
      const netP = isDebitNormal ? drP - crP : crP - drP;
      return {
        id: a.id,
        code: a.code,
        name: a.name,
        type: a.type,
        subGroup: a.subGroup || inferDefaultTallySubGroup(a.code, a.type),
        parentCode: a.parentCode ?? null,
        normalSide: isDebitNormal ? "DEBIT" : "CREDIT",
        isSystem: a.isSystem,
        isActive: a.isActive,
        isPettyCash: Boolean(a.isPettyCash),
        gstApplicability: a.gstApplicability || "EXEMPT",
        hsnSacCode: a.hsnSacCode ?? null,
        gstRate: a.gstRate ?? "0.00",
        tdsSection: a.tdsSection ?? null,
        description: a.description ?? null,
        totalDebits: fromPaise(drP),
        totalCredits: fromPaise(crP),
        closingBalance: fromPaise(netP),
      };
    });
  });
}

export async function createCustomLedgerAccount(
  schoolId: string,
  input: {
    code: string;
    name: string;
    type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
    subGroup?: string | null;
    parentCode?: string | null;
    gstApplicability?: string;
    hsnSacCode?: string | null;
    gstRate?: number;
    tdsSection?: string | null;
    isPettyCash?: boolean;
    description?: string | null;
  },
  actor: { userId: string; email: string; role: string },
) {
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  if (!code || !name) throw new Error("Ledger code and name are required.");

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.chartOfAccounts.findFirst({
      where: and(eq(chartOfAccounts.schoolId, schoolId), eq(chartOfAccounts.code, code)),
    });
    if (existing) {
      throw new Error(`Ledger code "${code}" already exists in Chart of Accounts.`);
    }

    const [created] = await tx
      .insert(chartOfAccounts)
      .values({
        schoolId,
        code,
        name,
        type: input.type,
        subGroup: input.subGroup || inferDefaultTallySubGroup(code, input.type),
        parentCode: input.parentCode?.trim() || null,
        gstApplicability: input.gstApplicability || "EXEMPT",
        hsnSacCode: input.hsnSacCode?.trim() || null,
        gstRate: Number(input.gstRate ?? 0).toFixed(2),
        tdsSection: input.tdsSection?.trim() || null,
        isPettyCash: Boolean(input.isPettyCash),
        description: input.description?.trim() || null,
        isSystem: false,
        isActive: true,
      })
      .returning();

    if (!created) throw new Error("Failed to create ledger account.");

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "chart_of_accounts",
      recordId: created.id,
      purposeId: "coa_ledger_create",
      ipAddress: "0.0.0.0",
      userAgent: "ChartOfAccountsEngine",
      metadata: { code, name, type: input.type, subGroup: created.subGroup },
    });

    return created;
  });
}

export async function updateLedgerAccount(
  schoolId: string,
  accountId: string,
  input: {
    name?: string;
    subGroup?: string | null;
    parentCode?: string | null;
    gstApplicability?: string;
    hsnSacCode?: string | null;
    gstRate?: number;
    tdsSection?: string | null;
    isPettyCash?: boolean;
    description?: string | null;
    isActive?: boolean;
  },
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.chartOfAccounts.findFirst({
      where: and(eq(chartOfAccounts.id, accountId), eq(chartOfAccounts.schoolId, schoolId)),
    });
    if (!existing) throw new Error("Ledger account not found.");

    if (existing.isSystem && input.isActive === false) {
      throw new Error("System control ledgers cannot be deactivated.");
    }

    const [updated] = await tx
      .update(chartOfAccounts)
      .set({
        name: input.name !== undefined ? input.name.trim() : existing.name,
        subGroup: input.subGroup !== undefined ? input.subGroup : existing.subGroup,
        parentCode: input.parentCode !== undefined ? input.parentCode : existing.parentCode,
        gstApplicability: input.gstApplicability ?? existing.gstApplicability,
        hsnSacCode: input.hsnSacCode !== undefined ? input.hsnSacCode : existing.hsnSacCode,
        gstRate: input.gstRate !== undefined ? Number(input.gstRate).toFixed(2) : existing.gstRate,
        tdsSection: input.tdsSection !== undefined ? input.tdsSection : existing.tdsSection,
        isPettyCash: input.isPettyCash !== undefined ? input.isPettyCash : existing.isPettyCash,
        description: input.description !== undefined ? input.description : existing.description,
        isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
        updatedAt: new Date(),
      })
      .where(and(eq(chartOfAccounts.id, accountId), eq(chartOfAccounts.schoolId, schoolId)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "chart_of_accounts",
      recordId: accountId,
      purposeId: "coa_ledger_update",
      ipAddress: "0.0.0.0",
      userAgent: "ChartOfAccountsEngine",
      metadata: { code: existing.code, updates: input },
    });

    return updated;
  });
}


