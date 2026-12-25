import crypto from "node:crypto";
import { withTenant, type TenantTransaction } from "./tenant";
import {
  getSchoolIdentitySettings,
  type IdentityActor,
  type IdentityAuditContext,
} from "./schoolIdentitySettings";
import { decryptData } from "./encryption";
import {
  students,
  studentClassHistory,
  rollNumberBatches,
  apaarConsentRecords,
  classes,
  sections,
  auditLogs,
  domainEvents,
  type RollNumberPolicy,
  type RollNumberBatchAssignment,
  type PenStatus,
  type ApaarConsentChoice,
} from "@schoolmitra/database";
import { scoreSdmsReadiness, type SdmsReadinessScore } from "./penService";
import { eq, and, isNull, desc, inArray, sql } from "drizzle-orm";

const CONSOLE_ALLOWED_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
]);

const IN_IN_COLLATOR = new Intl.Collator("en-IN", {
  sensitivity: "base",
  usage: "sort",
});

export interface SortableStudentInput {
  id: string;
  firstNameEncrypted: string;
  lastNameEncrypted: string;
  admissionDate: Date;
  admissionNumber: string;
  rollNumber: string | null;
  rollNumberStatus: "PROVISIONAL" | "FINAL";
}

export interface DecryptedRollStudent extends SortableStudentInput {
  firstName: string;
  lastName: string;
  displayName: string;
}

export interface EnrichedRollAssignment extends RollNumberBatchAssignment {
  studentName: string;
  admissionNumber: string;
  changed: boolean;
}

export interface StaleSectionSummary {
  sectionId: string;
  classId: string;
  className: string;
  gradeLevel: string;
  sectionName: string;
  studentCount: number;
  provisionalCount: number;
  missingRollCount: number;
  missingStudentIdCount: number;
  missingPenCount: number;
  consentPendingCount: number;
  demographicMismatchCount: number;
  pendingUdiseCount: number;
  apaarPendingCount: number;
  isStale: boolean;
  staleReason: string | null;
  activeBatch: {
    id: string;
    status: "DRAFT" | "APPROVED";
    policy: RollNumberPolicy;
    cutoffDate: string;
    previewHash: string;
    totalCount: number;
    changedCount: number;
  } | null;
}

export type PreviewBatchResult =
  | {
      success: true;
      batch: typeof rollNumberBatches.$inferSelect;
      assignments: EnrichedRollAssignment[];
      cancelledPreviousBatchIds: string[];
    }
  | {
      success: false;
      errorCode:
        | "FORBIDDEN"
        | "SECTION_NOT_FOUND"
        | "NO_ACTIVE_STUDENTS";
      error: string;
    };

export type ApproveBatchResult =
  | { success: true; batch: typeof rollNumberBatches.$inferSelect }
  | {
      success: false;
      errorCode: "FORBIDDEN" | "NOT_FOUND" | "INVALID_BATCH_STATE";
      error: string;
    };

export type CommitBatchResult =
  | {
      success: true;
      batch: typeof rollNumberBatches.$inferSelect;
      committedCount: number;
      changedCount: number;
      classSectionLabel: string;
    }
  | {
      success: false;
      errorCode:
        | "FORBIDDEN"
        | "NOT_FOUND"
        | "INVALID_BATCH_STATE"
        | "STUDENT_SET_CHANGED";
      error: string;
    };

class RollCommitAbortError extends Error {
  constructor(
    public readonly errorCode: "STUDENT_SET_CHANGED" | "NOT_FOUND" | "INVALID_BATCH_STATE",
    message: string,
  ) {
    super(message);
    this.name = "RollCommitAbortError";
  }
}

function decryptStudentNameParts(row: {
  firstNameEncrypted: string;
  lastNameEncrypted: string;
}): { firstName: string; lastName: string; displayName: string } {
  const firstName = (decryptData(row.firstNameEncrypted) || "").trim();
  const rawLast = (decryptData(row.lastNameEncrypted) || "").trim();
  const lastName = rawLast === "." ? "" : rawLast;
  const displayName = `${firstName} ${lastName}`.trim() || "UNKNOWN";
  return { firstName, lastName, displayName };
}

/**
 * Compares students server-side by decrypted lastName then firstName (case-insensitive, en-IN locale),
 * tie-broken by admissionDate then admissionNumber.
 */
export function compareStudentsAlphabetically(
  a: DecryptedRollStudent,
  b: DecryptedRollStudent,
): number {
  const lastCmp = IN_IN_COLLATOR.compare(a.lastName, b.lastName);
  if (lastCmp !== 0) return lastCmp;

  const firstCmp = IN_IN_COLLATOR.compare(a.firstName, b.firstName);
  if (firstCmp !== 0) return firstCmp;

  const dateA = a.admissionDate instanceof Date ? a.admissionDate.getTime() : new Date(a.admissionDate).getTime();
  const dateB = b.admissionDate instanceof Date ? b.admissionDate.getTime() : new Date(b.admissionDate).getTime();
  if (dateA !== dateB) return dateA - dateB;

  return IN_IN_COLLATOR.compare(a.admissionNumber, b.admissionNumber);
}

/**
 * Deterministic SHA-256 preview hash over sorted (studentId + newRollNumber) pairs.
 */
export function computePreviewHash(
  assignments: ReadonlyArray<Pick<RollNumberBatchAssignment, "studentId" | "newRollNumber">>,
): string {
  const canonical = [...assignments]
    .sort((a, b) => a.studentId.localeCompare(b.studentId))
    .map((a) => `${a.studentId}:${a.newRollNumber}`);
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical), "utf8")
    .digest("hex");
}

function computeRollAssignments(
  rawStudents: SortableStudentInput[],
  policy: RollNumberPolicy,
): {
  assignments: RollNumberBatchAssignment[];
  enriched: EnrichedRollAssignment[];
  previewHash: string;
} {
  const decrypted: DecryptedRollStudent[] = rawStudents.map((s) => {
    const names = decryptStudentNameParts(s);
    return {
      ...s,
      ...names,
    };
  });

  if (policy === "ALPHABETICAL_APPEND") {
    const finalized: DecryptedRollStudent[] = [];
    const pending: DecryptedRollStudent[] = [];
    let maxFinalRoll = 0;

    for (const s of decrypted) {
      const numericRoll =
        s.rollNumber && /^\d+$/.test(s.rollNumber.trim())
          ? Number(s.rollNumber.trim())
          : 0;
      if (s.rollNumberStatus === "FINAL" && numericRoll > 0) {
        finalized.push(s);
        if (numericRoll > maxFinalRoll) maxFinalRoll = numericRoll;
      } else {
        pending.push(s);
      }
    }

    finalized.sort(compareStudentsAlphabetically);
    pending.sort(compareStudentsAlphabetically);

    const assignments: RollNumberBatchAssignment[] = [];
    const enriched: EnrichedRollAssignment[] = [];

    for (const s of finalized) {
      const nextRoll = s.rollNumber!.trim();
      assignments.push({
        studentId: s.id,
        oldRollNumber: s.rollNumber,
        newRollNumber: nextRoll,
      });
      enriched.push({
        studentId: s.id,
        oldRollNumber: s.rollNumber,
        newRollNumber: nextRoll,
        studentName: s.displayName,
        admissionNumber: s.admissionNumber,
        changed: false,
      });
    }

    pending.forEach((s, idx) => {
      const nextRoll = String(maxFinalRoll + idx + 1);
      const changed = (s.rollNumber ?? null) !== nextRoll;
      assignments.push({
        studentId: s.id,
        oldRollNumber: s.rollNumber,
        newRollNumber: nextRoll,
      });
      enriched.push({
        studentId: s.id,
        oldRollNumber: s.rollNumber,
        newRollNumber: nextRoll,
        studentName: s.displayName,
        admissionNumber: s.admissionNumber,
        changed,
      });
    });

    const previewHash = computePreviewHash(assignments);
    return { assignments, enriched, previewHash };
  }

  // ALPHABETICAL_RENUMBER: sequence 1..N across all active students alphabetically
  const sorted = [...decrypted].sort(compareStudentsAlphabetically);
  const assignments: RollNumberBatchAssignment[] = [];
  const enriched: EnrichedRollAssignment[] = [];

  sorted.forEach((s, idx) => {
    const nextRoll = String(idx + 1);
    const changed = (s.rollNumber ?? null) !== nextRoll;
    assignments.push({
      studentId: s.id,
      oldRollNumber: s.rollNumber,
      newRollNumber: nextRoll,
    });
    enriched.push({
      studentId: s.id,
      oldRollNumber: s.rollNumber,
      newRollNumber: nextRoll,
      studentName: s.displayName,
      admissionNumber: s.admissionNumber,
      changed,
    });
  });

  const previewHash = computePreviewHash(assignments);
  return { assignments, enriched, previewHash };
}

function cleanCutoffDate(cutoffDate?: string): string {
  if (cutoffDate && /^\d{4}-\d{2}-\d{2}$/.test(cutoffDate)) {
    return cutoffDate;
  }
  return new Date().toISOString().slice(0, 10);
}

export async function previewBatch(
  schoolId: string,
  input: {
    academicYearId: string;
    classId: string;
    sectionId: string;
    cutoffDate?: string | undefined;
    policy: RollNumberPolicy;
  },
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<PreviewBatchResult> {
  if (!CONSOLE_ALLOWED_ROLES.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Role is not permitted to preview roll number batches.",
    };
  }

  const cutoffDate = cleanCutoffDate(input.cutoffDate);

  return withTenant(schoolId, async (tx) => {
    const sec = await tx.query.sections.findFirst({
      where: and(
        eq(sections.id, input.sectionId),
        eq(sections.classId, input.classId),
        eq(sections.schoolId, schoolId),
        eq(sections.isActive, true),
        isNull(sections.deletedAt),
      ),
    });

    if (!sec) {
      return {
        success: false,
        errorCode: "SECTION_NOT_FOUND",
        error: "Active class section not found for this school.",
      };
    }

    const activeStudents = await tx.query.students.findMany({
      where: and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, input.academicYearId),
        eq(students.currentClassId, input.classId),
        eq(students.currentSectionId, input.sectionId),
        eq(students.isActive, true),
        isNull(students.deletedAt),
      ),
      columns: {
        id: true,
        firstNameEncrypted: true,
        lastNameEncrypted: true,
        admissionDate: true,
        admissionNumber: true,
        rollNumber: true,
        rollNumberStatus: true,
      },
    });

    if (activeStudents.length === 0) {
      return {
        success: false,
        errorCode: "NO_ACTIVE_STUDENTS",
        error: "No active students found in this section for the active academic year.",
      };
    }

    const { assignments, enriched, previewHash } = computeRollAssignments(
      activeStudents,
      input.policy,
    );

    const existingActiveBatches = await tx.query.rollNumberBatches.findMany({
      where: and(
        eq(rollNumberBatches.schoolId, schoolId),
        eq(rollNumberBatches.academicYearId, input.academicYearId),
        eq(rollNumberBatches.sectionId, input.sectionId),
        inArray(rollNumberBatches.status, ["DRAFT", "APPROVED"]),
      ),
      columns: { id: true, status: true, previewHash: true },
    });

    const cancelledIds: string[] = [];
    const now = new Date();
    if (existingActiveBatches.length > 0) {
      await tx
        .update(rollNumberBatches)
        .set({ status: "CANCELLED", updatedAt: now })
        .where(
          and(
            eq(rollNumberBatches.schoolId, schoolId),
            inArray(
              rollNumberBatches.id,
              existingActiveBatches.map((b) => b.id),
            ),
          ),
        );
      for (const b of existingActiveBatches) {
        cancelledIds.push(b.id);
      }
    }

    const [createdBatch] = await tx
      .insert(rollNumberBatches)
      .values({
        schoolId,
        academicYearId: input.academicYearId,
        classId: input.classId,
        sectionId: input.sectionId,
        cutoffDate,
        policy: input.policy,
        status: "DRAFT",
        previewHash,
        assignments,
        requestedById: actor.userId,
      })
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "roll_number_batches",
      recordId: createdBatch!.id,
      purposeId: "student_identity_management",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "RollNumberService",
      metadata: {
        sectionId: input.sectionId,
        academicYearId: input.academicYearId,
        policy: input.policy,
        cutoffDate,
        previewHash,
        studentCount: assignments.length,
        cancelledPreviousBatchIds: cancelledIds,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: createdBatch!.id,
      eventType: "RollBatchPreviewedEvent",
      payload: {
        batchId: createdBatch!.id,
        sectionId: input.sectionId,
        academicYearId: input.academicYearId,
        policy: input.policy,
        previewHash,
        studentCount: assignments.length,
      },
      status: "PENDING",
    });

    return {
      success: true,
      batch: createdBatch!,
      assignments: enriched,
      cancelledPreviousBatchIds: cancelledIds,
    };
  });
}

export async function approveBatch(
  schoolId: string,
  batchId: string,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<ApproveBatchResult> {
  if (!CONSOLE_ALLOWED_ROLES.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Only School Admin or Principal may approve roll batches.",
    };
  }

  return withTenant(schoolId, async (tx) => {
    const batch = await tx.query.rollNumberBatches.findFirst({
      where: and(
        eq(rollNumberBatches.id, batchId),
        eq(rollNumberBatches.schoolId, schoolId),
      ),
    });

    if (!batch) {
      return {
        success: false,
        errorCode: "NOT_FOUND",
        error: "Roll number batch not found for this school.",
      };
    }

    if (batch.status !== "DRAFT") {
      return {
        success: false,
        errorCode: "INVALID_BATCH_STATE",
        error: `Batch cannot be approved from state '${batch.status}'. Generate a fresh DRAFT preview first.`,
      };
    }

    const now = new Date();
    const [updated] = await tx
      .update(rollNumberBatches)
      .set({
        status: "APPROVED",
        approvedById: actor.userId,
        updatedAt: now,
      })
      .where(
        and(
          eq(rollNumberBatches.id, batchId),
          eq(rollNumberBatches.schoolId, schoolId),
          eq(rollNumberBatches.status, "DRAFT"),
        ),
      )
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "roll_number_batches",
      recordId: batchId,
      purposeId: "student_identity_management",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "RollNumberService",
      metadata: {
        sectionId: batch.sectionId,
        previewHash: batch.previewHash,
        approvedById: actor.userId,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: batchId,
      eventType: "RollBatchApprovedEvent",
      payload: {
        batchId,
        sectionId: batch.sectionId,
        approvedById: actor.userId,
      },
      status: "PENDING",
    });

    return { success: true, batch: updated! };
  });
}

export async function commitBatch(
  schoolId: string,
  batchId: string,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<CommitBatchResult> {
  if (!CONSOLE_ALLOWED_ROLES.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Only School Admin or Principal may commit roll batches.",
    };
  }

  try {
    return await withTenant(schoolId, async (tx) => {
      const batch = await tx.query.rollNumberBatches.findFirst({
        where: and(
          eq(rollNumberBatches.id, batchId),
          eq(rollNumberBatches.schoolId, schoolId),
        ),
      });

      if (!batch) {
        throw new RollCommitAbortError(
          "NOT_FOUND",
          "Roll number batch not found for this school.",
        );
      }

      if (batch.status !== "APPROVED") {
        throw new RollCommitAbortError(
          "INVALID_BATCH_STATE",
          `Batch must be APPROVED before commit (current status: ${batch.status}).`,
        );
      }

      // Take advisory transaction lock keyed identically to StudentLifecycleEngine roll lock
      const lockKey = `${schoolId}:${batch.academicYearId}:${batch.classId}:${batch.sectionId}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

      // Re-fetch active students inside lock and verify exact previewHash match
      const currentStudents = await tx.query.students.findMany({
        where: and(
          eq(students.schoolId, schoolId),
          eq(students.academicYearId, batch.academicYearId),
          eq(students.currentClassId, batch.classId),
          eq(students.currentSectionId, batch.sectionId),
          eq(students.isActive, true),
          isNull(students.deletedAt),
        ),
        columns: {
          id: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          admissionDate: true,
          admissionNumber: true,
          rollNumber: true,
          rollNumberStatus: true,
        },
      });

      const recomputed = computeRollAssignments(currentStudents, batch.policy);
      if (recomputed.previewHash !== batch.previewHash) {
        throw new RollCommitAbortError(
          "STUDENT_SET_CHANGED",
          "STUDENT_SET_CHANGED: Active student roster or names changed since this preview was generated. Re-run preview and approve before committing.",
        );
      }

      const [clsRow, secRow] = await Promise.all([
        tx.query.classes.findFirst({
          where: and(eq(classes.id, batch.classId), eq(classes.schoolId, schoolId)),
          columns: { displayName: true },
        }),
        tx.query.sections.findFirst({
          where: and(eq(sections.id, batch.sectionId), eq(sections.schoolId, schoolId)),
          columns: { name: true },
        }),
      ]);

      const now = new Date();
      const dateStamp = now.toISOString().slice(0, 10);
      const batchAssignments = Array.isArray(batch.assignments) ? batch.assignments : [];

      let changedCount = 0;
      const changedIds = new Set<string>();
      const currentMap = new Map(currentStudents.map((s) => [s.id, s]));

      for (const item of batchAssignments) {
        const liveStudent = currentMap.get(item.studentId);
        const liveRoll = liveStudent?.rollNumber ?? item.oldRollNumber ?? null;
        const isChanged = liveRoll !== item.newRollNumber;

        await tx
          .update(students)
          .set({
            rollNumber: item.newRollNumber,
            rollNumberStatus: "FINAL",
            updatedAt: now,
          })
          .where(
            and(
              eq(students.id, item.studentId),
              eq(students.schoolId, schoolId),
            ),
          );

        if (isChanged) {
          changedCount++;
          changedIds.add(item.studentId);
        }
      }

      // Preserve student_class_history_unique and append note ONLY for students whose roll changed
      if (changedIds.size > 0) {
        const existingHistRows = await tx.query.studentClassHistory.findMany({
          where: and(
            eq(studentClassHistory.schoolId, schoolId),
            eq(studentClassHistory.academicYearId, batch.academicYearId),
            inArray(studentClassHistory.studentId, Array.from(changedIds)),
          ),
        });
        const histMap = new Map(existingHistRows.map((h) => [h.studentId, h]));

        for (const item of batchAssignments) {
          if (!changedIds.has(item.studentId)) continue;
          const liveRoll = currentMap.get(item.studentId)?.rollNumber ?? item.oldRollNumber ?? null;
          const noteLine = `[${dateStamp}] Roll finalized: ${liveRoll ?? "UNASSIGNED"} -> ${item.newRollNumber} (Batch ${batch.id.slice(0, 8)}, ${batch.policy})`;
          const existingHist = histMap.get(item.studentId);

          if (existingHist) {
            const nextNotes = existingHist.notes
              ? `${existingHist.notes}\n${noteLine}`
              : noteLine;
            await tx
              .update(studentClassHistory)
              .set({
                rollNumber: item.newRollNumber,
                notes: nextNotes,
                updatedAt: now,
              })
              .where(
                and(
                  eq(studentClassHistory.id, existingHist.id),
                  eq(studentClassHistory.schoolId, schoolId),
                ),
              );
          } else {
            await tx
              .insert(studentClassHistory)
              .values({
                studentId: item.studentId,
                schoolId,
                academicYearId: batch.academicYearId,
                classId: batch.classId,
                sectionId: batch.sectionId,
                rollNumber: item.newRollNumber,
                promotionStatus: "ENROLLED",
                notes: noteLine,
                createdAt: now,
                updatedAt: now,
              })
              .onConflictDoUpdate({
                target: [
                  studentClassHistory.studentId,
                  studentClassHistory.academicYearId,
                ],
                set: {
                  rollNumber: item.newRollNumber,
                  notes: noteLine,
                  updatedAt: now,
                },
              });
          }
        }
      }

      const [committedBatch] = await tx
        .update(rollNumberBatches)
        .set({
          status: "COMMITTED",
          committedById: actor.userId,
          committedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(rollNumberBatches.id, batchId),
            eq(rollNumberBatches.schoolId, schoolId),
          ),
        )
        .returning();

      await tx.insert(auditLogs).values({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "system@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "roll_number_batches",
        recordId: batchId,
        purposeId: "student_identity_management",
        ipAddress: auditCtx?.ipAddress || "0.0.0.0",
        userAgent: auditCtx?.userAgent || "RollNumberService",
        metadata: {
          sectionId: batch.sectionId,
          academicYearId: batch.academicYearId,
          policy: batch.policy,
          committedCount: batchAssignments.length,
          changedCount,
          previewHash: batch.previewHash,
        },
      });

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: batchId,
        eventType: "RollBatchCommittedEvent",
        payload: {
          batchId,
          sectionId: batch.sectionId,
          academicYearId: batch.academicYearId,
          policy: batch.policy,
          committedCount: batchAssignments.length,
          changedCount,
          committedByUserId: actor.userId,
        },
        status: "PENDING",
      });

      const classSectionLabel =
        clsRow?.displayName && secRow?.name
          ? `${clsRow.displayName}${secRow.name}`
          : "Section";

      return {
        success: true,
        batch: committedBatch!,
        committedCount: batchAssignments.length,
        changedCount,
        classSectionLabel,
      };
    });
  } catch (err) {
    if (err instanceof RollCommitAbortError) {
      return {
        success: false,
        errorCode: err.errorCode,
        error: err.message,
      };
    }
    throw err;
  }
}

export async function listStaleSections(
  schoolId: string,
  academicYearId: string,
): Promise<{
  policy: "APPEND" | "RENUMBER";
  sections: StaleSectionSummary[];
}> {
  return withTenant(schoolId, async (tx) => {
    const settings = await getSchoolIdentitySettings(schoolId, tx);

    const [activeClasses, activeSections, activeStudents, activeBatches, committedBatches] =
      await Promise.all([
        tx.query.classes.findMany({
          where: and(
            eq(classes.schoolId, schoolId),
            eq(classes.academicYearId, academicYearId),
            eq(classes.isActive, true),
            isNull(classes.deletedAt),
          ),
        }),
        tx.query.sections.findMany({
          where: and(
            eq(sections.schoolId, schoolId),
            eq(sections.isActive, true),
            isNull(sections.deletedAt),
          ),
        }),
        tx.query.students.findMany({
          where: and(
            eq(students.schoolId, schoolId),
            eq(students.academicYearId, academicYearId),
            eq(students.isActive, true),
            isNull(students.deletedAt),
          ),
          columns: {
            id: true,
            currentClassId: true,
            currentSectionId: true,
            rollNumber: true,
            rollNumberStatus: true,
            studentIdentifier: true,
            penNumber: true,
            penStatus: true,
            apaarIdStatus: true,
            apaarConsentStatus: true,
          },
        }),
        tx.query.rollNumberBatches.findMany({
          where: and(
            eq(rollNumberBatches.schoolId, schoolId),
            eq(rollNumberBatches.academicYearId, academicYearId),
            inArray(rollNumberBatches.status, ["DRAFT", "APPROVED"]),
          ),
          orderBy: [desc(rollNumberBatches.createdAt)],
        }),
        tx.query.rollNumberBatches.findMany({
          where: and(
            eq(rollNumberBatches.schoolId, schoolId),
            eq(rollNumberBatches.academicYearId, academicYearId),
            eq(rollNumberBatches.status, "COMMITTED"),
          ),
          orderBy: [desc(rollNumberBatches.committedAt), desc(rollNumberBatches.createdAt)],
        }),
      ]);

    const classMap = new Map(activeClasses.map((c) => [c.id, c]));
    const activeBatchBySection = new Map<string, (typeof activeBatches)[0]>();
    for (const b of activeBatches) {
      if (!activeBatchBySection.has(b.sectionId)) {
        activeBatchBySection.set(b.sectionId, b);
      }
    }

    const latestCommittedBySection = new Map<string, (typeof committedBatches)[0]>();
    for (const b of committedBatches) {
      if (!latestCommittedBySection.has(b.sectionId)) {
        latestCommittedBySection.set(b.sectionId, b);
      }
    }

    const studentsBySection = new Map<string, typeof activeStudents>();
    for (const stu of activeStudents) {
      if (!stu.currentSectionId) continue;
      const list = studentsBySection.get(stu.currentSectionId) || [];
      list.push(stu);
      studentsBySection.set(stu.currentSectionId, list);
    }

    const summaries: StaleSectionSummary[] = [];

    for (const sec of activeSections) {
      const cls = classMap.get(sec.classId);
      if (!cls) continue;

      const secStudents = studentsBySection.get(sec.id) || [];
      const studentCount = secStudents.length;
      const provisionalCount = secStudents.filter(
        (s) => s.rollNumberStatus === "PROVISIONAL",
      ).length;
      const missingRollCount = secStudents.filter(
        (s) => !s.rollNumber || s.rollNumber.trim() === "",
      ).length;
      const missingStudentIdCount = secStudents.filter(
        (s) => !s.studentIdentifier,
      ).length;
      const missingPenCount = secStudents.filter(
        (s) => s.penStatus !== "VERIFIED" || !s.penNumber,
      ).length;
      const consentPendingCount = secStudents.filter(
        (s) =>
          s.apaarConsentStatus === "NOT_COLLECTED" &&
          s.apaarIdStatus !== "CONSENT_REFUSED" &&
          s.apaarIdStatus !== "WITHDRAWN",
      ).length;
      const demographicMismatchCount = secStudents.filter(
        (s) => s.apaarIdStatus === "DEMOGRAPHIC_MISMATCH",
      ).length;
      const pendingUdiseCount = secStudents.filter(
        (s) =>
          s.apaarIdStatus === "PENDING_UDISE" ||
          s.apaarIdStatus === "PENDING" ||
          s.apaarIdStatus === "CONSENT_PENDING" ||
          s.apaarIdStatus === "NOGEN" ||
          s.apaarIdStatus === "FAILED",
      ).length;
      const apaarPendingCount = secStudents.filter(
        (s) =>
          s.apaarConsentStatus !== "OPTED_OUT" &&
          s.apaarIdStatus !== "GENERATED" &&
          s.apaarIdStatus !== "MANUAL_OVERRIDE" &&
          s.apaarIdStatus !== "CONSENT_REFUSED" &&
          s.apaarIdStatus !== "WITHDRAWN",
      ).length;

      let isStale = false;
      let staleReason: string | null = null;

      if (studentCount > 0) {
        if (settings.lateAdmissionRollPolicy === "RENUMBER") {
          const latestCommitted = latestCommittedBySection.get(sec.id);
          if (provisionalCount > 0 || missingRollCount > 0) {
            isStale = true;
            staleReason = `${provisionalCount} provisional / unassigned student(s) require alphabetical renumber`;
          } else if (!latestCommitted) {
            isStale = true;
            staleReason = "No committed roll batch yet under RENUMBER policy";
          } else {
            const committedSet = new Set(
              (latestCommitted.assignments || []).map((a) => a.studentId),
            );
            const rosterMatches =
              committedSet.size === secStudents.length &&
              secStudents.every((s) => committedSet.has(s.id));
            if (!rosterMatches) {
              isStale = true;
              staleReason =
                "Section membership changed after last committed roll batch";
            }
          }
        } else {
          // APPEND policy flags only sections with missing/unassigned rolls or active batch drafts
          if (missingRollCount > 0) {
            isStale = true;
            staleReason = `${missingRollCount} student(s) missing roll numbers`;
          }
        }
      }

      const activeBatch = activeBatchBySection.get(sec.id);
      const changedCount = activeBatch
        ? (activeBatch.assignments || []).filter(
            (a) => (a.oldRollNumber ?? null) !== a.newRollNumber,
          ).length
        : 0;

      summaries.push({
        sectionId: sec.id,
        classId: cls.id,
        className: cls.displayName,
        gradeLevel: cls.gradeLevel,
        sectionName: sec.name,
        studentCount,
        provisionalCount,
        missingRollCount,
        missingStudentIdCount,
        missingPenCount,
        consentPendingCount,
        demographicMismatchCount,
        pendingUdiseCount,
        apaarPendingCount,
        isStale,
        staleReason,
        activeBatch: activeBatch
          ? {
              id: activeBatch.id,
              status: activeBatch.status as "DRAFT" | "APPROVED",
              policy: activeBatch.policy,
              cutoffDate: String(activeBatch.cutoffDate),
              previewHash: activeBatch.previewHash,
              totalCount: (activeBatch.assignments || []).length,
              changedCount,
            }
          : null,
      });
    }

    summaries.sort((a, b) => {
      const aClass = classMap.get(a.classId);
      const bClass = classMap.get(b.classId);
      const sortDiff = (aClass?.sortOrder ?? 999) - (bClass?.sortOrder ?? 999);
      if (sortDiff !== 0) return sortDiff;
      const clsCmp = IN_IN_COLLATOR.compare(a.className, b.className);
      if (clsCmp !== 0) return clsCmp;
      return IN_IN_COLLATOR.compare(a.sectionName, b.sectionName);
    });

    return {
      policy: settings.lateAdmissionRollPolicy,
      sections: summaries,
    };
  });
}

export interface SectionStudentIdentityRow {
  id: string;
  admissionNumber: string;
  studentIdentifier: string | null;
  studentName: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string | null;
  gender: string;
  aadhaarLast4: string | null;
  aadhaarNameMatch: boolean | null;
  aadhaarDobMatch: boolean | null;
  aadhaarGenderMatch: boolean | null;
  penNumber: string | null;
  penStatus: PenStatus;
  stateStudentCode: string | null;
  udiseEnrolledUnder: string | null;
  sdmsProfileSyncAt: string | null;
  rollNumber: string | null;
  rollNumberStatus: "PROVISIONAL" | "FINAL";
  apaarId: string | null;
  apaarIdStatus:
    | "NOT_REQUESTED"
    | "PENDING"
    | "CONSENT_PENDING"
    | "CONSENT_REFUSED"
    | "DEMOGRAPHIC_MISMATCH"
    | "PENDING_UDISE"
    | "GENERATED"
    | "MANUAL_OVERRIDE"
    | "NOGEN"
    | "WITHDRAWN"
    | "FAILED";
  apaarConsentStatus: "NOT_COLLECTED" | "GRANTED" | "OPTED_OUT";
  apaarConsentChoice: ApaarConsentChoice | null;
  latestConsentChannel: "PARENT_PWA_OTP" | "PAPER" | null;
  hasParentMismatchFlag: boolean;
  apaarConsentDate: string | null;
  thirdPartyServicesOptIn: boolean;
  isSelfConsent: boolean;
  consentingGuardianName: string | null;
  guardianIdType: string | null;
  withdrawnAt: string | null;
  dpoNotifiedAt: string | null;
  apaarNotes: string | null;
  sdmsReadiness: SdmsReadinessScore;
  proposedRollNumber: string | null;
  rollChanged: boolean;
}

export async function getSectionIdentityRoster(
  schoolId: string,
  academicYearId: string,
  sectionId: string,
): Promise<{
  section: {
    id: string;
    name: string;
    classId: string;
    className: string;
    gradeLevel: string;
  } | null;
  activeBatch: {
    id: string;
    status: "DRAFT" | "APPROVED";
    policy: RollNumberPolicy;
    cutoffDate: string;
    previewHash: string;
    assignments: RollNumberBatchAssignment[];
  } | null;
  students: SectionStudentIdentityRow[];
}> {
  return withTenant(schoolId, async (tx) => {
    const sec = await tx.query.sections.findFirst({
      where: and(
        eq(sections.id, sectionId),
        eq(sections.schoolId, schoolId),
        eq(sections.isActive, true),
        isNull(sections.deletedAt),
      ),
      with: {
        class: { columns: { id: true, displayName: true, gradeLevel: true } },
      },
    });

    if (!sec) {
      return { section: null, activeBatch: null, students: [] };
    }

    const gradeLevel = (sec as any).class?.gradeLevel || "CLASS_1";

    const [secStudents, activeBatch, consentRows] = await Promise.all([
      tx.query.students.findMany({
        where: and(
          eq(students.schoolId, schoolId),
          eq(students.academicYearId, academicYearId),
          eq(students.currentSectionId, sectionId),
          eq(students.isActive, true),
          isNull(students.deletedAt),
        ),
        columns: {
          id: true,
          admissionNumber: true,
          studentIdentifier: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          dateOfBirth: true,
          gender: true,
          aadhaarLast4: true,
          aadhaarNameMatch: true,
          aadhaarDobMatch: true,
          aadhaarGenderMatch: true,
          penNumber: true,
          penStatus: true,
          stateStudentCode: true,
          udiseEnrolledUnder: true,
          sdmsProfileSyncAt: true,
          optInTransport: true,
          optInHostel: true,
          rteApplicant: true,
          currentClassId: true,
          rollNumber: true,
          rollNumberStatus: true,
          apaarId: true,
          apaarIdStatus: true,
          apaarConsentStatus: true,
          apaarConsentDate: true,
          apaarNotes: true,
          admissionDate: true,
        },
      }),
      tx.query.rollNumberBatches.findFirst({
        where: and(
          eq(rollNumberBatches.schoolId, schoolId),
          eq(rollNumberBatches.academicYearId, academicYearId),
          eq(rollNumberBatches.sectionId, sectionId),
          inArray(rollNumberBatches.status, ["DRAFT", "APPROVED"]),
        ),
        orderBy: [desc(rollNumberBatches.createdAt)],
      }),
      tx.query.apaarConsentRecords.findMany({
        where: eq(apaarConsentRecords.schoolId, schoolId),
        orderBy: [
          desc(apaarConsentRecords.createdAt),
          desc(apaarConsentRecords.id),
        ],
      }),
    ]);

    const latestConsentByStudent = new Map<
      string,
      (typeof consentRows)[number]
    >();
    for (const c of consentRows) {
      if (!latestConsentByStudent.has(c.studentId)) {
        latestConsentByStudent.set(c.studentId, c);
      }
    }

    const batchMap = new Map(
      (activeBatch?.assignments || []).map((a) => [a.studentId, a.newRollNumber]),
    );

    const enriched = secStudents
      .map((s) => {
        const names = decryptStudentNameParts(s);
        const proposedRollNumber = batchMap.get(s.id) ?? null;
        const latestConsent = latestConsentByStudent.get(s.id) ?? null;
        const sdmsReadiness = scoreSdmsReadiness({
          firstName: names.firstName,
          lastName: names.lastName,
          dateOfBirth: s.dateOfBirth,
          gender: s.gender,
          aadhaarLast4: s.aadhaarLast4,
          hasAlternateGovtId: Boolean(
            latestConsent && latestConsent.guardianIdType !== "AADHAAR_MASKED",
          ),
          penNumber: s.penNumber,
          penStatus: s.penStatus,
          stateStudentCode: s.stateStudentCode,
          admissionNumber: s.admissionNumber,
          admissionDate: s.admissionDate,
          currentClassId: s.currentClassId,
          rollNumber: s.rollNumber,
          udiseEnrolledUnder: s.udiseEnrolledUnder,
          optInTransport: s.optInTransport,
          optInHostel: s.optInHostel,
          rteApplicant: s.rteApplicant,
          sdmsProfileSyncAt: s.sdmsProfileSyncAt,
          gradeLevel,
        });
        return {
          ...s,
          ...names,
          latestConsent,
          sdmsReadiness,
          proposedRollNumber,
        };
      })
      .sort(compareStudentsAlphabetically);

    return {
      section: {
        id: sec.id,
        name: sec.name,
        classId: sec.classId,
        className: (sec as any).class?.displayName || "Class",
        gradeLevel,
      },
      activeBatch: activeBatch
        ? {
            id: activeBatch.id,
            status: activeBatch.status as "DRAFT" | "APPROVED",
            policy: activeBatch.policy,
            cutoffDate: String(activeBatch.cutoffDate),
            previewHash: activeBatch.previewHash,
            assignments: activeBatch.assignments || [],
          }
        : null,
      students: enriched.map((s) => ({
        id: s.id,
        admissionNumber: s.admissionNumber,
        studentIdentifier: s.studentIdentifier,
        studentName: s.displayName,
        firstName: s.firstName,
        lastName: s.lastName,
        dateOfBirth: s.dateOfBirth
          ? new Date(s.dateOfBirth).toISOString().slice(0, 10)
          : null,
        gender: s.gender,
        aadhaarLast4: s.aadhaarLast4,
        aadhaarNameMatch: s.aadhaarNameMatch ?? null,
        aadhaarDobMatch: s.aadhaarDobMatch ?? null,
        aadhaarGenderMatch: s.aadhaarGenderMatch ?? null,
        penNumber: s.penNumber,
        penStatus: s.penStatus,
        stateStudentCode: s.stateStudentCode ?? null,
        udiseEnrolledUnder: s.udiseEnrolledUnder ?? null,
        sdmsProfileSyncAt: s.sdmsProfileSyncAt
          ? new Date(s.sdmsProfileSyncAt).toISOString()
          : null,
        rollNumber: s.rollNumber,
        rollNumberStatus: s.rollNumberStatus,
        apaarId: s.apaarId,
        apaarIdStatus: s.apaarIdStatus,
        apaarConsentStatus: s.apaarConsentStatus,
        apaarConsentChoice: s.latestConsent?.consentChoice ?? null,
        latestConsentChannel: s.latestConsent?.signedPlace?.startsWith("PARENT_PWA_OTP:")
          ? "PARENT_PWA_OTP"
          : s.latestConsent
            ? "PAPER"
            : null,
        hasParentMismatchFlag: Boolean(
          s.apaarNotes?.includes("[PARENT_MISMATCH_FLAG]"),
        ),
        apaarConsentDate: s.apaarConsentDate
          ? new Date(s.apaarConsentDate).toISOString().slice(0, 10)
          : null,
        thirdPartyServicesOptIn: Boolean(
          s.latestConsent?.thirdPartyServicesOptIn,
        ),
        isSelfConsent: Boolean(s.latestConsent?.isSelfConsent),
        consentingGuardianName:
          s.latestConsent?.consentingGuardianName ?? null,
        guardianIdType: s.latestConsent?.guardianIdType ?? null,
        withdrawnAt: s.latestConsent?.withdrawnAt
          ? new Date(s.latestConsent.withdrawnAt).toISOString()
          : null,
        dpoNotifiedAt: s.latestConsent?.dpoNotifiedAt
          ? new Date(s.latestConsent.dpoNotifiedAt).toISOString()
          : null,
        apaarNotes: s.apaarNotes,
        sdmsReadiness: s.sdmsReadiness,
        proposedRollNumber: s.proposedRollNumber,
        rollChanged: Boolean(
          s.proposedRollNumber && (s.rollNumber ?? null) !== s.proposedRollNumber,
        ),
      })),
    };
  });
}

export const RollNumberService = {
  compareStudentsAlphabetically,
  computePreviewHash,
  previewBatch,
  approveBatch,
  commitBatch,
  listStaleSections,
  getSectionIdentityRoster,
};
