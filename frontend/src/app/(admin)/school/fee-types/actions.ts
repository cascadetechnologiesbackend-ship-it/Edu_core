"use server";

import { withTenant } from "@/db";
import { feeHeads } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";

export async function createFeeHead(formData: FormData) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const name = (formData.get("name") as string)?.trim();
    const code = (formData.get("code") as string)?.trim()?.toUpperCase() || null;
    const description = (formData.get("description") as string)?.trim() || null;
    const category = (formData.get("category") as string) || "RECURRING";
    let headType = ((formData.get("headType") as string) || "TUITION").toUpperCase();
    if (headType === "EXAMINATION") headType = "EXAM";
    const headTypeValue = headType as any;
    const priority = parseInt((formData.get("priority") as string) || "99", 10);
    const discountEligible = formData.get("discountEligible") === "on" || formData.get("discountEligible") === "true";
    const lateFineEligible = formData.get("lateFineEligible") === "on" || formData.get("lateFineEligible") === "true";
    const isRefundable = formData.get("isRefundable") === "on" || formData.get("isRefundable") === "true";
    const isTaxable = formData.get("isTaxable") === "on" || formData.get("isTaxable") === "true";
    const gstPercentage = isTaxable ? (formData.get("gstPercentage") as string) || "0" : "0";

    if (!name) {
      return { success: false, message: "Fee head name is required" };
    }

    const result = await withTenant(school.id, async (tx) => {
      const existing = await tx.query.feeHeads.findFirst({
        where: and(
          eq(feeHeads.schoolId, school.id),
          eq(feeHeads.name, name),
        ),
      });

      if (existing) {
        return { success: false, message: `Fee head '${name}' already exists` };
      }

      await tx.insert(feeHeads).values({
        schoolId: school.id,
        name,
        code,
        description,
        category,
        headType: headTypeValue,
        priority,
        discountEligible,
        lateFineEligible,
        isRefundable,
        isTaxable,
        gstPercentage,
        isActive: true,
      });
      return { success: true, message: "Fee Head created successfully" };
    });

    if (!result.success) return result;

    revalidatePath("/school/fee-types");
    revalidatePath("/school/fee-structures");
    revalidatePath("/school/assign-fees");
    revalidatePath("/school/fee-groups");
    return result;
  } catch (error: any) {
    console.error("Create Fee Head Error:", error);
    return { success: false, message: error.message || "Failed to create fee head" };
  }
}

export async function toggleFeeHeadStatus(id: string) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const result = await withTenant(school.id, async (tx) => {
      const existing = await tx.query.feeHeads.findFirst({
        where: and(eq(feeHeads.id, id), eq(feeHeads.schoolId, school.id)),
      });

      if (!existing) {
        return { success: false, message: "Fee head not found" };
      }

      await tx
        .update(feeHeads)
        .set({
          isActive: !existing.isActive,
          updatedAt: new Date(),
        })
        .where(and(eq(feeHeads.id, id), eq(feeHeads.schoolId, school.id)));

      return {
        success: true,
        message: `Fee Head ${existing.isActive ? "deactivated" : "activated"}`,
      };
    });

    if (!result.success) return result;

    revalidatePath("/school/fee-types");
    revalidatePath("/school/fee-structures");
    revalidatePath("/school/assign-fees");
    revalidatePath("/school/fee-groups");
    return result;
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}
