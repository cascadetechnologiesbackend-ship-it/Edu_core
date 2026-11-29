"use server";

import { withTenant } from "@/db";
import { expenseHeads, chartOfAccounts } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { revalidatePath } from "next/cache";
import { getExpenseHeadChartAccountId } from "@schoolmitra/backend/lib/chartOfAccountsEngine";
import { safeRevalidateFinancePaths } from "@/lib/onlinePaymentSettlementService";

export async function createExpenseHead(formData: FormData) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const name = (formData.get("name") as string)?.trim();
  const code = (formData.get("code") as string)?.trim().toUpperCase() || null;
  const description = (formData.get("description") as string)?.trim() || null;

  if (!name) throw new Error("Expense Head name is required.");

  await withTenant(school.id, async (tx) => {
    const [created] = await tx
      .insert(expenseHeads)
      .values({
        schoolId: school.id,
        name,
        code,
        description,
        isActive: true,
      })
      .returning();

    if (created?.id) {
      await getExpenseHeadChartAccountId(school.id, created.id, tx);
    }
  });

  revalidatePath("/school/accounts/expense-heads");
  revalidatePath("/school/accounts/expenses");
  revalidatePath("/school/accounting/ledgers");
  safeRevalidateFinancePaths();
  return { success: true };
}

export async function toggleExpenseHeadStatus(id: string, isActive: boolean) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  await withTenant(school.id, async (tx) => {
    await tx
      .update(expenseHeads)
      .set({
        isActive,
        updatedAt: new Date(),
      })
      .where(and(eq(expenseHeads.id, id), eq(expenseHeads.schoolId, school.id)));

    const coaCode = `5010-${id.slice(0, 8).toUpperCase()}`;
    await tx
      .update(chartOfAccounts)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(chartOfAccounts.schoolId, school.id), eq(chartOfAccounts.code, coaCode)));
  });

  revalidatePath("/school/accounts/expense-heads");
  revalidatePath("/school/accounting/ledgers");
  safeRevalidateFinancePaths();
  return { success: true };
}
