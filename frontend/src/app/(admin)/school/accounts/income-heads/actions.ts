"use server";

import { withTenant } from "@/db";
import { incomeHeads, chartOfAccounts } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { revalidatePath } from "next/cache";
import { getIncomeHeadChartAccountId } from "@schoolmitra/backend/lib/chartOfAccountsEngine";
import { safeRevalidateFinancePaths } from "@/lib/onlinePaymentSettlementService";

export async function createIncomeHead(formData: FormData) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const name = (formData.get("name") as string)?.trim();
  const code = (formData.get("code") as string)?.trim().toUpperCase() || null;
  const description = (formData.get("description") as string)?.trim() || null;

  if (!name) throw new Error("Income Head name is required.");

  await withTenant(school.id, async (tx) => {
    const [created] = await tx
      .insert(incomeHeads)
      .values({
        schoolId: school.id,
        name,
        code,
        description,
        isActive: true,
      })
      .returning();

    if (created?.id) {
      await getIncomeHeadChartAccountId(school.id, created.id, tx);
    }
  });

  revalidatePath("/school/accounts/income-heads");
  revalidatePath("/school/accounts/incomes");
  revalidatePath("/school/accounting/ledgers");
  safeRevalidateFinancePaths();
  return { success: true };
}

export async function toggleIncomeHeadStatus(id: string, isActive: boolean) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  await withTenant(school.id, async (tx) => {
    await tx
      .update(incomeHeads)
      .set({
        isActive,
        updatedAt: new Date(),
      })
      .where(and(eq(incomeHeads.id, id), eq(incomeHeads.schoolId, school.id)));

    const coaCode = `4010-${id.slice(0, 8).toUpperCase()}`;
    await tx
      .update(chartOfAccounts)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(chartOfAccounts.schoolId, school.id), eq(chartOfAccounts.code, coaCode)));
  });

  revalidatePath("/school/accounts/income-heads");
  revalidatePath("/school/accounting/ledgers");
  safeRevalidateFinancePaths();
  return { success: true };
}
