import ExcelJS from "exceljs";
import { withTenant } from "@schoolmitra/database";
import {
  academicTerms,
  academicYears,
  accountLedgerTransactions,
  admissionApplications,
  alumni,
  auditLogs,
  boardProfiles,
  boardRegistrations,
  bookIssues,
  chequeInstruments,
  classBoards,
  classSubjects,
  classes,
  dataExportJobs,
  domainEvents,
  exams,
  feeCarryForwards,
  feeConcessions,
  feeInvoices,
  feePayments,
  feeStructures,
  rolloverRuns,
  rolloverStudentDecisions,
  rteReimbursementClaims,
  schools,
  sections,
  streams,
  studentAttendance,
  studentBusPasses,
  studentClassHistory,
  students,
  vouchers,
} from "@schoolmitra/database/schema";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { cancelPostedVoucherInTx } from "./voucherPostingService";
import {
  fromPaise,
  toPaise,
  autoAssignFeeStructuresToStudent,
  applyRteStatutoryExemption,
} from "./feeAssignmentEngine";
import { sanitizeForSpreadsheet } from "./exportService";
import { evaluateBoardPassPolicy } from "./boardPassPolicy";
import { evaluateStreamEligibility, type StreamEligibilityRule } from "./streamManagementService";
import { createCarryForwardEntryAndInvoice } from "./feeCarryForwardService";
import type { UdiseProgressionStatus } from "@schoolmitra/validators";
import type { SchoolBoard } from "./examBoardBlueprints";

export interface RolloverActor {
  userId: string;
  email: string;
  role: string;
}

function assertPrincipalOrSuperAdmin(role: string, actionLabel: string): void {
  if (role !== "PRINCIPAL" && role !== "SUPER_ADMIN") {
    throw new Error(
      `FORBIDDEN: Only PRINCIPAL or SUPER_ADMIN can ${actionLabel}.`,
    );
  }
}

/**
 * Exact BigInt half-up scaling in paise: round((value * num) / den)
 */
export function mulDivHalfUp(
  amountPaise: bigint,
  numerator: bigint,
  denominator: bigint,
): bigint {
  if (denominator <= 0n) return amountPaise;
  const prod = amountPaise * numerator;
  const half = denominator / 2n;
  return prod >= 0n ? (prod + half) / denominator : (prod - half) / denominator;
}

export function applyFeeUpliftPaise(
  baseAmountStr: string,
  upliftPercent: number,
): string {
  const basePaise = toPaise(baseAmountStr || "0");
  const upliftBps = BigInt(Math.round(upliftPercent * 100));
  const scaled = mulDivHalfUp(basePaise, 10000n + upliftBps, 10000n);
  return fromPaise(scaled);
}

/**
 * UDISE+ Student Progression bounds:
 * - attendanceDaysInSession allowed 0..300 (never clamped 0 -> 1!)
 * - finalMarksPercentage cleared (null) for PROMOTED_WITHOUT_EXAM / DISCONTINUED_BEFORE_EXAM
 */
export function sanitizeUdiseProgressionMetrics(
  status: UdiseProgressionStatus,
  rawDays: number | null | undefined,
  rawMarksPercent: number | null | undefined,
): {
  attendanceDaysInSession: number | null;
  finalMarksPercentage: string | null;
} {
  let days: number | null = null;
  if (rawDays !== null && rawDays !== undefined && Number.isFinite(rawDays)) {
    days = Math.max(0, Math.min(300, Math.trunc(rawDays)));
  }

  let marks: string | null = null;
  if (
    status !== "PROMOTED_WITHOUT_EXAM" &&
    status !== "DISCONTINUED_BEFORE_EXAM" &&
    rawMarksPercent !== null &&
    rawMarksPercent !== undefined &&
    Number.isFinite(rawMarksPercent)
  ) {
    const clamped = Math.max(0, Math.min(100, rawMarksPercent));
    marks = clamped.toFixed(2);
  }

  return { attendanceDaysInSession: days, finalMarksPercentage: marks };
}

export async function runRolloverReadyCheck(
  schoolId: string,
  fromYearId: string,
) {
  return withTenant(schoolId, async (tx) => {
    const unpaidInvoices = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, schoolId),
        eq(feeInvoices.academicYearId, fromYearId),
        isNull(feeInvoices.deletedAt),
        inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
      ),
      columns: { balanceAmount: true },
    });
    const openTerms = await tx.query.academicTerms.findMany({
      where: and(
        eq(academicTerms.schoolId, schoolId),
        eq(academicTerms.academicYearId, fromYearId),
      ),
      columns: { id: true, endDate: true },
    });
    const unlockedExams = await tx.query.exams.findMany({
      where: and(
        eq(exams.schoolId, schoolId),
        eq(exams.academicYearId, fromYearId),
        eq(exams.isLocked, false),
      ),
      columns: { id: true, approvalStatus: true },
    });
    const activeBooks = await tx.query.bookIssues.findMany({
      where: and(
        eq(bookIssues.schoolId, schoolId),
        eq(bookIssues.status, "ISSUED"),
      ),
      columns: { id: true },
    });
    const activeBus = await tx.query.studentBusPasses.findMany({
      where: and(
        eq(studentBusPasses.schoolId, schoolId),
        eq(studentBusPasses.isActive, true),
      ),
      columns: { id: true },
    });
    const activeStudents = await tx.query.students.findMany({
      where: and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, fromYearId),
        eq(students.isActive, true),
        isNull(students.deletedAt),
      ),
      columns: {
        id: true,
        penNumber: true,
        aadhaarNameMatch: true,
        dateOfBirth: true,
        apaarConsentStatus: true,
      },
    });

    let openDuesPaise = 0n;
    for (const inv of unpaidInvoices) {
      const bal = toPaise(inv.balanceAmount || "0");
      if (bal > 0n) openDuesPaise += bal;
    }

    const now = new Date();
    const unfinishedTermsCount = openTerms.filter(
      (t) => new Date(t.endDate) > now,
    ).length;

    const missingPenCount = activeStudents.filter(
      (s) => !s.penNumber || !/^\d{11}$/.test(s.penNumber),
    ).length;
    const demographicMismatchCount = activeStudents.filter(
      (s) => s.aadhaarNameMatch === false,
    ).length;
    const cutoff18 = new Date();
    cutoff18.setFullYear(cutoff18.getFullYear() - 18);
    const turning18ApaarHandoffCount = activeStudents.filter(
      (s) =>
        s.dateOfBirth &&
        new Date(s.dateOfBirth) <= cutoff18 &&
        s.apaarConsentStatus !== "GRANTED",
    ).length;

    return {
      fromYearId,
      openDuesAmount: fromPaise(openDuesPaise),
      openInvoicesCount: unpaidInvoices.length,
      unfinishedTermsCount,
      unlockedExamsCount: unlockedExams.length,
      activeLibraryIssuesCount: activeBooks.length,
      activeBusPassesCount: activeBus.length,
      missingPenCount,
      demographicMismatchCount,
      turning18ApaarHandoffCount,
    };
  });
}

async function cloneYearConfigStep(
  tx: any,
  schoolId: string,
  run: any,
  config: {
    toYearLabel: string;
    startDate: string;
    endDate: string;
    feeUpliftPercent: number;
  },
) {
  const idMap: {
    classes: Record<string, string>;
    sections: Record<string, string>;
    feeStructures: Record<string, string>;
  } = {
    classes: { ...(run.idMapJson?.classes || {}) },
    sections: { ...(run.idMapJson?.sections || {}) },
    feeStructures: { ...(run.idMapJson?.feeStructures || {}) },
  };

  // 1. Create or reuse target academic_years row
  let toYearId: string | null = run.toYearId ?? null;
  if (!toYearId) {
    const existingYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, schoolId),
        eq(academicYears.label, config.toYearLabel),
      ),
      columns: { id: true },
    });
    if (existingYear) {
      toYearId = existingYear.id;
    } else {
      const [createdYear] = await tx
        .insert(academicYears)
        .values({
          schoolId,
          label: config.toYearLabel,
          startDate: new Date(`${config.startDate}T00:00:00.000Z`),
          endDate: new Date(`${config.endDate}T23:59:59.999Z`),
          isActive: false,
        })
        .returning({ id: academicYears.id });
      toYearId = createdYear.id;
    }
  }
  const targetYearId = toYearId as string;

  // 2. Clone academic_year_id-scoped classes
  const sourceClasses = await tx.query.classes.findMany({
    where: and(
      eq(classes.schoolId, schoolId),
      eq(classes.academicYearId, run.fromYearId),
      eq(classes.isActive, true),
      isNull(classes.deletedAt),
    ),
    orderBy: [asc(classes.sortOrder)],
  });

  for (const cls of sourceClasses) {
    if (idMap.classes[cls.id]) continue;
    const existingCls = await tx.query.classes.findFirst({
      where: and(
        eq(classes.schoolId, schoolId),
        eq(classes.academicYearId, targetYearId),
        eq(classes.gradeLevel, cls.gradeLevel),
      ),
      columns: { id: true },
    });
    if (existingCls) {
      idMap.classes[cls.id] = existingCls.id;
      continue;
    }
    const [newCls] = await tx
      .insert(classes)
      .values({
        schoolId,
        academicYearId: targetYearId,
        name: cls.name,
        displayName: cls.displayName,
        gradeLevel: cls.gradeLevel,
        sortOrder: cls.sortOrder,
        isActive: true,
      })
      .returning({ id: classes.id });
    idMap.classes[cls.id] = newCls.id;
  }

  // 3. Clone sections, class_subjects, and class_boards for each cloned class
  const sourceClassIds = sourceClasses.map((c: any) => c.id);
  let clonedSectionsCount = 0;
  let clonedSubjectsCount = 0;
  let clonedBoardsCount = 0;

  if (sourceClassIds.length > 0) {
    const sourceSections = await tx.query.sections.findMany({
      where: and(
        eq(sections.schoolId, schoolId),
        inArray(sections.classId, sourceClassIds),
        eq(sections.isActive, true),
        isNull(sections.deletedAt),
      ),
    });
    const sourceClassSubjects = await tx.query.classSubjects.findMany({
      where: and(
        eq(classSubjects.schoolId, schoolId),
        inArray(classSubjects.classId, sourceClassIds),
      ),
    });
    const sourceClassBoards = await tx.query.classBoards.findMany({
      where: and(
        eq(classBoards.schoolId, schoolId),
        inArray(classBoards.classId, sourceClassIds),
        eq(classBoards.isActive, true),
      ),
    });

    for (const sec of sourceSections) {
      if (idMap.sections[sec.id]) continue;
      const newClassId = idMap.classes[sec.classId];
      if (!newClassId) continue;
      const existingSec = await tx.query.sections.findFirst({
        where: and(
          eq(sections.schoolId, schoolId),
          eq(sections.classId, newClassId),
          eq(sections.name, sec.name),
        ),
        columns: { id: true },
      });
      if (existingSec) {
        idMap.sections[sec.id] = existingSec.id;
        continue;
      }
      const [newSec] = await tx
        .insert(sections)
        .values({
          schoolId,
          classId: newClassId,
          name: sec.name,
          capacity: sec.capacity,
          rteReservedSeats: sec.rteReservedSeats ?? 0,
          roomId: sec.roomId ?? null,
          roomNumber: sec.roomNumber ?? null,
          medium: sec.medium ?? null,
          classTeacherId: null, // Re-assigned in new session
          isActive: true,
        })
        .returning({ id: sections.id });
      idMap.sections[sec.id] = newSec.id;
      clonedSectionsCount++;
    }

    for (const cs of sourceClassSubjects) {
      const newClassId = idMap.classes[cs.classId];
      if (!newClassId) continue;
      await tx
        .insert(classSubjects)
        .values({
          schoolId,
          classId: newClassId,
          subjectId: cs.subjectId,
          assignedTeacherId: null,
          periodsPerWeek: cs.periodsPerWeek,
          isElective: cs.isElective,
          requiredLabCategory: cs.requiredLabCategory ?? "NONE",
          electiveBlockGroup: cs.electiveBlockGroup ?? null,
          languageRole: cs.languageRole ?? "NONE",
          medium: cs.medium ?? null,
        })
        .onConflictDoNothing();
      clonedSubjectsCount++;
    }

    for (const cb of sourceClassBoards) {
      const newClassId = idMap.classes[cb.classId];
      if (!newClassId) continue;
      await tx
        .insert(classBoards)
        .values({
          schoolId,
          classId: newClassId,
          board: cb.board,
          isActive: true,
        })
        .onConflictDoNothing();
      clonedBoardsCount++;
    }
  }

  // 4. Clone fee_structures (preserving streamId + BigInt paise uplift)
  const sourceStructures = await tx.query.feeStructures.findMany({
    where: and(
      eq(feeStructures.schoolId, schoolId),
      eq(feeStructures.academicYearId, run.fromYearId),
      eq(feeStructures.isActive, true),
      isNull(feeStructures.deletedAt),
    ),
  });

  let clonedFeeStructuresCount = 0;
  for (const fs of sourceStructures) {
    if (idMap.feeStructures[fs.id]) continue;
    const newClassId = idMap.classes[fs.classId];
    if (!newClassId) continue;
    const existingFs = await tx.query.feeStructures.findFirst({
      where: and(
        eq(feeStructures.schoolId, schoolId),
        eq(feeStructures.academicYearId, targetYearId),
        eq(feeStructures.classId, newClassId),
        eq(feeStructures.feeHeadId, fs.feeHeadId),
        eq(feeStructures.term, fs.term),
      ),
      columns: { id: true },
    });
    if (existingFs) {
      idMap.feeStructures[fs.id] = existingFs.id;
      continue;
    }
    const shiftedDue = new Date(fs.dueDate);
    shiftedDue.setFullYear(shiftedDue.getFullYear() + 1);
    const newAmount = applyFeeUpliftPaise(
      String(fs.amount || "0"),
      config.feeUpliftPercent || 0,
    );
    const [newFs] = await tx
      .insert(feeStructures)
      .values({
        schoolId,
        academicYearId: targetYearId,
        classId: newClassId,
        streamId: fs.streamId ?? null,
        feeHeadId: fs.feeHeadId,
        term: fs.term,
        amount: newAmount,
        dueDate: shiftedDue,
        lateFeeType: fs.lateFeeType ?? null,
        lateFeeAmount: fs.lateFeeAmount ?? null,
        dailyLateFeeAmount: fs.dailyLateFeeAmount ?? null,
        lateFeeCap: fs.lateFeeCap ?? null,
        lateFeeStartAfterDays: fs.lateFeeStartAfterDays ?? null,
        isActive: true,
      })
      .returning({ id: feeStructures.id });
    idMap.feeStructures[fs.id] = newFs.id;
    clonedFeeStructuresCount++;
  }

  const resolvedToYearId = toYearId as string;

  return {
    toYearId: resolvedToYearId,
    idMap,
    counts: {
      classesCloned: Object.keys(idMap.classes).length,
      sectionsCloned: clonedSectionsCount,
      classSubjectsCloned: clonedSubjectsCount,
      classBoardsCloned: clonedBoardsCount,
      feeStructuresCloned: clonedFeeStructuresCount,
    },
  };
}

/**
 * DRY_RUN inside an explicit PostgreSQL SAVEPOINT that rolls back cleanly,
 * persisting `dryRunDiff` and `DRY_RUN_DONE` outside the savepoint.
 */
export async function runRolloverDryRun(
  schoolId: string,
  fromYearId: string,
  config: {
    toYearLabel: string;
    startDate: string;
    endDate: string;
    feeUpliftPercent: number;
    successiveSchoolUdiseCode?: string | null | undefined;
  },
  actor: RolloverActor,
) {
  return withTenant(schoolId, async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`${schoolId}:rollover:${fromYearId}`}))`,
    );

    let run = await tx.query.rolloverRuns.findFirst({
      where: and(
        eq(rolloverRuns.schoolId, schoolId),
        eq(rolloverRuns.fromYearId, fromYearId),
        ne(rolloverRuns.status, "CANCELLED"),
        ne(rolloverRuns.status, "ROLLED_BACK"),
      ),
    });

    if (!run || run.status === "CANCELLED" || run.status === "ROLLED_BACK") {
      const [created] = await tx
        .insert(rolloverRuns)
        .values({
          schoolId,
          fromYearId,
          status: "DRAFT_CONFIGURED",
          config,
          executedById: actor.userId,
        })
        .returning();
      run = created;
    } else {
      const [updated] = await tx
        .update(rolloverRuns)
        .set({ config, updatedAt: new Date() })
        .where(eq(rolloverRuns.id, run.id))
        .returning();
      run = updated;
    }

    if (!run) throw new Error("Failed to initialize rollover run.");

    const activeStudents = await tx.query.students.findMany({
      where: and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, fromYearId),
        eq(students.isActive, true),
        isNull(students.deletedAt),
      ),
      columns: { id: true, currentClassId: true },
    });

    let dryRunDiff: Record<string, unknown> = {};
    await tx.execute(sql`SAVEPOINT wp11_dry_run`);
    try {
      const sim = await cloneYearConfigStep(tx, schoolId, run, config);
      dryRunDiff = {
        toYearLabel: config.toYearLabel,
        feeUpliftPercent: config.feeUpliftPercent,
        projectedStudentsCount: activeStudents.length,
        ...sim.counts,
        simulatedAt: new Date().toISOString(),
      };
    } finally {
      await tx.execute(sql`ROLLBACK TO SAVEPOINT wp11_dry_run`);
      await tx.execute(sql`RELEASE SAVEPOINT wp11_dry_run`);
    }

    const [saved] = await tx
      .update(rolloverRuns)
      .set({
        status: "DRY_RUN_DONE",
        dryRunDiff,
        updatedAt: new Date(),
      })
      .where(eq(rolloverRuns.id, run.id))
      .returning();

    return saved;
  });
}

export async function overrideRolloverStudentDecision(
  schoolId: string,
  input: {
    runId: string;
    studentId: string;
    udiseProgressionCode: string;
    udiseProgressionStatus: UdiseProgressionStatus;
    targetClassId?: string | null | undefined;
    targetSectionId?: string | null | undefined;
    targetStreamId?: string | null | undefined;
    attendanceDaysInSession?: number | null | undefined;
    finalMarksPercentage?: number | null | undefined;
    isGraduating: boolean;
    overrideReason: string;
  },
  actor: RolloverActor,
) {
  assertPrincipalOrSuperAdmin(
    actor.role,
    "override student progression decisions",
  );

  return withTenant(schoolId, async (tx) => {
    if (input.targetStreamId) {
      const streamRow = await tx.query.streams.findFirst({
        where: and(
          eq(streams.id, input.targetStreamId),
          eq(streams.schoolId, schoolId),
        ),
      });
      if (streamRow) {
        const elig = evaluateStreamEligibility({
          rules: (streamRow.eligibilityRulesJson || {}) as StreamEligibilityRule,
          class10AggregatePercent: input.finalMarksPercentage ?? null,
          principalOverride: { role: actor.role, reason: input.overrideReason },
        });
        if (!elig.eligible) {
          throw new Error(`STREAM_INELIGIBLE: ${elig.reasons.join(" ")}`);
        }
      }
    }

    const sanitized = sanitizeUdiseProgressionMetrics(
      input.udiseProgressionStatus,
      input.attendanceDaysInSession,
      input.finalMarksPercentage,
    );

    const [saved] = await tx
      .insert(rolloverStudentDecisions)
      .values({
        schoolId,
        runId: input.runId,
        studentId: input.studentId,
        udiseProgressionCode: input.udiseProgressionCode,
        udiseProgressionStatus: input.udiseProgressionStatus,
        targetClassId: input.targetClassId ?? null,
        targetSectionId: input.targetSectionId ?? null,
        targetStreamId: input.targetStreamId ?? null,
        attendanceDaysInSession: sanitized.attendanceDaysInSession,
        finalMarksPercentage: sanitized.finalMarksPercentage,
        isGraduating: input.isGraduating,
        overrideById: actor.userId,
        overrideReason: input.overrideReason.trim(),
      })
      .onConflictDoUpdate({
        target: [rolloverStudentDecisions.runId, rolloverStudentDecisions.studentId],
        set: {
          udiseProgressionCode: input.udiseProgressionCode,
          udiseProgressionStatus: input.udiseProgressionStatus,
          targetClassId: input.targetClassId ?? null,
          targetSectionId: input.targetSectionId ?? null,
          targetStreamId: input.targetStreamId ?? null,
          attendanceDaysInSession: sanitized.attendanceDaysInSession,
          finalMarksPercentage: sanitized.finalMarksPercentage,
          isGraduating: input.isGraduating,
          overrideById: actor.userId,
          overrideReason: input.overrideReason.trim(),
          updatedAt: new Date(),
        },
      })
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "rollover_student_decisions",
      recordId: saved?.id || input.studentId,
      purposeId: "wp11_decision_override",
      ipAddress: "0.0.0.0",
      userAgent: "RolloverEngine",
      metadata: {
        studentId: input.studentId,
        udiseProgressionCode: input.udiseProgressionCode,
        reason: input.overrideReason,
      },
    });

    return saved;
  });
}

/**
 * Executes checkpointed CREATE_YEAR, PROMOTE, FINANCE, and SWITCH_AND_LOCK.
 * Enforces PRINCIPAL | SUPER_ADMIN on promotion commit & final switch/lock.
 */
export async function executeRolloverRun(
  schoolId: string,
  runId: string,
  actor: RolloverActor,
) {
  assertPrincipalOrSuperAdmin(
    actor.role,
    "commit student promotions and switch academic year",
  );

  return withTenant(schoolId, async (tx) => {
    const run = await tx.query.rolloverRuns.findFirst({
      where: and(
        eq(rolloverRuns.id, runId),
        eq(rolloverRuns.schoolId, schoolId),
      ),
    });
    if (!run) throw new Error("Rollover run not found.");

    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`${schoolId}:rollover:${run.fromYearId}`}))`,
    );

    const cfg = (run.config || {}) as {
      toYearLabel: string;
      startDate: string;
      endDate: string;
      feeUpliftPercent?: number;
      snapshotJobId?: string;
      snapshotChecksum?: string;
      requireSnapshot?: boolean;
    };

    if (cfg.snapshotJobId || cfg.requireSnapshot) {
      if (!cfg.snapshotJobId) {
        throw new Error(
          "SNAPSHOT_REQUIRED: Pre-rollover archive snapshot with verified checksum is required before executing rollover.",
        );
      }
      const snap = await tx.query.dataExportJobs.findFirst({
        where: and(
          eq(dataExportJobs.id, cfg.snapshotJobId),
          eq(dataExportJobs.schoolId, schoolId),
        ),
      });
      if (!snap || snap.status !== "COMPLETED" || !snap.checksumSha256) {
        throw new Error(
          `SNAPSHOT_INCOMPLETE: Pre-rollover snapshot job must be COMPLETED with verified checksum (status=${snap?.status ?? "MISSING"}).`,
        );
      }
    }

    // Step 1: CREATE_YEAR (checkpointed via idMapJson)
    const cloned = await cloneYearConfigStep(tx, schoolId, run, {
      toYearLabel: cfg.toYearLabel || "2027-28",
      startDate: cfg.startDate || `${new Date().getFullYear() + 1}-04-01`,
      endDate: cfg.endDate || `${new Date().getFullYear() + 2}-03-31`,
      feeUpliftPercent: cfg.feeUpliftPercent ?? 0,
    });

    await tx
      .update(rolloverRuns)
      .set({
        toYearId: cloned.toYearId,
        idMapJson: {
          ...((run.idMapJson as Record<string, unknown> | undefined) || {}),
          ...cloned.idMap,
        },
        status: "EXECUTING",
        executedById: actor.userId,
        approvedById: run.approvedById ?? actor.userId,
        approvedAt: run.approvedAt ?? new Date(),
        updatedAt: new Date(),
      })
      .where(eq(rolloverRuns.id, run.id));

    // Step 2: PROMOTE + ALUMNI + Rollback Snapshot
    const activeStudents = await tx.query.students.findMany({
      where: and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, run.fromYearId),
        eq(students.isActive, true),
        isNull(students.deletedAt),
      ),
    });
    const existingDecisions = await tx.query.rolloverStudentDecisions.findMany({
      where: and(
        eq(rolloverStudentDecisions.runId, run.id),
        eq(rolloverStudentDecisions.schoolId, schoolId),
      ),
    });
    const classRows = await tx.query.classes.findMany({
      where: and(
        eq(classes.schoolId, schoolId),
        eq(classes.academicYearId, run.fromYearId),
      ),
      orderBy: [asc(classes.sortOrder)],
    });
    const schoolRow = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
    });

    const decisionByStudent = new Map(
      existingDecisions.map((d) => [d.studentId, d]),
    );
    const classOrderIdx = new Map(classRows.map((c, i) => [c.id, i]));
    const board = (schoolRow?.board || "CBSE") as SchoolBoard;

    let promotedCount = 0;
    let graduatedCount = 0;
    const now = new Date();

    for (const stu of activeStudents) {
      const existingDec = decisionByStudent.get(stu.id);
      const currIdx = stu.currentClassId
        ? (classOrderIdx.get(stu.currentClassId) ?? -1)
        : -1;
      const currCls = currIdx >= 0 ? classRows[currIdx] : null;
      const gradeMatch = (currCls?.gradeLevel || "").match(/\d+/);
      const gradeNum = gradeMatch ? Number(gradeMatch[0]) : 1;

      const defaultPass = evaluateBoardPassPolicy({
        board,
        gradeNumber: gradeNum,
        subjects: [],
      });

      const isTerminal =
        gradeNum === 10 || gradeNum === 12 || currIdx === classRows.length - 1;
      const isGraduating = existingDec?.isGraduating ?? isTerminal;

      const nextOldClassId =
        !isGraduating && currIdx >= 0 && currIdx + 1 < classRows.length
          ? classRows[currIdx + 1]!.id
          : stu.currentClassId;
      const mappedTargetClassId =
        existingDec?.targetClassId ??
        (nextOldClassId ? cloned.idMap.classes[nextOldClassId] ?? null : null);
      const mappedTargetSectionId =
        existingDec?.targetSectionId ??
        (stu.currentSectionId
          ? cloned.idMap.sections[stu.currentSectionId] ?? null
          : null);

      const progCode =
        existingDec?.udiseProgressionCode ??
        (isGraduating ? "PASSED_EXITED" : defaultPass.udiseProgressionCode);
      const progStatus: UdiseProgressionStatus =
        existingDec?.udiseProgressionStatus ?? "PROMOTED_BY_EXAM";

      // Snapshot pre-mutation state for deterministic rollback before modifying `students`
      await tx
        .insert(rolloverStudentDecisions)
        .values({
          schoolId,
          runId: run.id,
          studentId: stu.id,
          udiseProgressionCode: progCode,
          udiseProgressionStatus: progStatus,
          targetClassId: mappedTargetClassId,
          targetSectionId: mappedTargetSectionId,
          targetStreamId: existingDec?.targetStreamId ?? stu.streamId ?? null,
          attendanceDaysInSession: existingDec?.attendanceDaysInSession ?? null,
          finalMarksPercentage: existingDec?.finalMarksPercentage ?? null,
          isGraduating,
          previousClassId: stu.currentClassId,
          previousSectionId: stu.currentSectionId,
          previousStreamId: stu.streamId ?? null,
          previousRollNumber: stu.rollNumber ?? null,
          previousStatus: stu.isActive,
          previousEffectiveFromDate: stu.effectiveFromDate ?? null,
        })
        .onConflictDoUpdate({
          target: [
            rolloverStudentDecisions.runId,
            rolloverStudentDecisions.studentId,
          ],
          set: {
            previousClassId: stu.currentClassId,
            previousSectionId: stu.currentSectionId,
            previousStreamId: stu.streamId ?? null,
            previousRollNumber: stu.rollNumber ?? null,
            previousStatus: stu.isActive,
            previousEffectiveFromDate: stu.effectiveFromDate ?? null,
            updatedAt: now,
          },
        });

      // Persist fromYear progression metrics on student_class_history
      await tx
        .update(studentClassHistory)
        .set({
          promotionStatus: isGraduating ? "GRADUATED" : progCode,
          udiseProgressionStatus: progStatus,
          attendanceDaysInSession: existingDec?.attendanceDaysInSession ?? null,
          finalMarksPercentage: existingDec?.finalMarksPercentage ?? null,
          updatedAt: now,
        })
        .where(
          and(
            eq(studentClassHistory.studentId, stu.id),
            eq(studentClassHistory.academicYearId, run.fromYearId),
          ),
        );

      if (isGraduating) {
        await tx
          .update(students)
          .set({
            isActive: false,
            leavingDate: now,
            leavingReason: "PASSED_OUT",
            updatedAt: now,
          })
          .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

        await tx
          .insert(alumni)
          .values({
            studentId: stu.id,
            schoolId,
            graduationYear: cfg.toYearLabel || String(now.getFullYear()),
            consentGiven: true,
            notes: "Graduated via WP11 Academic Year Rollover",
          })
          .onConflictDoNothing();
        graduatedCount++;
      } else {
        // Continuing student: update in-place preserving penNumber, apaarId, udiseEnrolledUnder, consents;
        // reset rollNumber and transfer attendance windows for clean WP4 75% computation in new year
        await tx
          .update(students)
          .set({
            academicYearId: cloned.toYearId,
            currentClassId: mappedTargetClassId ?? stu.currentClassId,
            currentSectionId: mappedTargetSectionId ?? stu.currentSectionId,
            streamId: existingDec?.targetStreamId ?? stu.streamId ?? null,
            rollNumber: null,
            rollNumberStatus: "PROVISIONAL",
            effectiveFromDate: null,
            previousSchoolDaysPresent: 0,
            previousSchoolWorkingDays: 0,
            updatedAt: now,
          })
          .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

        if (mappedTargetClassId && mappedTargetSectionId) {
          await tx
            .insert(studentClassHistory)
            .values({
              studentId: stu.id,
              schoolId,
              academicYearId: cloned.toYearId,
              classId: mappedTargetClassId,
              sectionId: mappedTargetSectionId,
              rollNumber: null,
              promotionStatus: "ENROLLED",
            })
            .onConflictDoNothing();
        }
        promotedCount++;
      }
    }

    // Step 3: FINANCE (idempotent carry-forwards + new-year invoices + RTE statutory exemption)
    const unpaidPrior = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, schoolId),
        eq(feeInvoices.academicYearId, run.fromYearId),
        isNull(feeInvoices.deletedAt),
        inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
      ),
      columns: { studentId: true, balanceAmount: true },
    });

    const unpaidByStudent = new Map<string, bigint>();
    for (const inv of unpaidPrior) {
      const bal = toPaise(inv.balanceAmount || "0");
      if (bal > 0n) {
        unpaidByStudent.set(
          inv.studentId,
          (unpaidByStudent.get(inv.studentId) ?? 0n) + bal,
        );
      }
    }

    let carryForwardsCount = 0;
    let newInvoicesCount = 0;

    for (const [stuId, duePaise] of unpaidByStudent.entries()) {
      const cfRes = await createCarryForwardEntryAndInvoice({
        schoolId,
        studentId: stuId,
        fromAcademicYearId: run.fromYearId,
        toAcademicYearId: cloned.toYearId,
        duePaise: Number(duePaise),
        actorUserId: actor.userId,
        invoiceNumber: `CF-${run.id.slice(0, 6).toUpperCase()}-${stuId.slice(0, 6).toUpperCase()}`,
        tx,
      });
      if (cfRes.created) {
        carryForwardsCount++;
        if (cfRes.openingInvoice) {
          newInvoicesCount++;
        }
      }
    }

    const rolloverVouchersMap: Record<string, string> = {
      ...(((run.idMapJson as any)?.rolloverVouchers as Record<string, string> | undefined) || {}),
    };
    const rolloverClaimsMap: Record<string, string> = {
      ...(((run.idMapJson as any)?.rolloverClaims as Record<string, string> | undefined) || {}),
    };
    const createdFeeVoucherSink: Array<{ voucherId: string; sourceId: string }> = [];

    for (const stu of activeStudents) {
      if (stu.rteApplicant) {
        const rteRes = await applyRteStatutoryExemption(schoolId, stu.id, tx);
        if (rteRes?.claimId) {
          rolloverClaimsMap[rteRes.claimId] = stu.id;
          if (rteRes.voucherId) {
            rolloverVouchersMap[rteRes.voucherId] = rteRes.claimId;
          }
        }
      }
      newInvoicesCount += await autoAssignFeeStructuresToStudent(
        stu.id,
        tx,
        schoolId,
        undefined,
        createdFeeVoucherSink,
      );
    }

    for (const v of createdFeeVoucherSink) {
      rolloverVouchersMap[v.voucherId] = v.sourceId;
    }

    // Step 4: SWITCH_AND_LOCK + activate WP12a pendingBoardSwitch if scheduled for toYearId
    await tx
      .update(academicYears)
      .set({
        isActive: false,
        isLocked: true,
        lockedAt: now,
        lockedById: actor.userId,
        lockReason: "ROLLOVER",
        updatedAt: now,
      })
      .where(
        and(
          eq(academicYears.id, run.fromYearId),
          eq(academicYears.schoolId, schoolId),
        ),
      );

    await tx
      .update(academicYears)
      .set({ isActive: true, updatedAt: now })
      .where(
        and(
          eq(academicYears.id, cloned.toYearId),
          eq(academicYears.schoolId, schoolId),
        ),
      );

    let boardSwitchActivated = false;
    const manifest = (schoolRow?.provisioningManifest ?? {}) as Record<
      string,
      unknown
    >;
    const pendingSwitch = manifest.pendingBoardSwitch as
      | { targetAcademicYearId?: string; toBoard?: SchoolBoard }
      | undefined;

    if (
      pendingSwitch?.toBoard &&
      (!pendingSwitch.targetAcademicYearId ||
        pendingSwitch.targetAcademicYearId === cloned.toYearId)
    ) {
      await tx
        .update(boardProfiles)
        .set({ isActive: false, updatedAt: now })
        .where(
          and(
            eq(boardProfiles.schoolId, schoolId),
            eq(boardProfiles.isActive, true),
          ),
        );

      await tx
        .update(boardProfiles)
        .set({ isActive: true, updatedAt: now })
        .where(
          and(
            eq(boardProfiles.schoolId, schoolId),
            eq(boardProfiles.board, pendingSwitch.toBoard),
          ),
        );

      const { pendingBoardSwitch: _cleared, ...restManifest } = manifest;
      await tx
        .update(schools)
        .set({
          board: pendingSwitch.toBoard,
          provisioningManifest: restManifest,
          updatedAt: now,
        })
        .where(eq(schools.id, schoolId));
      boardSwitchActivated = true;
    }

    await tx
      .update(rolloverRuns)
      .set({
        status: "COMPLETED",
        idMapJson: {
          ...((run.idMapJson as Record<string, unknown> | undefined) || {}),
          ...cloned.idMap,
          rolloverVouchers: rolloverVouchersMap,
          rolloverClaims: rolloverClaimsMap,
        },
        updatedAt: now,
      })
      .where(eq(rolloverRuns.id, run.id));

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: run.id,
      eventType: "AcademicYearSwitchedEvent",
      payload: {
        runId: run.id,
        fromYearId: run.fromYearId,
        toYearId: cloned.toYearId,
        toYearLabel: cfg.toYearLabel || "",
        promotedCount,
        graduatedCount,
        switchedById: actor.userId,
        boardSwitchActivated,
      },
      status: "PENDING",
    });

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "rollover_runs",
      recordId: run.id,
      purposeId: "wp11_rollover_complete",
      ipAddress: "0.0.0.0",
      userAgent: "RolloverEngine",
      metadata: {
        toYearId: cloned.toYearId,
        promotedCount,
        graduatedCount,
        carryForwardsCount,
        newInvoicesCount,
        boardSwitchActivated,
      },
    });

    return {
      runId: run.id,
      toYearId: cloned.toYearId,
      promotedCount,
      graduatedCount,
      carryForwardsCount,
      newInvoicesCount,
      boardSwitchActivated,
    };
  });
}

/**
 * Safe rollback guarded strictly to PRINCIPAL | SUPER_ADMIN with typed new-year confirmation.
 * Fails closed if toYear already has any fee_payments, vouchers, or student_attendance rows.
 */
export async function rollbackRolloverRun(
  schoolId: string,
  runId: string,
  confirmNewYearLabel: string,
  actor: RolloverActor,
) {
  assertPrincipalOrSuperAdmin(actor.role, "roll back an academic year rollover");

  return withTenant(schoolId, async (tx) => {
    const run = await tx.query.rolloverRuns.findFirst({
      where: and(
        eq(rolloverRuns.id, runId),
        eq(rolloverRuns.schoolId, schoolId),
      ),
    });
    if (!run || !run.toYearId) throw new Error("Rollover run or target year not found.");

    const toYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.id, run.toYearId),
        eq(academicYears.schoolId, schoolId),
      ),
    });
    if (!toYear || toYear.label !== confirmNewYearLabel.trim()) {
      throw new Error("Typed confirmation does not match target academic year label.");
    }

    if (run.status === "ROLLED_BACK") {
      return { rolledBackStudents: 0, status: "ROLLED_BACK" as const };
    }

    // Fail-closed guard if live operations occurred in toYear
    const existingPaymentsRows = await tx
      .select({ id: feePayments.id })
      .from(feePayments)
      .innerJoin(feeInvoices, eq(feePayments.feeInvoiceId, feeInvoices.id))
      .where(
        and(
          eq(feePayments.schoolId, schoolId),
          eq(feeInvoices.academicYearId, toYear.id),
        ),
      )
      .limit(1);

    const existingAttendance = await tx.query.studentAttendance.findFirst({
      where: and(
        eq(studentAttendance.schoolId, schoolId),
        eq(studentAttendance.academicYearId, toYear.id),
      ),
      columns: { id: true },
    });

    if (existingAttendance || existingPaymentsRows.length > 0) {
      throw new Error(
        "ROLLBACK_BLOCKED: Target academic year already has live financial vouchers, fee payments, or attendance records.",
      );
    }

    const snapshots = await tx.query.rolloverStudentDecisions.findMany({
      where: and(
        eq(rolloverStudentDecisions.runId, run.id),
        eq(rolloverStudentDecisions.schoolId, schoolId),
      ),
    });
    const runStudentIds = new Set(snapshots.map((s) => s.studentId));

    const toYearClaimRows = await tx
      .select({
        id: rteReimbursementClaims.id,
        studentId: rteReimbursementClaims.studentId,
        claimStatus: rteReimbursementClaims.claimStatus,
      })
      .from(rteReimbursementClaims)
      .where(
        and(
          eq(rteReimbursementClaims.schoolId, schoolId),
          eq(rteReimbursementClaims.academicYearId, toYear.id),
        ),
      );
    if (toYearClaimRows.some((c) => c.claimStatus !== "ACCRUED")) {
      throw new Error(
        "ROLLBACK_BLOCKED: Target academic year has RTE claims already submitted or settled with state authorities.",
      );
    }
    const toYearAccruedClaimById = new Map(toYearClaimRows.map((c) => [c.id, c]));

    const toYearInvoiceRows = await tx
      .select({
        id: feeInvoices.id,
        studentId: feeInvoices.studentId,
        paidAmount: feeInvoices.paidAmount,
        status: feeInvoices.status,
      })
      .from(feeInvoices)
      .where(
        and(
          eq(feeInvoices.schoolId, schoolId),
          eq(feeInvoices.academicYearId, toYear.id),
        ),
      );
    if (
      toYearInvoiceRows.some(
        (inv) =>
          toPaise(inv.paidAmount || "0") > 0n ||
          (inv.status !== "PENDING" && inv.status !== "CANCELLED"),
      )
    ) {
      throw new Error(
        "ROLLBACK_BLOCKED: Target academic year already has settled or modified fee invoices.",
      );
    }
    const toYearUnpaidInvoiceById = new Map(toYearInvoiceRows.map((inv) => [inv.id, inv]));

    const toYearVouchers = await tx.query.vouchers.findMany({
      where: and(
        eq(vouchers.schoolId, schoolId),
        eq(vouchers.academicYearId, toYear.id),
      ),
      columns: {
        id: true,
        voucherNumber: true,
        voucherDate: true,
        voucherType: true,
        sourceType: true,
        sourceId: true,
        status: true,
        reversedVoucherId: true,
      },
    });

    const unpostedVoidVoucherIds: string[] = [];
    const postedReversalVouchers: Array<{ id: string; voucherDate: string }> = [];

    if (toYearVouchers.length > 0) {
      const candidateIds = toYearVouchers.map((v) => v.id);

      // Block if any voucher has bank reconciliation (RECONCILED/DISPUTED) or external instrument/fee linkage
      const reconciledLedgerRows = await tx
        .select({ voucherId: accountLedgerTransactions.voucherId })
        .from(accountLedgerTransactions)
        .where(
          and(
            eq(accountLedgerTransactions.schoolId, schoolId),
            inArray(accountLedgerTransactions.voucherId, candidateIds),
            ne(accountLedgerTransactions.bankReconciliationStatus, "UNRECONCILED"),
          ),
        );
      if (reconciledLedgerRows.length > 0) {
        throw new Error(
          "ROLLBACK_BLOCKED: Target academic year has bank-reconciled or disputed ledger transactions.",
        );
      }

      const linkedCheques = await tx
        .select({ id: chequeInstruments.id })
        .from(chequeInstruments)
        .where(
          and(
            eq(chequeInstruments.schoolId, schoolId),
            inArray(chequeInstruments.voucherId, candidateIds),
          ),
        )
        .limit(1);
      if (linkedCheques.length > 0) {
        throw new Error(
          "ROLLBACK_BLOCKED: Target academic year has cheques/PDC instruments tied to financial vouchers.",
        );
      }

      const linkedAdmissions = await tx
        .select({ id: admissionApplications.id })
        .from(admissionApplications)
        .where(
          and(
            eq(admissionApplications.schoolId, schoolId),
            inArray(admissionApplications.registrationFeeVoucherId, candidateIds),
          ),
        )
        .limit(1);
      const linkedBoards = await tx
        .select({ id: boardRegistrations.id })
        .from(boardRegistrations)
        .where(
          and(
            eq(boardRegistrations.schoolId, schoolId),
            inArray(boardRegistrations.feeVoucherId, candidateIds),
          ),
        )
        .limit(1);
      if (linkedAdmissions.length > 0 || linkedBoards.length > 0) {
        throw new Error(
          "ROLLBACK_BLOCKED: Target academic year has admission or board-exam financial vouchers.",
        );
      }

      // Query ledger counts per candidate voucher sequentially to verify unposted vs posted
      const ledgerRows = await tx
        .select({ voucherId: accountLedgerTransactions.voucherId })
        .from(accountLedgerTransactions)
        .where(
          and(
            eq(accountLedgerTransactions.schoolId, schoolId),
            inArray(accountLedgerTransactions.voucherId, candidateIds),
          ),
        );
      const vouchersWithLedger = new Set(
        ledgerRows
          .map((r) => r.voucherId)
          .filter((id): id is string => Boolean(id)),
      );

      // Build exclusive run ownership map + previously rolled-back rollover run voucher history for idempotency
      const runOwnedVouchers: Record<string, string> = {
        ...(((run.idMapJson as any)?.rolloverVouchers as Record<string, string> | undefined) || {}),
      };
      const priorRolledBackRuns = await tx.query.rolloverRuns.findMany({
        where: and(
          eq(rolloverRuns.schoolId, schoolId),
          eq(rolloverRuns.toYearId, toYear.id),
          eq(rolloverRuns.status, "ROLLED_BACK"),
        ),
        columns: { idMapJson: true },
      });
      const priorRolledBackVoucherIds = new Set<string>();
      for (const pr of priorRolledBackRuns) {
        const rv = ((pr.idMapJson as any)?.rolloverVouchers || {}) as Record<string, string>;
        for (const vid of Object.keys(rv)) {
          priorRolledBackVoucherIds.add(vid);
        }
      }

      const voucherById = new Map(toYearVouchers.map((v) => [v.id, v]));
      const reversalByTargetId = new Map<string, (typeof toYearVouchers)[number]>();
      for (const v of toYearVouchers) {
        if (v.reversedVoucherId) {
          reversalByTargetId.set(v.reversedVoucherId, v);
        }
      }

      const isOwnedByCurrentRun = (v: (typeof toYearVouchers)[number]): boolean => {
        if (!v.sourceId) return false;
        if (!Object.prototype.hasOwnProperty.call(runOwnedVouchers, v.id)) return false;
        if (runOwnedVouchers[v.id] !== v.sourceId) return false;

        if (v.sourceType === "RTE_REIMBURSEMENT" && v.voucherType === "JOURNAL") {
          const claim = toYearAccruedClaimById.get(v.sourceId);
          return Boolean(claim && claim.claimStatus === "ACCRUED" && runStudentIds.has(claim.studentId));
        }
        if (
          (v.sourceType === "FEE_PAYMENT" || v.sourceType === "LATE_FEE_ACCRUAL") &&
          (v.voucherType === "SALES" || v.voucherType === "DEBIT_NOTE")
        ) {
          const inv = toYearUnpaidInvoiceById.get(v.sourceId);
          return Boolean(
            inv &&
              toPaise(inv.paidAmount || "0") === 0n &&
              inv.status === "PENDING" &&
              runStudentIds.has(inv.studentId),
          );
        }
        return false;
      };

      const isAlreadyReversedRolloverOriginal = (v: (typeof toYearVouchers)[number]): boolean => {
        if (v.status !== "CANCELLED") return false;
        const ownedHistorically =
          Object.prototype.hasOwnProperty.call(runOwnedVouchers, v.id) ||
          priorRolledBackVoucherIds.has(v.id);
        if (!ownedHistorically) return false;
        if (!vouchersWithLedger.has(v.id)) return true; // voided unposted
        const rev = reversalByTargetId.get(v.id);
        return Boolean(
          rev &&
            rev.status === "POSTED" &&
            rev.sourceType === "ADJUSTMENT" &&
            rev.reversedVoucherId === v.id,
        );
      };

      const UNPOSTED_STATUSES = new Set(["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED"]);

      for (const v of toYearVouchers) {
        if (isAlreadyReversedRolloverOriginal(v)) {
          continue;
        }
        if (
          v.status === "POSTED" &&
          v.sourceType === "ADJUSTMENT" &&
          v.reversedVoucherId
        ) {
          const targetOrig = voucherById.get(v.reversedVoucherId);
          if (targetOrig && isAlreadyReversedRolloverOriginal(targetOrig)) {
            continue;
          }
        }
        if (
          UNPOSTED_STATUSES.has(v.status) &&
          !vouchersWithLedger.has(v.id) &&
          !reversalByTargetId.has(v.id) &&
          isOwnedByCurrentRun(v)
        ) {
          unpostedVoidVoucherIds.push(v.id);
          continue;
        }
        if (
          v.status === "POSTED" &&
          v.reversedVoucherId === null &&
          !reversalByTargetId.has(v.id) &&
          isOwnedByCurrentRun(v)
        ) {
          postedReversalVouchers.push({ id: v.id, voucherDate: String(v.voucherDate) });
          continue;
        }

        throw new Error(
          "ROLLBACK_BLOCKED: Target academic year already has live financial vouchers, fee payments, or attendance records.",
        );
      }
    }

    const now = new Date();
    // 1. Reverse or void ONLY verified run-owned system accrual vouchers using supported accounting lifecycle (never delete)
    for (const voidId of unpostedVoidVoucherIds) {
      await tx
        .update(vouchers)
        .set({ status: "CANCELLED", updatedAt: now })
        .where(and(eq(vouchers.id, voidId), eq(vouchers.schoolId, schoolId)));
      await tx.insert(auditLogs).values({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "admin@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "vouchers",
        recordId: voidId,
        purposeId: "rollover_voucher_void",
        ipAddress: "0.0.0.0",
        userAgent: "RolloverEngine",
        metadata: {
          runId: run.id,
          toYearId: toYear.id,
          newStatus: "CANCELLED",
        },
      });
    }

    for (const rv of postedReversalVouchers) {
      await cancelPostedVoucherInTx(
        tx,
        schoolId,
        rv.id,
        `Rollover rollback (${toYear.label}) for run ${run.id}`,
        actor,
        rv.voucherDate,
      );
    }
    const gradStudentIds: string[] = [];
    for (const snap of snapshots) {
      if (snap.isGraduating) gradStudentIds.push(snap.studentId);
      await tx
        .update(students)
        .set({
          academicYearId: run.fromYearId,
          currentClassId: snap.previousClassId ?? null,
          currentSectionId: snap.previousSectionId ?? null,
          streamId: snap.previousStreamId ?? null,
          rollNumber: snap.previousRollNumber ?? null,
          isActive: snap.previousStatus ?? true,
          leavingDate: null,
          leavingReason: null,
          effectiveFromDate: snap.previousEffectiveFromDate ?? null,
          updatedAt: now,
        })
        .where(
          and(eq(students.id, snap.studentId), eq(students.schoolId, schoolId)),
        );
    }

    // Revert student_class_history, alumni, fee_carry_forwards, and un-paid toYear invoices
    await tx
      .delete(studentClassHistory)
      .where(
        and(
          eq(studentClassHistory.schoolId, schoolId),
          eq(studentClassHistory.academicYearId, toYear.id),
        ),
      );

    await tx
      .update(studentClassHistory)
      .set({
        promotionStatus: "ENROLLED",
        udiseProgressionStatus: null,
        attendanceDaysInSession: null,
        finalMarksPercentage: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(studentClassHistory.schoolId, schoolId),
          eq(studentClassHistory.academicYearId, run.fromYearId),
        ),
      );

    if (gradStudentIds.length > 0) {
      await tx
        .delete(alumni)
        .where(
          and(
            eq(alumni.schoolId, schoolId),
            inArray(alumni.studentId, gradStudentIds),
          ),
        );
    }

    await tx
      .delete(feeCarryForwards)
      .where(
        and(
          eq(feeCarryForwards.schoolId, schoolId),
          eq(feeCarryForwards.toAcademicYearId, toYear.id),
        ),
      );

    await tx
      .delete(rteReimbursementClaims)
      .where(
        and(
          eq(rteReimbursementClaims.schoolId, schoolId),
          eq(rteReimbursementClaims.academicYearId, toYear.id),
        ),
      );

    await tx
      .delete(feeConcessions)
      .where(
        and(
          eq(feeConcessions.schoolId, schoolId),
          eq(feeConcessions.academicYearId, toYear.id),
        ),
      );

    await tx
      .delete(feeInvoices)
      .where(
        and(
          eq(feeInvoices.schoolId, schoolId),
          eq(feeInvoices.academicYearId, toYear.id),
        ),
      );

    await tx
      .update(academicYears)
      .set({ isActive: true, isLocked: false, lockReason: null, updatedAt: now })
      .where(
        and(
          eq(academicYears.id, run.fromYearId),
          eq(academicYears.schoolId, schoolId),
        ),
      );

    await tx
      .update(academicYears)
      .set({ isActive: false, updatedAt: now })
      .where(
        and(eq(academicYears.id, toYear.id), eq(academicYears.schoolId, schoolId)),
      );

    await tx
      .update(rolloverRuns)
      .set({ status: "ROLLED_BACK", updatedAt: now })
      .where(eq(rolloverRuns.id, run.id));

    return { rolledBackStudents: snapshots.length, status: "ROLLED_BACK" as const };
  });
}

/**
 * Generates sanitized UDISE+ Student Progression XLSX (`numFmt = '@'` on IDs, zero prohibited PII).
 */
export async function exportUdiseProgressionXlsx(
  rows: Array<{
    admissionNumber: string;
    penNumber: string | null;
    apaarIdIfConsented: string | null;
    udiseProgressionCode: string;
    udiseProgressionStatus: UdiseProgressionStatus;
    attendanceDaysInSession: number | null;
    finalMarksPercentage: number | null;
    successiveSchoolUdiseCode?: string | null;
  }>,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("UDISE+ Student Progression");
  ws.addRow([
    "Admission No",
    "UDISE+ PEN (11-Digit)",
    "APAAR ID (Consented)",
    "Progression Code",
    "UDISE+ Progression Status",
    "Attendance Days (0-300)",
    "Final Marks %",
    "Successive School UDISE",
  ]);

  for (const r of rows) {
    const cleanMetrics = sanitizeUdiseProgressionMetrics(
      r.udiseProgressionStatus,
      r.attendanceDaysInSession,
      r.finalMarksPercentage,
    );
    const row = ws.addRow([
      sanitizeForSpreadsheet(r.admissionNumber),
      sanitizeForSpreadsheet(r.penNumber || ""),
      sanitizeForSpreadsheet(r.apaarIdIfConsented || ""),
      sanitizeForSpreadsheet(r.udiseProgressionCode),
      sanitizeForSpreadsheet(r.udiseProgressionStatus),
      cleanMetrics.attendanceDaysInSession ?? "",
      cleanMetrics.finalMarksPercentage ?? "",
      sanitizeForSpreadsheet(r.successiveSchoolUdiseCode || ""),
    ]);
    row.getCell(2).numFmt = "@";
    row.getCell(3).numFmt = "@";
    row.getCell(8).numFmt = "@";
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}
