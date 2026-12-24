import { withTenant } from "@schoolmitra/database";
import {
  admissionApplications,
  auditLogs,
  domainEvents,
  entranceAssessments,
  entranceScores,
  waitlist,
} from "@schoolmitra/database/schema";
import { and, eq, sql } from "drizzle-orm";
import { postSystemVoucher } from "./voucherPostingService";

export function computeWeightedTotalScore(
  rawScore: number,
  interviewScore: number,
  entranceWeightPct = 70,
  interviewWeightPct = 30,
): number {
  const totalWeight = entranceWeightPct + interviewWeightPct || 100;
  const weighted =
    (rawScore * entranceWeightPct + interviewScore * interviewWeightPct) /
    totalWeight;
  return Math.round(weighted * 100) / 100;
}

export async function createEntranceAssessment(
  schoolId: string,
  input: {
    academicYearId: string;
    gradeLevel: string;
    title: string;
    assessmentDate: string;
    maxScore?: number | undefined;
    passingScore?: number | undefined;
    entranceWeightPct?: number | undefined;
    interviewWeightPct?: number | undefined;
  },
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const [created] = await tx
      .insert(entranceAssessments)
      .values({
        schoolId,
        academicYearId: input.academicYearId,
        gradeLevel: input.gradeLevel as any,
        title: input.title.trim(),
        assessmentDate: input.assessmentDate,
        maxScore: (input.maxScore ?? 100).toFixed(2),
        passingScore: (input.passingScore ?? 35).toFixed(2),
        entranceWeightPct: input.entranceWeightPct ?? 70,
        interviewWeightPct: input.interviewWeightPct ?? 30,
        status: "PUBLISHED",
      })
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "entrance_assessments",
      recordId: created?.id || schoolId,
      purposeId: "wp13_entrance_assessment",
      ipAddress: "0.0.0.0",
      userAgent: "EntranceMeritService",
      metadata: { title: input.title, gradeLevel: input.gradeLevel },
    });

    return created;
  });
}

export async function recordEntranceScore(
  schoolId: string,
  input: {
    assessmentId: string;
    applicationId: string;
    rawScore: number;
    interviewScore: number;
    remarks?: string | null | undefined;
  },
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const assessment = await tx.query.entranceAssessments.findFirst({
      where: and(
        eq(entranceAssessments.id, input.assessmentId),
        eq(entranceAssessments.schoolId, schoolId),
      ),
    });
    if (!assessment) throw new Error("Entrance assessment not found.");

    const totalScore = computeWeightedTotalScore(
      input.rawScore,
      input.interviewScore,
      assessment.entranceWeightPct,
      assessment.interviewWeightPct,
    );

    const [saved] = await tx
      .insert(entranceScores)
      .values({
        schoolId,
        assessmentId: input.assessmentId,
        applicationId: input.applicationId,
        rawScore: input.rawScore.toFixed(2),
        interviewScore: input.interviewScore.toFixed(2),
        totalScore: totalScore.toFixed(2),
        remarks: input.remarks ?? null,
        evaluatedById: actor.userId,
      })
      .onConflictDoUpdate({
        target: [entranceScores.assessmentId, entranceScores.applicationId],
        set: {
          rawScore: input.rawScore.toFixed(2),
          interviewScore: input.interviewScore.toFixed(2),
          totalScore: totalScore.toFixed(2),
          remarks: input.remarks ?? null,
          evaluatedById: actor.userId,
          updatedAt: new Date(),
        },
      })
      .returning();

    // Sync scores onto admission_applications
    await tx
      .update(admissionApplications)
      .set({
        entranceScore: input.rawScore.toFixed(2),
        interviewScore: input.interviewScore.toFixed(2),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(admissionApplications.id, input.applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
      );

    return saved;
  });
}

/**
 * Deterministic merit list approval & offer/waitlist release:
 * - PRINCIPAL | SUPER_ADMIN only
 * - Uses identical advisory lock key as waitlistService (`waitlist_add:${schoolId}:${academicYearId}:${gradeLevel}`)
 * - Excludes RTE applicants (`isRteApplicant = true`) from general merit ranking
 * - Joins `admission_applications.date_of_birth` for deterministic tie-breaking:
 *   (totalScore DESC, rawScore DESC, dateOfBirth ASC, createdAt ASC, id ASC)
 */
export async function approveAndReleaseMeritList(
  schoolId: string,
  assessmentId: string,
  availableGeneralSeats: number,
  actor: { userId: string; email: string; role: string },
) {
  if (actor.role !== "PRINCIPAL" && actor.role !== "SUPER_ADMIN") {
    throw new Error(
      "FORBIDDEN: Only PRINCIPAL or SUPER_ADMIN can approve and release the merit list.",
    );
  }

  return withTenant(schoolId, async (tx) => {
    const assessment = await tx.query.entranceAssessments.findFirst({
      where: and(
        eq(entranceAssessments.id, assessmentId),
        eq(entranceAssessments.schoolId, schoolId),
      ),
    });
    if (!assessment) throw new Error("Entrance assessment not found.");

    const lockKey = `waitlist_add:${schoolId}:${assessment.academicYearId}:${assessment.gradeLevel}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const scoreRows = await tx
      .select({
        scoreId: entranceScores.id,
        applicationId: entranceScores.applicationId,
        rawScore: entranceScores.rawScore,
        totalScore: entranceScores.totalScore,
        isRteApplicant: admissionApplications.isRteApplicant,
        dateOfBirth: admissionApplications.dateOfBirth,
        appCreatedAt: admissionApplications.createdAt,
        category: admissionApplications.category,
      })
      .from(entranceScores)
      .innerJoin(
        admissionApplications,
        eq(entranceScores.applicationId, admissionApplications.id),
      )
      .where(
        and(
          eq(entranceScores.assessmentId, assessmentId),
          eq(entranceScores.schoolId, schoolId),
        ),
      );

    // Exclude RTE applicants from general merit ranking
    const generalCandidates = scoreRows
      .filter((r) => !r.isRteApplicant)
      .sort((a, b) => {
        const tDiff = Number(b.totalScore) - Number(a.totalScore);
        if (tDiff !== 0) return tDiff;
        const rDiff = Number(b.rawScore) - Number(a.rawScore);
        if (rDiff !== 0) return rDiff;
        const dobA = new Date(a.dateOfBirth).getTime();
        const dobB = new Date(b.dateOfBirth).getTime();
        if (dobA !== dobB) return dobA - dobB;
        const cDiff =
          new Date(a.appCreatedAt).getTime() - new Date(b.appCreatedAt).getTime();
        if (cDiff !== 0) return cDiff;
        return a.applicationId.localeCompare(b.applicationId);
      });

    const now = new Date();
    const offerExpiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    let offeredCount = 0;
    let waitlistedCount = 0;

    for (let idx = 0; idx < generalCandidates.length; idx++) {
      const cand = generalCandidates[idx]!;
      const rank = idx + 1;
      const isOffered = idx < availableGeneralSeats;

      await tx
        .update(admissionApplications)
        .set({
          meritRank: rank,
          status: isOffered ? "OFFER_LETTER" : "WAITLISTED",
          updatedAt: now,
        })
        .where(
          and(
            eq(admissionApplications.id, cand.applicationId),
            eq(admissionApplications.schoolId, schoolId),
          ),
        );

      await tx
        .insert(waitlist)
        .values({
          schoolId,
          academicYearId: assessment.academicYearId,
          applicationId: cand.applicationId,
          gradeAppliedFor: assessment.gradeLevel,
          rank,
          category: cand.category,
          isActive: true,
          offeredAt: isOffered ? now : null,
          offerExpiresAt: isOffered ? offerExpiresAt : null,
        })
        .onConflictDoNothing();

      if (isOffered) offeredCount++;
      else waitlistedCount++;
    }

    await tx
      .update(entranceAssessments)
      .set({
        status: "MERIT_APPROVED",
        meritApprovedById: actor.userId,
        meritApprovedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(entranceAssessments.id, assessmentId),
          eq(entranceAssessments.schoolId, schoolId),
        ),
      );

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "entrance_assessments",
      recordId: assessmentId,
      purposeId: "wp13_merit_approval",
      ipAddress: "0.0.0.0",
      userAgent: "EntranceMeritService",
      metadata: { offeredCount, waitlistedCount },
    });

    return {
      totalRanked: generalCandidates.length,
      offeredCount,
      waitlistedCount,
      excludedRteCount: scoreRows.length - generalCandidates.length,
    };
  });
}

/**
 * Idempotent offer-letter registration fee billing & WP10a voucher posting
 * tracked on `admission_applications` (keeping `fee_invoices.student_id` NOT NULL intact).
 */
export async function billAndCollectRegistrationFee(
  schoolId: string,
  applicationId: string,
  amount: number,
  debitAccountId: string,
  creditAccountId: string,
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const app = await tx.query.admissionApplications.findFirst({
      where: and(
        eq(admissionApplications.id, applicationId),
        eq(admissionApplications.schoolId, schoolId),
      ),
    });
    if (!app) throw new Error("Admission application not found.");

    if (app.registrationFeeStatus === "PAID" && app.registrationFeeVoucherId) {
      return {
        alreadyPaid: true,
        voucherId: app.registrationFeeVoucherId,
        amount: app.registrationFeeAmount,
      };
    }

    const posted = await postSystemVoucher({
      schoolId,
      academicYearId: app.academicYearId,
      voucherType: "RECEIPT",
      voucherDate: new Date(),
      narration: `Admission Registration Fee (${app.applicationNumber})`,
      partyType: "OTHER",
      partyId: app.id,
      sourceType: "FEE_PAYMENT",
      sourceId: app.id,
      actorUserId: actor.userId,
      lines: [
        {
          accountId: debitAccountId,
          debitAmount: amount.toFixed(2),
          particulars: `Registration Fee ${app.applicationNumber}`,
        },
        {
          accountId: creditAccountId,
          creditAmount: amount.toFixed(2),
          particulars: `Admission Registration Income`,
        },
      ],
      tx,
    });

    const now = new Date();
    await tx
      .update(admissionApplications)
      .set({
        registrationFeeAmount: amount.toFixed(2),
        registrationFeeStatus: "PAID",
        registrationFeeVoucherId: posted.voucher.id,
        registrationFeePaidAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
      );

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: app.id,
      eventType: "AdmissionRegistrationFeePaidEvent",
      payload: {
        schoolId,
        applicationId: app.id,
        voucherId: posted.voucher.id,
        amount: amount.toFixed(2),
      },
      status: "PENDING",
    });

    return {
      alreadyPaid: false,
      voucherId: posted.voucher.id,
      voucherNumber: posted.voucher.voucherNumber,
      amount: amount.toFixed(2),
    };
  });
}
