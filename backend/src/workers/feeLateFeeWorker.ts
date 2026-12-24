import { db, withTenant } from "@schoolmitra/database";
import {
  schools,
  feeInvoices,
  feeInstallmentPlans,
  feeInstallmentItems,
  notices,
  domainEvents,
} from "@schoolmitra/database/schema";
import { and, eq, inArray, isNull, lt, gt, sql } from "drizzle-orm";
import { toPaise, fromPaise, mulDivHalfUp } from "../lib/feeAssignmentEngine";
import { getLateFeePolicy } from "../lib/feeHardeningService";
import { logFeeAuditEvent } from "../lib/auditLogger";
import { postLateFeeAccrualVoucher } from "../lib/erpAccountingPostingService";
import { recordWorkerHeartbeat } from "./financeAutomation";

const SYSTEM_CRON_ACTOR_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Daily idempotent late-fee & installment default worker (WP9):
 * 1. Applies single-accrual late fee (`lastLateFeeAppliedAt IS NULL`) using BigInt paise
 *    once `dueDate + graceDays < today`, emits `LATE_FEE_APPLIED` domain event, and notifies parent.
 * 2. Transitions past-due installment items to `OVERDUE` and parent `ACTIVE` plans to `DEFAULTED`
 *    after grace expiry.
 */
export async function runDailyLateFeeWorker(now: Date = new Date()) {
  await recordWorkerHeartbeat("fee-late-fee-worker", "RUNNING");

  try {
    const activeSchools = await db.query.schools.findMany({
      where: eq(schools.isActive, true),
      columns: { id: true },
    });

    let totalLateFeesApplied = 0;
    let totalPlansDefaulted = 0;

    for (const school of activeSchools) {
      const res = await processSchoolLateFeesAndInstallments(school.id, now);
      totalLateFeesApplied += res.lateFeesApplied;
      totalPlansDefaulted += res.plansDefaulted;
    }

    await recordWorkerHeartbeat("fee-late-fee-worker", "IDLE");
    return {
      schoolsProcessed: activeSchools.length,
      totalLateFeesApplied,
      totalPlansDefaulted,
    };
  } catch (err) {
    await recordWorkerHeartbeat("fee-late-fee-worker", "FAILED");
    throw err;
  }
}

export async function processSchoolLateFeesAndInstallments(
  schoolId: string,
  now: Date = new Date(),
) {
  let lateFeesApplied = 0;
  let plansDefaulted = 0;

  await withTenant(schoolId, async (tx) => {
    const policy = await getLateFeePolicy(schoolId, tx);
    const overdueInvoices = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, schoolId),
        isNull(feeInvoices.deletedAt),
        isNull(feeInvoices.lastLateFeeAppliedAt),
        lt(feeInvoices.dueDate, now),
        inArray(feeInvoices.status, ["PENDING", "PARTIAL"]),
        gt(sql`CAST(${feeInvoices.balanceAmount} AS numeric)`, 0),
      ),
      with: { feeStructure: true },
      limit: 2000,
    });

    const capPaise = toPaise(policy.cap);
    const flatOrRateValue = policy.value;

    for (const inv of overdueInvoices) {
      const graceEnd = new Date(inv.dueDate);
      graceEnd.setDate(graceEnd.getDate() + policy.graceDays);
      if (now <= graceEnd) continue;

      if (
        policy.appliesToHeadIds.length > 0 &&
        (!inv.feeStructure || !policy.appliesToHeadIds.includes(inv.feeStructure.feeHeadId))
      ) {
        continue;
      }

      const balancePaise = toPaise(inv.balanceAmount);
      if (balancePaise <= 0n || flatOrRateValue <= 0) continue;

      let addPaise = 0n;
      if (policy.mode === "FLAT") {
        addPaise = toPaise(flatOrRateValue);
      } else {
        const bps = BigInt(Math.round(flatOrRateValue * 100));
        addPaise = mulDivHalfUp(balancePaise, bps, 10000n);
      }

      if (capPaise > 0n && addPaise > capPaise) {
        addPaise = capPaise;
      }
      if (addPaise <= 0n) continue;

      const nextLateFeePaise = toPaise(inv.lateFeeAmount) + addPaise;
      const nextNetPaise = toPaise(inv.netAmount) + addPaise;
      const nextBalancePaise = balancePaise + addPaise;

      await tx
        .update(feeInvoices)
        .set({
          lateFeeAmount: fromPaise(nextLateFeePaise),
          netAmount: fromPaise(nextNetPaise),
          balanceAmount: fromPaise(nextBalancePaise),
          status: "OVERDUE",
          lastLateFeeAppliedAt: now,
          updatedAt: now,
        })
        .where(and(eq(feeInvoices.id, inv.id), eq(feeInvoices.schoolId, schoolId)));

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: inv.id,
        eventType: "LATE_FEE_APPLIED",
        payload: {
          invoiceId: inv.id,
          studentId: inv.studentId,
          lateFeeAddedPaise: addPaise.toString(),
          newBalancePaise: nextBalancePaise.toString(),
        },
        status: "PENDING",
      });

      await tx.insert(notices).values({
        schoolId,
        title: `Fee Schedule Update — Overdue Late Fee Policy`,
        content: `A late fee has been assessed on overdue fee invoices past the ${policy.graceDays}-day grace period. Please check your Parent Portal for updated balances.`,
        audienceType: "PARENTS",
        createdById: SYSTEM_CRON_ACTOR_ID,
        isPublished: true,
        publishedAt: now,
      });

      await logFeeAuditEvent(tx, {
        schoolId,
        action: "APPLY_LATE_FEE_SINGLE_ACCRUAL",
        entityType: "FEE_INVOICE",
        entityId: inv.id,
        previousData: {
          lateFeeAmount: inv.lateFeeAmount,
          balanceAmount: inv.balanceAmount,
        },
        newData: {
          lateFeeAmount: fromPaise(nextLateFeePaise),
          balanceAmount: fromPaise(nextBalancePaise),
        },
        reason: `Single-accrual ${policy.mode} late fee after ${policy.graceDays}d grace`,
        performedById: SYSTEM_CRON_ACTOR_ID,
      });

      await postLateFeeAccrualVoucher(
        schoolId,
        {
          invoiceId: inv.id,
          studentId: inv.studentId,
          invoiceNumber: inv.invoiceNumber,
          lateFeeAmount: fromPaise(addPaise),
          academicYearId: inv.academicYearId,
        },
        SYSTEM_CRON_ACTOR_ID,
        tx,
      );

      lateFeesApplied++;
    }

    // Installment items overdue + plan defaulting after grace expiry
    const todayIso = now.toISOString().slice(0, 10);
    const activePlans = await tx.query.feeInstallmentPlans.findMany({
      where: and(
        eq(feeInstallmentPlans.schoolId, schoolId),
        eq(feeInstallmentPlans.status, "ACTIVE"),
      ),
      with: { items: true },
    });

    for (const plan of activePlans) {
      let hasExpiredGrace = false;
      for (const item of plan.items) {
        if (item.status === "PAID") continue;
        if (item.dueDate < todayIso) {
          if (item.status !== "OVERDUE") {
            await tx
              .update(feeInstallmentItems)
              .set({ status: "OVERDUE", updatedAt: now })
              .where(
                and(
                  eq(feeInstallmentItems.id, item.id),
                  eq(feeInstallmentItems.schoolId, schoolId),
                ),
              );
          }

          const itemGraceEnd = new Date(`${item.dueDate}T00:00:00Z`);
          itemGraceEnd.setUTCDate(itemGraceEnd.getUTCDate() + policy.graceDays);
          if (now > itemGraceEnd) {
            hasExpiredGrace = true;
          }
        }
      }

      if (hasExpiredGrace) {
        await tx
          .update(feeInstallmentPlans)
          .set({ status: "DEFAULTED", updatedAt: now })
          .where(
            and(
              eq(feeInstallmentPlans.id, plan.id),
              eq(feeInstallmentPlans.schoolId, schoolId),
            ),
          );
        plansDefaulted++;
      }
    }
  });

  return { lateFeesApplied, plansDefaulted };
}
