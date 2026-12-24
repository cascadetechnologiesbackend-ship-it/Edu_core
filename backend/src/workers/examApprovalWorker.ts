import crypto from "node:crypto";
import { db, withTenant } from "@schoolmitra/database";
import { exams, schools } from "@schoolmitra/database/schema";
import { and, eq, inArray, lte, isNotNull } from "drizzle-orm";
import { publishApprovedExamInternal } from "../lib/examTimetableGenerator";
import { recordWorkerHeartbeat } from "./financeAutomation";

export async function processDueExamApprovals(now: Date = new Date()) {
  const workerRunId = crypto.randomUUID();
  await recordWorkerHeartbeat("exam-approval-worker", "RUNNING");

  try {
    const activeSchools = await db.query.schools.findMany({
      where: eq(schools.isActive, true),
      columns: { id: true },
    });

    let dueCount = 0;
    let publishedCount = 0;
    let skippedCount = 0;

    for (const school of activeSchools) {
      const dueExams = await withTenant(school.id, (tx) =>
        tx.query.exams.findMany({
          where: and(
            eq(exams.schoolId, school.id),
            inArray(exams.approvalStatus, ["APPROVED", "SUBMITTED_FOR_APPROVAL"]),
            isNotNull(exams.scheduledApprovalAt),
            lte(exams.scheduledApprovalAt, now),
          ),
          columns: {
            id: true,
            schoolId: true,
            approvedById: true,
            submittedById: true,
            approvalSnapshot: true,
          },
        }),
      );

      dueCount += dueExams.length;

      for (const exam of dueExams) {
        const snap =
          exam.approvalSnapshot && typeof exam.approvalSnapshot === "object"
            ? (exam.approvalSnapshot as Record<string, unknown>)
            : {};
        if (snap.publishedMarker) {
          skippedCount++;
          continue;
        }

        const actorId =
          exam.approvedById ||
          exam.submittedById ||
          "00000000-0000-0000-0000-000000000000";

        const res = await publishApprovedExamInternal(
          exam.schoolId,
          exam.id,
          {
            userId: actorId,
            email: "worker@schoolmitra.internal",
            role: "PRINCIPAL",
          },
          { workerRunId },
        );

        if (res.alreadyPublished) {
          skippedCount++;
        } else {
          publishedCount++;
        }
      }
    }

    await recordWorkerHeartbeat("exam-approval-worker", "IDLE");
    return {
      workerRunId,
      dueCount,
      publishedCount,
      skippedCount,
    };
  } catch (err) {
    await recordWorkerHeartbeat("exam-approval-worker", "FAILED");
    throw err;
  }
}
