import { withTenant } from "@schoolmitra/database";
import {
  accountingVendors,
  costCentres,
  budgets,
  academicYears,
  chartOfAccounts,
  vouchers,
  voucherLines,
  auditLogs,
} from "@schoolmitra/database/schema";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { toPaise, fromPaise } from "./feeAssignmentEngine";
import { generateBudgetVsActualReport } from "./financialReportsEngine";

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

// ─── Accounting Vendors (Sundry Creditors) ────────────────────────────────────

export async function listAccountingVendors(
  schoolId: string,
): Promise<AccountingVendorView[]> {
  return withTenant(schoolId, async (tx) => {
    const [vendorRows, vendorVouchers] = await Promise.all([
      tx.query.accountingVendors.findMany({
        where: and(
          eq(accountingVendors.schoolId, schoolId),
          isNull(accountingVendors.deletedAt),
        ),
        orderBy: [asc(accountingVendors.name)],
      }),
      tx.query.vouchers.findMany({
        where: and(
          eq(vouchers.schoolId, schoolId),
          eq(vouchers.partyType, "VENDOR"),
          eq(vouchers.status, "POSTED"),
          inArray(vouchers.voucherType, ["PURCHASE", "PAYMENT", "DEBIT_NOTE", "CREDIT_NOTE"]),
        ),
        columns: {
          partyId: true,
          voucherType: true,
          amount: true,
        },
      }),
    ]);

    const balMap = new Map<string, bigint>();
    for (const v of vendorVouchers) {
      if (!v.partyId) continue;
      const amtP = toPaise(v.amount);
      const delta =
        v.voucherType === "PURCHASE" || v.voucherType === "CREDIT_NOTE"
          ? amtP
          : -amtP;
      balMap.set(v.partyId, (balMap.get(v.partyId) ?? 0n) + delta);
    }

    return vendorRows.map((v) => {
      const openingP = toPaise(v.openingBalance || "0");
      const netP = openingP + (balMap.get(v.id) ?? 0n);
      return {
        id: v.id,
        vendorCode: v.vendorCode,
        name: v.name,
        legalName: v.legalName ?? null,
        category: v.category,
        gstin: v.gstin ?? null,
        pan: v.pan ?? null,
        tdsApplicable: Boolean(v.tdsApplicable),
        defaultTdsSection: v.defaultTdsSection ?? null,
        defaultTdsRate: v.defaultTdsRate ?? "0.00",
        creditDays: v.creditDays,
        contactPhone: v.contactPhone ?? null,
        contactEmail: v.contactEmail ?? null,
        bankAccountNumber: v.bankAccountNumber ?? null,
        bankIfsc: v.bankIfsc ?? null,
        openingBalance: v.openingBalance ?? "0.00",
        outstandingBalance: fromPaise(netP),
        isActive: v.isActive,
      };
    });
  });
}

export async function createAccountingVendor(
  schoolId: string,
  input: {
    vendorCode: string;
    name: string;
    legalName?: string | null;
    category?: string;
    gstin?: string | null;
    pan?: string | null;
    tdsApplicable?: boolean;
    defaultTdsSection?: string | null;
    defaultTdsRate?: number;
    creditDays?: number;
    contactPhone?: string | null;
    contactEmail?: string | null;
    bankAccountNumber?: string | null;
    bankIfsc?: string | null;
    openingBalance?: number;
  },
  actor: { userId: string; email: string; role: string },
) {
  const vendorCode = input.vendorCode.trim().toUpperCase();
  const name = input.name.trim();
  if (!vendorCode || !name) {
    throw new Error("Vendor code and name are required.");
  }

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.accountingVendors.findFirst({
      where: and(
        eq(accountingVendors.schoolId, schoolId),
        eq(accountingVendors.vendorCode, vendorCode),
      ),
    });
    if (existing) {
      throw new Error(`Vendor code "${vendorCode}" already exists.`);
    }

    const [created] = await tx
      .insert(accountingVendors)
      .values({
        schoolId,
        vendorCode,
        name,
        legalName: input.legalName?.trim() || null,
        category: input.category || "SUPPLIER",
        gstin: input.gstin?.trim().toUpperCase() || null,
        pan: input.pan?.trim().toUpperCase() || null,
        tdsApplicable: Boolean(input.tdsApplicable),
        defaultTdsSection: input.defaultTdsSection?.trim().toUpperCase() || null,
        defaultTdsRate: Number(input.defaultTdsRate ?? 0).toFixed(2),
        creditDays: Math.max(0, Number(input.creditDays ?? 30)),
        contactPhone: input.contactPhone?.trim() || null,
        contactEmail: input.contactEmail?.trim() || null,
        bankAccountNumber: input.bankAccountNumber?.trim() || null,
        bankIfsc: input.bankIfsc?.trim().toUpperCase() || null,
        openingBalance: Number(input.openingBalance ?? 0).toFixed(2),
        isActive: true,
      })
      .returning();

    if (!created) throw new Error("Failed to create vendor.");

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "accounting_vendors",
      recordId: created.id,
      purposeId: "vendor_create",
      ipAddress: "0.0.0.0",
      userAgent: "TallyMastersService",
      metadata: { vendorCode, name, tdsApplicable: created.tdsApplicable },
    });

    return created;
  });
}

export async function updateAccountingVendor(
  schoolId: string,
  vendorId: string,
  input: Partial<{
    name: string;
    legalName: string | null;
    category: string;
    gstin: string | null;
    pan: string | null;
    tdsApplicable: boolean;
    defaultTdsSection: string | null;
    defaultTdsRate: number;
    creditDays: number;
    contactPhone: string | null;
    contactEmail: string | null;
    bankAccountNumber: string | null;
    bankIfsc: string | null;
    isActive: boolean;
  }>,
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.accountingVendors.findFirst({
      where: and(
        eq(accountingVendors.id, vendorId),
        eq(accountingVendors.schoolId, schoolId),
      ),
    });
    if (!existing) throw new Error("Vendor not found.");

    const [updated] = await tx
      .update(accountingVendors)
      .set({
        name: input.name !== undefined ? input.name.trim() : existing.name,
        legalName: input.legalName !== undefined ? input.legalName : existing.legalName,
        category: input.category ?? existing.category,
        gstin:
          input.gstin !== undefined
            ? input.gstin?.trim().toUpperCase() || null
            : existing.gstin,
        pan:
          input.pan !== undefined
            ? input.pan?.trim().toUpperCase() || null
            : existing.pan,
        tdsApplicable:
          input.tdsApplicable !== undefined ? input.tdsApplicable : existing.tdsApplicable,
        defaultTdsSection:
          input.defaultTdsSection !== undefined
            ? input.defaultTdsSection?.trim().toUpperCase() || null
            : existing.defaultTdsSection,
        defaultTdsRate:
          input.defaultTdsRate !== undefined
            ? Number(input.defaultTdsRate).toFixed(2)
            : existing.defaultTdsRate,
        creditDays:
          input.creditDays !== undefined ? Number(input.creditDays) : existing.creditDays,
        contactPhone:
          input.contactPhone !== undefined ? input.contactPhone : existing.contactPhone,
        contactEmail:
          input.contactEmail !== undefined ? input.contactEmail : existing.contactEmail,
        bankAccountNumber:
          input.bankAccountNumber !== undefined
            ? input.bankAccountNumber
            : existing.bankAccountNumber,
        bankIfsc:
          input.bankIfsc !== undefined
            ? input.bankIfsc?.trim().toUpperCase() || null
            : existing.bankIfsc,
        isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
        updatedAt: new Date(),
      })
      .where(
        and(eq(accountingVendors.id, vendorId), eq(accountingVendors.schoolId, schoolId)),
      )
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "accounting_vendors",
      recordId: vendorId,
      purposeId: "vendor_update",
      ipAddress: "0.0.0.0",
      userAgent: "TallyMastersService",
      metadata: { vendorCode: existing.vendorCode, updates: input },
    });

    return updated;
  });
}

// ─── Cost Centres ─────────────────────────────────────────────────────────────

export async function listCostCentres(
  schoolId: string,
): Promise<CostCentreSummaryView[]> {
  return withTenant(schoolId, async (tx) => {
    const [centres, accounts, postedVouchers] = await Promise.all([
      tx.query.costCentres.findMany({
        where: eq(costCentres.schoolId, schoolId),
        orderBy: [asc(costCentres.category), asc(costCentres.code)],
      }),
      tx.query.chartOfAccounts.findMany({
        where: eq(chartOfAccounts.schoolId, schoolId),
        columns: { id: true, type: true },
      }),
      tx.query.vouchers.findMany({
        where: and(eq(vouchers.schoolId, schoolId), eq(vouchers.status, "POSTED")),
        with: { lines: true },
      }),
    ]);

    const accTypeMap = new Map<string, string>(accounts.map((a) => [a.id, a.type]));
    const statsMap = new Map<
      string,
      { incomeP: bigint; expenseP: bigint; lineCount: number }
    >();

    for (const v of postedVouchers) {
      for (const l of v.lines || []) {
        const ccId = l.costCentreId ?? v.costCentreId;
        if (!ccId) continue;
        const accType = accTypeMap.get(l.accountId);
        const drP = toPaise(l.debitAmount);
        const crP = toPaise(l.creditAmount);
        const st = statsMap.get(ccId) || { incomeP: 0n, expenseP: 0n, lineCount: 0 };
        if (accType === "REVENUE") {
          st.incomeP += crP - drP;
        } else if (accType === "EXPENSE") {
          st.expenseP += drP - crP;
        }
        st.lineCount += 1;
        statsMap.set(ccId, st);
      }
    }

    return centres.map((c) => {
      const st = statsMap.get(c.id) || { incomeP: 0n, expenseP: 0n, lineCount: 0 };
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        category: c.category,
        isActive: c.isActive,
        totalIncome: fromPaise(st.incomeP),
        totalExpense: fromPaise(st.expenseP),
        netSurplus: fromPaise(st.incomeP - st.expenseP),
        lineCount: st.lineCount,
      };
    });
  });
}

export async function createCostCentre(
  schoolId: string,
  input: {
    code: string;
    name: string;
    category: string;
  },
  actor: { userId: string; email: string; role: string },
) {
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  if (!code || !name) throw new Error("Cost centre code and name are required.");

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.costCentres.findFirst({
      where: and(eq(costCentres.schoolId, schoolId), eq(costCentres.code, code)),
    });
    if (existing) throw new Error(`Cost centre "${code}" already exists.`);

    const [created] = await tx
      .insert(costCentres)
      .values({
        schoolId,
        code,
        name,
        category: input.category || "DEPARTMENT",
        isActive: true,
      })
      .returning();

    if (!created) throw new Error("Failed to create cost centre.");

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "cost_centres",
      recordId: created.id,
      purposeId: "cost_centre_create",
      ipAddress: "0.0.0.0",
      userAgent: "TallyMastersService",
      metadata: { code, name, category: created.category },
    });

    return created;
  });
}

export async function toggleCostCentreStatus(
  schoolId: string,
  costCentreId: string,
  isActive: boolean,
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const [updated] = await tx
      .update(costCentres)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(costCentres.id, costCentreId), eq(costCentres.schoolId, schoolId)))
      .returning();

    if (!updated) throw new Error("Cost centre not found.");

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "cost_centres",
      recordId: costCentreId,
      purposeId: "cost_centre_toggle",
      ipAddress: "0.0.0.0",
      userAgent: "TallyMastersService",
      metadata: { code: updated.code, isActive },
    });

    return updated;
  });
}

// ─── Budgets CRUD ─────────────────────────────────────────────────────────────

export async function listBudgetsWithVariance(
  schoolId: string,
  requestedAyId?: string,
) {
  const { years, selectedAyId, accounts } = await withTenant(schoolId, async (tx) => {
    const [ayRows, coaRows] = await Promise.all([
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, schoolId),
        orderBy: [desc(academicYears.startDate)],
      }),
      tx.query.chartOfAccounts.findMany({
        where: and(
          eq(chartOfAccounts.schoolId, schoolId),
          eq(chartOfAccounts.isActive, true),
        ),
        orderBy: [asc(chartOfAccounts.code)],
      }),
    ]);
    const active = ayRows.find((y) => y.isActive) || ayRows[0] || null;
    const chosen = requestedAyId && ayRows.some((y) => y.id === requestedAyId)
      ? requestedAyId
      : active?.id || "";
    return {
      years: ayRows.map((y) => ({
        id: y.id,
        label: y.label,
        isActive: y.isActive,
      })),
      selectedAyId: chosen,
      accounts: coaRows.map((a) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        type: a.type,
      })),
    };
  });

  const variance = selectedAyId
    ? await generateBudgetVsActualReport(schoolId, selectedAyId)
    : { rows: [], totalBudget: "0.00", totalActual: "0.00", totalVariance: "0.00" };

  return {
    academicYears: years,
    selectedAcademicYearId: selectedAyId,
    accounts,
    variance,
  };
}

export async function upsertBudgetAllocation(
  schoolId: string,
  input: {
    academicYearId: string;
    accountId: string;
    budgetAmount: number;
  },
  actor: { userId: string; email: string; role: string },
) {
  if (!Number.isFinite(input.budgetAmount) || input.budgetAmount < 0) {
    throw new Error("Budget amount must be non-negative.");
  }

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.budgets.findFirst({
      where: and(
        eq(budgets.schoolId, schoolId),
        eq(budgets.academicYearId, input.academicYearId),
        eq(budgets.accountId, input.accountId),
      ),
    });

    const amtStr = Number(input.budgetAmount).toFixed(2);
    let recordId = existing?.id || "";

    if (existing) {
      await tx
        .update(budgets)
        .set({ budgetAmount: amtStr, updatedAt: new Date() })
        .where(and(eq(budgets.id, existing.id), eq(budgets.schoolId, schoolId)));
    } else {
      const [inserted] = await tx
        .insert(budgets)
        .values({
          schoolId,
          academicYearId: input.academicYearId,
          accountId: input.accountId,
          budgetAmount: amtStr,
        })
        .returning({ id: budgets.id });
      recordId = inserted?.id || "";
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "budgets",
      recordId: recordId || input.accountId,
      purposeId: "budget_upsert",
      ipAddress: "0.0.0.0",
      userAgent: "TallyMastersService",
      metadata: input,
    });

    return { id: recordId, budgetAmount: amtStr };
  });
}

export async function deleteBudgetAllocation(
  schoolId: string,
  academicYearId: string,
  accountId: string,
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    await tx
      .delete(budgets)
      .where(
        and(
          eq(budgets.schoolId, schoolId),
          eq(budgets.academicYearId, academicYearId),
          eq(budgets.accountId, accountId),
        ),
      );

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "DELETE",
      tableName: "budgets",
      recordId: accountId,
      purposeId: "budget_delete",
      ipAddress: "0.0.0.0",
      userAgent: "TallyMastersService",
      metadata: { academicYearId, accountId },
    });

    return { deleted: true };
  });
}
