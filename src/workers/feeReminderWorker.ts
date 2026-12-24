import { db, withTenant } from "@schoolmitra/database";
import { schools, feeInvoices, notices, smsLogs } from "@schoolmitra/database/schema";
import { and, eq, inArray, isNull, gt, sql } from "drizzle-orm";
import { toPaise, fromPaise } from "../lib/feeAssignmentEngine";
import { getLateFeePolicy } from "../lib/feeHardeningService";
import { recordWorkerHeartbeat } from "./financeAutomation";

export type ReminderTier = "D_MINUS_7" | "D_MINUS_1" | "D_ZERO" | "POST_GRACE";

/**
 * Neutral, respectful parent fee reminder copy (zero shame words per AGENTS.md).
 */
export function buildNeutralFeeReminderMessage(params: {
  tier: ReminderTier;
  invoiceNumber: string;
  dueDate: string;
  balanceAmount: string;
}): string {
  switch (params.tier) {
    case "D_MINUS_7":
      return `Gentle reminder: Fee Invoice #${params.invoiceNumber} (₹${params.balanceAmount}) is scheduled for payment by ${params.dueDate}.`;
    case "D_MINUS_1":
      return `Reminder: Fee Invoice #${params.invoiceNumber} (₹${params.balanceAmount}) is due tomorrow (${params.dueDate}).`;
    case "D_ZERO":
      return `Fee Invoice #${params.invoiceNumber} (₹${params.balanceAmount}) is due today (${params.dueDate}). Please complete payment at your convenience.`;
    case "POST_GRACE":
      return `Update: Fee Invoice #${params.invoiceNumber} has a remaining balance of ₹${params.balanceAmount} past the due date (${params.dueDate}). Please reach out to the school office if you need an installment plan.`;
  }
}

export async function runDailyFeeReminderWorker(now: Date = new Date()) {
  await recordWorkerHeartbeat("fee-reminder-worker", "RUNNING");

  try {
    const activeSchools = await db.query.schools.findMany({
      where: eq(schools.isActive, true),
      columns: { id: true },
    });

    let totalRemindersSent = 0;
    for (const school of activeSchools) {
      totalRemindersSent += await processSchoolFeeReminders(school.id, now);
    }

    await recordWorkerHeartbeat("fee-reminder-worker", "IDLE");
    return {
      schoolsProcessed: activeSchools.length,
      totalRemindersSent,
    };
  } catch (err) {
    await recordWorkerHeartbeat("fee-reminder-worker", "FAILED");
    throw err;
  }
}

export async function processSchoolFeeReminders(
  schoolId: string,
  now: Date = new Date(),
): Promise<number> {
  let sentCount = 0;

  await withTenant(schoolId, async (tx) => {
    const policy = await getLateFeePolicy(schoolId, tx);
    const invoices = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, schoolId),
        isNull(feeInvoices.deletedAt),
        inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
        gt(sql`CAST(${feeInvoices.balanceAmount} AS numeric)`, 0),
      ),
      limit: 2000,
    });

    const todayStartMs = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
    );

    for (const inv of invoices) {
      const due = new Date(inv.dueDate);
      const dueStartMs = Date.UTC(
        due.getUTCFullYear(),
        due.getUTCMonth(),
        due.getUTCDate(),
      );
      const daysUntilDue = Math.round(
        (dueStartMs - todayStartMs) / (24 * 60 * 60 * 1000),
      );

      let tier: ReminderTier | null = null;
      const existingDetails =
        inv.concessionDetails && typeof inv.concessionDetails === "object"
          ? (inv.concessionDetails as Record<string, unknown>)
          : {};
      const sentTiers =
        existingDetails.reminderTiersSent &&
        typeof existingDetails.reminderTiersSent === "object"
          ? (existingDetails.reminderTiersSent as Record<string, string>)
          : {};

      if (daysUntilDue === 7 && !inv.reminderSentD7 && !sentTiers.D_MINUS_7) {
        tier = "D_MINUS_7";
      } else if (daysUntilDue === 1 && !sentTiers.D_MINUS_1) {
        tier = "D_MINUS_1";
      } else if (daysUntilDue === 0 && !sentTiers.D_ZERO) {
        tier = "D_ZERO";
      } else if (
        daysUntilDue < -policy.graceDays &&
        !inv.reminderSentD15 &&
        !sentTiers.POST_GRACE
      ) {
        tier = "POST_GRACE";
      }

      if (!tier) continue;

      const balStr = fromPaise(toPaise(inv.balanceAmount));
      const msg = buildNeutralFeeReminderMessage({
        tier,
        invoiceNumber: inv.invoiceNumber,
        dueDate: due.toISOString().slice(0, 10),
        balanceAmount: balStr,
      });

      await tx.insert(notices).values({
        schoolId,
        title: `Fee Payment Reminder — #${inv.invoiceNumber}`,
        content: msg,
        audienceType: "PARENTS",
        createdById: "00000000-0000-0000-0000-000000000000",
        isPublished: true,
        publishedAt: now,
      });

      await tx.insert(smsLogs).values({
        schoolId,
        templateId: `FEE_REMINDER_${tier}`,
        messageType: "FEE_REMINDER",
        status: "QUEUED",
      });

      await tx
        .update(feeInvoices)
        .set({
          ...(tier === "D_MINUS_7" ? { reminderSentD7: true } : {}),
          ...(tier === "POST_GRACE" ? { reminderSentD15: true } : {}),
          concessionDetails: {
            ...existingDetails,
            reminderTiersSent: {
              ...sentTiers,
              [tier]: now.toISOString(),
            },
          },
          updatedAt: now,
        })
        .where(and(eq(feeInvoices.id, inv.id), eq(feeInvoices.schoolId, schoolId)));

      sentCount++;
    }
  });

  return sentCount;
}
