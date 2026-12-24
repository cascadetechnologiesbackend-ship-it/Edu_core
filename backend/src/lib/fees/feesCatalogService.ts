import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { withTenant } from "@schoolmitra/database";
import {
  academicYears,
  classes,
  feeConcessions,
  feeDiscounts,
  feeGroupHeads,
  feeGroups,
  feeHeads,
  feeInvoices,
  feeStructures,
  staff,
  students,
} from "@schoolmitra/database/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { logFeeAuditEvent } from "@/lib/auditLogger";
import { decryptData } from "@/lib/encryption";
import {
  getOrComputeFinanceData,
  invalidateFinanceTags,
} from "@/lib/financeCache";
import { autoAssignFeeStructuresForClass } from "@/lib/feeAssignmentEngine";
import { postFeeInvoiceAccrualVoucher } from "@/lib/erpAccountingPostingService";
import { getLateFeePolicy, updateLateFeePolicy } from "@/lib/feeHardeningService";
import type { LateFeePolicyInput } from "@schoolmitra/validators";

function toPaise(val: number | string | null | undefined): number {
  const n = typeof val === "string" ? parseFloat(val) : Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function fromPaise(paise: number): string {
  return (paise / 100).toFixed(2);
}

export interface SaveFeeHeadPayload {
  id?: string | undefined;
  name: string;
  code: string;
  priority: number;
  description?: string | undefined;
  category: "RECURRING" | "ONE_TIME" | "REFUNDABLE";
  headType: any;
  discountEligible: boolean;
  lateFineEligible: boolean;
  isRefundable: boolean;
  isTaxable?: boolean | undefined;
  gstPercentage?: string | undefined;
  prorationMode?: "NONE" | "MONTHLY" | "TERMWISE" | "FULL_YEAR" | undefined;
}

export interface MatrixEntryPayload {
  classId: string;
  feeHeadId: string;
  term: "ANNUAL" | "MONTHLY" | "QUARTERLY" | "HALF_YEARLY" | "ONE_TIME";
  amount: string;
  dueDate: string;
}

export async function getFeeTypesPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  const heads = await withTenant(school.id, (tx) =>
    tx.query.feeHeads.findMany({
      where: eq(feeHeads.schoolId, school.id),
      orderBy: [desc(feeHeads.priority), desc(feeHeads.createdAt)],
    }),
  );

  return { userRole: ctx.role, heads };
}

export async function createFeeHeadForActor(input: {
  name: string;
  code?: string | null | undefined;
  description?: string | null | undefined;
  category?: string | undefined;
  headType?: string | undefined;
  priority?: number | string | undefined;
  discountEligible?: boolean | undefined;
  lateFineEligible?: boolean | undefined;
  isRefundable?: boolean | undefined;
  isTaxable?: boolean | undefined;
  gstPercentage?: string | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const name = input.name.trim();
  const code = input.code?.trim()?.toUpperCase() || null;
  const description = input.description?.trim() || null;
  const category = input.category || "RECURRING";
  let headType = (input.headType || "TUITION").toUpperCase();
  if (headType === "EXAMINATION") headType = "EXAM";
  const priority = parseInt(String(input.priority ?? "99"), 10);
  const isTaxable = Boolean(input.isTaxable);
  const gstPercentage = isTaxable ? input.gstPercentage || "0" : "0";

  if (!name) {
    return { success: false as const, message: "Fee head name is required" };
  }

  return await withTenant(school.id, async (tx) => {
    const existing = await tx.query.feeHeads.findFirst({
      where: and(eq(feeHeads.schoolId, school.id), eq(feeHeads.name, name)),
    });

    if (existing) {
      return { success: false as const, message: `Fee head '${name}' already exists` };
    }

    await tx.insert(feeHeads).values({
      schoolId: school.id,
      name,
      code,
      description,
      category,
      headType: headType as any,
      priority: Number.isFinite(priority) ? priority : 99,
      discountEligible: Boolean(input.discountEligible),
      lateFineEligible: Boolean(input.lateFineEligible),
      isRefundable: Boolean(input.isRefundable),
      isTaxable,
      gstPercentage,
      isActive: true,
    });

    return { success: true as const, message: "Fee Head created successfully" };
  });
}

export async function toggleFeeHeadStatusForActor(id: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const existing = await tx.query.feeHeads.findFirst({
      where: and(eq(feeHeads.id, id), eq(feeHeads.schoolId, school.id)),
    });

    if (!existing) {
      return { success: false as const, message: "Fee head not found" };
    }

    await tx
      .update(feeHeads)
      .set({ isActive: !existing.isActive, updatedAt: new Date() })
      .where(and(eq(feeHeads.id, id), eq(feeHeads.schoolId, school.id)));

    return {
      success: true as const,
      message: `Fee Head ${existing.isActive ? "deactivated" : "activated"}`,
    };
  });
}

export async function seedStarterPackFeeHeadsForActor() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const starterPack = [
    {
      name: "Previous Year Arrears",
      code: "ARR",
      priority: 1,
      description: "Brought forward arrears balance from previous fiscal year",
      category: "RECURRING",
      headType: "MISCELLANEOUS" as const,
      discountEligible: false,
      lateFineEligible: false,
      isRefundable: false,
    },
    {
      name: "Tuition Fee",
      code: "TUI",
      priority: 2,
      description: "Core curriculum tuition and pedagogical instruction",
      category: "RECURRING",
      headType: "TUITION" as const,
      discountEligible: true,
      lateFineEligible: true,
      isRefundable: false,
    },
    {
      name: "Admission Fee",
      code: "ADM",
      priority: 3,
      description: "One-time admission registration charge",
      category: "ONE_TIME",
      headType: "ADMISSION" as const,
      discountEligible: false,
      lateFineEligible: false,
      isRefundable: false,
    },
    {
      name: "Annual Development Charges",
      code: "DEV",
      priority: 4,
      description: "Campus infrastructure, sports and physical facility maintenance",
      category: "RECURRING",
      headType: "ACTIVITY" as const,
      discountEligible: false,
      lateFineEligible: true,
      isRefundable: false,
    },
    {
      name: "Science & Computer Lab Fee",
      code: "LAB",
      priority: 5,
      description: "STEM labs, robotics, AI workbench and computer consumables",
      category: "RECURRING",
      headType: "LAB" as const,
      discountEligible: true,
      lateFineEligible: true,
      isRefundable: false,
    },
    {
      name: "Library & Resource Hub",
      code: "LIB",
      priority: 6,
      description: "Digital library catalog and physical book circulations",
      category: "RECURRING",
      headType: "LIBRARY" as const,
      discountEligible: false,
      lateFineEligible: false,
      isRefundable: false,
    },
    {
      name: "Transport Fee (Opt-In)",
      code: "TRN",
      priority: 7,
      description: "School bus transit and route distance service",
      category: "RECURRING",
      headType: "TRANSPORT" as const,
      discountEligible: false,
      lateFineEligible: true,
      isRefundable: false,
    },
    {
      name: "Refundable Caution Deposit",
      code: "CAU",
      priority: 8,
      description: "Security deposit refundable upon Transfer Certificate (TC)",
      category: "REFUNDABLE",
      headType: "MISCELLANEOUS" as const,
      discountEligible: false,
      lateFineEligible: false,
      isRefundable: true,
    },
  ];

  await withTenant(school.id, async (tx) => {
    for (const head of starterPack) {
      const existing = await tx.query.feeHeads.findFirst({
        where: and(eq(feeHeads.schoolId, school.id), eq(feeHeads.name, head.name)),
      });

      if (existing) {
        await tx
          .update(feeHeads)
          .set({
            code: head.code,
            priority: head.priority,
            description: head.description,
            category: head.category,
            headType: head.headType,
            discountEligible: head.discountEligible,
            lateFineEligible: head.lateFineEligible,
            isRefundable: head.isRefundable,
            isActive: true,
            deletedAt: null,
            updatedAt: new Date(),
          })
          .where(and(eq(feeHeads.id, existing.id), eq(feeHeads.schoolId, school.id)));
      } else {
        await tx.insert(feeHeads).values({
          schoolId: school.id,
          name: head.name,
          code: head.code,
          priority: head.priority,
          description: head.description,
          category: head.category,
          headType: head.headType,
          discountEligible: head.discountEligible,
          lateFineEligible: head.lateFineEligible,
          isRefundable: head.isRefundable,
          isTaxable: false,
          gstPercentage: "0",
        });
      }
    }
  });

  return { success: true as const, message: "Starter Pack Fee Heads initialized successfully." };
}

export async function saveFeeHeadForActor(payload: SaveFeeHeadPayload) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  if (!payload.name?.trim()) {
    return { success: false as const, message: "Head name is required." };
  }

  const code = (payload.code || payload.name.slice(0, 3)).toUpperCase().trim();
  const priority = Number(payload.priority) || 99;
  const prorationMode = payload.prorationMode || "NONE";

  await withTenant(school.id, async (tx) => {
    if (payload.id) {
      await tx
        .update(feeHeads)
        .set({
          name: payload.name.trim(),
          code,
          priority,
          description: payload.description?.trim() || null,
          category: payload.category || "RECURRING",
          headType: payload.headType || "MISCELLANEOUS",
          discountEligible: Boolean(payload.discountEligible),
          lateFineEligible: Boolean(payload.lateFineEligible),
          isRefundable: Boolean(payload.isRefundable),
          isTaxable: Boolean(payload.isTaxable),
          gstPercentage: payload.gstPercentage || "0",
          prorationMode,
          updatedAt: new Date(),
        })
        .where(and(eq(feeHeads.id, payload.id), eq(feeHeads.schoolId, school.id)));
    } else {
      await tx.insert(feeHeads).values({
        schoolId: school.id,
        name: payload.name.trim(),
        code,
        priority,
        description: payload.description?.trim() || null,
        category: payload.category || "RECURRING",
        headType: payload.headType || "MISCELLANEOUS",
        discountEligible: Boolean(payload.discountEligible),
        lateFineEligible: Boolean(payload.lateFineEligible),
        isRefundable: Boolean(payload.isRefundable),
        isTaxable: Boolean(payload.isTaxable),
        gstPercentage: payload.gstPercentage || "0",
        prorationMode,
      });
    }
  });

  await invalidateFinanceTags(school.id, [
    `fee_structures:${school.id}`,
    `school:${school.id}`,
  ]);
  return { success: true as const };
}

export async function deleteFeeHeadForActor(headId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const existing = await tx.query.feeHeads.findFirst({
      where: and(eq(feeHeads.id, headId), eq(feeHeads.schoolId, school.id)),
    });

    if (!existing) {
      return { success: false as const, message: "Fee head not found." };
    }

    await tx
      .update(feeHeads)
      .set({ isActive: false, deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(feeHeads.id, headId), eq(feeHeads.schoolId, school.id)));

    return { success: true as const };
  });
}

export async function savePricingMatrixForActor(payload: {
  academicYearId: string;
  entries: MatrixEntryPayload[];
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const { academicYearId, entries } = payload;
  if (!academicYearId || !Array.isArray(entries)) {
    return { success: false as const, message: "Invalid payload for pricing matrix." };
  }

  const validEntries = entries.filter((e) => e.classId && e.feeHeadId);

  await withTenant(school.id, async (tx) => {
    for (const item of validEntries) {
      const parsedAmount = parseFloat(item.amount || "0");
      const dueDate = item.dueDate ? new Date(item.dueDate) : new Date();

      if (parsedAmount > 0) {
        await tx
          .insert(feeStructures)
          .values({
            schoolId: school.id,
            academicYearId,
            classId: item.classId,
            feeHeadId: item.feeHeadId,
            term: item.term || "ANNUAL",
            amount: parsedAmount.toFixed(2),
            dueDate,
            isActive: true,
          })
          .onConflictDoUpdate({
            target: [
              feeStructures.schoolId,
              feeStructures.academicYearId,
              feeStructures.classId,
              feeStructures.feeHeadId,
              feeStructures.term,
            ],
            targetWhere: sql`"deleted_at" IS NULL`,
            set: {
              amount: parsedAmount.toFixed(2),
              dueDate,
              isActive: true,
              deletedAt: null,
              updatedAt: new Date(),
            },
          });
      } else {
        await tx
          .update(feeStructures)
          .set({ amount: "0.00", isActive: false, updatedAt: new Date() })
          .where(
            and(
              eq(feeStructures.schoolId, school.id),
              eq(feeStructures.academicYearId, academicYearId),
              eq(feeStructures.classId, item.classId),
              eq(feeStructures.feeHeadId, item.feeHeadId),
              eq(feeStructures.term, item.term || "ANNUAL"),
            ),
          );
      }
    }
  });

  const affectedClassIds = Array.from(new Set(validEntries.map((e) => e.classId)));
  for (const classId of affectedClassIds) {
    await autoAssignFeeStructuresForClass(school.id, academicYearId, classId);
  }

  await invalidateFinanceTags(school.id, [
    `fee_structures:${school.id}`,
    `school:${school.id}`,
  ]);

  return {
    success: true as const,
    message: `Pricing matrix updated successfully (${validEntries.length} items processed).`,
  };
}

export async function cloneCohortFeeStructuresForActor(payload: {
  sourceYearId: string;
  targetYearId: string;
  percentageUplift: number;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const { sourceYearId, targetYearId, percentageUplift = 0 } = payload;
  if (!sourceYearId || !targetYearId) {
    return {
      success: false as const,
      message: "Source and Target academic years are required.",
    };
  }

  const result = await withTenant(school.id, async (tx) => {
    const sourceStructures = await tx.query.feeStructures.findMany({
      where: and(
        eq(feeStructures.schoolId, school.id),
        eq(feeStructures.academicYearId, sourceYearId),
        eq(feeStructures.isActive, true),
      ),
    });

    if (!sourceStructures.length) {
      return {
        success: false as const,
        message: "No active fee structures found in the source cohort.",
      };
    }

    const [sourceClasses, targetClasses] = await Promise.all([
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, school.id), eq(classes.academicYearId, sourceYearId)),
      }),
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, school.id), eq(classes.academicYearId, targetYearId)),
      }),
    ]);

    const sourceClassMap = new Map(sourceClasses.map((c) => [c.id, c.gradeLevel]));
    const targetClassMap = new Map(targetClasses.map((c) => [c.gradeLevel, c.id]));

    let clonedCount = 0;
    const multiplier = 1 + percentageUplift / 100;

    for (const src of sourceStructures) {
      const gradeLevel = sourceClassMap.get(src.classId);
      if (!gradeLevel) continue;

      const targetClassId = targetClassMap.get(gradeLevel);
      if (!targetClassId) continue;

      const originalAmount = parseFloat(src.amount);
      const newAmount = Math.round(originalAmount * multiplier);
      const targetDueDate = new Date(src.dueDate);
      targetDueDate.setFullYear(targetDueDate.getFullYear() + 1);

      await tx
        .insert(feeStructures)
        .values({
          schoolId: school.id,
          academicYearId: targetYearId,
          classId: targetClassId,
          feeHeadId: src.feeHeadId,
          term: src.term,
          amount: newAmount.toFixed(2),
          dueDate: targetDueDate,
          lateFeeType: src.lateFeeType,
          lateFeeAmount: src.lateFeeAmount,
          lateFeeStartAfterDays: src.lateFeeStartAfterDays,
          isActive: true,
        })
        .onConflictDoUpdate({
          target: [
            feeStructures.schoolId,
            feeStructures.academicYearId,
            feeStructures.classId,
            feeStructures.feeHeadId,
            feeStructures.term,
          ],
          targetWhere: sql`"deleted_at" IS NULL`,
          set: {
            amount: newAmount.toFixed(2),
            dueDate: targetDueDate,
            isActive: true,
            deletedAt: null,
            updatedAt: new Date(),
          },
        });

      clonedCount++;
    }

    return { success: true as const, clonedCount, targetClasses };
  });

  if (!result.success) {
    return result;
  }

  for (const targetClass of result.targetClasses || []) {
    await autoAssignFeeStructuresForClass(school.id, targetYearId, targetClass.id);
  }

  await invalidateFinanceTags(school.id, [
    `fee_structures:${school.id}`,
    `school:${school.id}`,
  ]);

  return {
    success: true as const,
    message: `Successfully cloned ${result.clonedCount} fee structures to target cohort with ${percentageUplift}% uplift.`,
  };
}

export async function getFeeStructuresPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  const activeYear = await withTenant(school.id, (tx) =>
    tx.query.academicYears.findFirst({
      where: and(eq(academicYears.isActive, true), eq(academicYears.schoolId, school.id)),
    }),
  );

  if (!activeYear) {
    return { userRole: ctx.role, activeYear: null };
  }

  const [tenantData, existingStructures] = await Promise.all([
    withTenant(school.id, async (tx) => {
      const [allYears, allClasses, allHeads] = await Promise.all([
        tx.query.academicYears.findMany({
          where: eq(academicYears.schoolId, school.id),
          orderBy: [asc(academicYears.startDate)],
        }),
        tx.query.classes.findMany({
          where: and(
            eq(classes.schoolId, school.id),
            eq(classes.academicYearId, activeYear.id),
            eq(classes.isActive, true),
          ),
          orderBy: [asc(classes.sortOrder)],
        }),
        tx.query.feeHeads.findMany({
          where: and(eq(feeHeads.schoolId, school.id), eq(feeHeads.isActive, true)),
          orderBy: [asc(feeHeads.priority)],
        }),
      ]);
      return { allYears, allClasses, allHeads };
    }),
    getOrComputeFinanceData<any[]>(
      school.id,
      "fee_structures",
      () =>
        withTenant(school.id, async (tx) =>
          tx.query.feeStructures.findMany({
            where: and(
              eq(feeStructures.schoolId, school.id),
              eq(feeStructures.academicYearId, activeYear.id),
              eq(feeStructures.isActive, true),
            ),
          }),
        ),
      {
        params: activeYear.id,
        tags: [`fee_structures:${school.id}`, `school:${school.id}`],
        ttlSeconds: 600,
      },
    ),
  ]);

  return {
    userRole: ctx.role,
    activeYear: {
      id: activeYear.id,
      label:
        activeYear.label ||
        `${activeYear.startDate.getFullYear()}-${activeYear.endDate.getFullYear()}`,
      isActive: activeYear.isActive,
    },
    allAcademicYears: tenantData.allYears.map((y) => ({
      id: y.id,
      label: y.label || `${y.startDate.getFullYear()}-${y.endDate.getFullYear()}`,
      isActive: y.isActive,
    })),
    classes: tenantData.allClasses,
    feeHeads: tenantData.allHeads,
    existingStructures,
  };
}

export async function getAssignFeesPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [activeYear, allClasses, allHeads, structures] = await Promise.all([
      tx.query.academicYears.findFirst({
        where: and(eq(academicYears.schoolId, school.id), eq(academicYears.isActive, true)),
      }),
      tx.query.classes.findMany({
        where: eq(classes.schoolId, school.id),
        orderBy: [asc(classes.sortOrder)],
      }),
      tx.query.feeHeads.findMany({
        where: eq(feeHeads.schoolId, school.id),
        orderBy: [desc(feeHeads.priority)],
      }),
      tx.query.feeStructures.findMany({
        where: eq(feeStructures.schoolId, school.id),
        with: { class: true, feeHead: true },
        orderBy: [desc(feeStructures.createdAt)],
      }),
    ]);

    return { userRole: ctx.role, activeYear, allClasses, allHeads, structures };
  });
}

export async function assignFeeStructureForActor(input: {
  academicYearId: string;
  classId: string;
  feeHeadId: string;
  term?: string | undefined;
  amount: string | number;
  dueDate: string;
  lateFeeAmount?: string | number | undefined;
  autoGenerateInvoices?: boolean | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const term = (input.term as any) || "ANNUAL";
  const amountPaise = toPaise(input.amount);
  const lateFeePaise = Math.max(0, toPaise(input.lateFeeAmount ?? "0"));
  if (
    !input.academicYearId ||
    !input.classId ||
    !input.feeHeadId ||
    amountPaise <= 0 ||
    !input.dueDate
  ) {
    return { success: false as const, message: "Missing or invalid required structure fields" };
  }

  const dueDate = new Date(input.dueDate);

  await withTenant(school.id, async (tx) => {
    let structureId: string;

    const existing = await tx.query.feeStructures.findFirst({
      where: and(
        eq(feeStructures.schoolId, school.id),
        eq(feeStructures.academicYearId, input.academicYearId),
        eq(feeStructures.classId, input.classId),
        eq(feeStructures.feeHeadId, input.feeHeadId),
        eq(feeStructures.term, term),
      ),
    });

    if (existing) {
      await tx
        .update(feeStructures)
        .set({
          amount: fromPaise(amountPaise),
          dueDate,
          lateFeeAmount: fromPaise(lateFeePaise),
          updatedAt: new Date(),
        })
        .where(and(eq(feeStructures.id, existing.id), eq(feeStructures.schoolId, school.id)));
      structureId = existing.id;
    } else {
      const [newStruct] = await tx
        .insert(feeStructures)
        .values({
          schoolId: school.id,
          academicYearId: input.academicYearId,
          classId: input.classId,
          feeHeadId: input.feeHeadId,
          term,
          amount: fromPaise(amountPaise),
          dueDate,
          lateFeeAmount: fromPaise(lateFeePaise),
          isActive: true,
        })
        .returning();
      if (!newStruct) throw new Error("Failed to create fee structure.");
      structureId = newStruct.id;
    }

    let generatedCount = 0;

    if (input.autoGenerateInvoices) {
      const feeHeadRow = await tx.query.feeHeads.findFirst({
        where: and(
          eq(feeHeads.id, input.feeHeadId),
          eq(feeHeads.schoolId, school.id),
        ),
        columns: { category: true },
      });
      const isRefundableHead = feeHeadRow?.category === "REFUNDABLE";

      const classStudents = await tx.query.students.findMany({
        where: and(
          eq(students.schoolId, school.id),
          eq(students.currentClassId, input.classId),
          eq(students.isActive, true),
        ),
      });

      const studentIds = classStudents.map((s) => s.id);
      const studentConcessions =
        studentIds.length > 0
          ? await tx.query.feeConcessions.findMany({
              where: and(
                eq(feeConcessions.schoolId, school.id),
                eq(feeConcessions.academicYearId, input.academicYearId),
                eq(feeConcessions.isActive, true),
                isNotNull(feeConcessions.studentId),
                isNotNull(feeConcessions.approvedAt),
                inArray(feeConcessions.studentId, studentIds),
              ),
            })
          : [];

      for (const st of classStudents) {
        const existingInv = await tx.query.feeInvoices.findFirst({
          where: and(
            eq(feeInvoices.studentId, st.id),
            eq(feeInvoices.feeStructureId, structureId),
          ),
        });

        if (!existingInv) {
          const studentConcessionList = studentConcessions.filter(
            (c) => c.studentId === st.id,
          );
          const applicableConcession = studentConcessionList.find(
            (c) => c.appliesTo === "ALL" || c.appliesTo === input.feeHeadId,
          );

          let discountPaise = 0;
          if (applicableConcession) {
            if (applicableConcession.discountPercentage) {
              const pctBps = Math.round(
                parseFloat(applicableConcession.discountPercentage) * 100,
              );
              discountPaise = Math.round((amountPaise * pctBps) / 10000);
            } else if (applicableConcession.discountAmount) {
              discountPaise = toPaise(applicableConcession.discountAmount);
            }
          }
          if (discountPaise > amountPaise) discountPaise = amountPaise;
          if (discountPaise < 0) discountPaise = 0;
          const netPaise = Math.max(0, amountPaise - discountPaise);

          const invNum = `INV-${new Date().getFullYear()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
          const [insertedInv] = await tx
            .insert(feeInvoices)
            .values({
              invoiceNumber: invNum,
              schoolId: school.id,
              studentId: st.id,
              academicYearId: input.academicYearId,
              feeStructureId: structureId,
              grossAmount: fromPaise(amountPaise),
              discountAmount: fromPaise(discountPaise),
              lateFeeAmount: "0.00",
              taxAmount: "0.00",
              netAmount: fromPaise(netPaise),
              paidAmount: "0.00",
              balanceAmount: fromPaise(netPaise),
              dueDate,
              term,
              status: "PENDING",
            })
            .returning({ id: feeInvoices.id });
          if (insertedInv?.id && netPaise > 0) {
            await postFeeInvoiceAccrualVoucher(
              school.id,
              {
                invoiceId: insertedInv.id,
                studentId: st.id,
                invoiceNumber: invNum,
                netAmount: fromPaise(netPaise),
                taxAmount: "0.00",
                isRefundable: isRefundableHead,
                academicYearId: input.academicYearId,
              },
              ctx.userId,
              tx,
            );
          }
          generatedCount++;
        }
      }
    }

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: existing ? "UPDATE_FEE_STRUCTURE" : "ASSIGN_FEE_STRUCTURE",
      entityType: "FEE_STRUCTURE",
      entityId: structureId,
      newData: {
        academicYearId: input.academicYearId,
        classId: input.classId,
        feeHeadId: input.feeHeadId,
        term,
        amount: fromPaise(amountPaise),
        generatedCount,
      },
      reason: `Fee structure assigned (${term}, ₹${fromPaise(amountPaise)}), ${generatedCount} invoices generated`,
      performedById: ctx.userId,
    });
  });

  await invalidateFinanceTags(school.id, [`fee_structures:${school.id}`, `fin:dues:${school.id}`]);
  return {
    success: true as const,
    message: "Fee structure assigned and invoices generated!",
  };
}

export async function getFeeGroupsPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [groups, heads, years] = await Promise.all([
      tx.query.feeGroups.findMany({
        where: and(
          eq(feeGroups.schoolId, school.id),
          eq(feeGroups.isActive, true),
          isNull(feeGroups.deletedAt),
        ),
        with: {
          groupHeads: { with: { feeHead: true } },
          academicYear: true,
        },
        orderBy: [desc(feeGroups.createdAt)],
      }),
      tx.query.feeHeads.findMany({
        where: eq(feeHeads.schoolId, school.id),
        orderBy: [desc(feeHeads.priority)],
      }),
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, school.id),
        orderBy: [desc(academicYears.startDate)],
      }),
    ]);

    return { userRole: ctx.role, groups, heads, years };
  });
}

export async function createFeeGroupForActor(input: {
  name: string;
  description?: string | null | undefined;
  academicYearId: string;
  feeHeadIds?: string[] | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const name = input.name.trim();
  const description = input.description?.trim() || null;
  const academicYearId = input.academicYearId.trim();
  const selectedHeads = input.feeHeadIds || [];

  if (!name || !academicYearId) {
    return { success: false as const, message: "Name and Academic Year are required" };
  }

  await withTenant(school.id, async (tx) => {
    const [group] = await tx
      .insert(feeGroups)
      .values({
        schoolId: school.id,
        academicYearId,
        name,
        description,
        isActive: true,
      })
      .returning();

    if (group && selectedHeads.length > 0) {
      await tx.insert(feeGroupHeads).values(
        selectedHeads.map((headId) => ({
          feeGroupId: group.id,
          feeHeadId: headId,
        })),
      );
    }

    if (group) {
      await logFeeAuditEvent(tx, {
        schoolId: school.id,
        action: "CREATE_FEE_GROUP",
        entityType: "FEE_GROUP",
        entityId: group.id,
        newData: { name, academicYearId, feeHeadIds: selectedHeads },
        reason: `Fee group '${name}' created`,
        performedById: ctx.userId,
      });
    }
  });

  return { success: true as const, message: "Fee Group created successfully" };
}

export async function deleteFeeGroupForActor(groupId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const existing = await tx.query.feeGroups.findFirst({
      where: and(
        eq(feeGroups.id, groupId),
        eq(feeGroups.schoolId, school.id),
        isNull(feeGroups.deletedAt),
      ),
    });

    if (!existing) {
      return { success: false as const, message: "Fee Group not found" };
    }

    const now = new Date();
    await tx
      .update(feeGroups)
      .set({ isActive: false, deletedAt: now, updatedAt: now })
      .where(and(eq(feeGroups.id, groupId), eq(feeGroups.schoolId, school.id)));

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "SOFT_DELETE_FEE_GROUP",
      entityType: "FEE_GROUP",
      entityId: groupId,
      previousData: { name: existing.name, isActive: existing.isActive },
      newData: { isActive: false, deletedAt: now.toISOString() },
      reason: `Fee group '${existing.name}' deleted`,
      performedById: ctx.userId,
    });

    return { success: true as const, message: "Fee Group deleted successfully" };
  });
}

export async function getFeesDiscountPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  const [discounts, heads, studentConcessions, allClasses] = await withTenant(
    school.id,
    async (tx) =>
      Promise.all([
        tx.query.feeDiscounts.findMany({
          where: eq(feeDiscounts.schoolId, school.id),
          with: { feeHead: true },
          orderBy: [desc(feeDiscounts.createdAt)],
        }),
        tx.query.feeHeads.findMany({
          where: eq(feeHeads.schoolId, school.id),
          orderBy: [desc(feeHeads.priority)],
        }),
        tx.query.feeConcessions.findMany({
          where: eq(feeConcessions.schoolId, school.id),
          with: { student: true },
          orderBy: [desc(feeConcessions.createdAt)],
          limit: 100,
        }),
        tx.query.classes.findMany({
          where: eq(classes.schoolId, school.id),
        }),
      ]),
  );

  const classMap = new Map(allClasses.map((c) => [c.id, c.displayName]));

  return {
    userRole: ctx.role,
    mappedDiscounts: discounts.map((d) => ({
      id: d.id,
      name: d.name,
      code: d.code || undefined,
      discountType: d.discountType,
      discountValue: d.discountValue,
      appliesToHeadName: d.feeHead?.name || undefined,
      requiresApproval: d.requiresApproval,
      isActive: d.isActive,
    })),
    mappedConcessions: studentConcessions.map((c) => {
      const fn = decryptData(c.student?.firstNameEncrypted || null) || "";
      const ln = decryptData(c.student?.lastNameEncrypted || null) || "";
      const sName = `${fn} ${ln}`.trim() || "Student";
      const className = c.student?.currentClassId
        ? classMap.get(c.student.currentClassId) || "Enrolled"
        : "Enrolled";

      return {
        id: c.id,
        studentName: sName,
        admissionNumber: c.student?.admissionNumber || "N/A",
        className,
        concessionType: c.concessionType,
        concessionName: c.concessionName,
        discountPercentage: c.discountPercentage || undefined,
        discountAmount: c.discountAmount || undefined,
        isActive: c.isActive,
      };
    }),
    headsList: heads.map((h) => ({ id: h.id, name: h.name })),
  };
}

export async function createFeeDiscountForActor(input: {
  name: string;
  code?: string | null | undefined;
  discountType?: string | undefined;
  discountValue: string | number;
  appliesToFeeHeadId?: string | null | undefined;
  requiresApproval?: boolean | undefined;
  description?: string | null | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const name = input.name.trim();
  const code = input.code?.trim()?.toUpperCase() || null;
  const discountType = input.discountType || "PERCENTAGE";
  const discountValue = String(input.discountValue).trim();
  const appliesToFeeHeadId = input.appliesToFeeHeadId || null;
  const requiresApproval = Boolean(input.requiresApproval);
  const description = input.description?.trim() || null;

  if (!name || !discountValue) {
    return { success: false as const, message: "Discount name and value are required" };
  }

  await withTenant(school.id, async (tx) => {
    await tx.insert(feeDiscounts).values({
      schoolId: school.id,
      name,
      code,
      discountType,
      discountValue,
      appliesToFeeHeadId: appliesToFeeHeadId === "ALL" ? null : appliesToFeeHeadId,
      requiresApproval,
      description,
      isActive: true,
    });
  });

  return { success: true as const, message: "Discount policy created successfully" };
}

export async function toggleFeeDiscountForActor(id: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const existing = await tx.query.feeDiscounts.findFirst({
      where: and(eq(feeDiscounts.id, id), eq(feeDiscounts.schoolId, school.id)),
    });

    if (!existing) return { success: false as const, message: "Discount not found" };

    await tx
      .update(feeDiscounts)
      .set({ isActive: !existing.isActive, updatedAt: new Date() })
      .where(and(eq(feeDiscounts.id, id), eq(feeDiscounts.schoolId, school.id)));

    return { success: true as const, message: "Discount status updated" };
  });
}

export async function allocateStudentConcessionForActor(payload: {
  studentId: string;
  academicYearId: string;
  concessionType:
    | "STAFF_WARD"
    | "SIBLING"
    | "RTE_FREE"
    | "MERIT_SCHOLARSHIP"
    | "CUSTOM"
    | "MANAGEMENT_QUOTA";
  concessionName: string;
  appliesTo?: string | undefined;
  discountPercentage?: number | null | undefined;
  discountAmount?: number | null | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const isAutoApproved = ctx.role === "SUPER_ADMIN" || ctx.role === "SCHOOL_ADMIN";
  const approvedById = isAutoApproved ? ctx.userId : null;
  const approvedAt = isAutoApproved ? new Date() : null;

  const created = await withTenant(school.id, async (tx) => {
    const [row] = await tx
      .insert(feeConcessions)
      .values({
        schoolId: school.id,
        studentId: payload.studentId,
        academicYearId: payload.academicYearId,
        concessionType: payload.concessionType,
        concessionName: payload.concessionName,
        appliesTo: payload.appliesTo || "ALL",
        discountPercentage:
          payload.discountPercentage != null ? payload.discountPercentage.toString() : null,
        discountAmount:
          payload.discountAmount != null ? payload.discountAmount.toString() : null,
        approvedById,
        approvedAt,
        isActive: true,
      })
      .returning();

    if (!row) throw new Error("Failed to create concession allocation.");

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: isAutoApproved ? "CONCESSION_ALLOCATED" : "CONCESSION_REQUESTED",
      entityType: "FEE_CONCESSION",
      entityId: row.id,
      newData: {
        studentId: payload.studentId,
        concessionType: payload.concessionType,
        concessionName: payload.concessionName,
        discountPercentage: payload.discountPercentage,
        discountAmount: payload.discountAmount,
        status: isAutoApproved ? "APPROVED" : "PENDING_APPROVAL",
      },
      reason: `Student concession assignment created by ${ctx.role}`,
      performedById: ctx.userId,
    });

    return row;
  });

  await invalidateFinanceTags(school.id, [
    `school:${school.id}`,
    `fin:concessions:${school.id}`,
  ]);

  return {
    success: true as const,
    message: isAutoApproved
      ? "Concession allocated and approved successfully."
      : "Concession allocation submitted for administrative approval.",
    concession: created,
  };
}

export async function approveStudentConcessionForActor(concessionId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const outcome = await withTenant(school.id, async (tx) => {
    const existing = await tx.query.feeConcessions.findFirst({
      where: and(eq(feeConcessions.id, concessionId), eq(feeConcessions.schoolId, school.id)),
    });

    if (!existing) {
      return { success: false as const, message: "Concession assignment not found" };
    }

    const requestLog = await tx.query.feeAuditLogs.findFirst({
      where: (logs, { and: andFn, eq: eqFn }) =>
        andFn(
          eqFn(logs.schoolId, school.id),
          eqFn(logs.entityType, "FEE_CONCESSION"),
          eqFn(logs.entityId, concessionId),
          eqFn(logs.action, "CONCESSION_REQUESTED"),
        ),
      orderBy: (logs, { desc: descFn }) => [descFn(logs.createdAt)],
    });
    if (requestLog?.performedById && requestLog.performedById === ctx.userId) {
      return {
        success: false as const,
        message:
          "Separation of duties: Requestor cannot approve their own concession request.",
      };
    }

    const [updated] = await tx
      .update(feeConcessions)
      .set({
        approvedById: ctx.userId,
        approvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(feeConcessions.id, concessionId), eq(feeConcessions.schoolId, school.id)))
      .returning();

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "CONCESSION_APPROVED",
      entityType: "FEE_CONCESSION",
      entityId: concessionId,
      previousData: {
        approvedById: existing.approvedById,
        approvedAt: existing.approvedAt,
      },
      newData: { approvedById: ctx.userId, approvedAt: updated?.approvedAt },
      reason: `Concession assignment approved by ${ctx.role}`,
      performedById: ctx.userId,
    });

    return { success: true as const, message: "Concession assignment approved." };
  });

  if (outcome.success) {
    await invalidateFinanceTags(school.id, [
      `school:${school.id}`,
      `fin:concessions:${school.id}`,
    ]);
  }
  return outcome;
}

export async function getStaffWardConcessionSuggestionsForActor() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const suggestions = await withTenant(school.id, async (tx) => {
    const [activeStaff, allStudents] = await Promise.all([
      tx.query.staff.findMany({
        where: and(eq(staff.schoolId, school.id), eq(staff.isActive, true)),
        with: { user: true },
      }),
      tx.query.students.findMany({
        where: and(eq(students.schoolId, school.id), eq(students.isActive, true)),
      }),
    ]);

    const items: Array<{
      studentId: string;
      studentName: string;
      admissionNumber: string;
      staffId: string;
      staffName: string;
      staffCode: string;
      suggestedConcessionType: "STAFF_WARD";
    }> = [];

    for (const st of allStudents) {
      const sFirst = decryptData(st.firstNameEncrypted) || "";
      const sLast = decryptData(st.lastNameEncrypted) || "";
      const sName = `${sFirst} ${sLast}`.trim();

      for (const sf of activeStaff) {
        const sfFirst = decryptData(sf.firstNameEncrypted) || "";
        const sfLast = decryptData(sf.lastNameEncrypted) || "";
        const sfName = `${sfFirst} ${sfLast}`.trim();

        if (sfLast && sLast && sfLast.toLowerCase() === sLast.toLowerCase()) {
          items.push({
            studentId: st.id,
            studentName: sName,
            admissionNumber: st.admissionNumber,
            staffId: sf.id,
            staffName: sfName,
            staffCode: sf.employeeCode,
            suggestedConcessionType: "STAFF_WARD",
          });
          break;
        }
      }
    }

    return items;
  });

  return { success: true as const, suggestions };
}

export async function createLegacyFeeConcessionForActor(input: {
  academicYearId: string;
  studentId: string;
  concessionType: string;
  concessionName: string;
  appliesTo?: string | undefined;
  discountPercentage?: string | number | null | undefined;
  discountAmount?: string | number | null | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  await withTenant(school.id, async (tx) => {
    await tx.insert(feeConcessions).values({
      schoolId: school.id,
      academicYearId: input.academicYearId,
      studentId: input.studentId,
      concessionType: input.concessionType as any,
      concessionName: input.concessionName,
      appliesTo: input.appliesTo || "ALL",
      discountPercentage:
        input.discountPercentage != null && String(input.discountPercentage) !== ""
          ? String(input.discountPercentage)
          : null,
      discountAmount:
        input.discountAmount != null && String(input.discountAmount) !== ""
          ? String(input.discountAmount)
          : null,
      approvedById: ctx.userId,
    });
  });

  await invalidateFinanceTags(school.id, [
    `school:${school.id}`,
    `fin:concessions:${school.id}`,
  ]);
  return { success: true as const };
}

export async function getLateFeePolicyPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const [policy, heads] = await Promise.all([
    getLateFeePolicy(school.id),
    withTenant(school.id, (tx) =>
      tx.query.feeHeads.findMany({
        where: and(eq(feeHeads.schoolId, school.id), eq(feeHeads.isActive, true)),
        columns: { id: true, name: true, headType: true },
      }),
    ),
  ]);
  return { userRole: ctx.role, policy, feeHeads: heads };
}

export async function updateLateFeePolicyForActor(input: LateFeePolicyInput) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  await updateLateFeePolicy(school.id, input, {
    userId: ctx.userId,
    email: ctx.email || "admin@schoolmitra.internal",
    role: ctx.role,
  });
  return { success: true as const };
}
