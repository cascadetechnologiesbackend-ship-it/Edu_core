import { db } from "@schoolmitra/database";
import {
  exams,
  examSchedules,
  examAdmitCardSettings,
  examAdmitCardHolds,
  feeInvoices,
  studentAttendance,
  students,
  users,
  auditLogs,
  domainEvents,
  type AdmitCardHoldCategory,
  type AttendanceCondonationStatus,
} from "@schoolmitra/database/schema";
import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { withTenant, type TenantTransaction } from "./tenant";
import { canCondoneExamAttendance } from "./examPermissions";

export const ELIGIBILITY_BATCH_CHUNK_SIZE = 50;

export type HallTicketEligibilityErrorCode =
  | "EXAM_NOT_FOUND"
  | "STUDENT_NOT_FOUND"
  | "PRINCIPAL_ONLY_CONDONATION"
  | "BOARD_EXAM_REQUIRES_BOARD_REF"
  | "CONDONATION_REF_REQUIRED";

export class HallTicketEligibilityError extends Error {
  public readonly code: HallTicketEligibilityErrorCode;
  public readonly statusCode: number;

  constructor(
    code: HallTicketEligibilityErrorCode,
    message: string,
    statusCode = 400,
  ) {
    super(message);
    this.name = "HallTicketEligibilityError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface ActiveHoldSummary {
  id: string;
  holdCategory: AdmitCardHoldCategory;
  reason: string;
  condonationStatus: AttendanceCondonationStatus;
  condonationRef: string | null;
  attendancePercentage: number | null;
}

export interface HallTicketEligibilityResult {
  studentId: string;
  admissionNumber: string | null;
  eligible: boolean;
  blockedReasons: string[];
  blockedCategories: AdmitCardHoldCategory[];
  watermarkTexts: string[];
  feeLockMode: "OFF" | "SOFT" | "HARD";
  unpaidBalance: number;
  feeLockThreshold: number;
  attendanceLockMode: "OFF" | "SOFT" | "HARD";
  minAttendancePct: number;
  attendancePercentage: number | null;
  attendanceStatus:
    | "OK"
    | "BELOW_THRESHOLD"
    | "CONDONED"
    | "NO_ATTENDANCE_DATA";
  totalDaysPresent: number;
  totalWorkingDays: number;
  condonationStatus: AttendanceCondonationStatus;
  condonationRef: string | null;
  activeHolds: ActiveHoldSummary[];
  hasReleasedFeeOverride: boolean;
}

export interface EvaluateEligibilityOptions {
  persistHolds?: boolean | undefined;
  actorUserId?: string | undefined;
  asOfDate?: string | undefined; // YYYY-MM-DD attendance & effectiveFrom cutoff
  chunkSize?: number | undefined;
  tx?: TenantTransaction | undefined;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatDateOnly(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  if (typeof val === "string") return val.slice(0, 10);
  return val.toISOString().slice(0, 10);
}

/**
 * Batched hall-ticket eligibility engine (Gate A Fees + Gate B Cumulative 75% Attendance + Manual Holds).
 * Processes candidate students in chunks of 50 to prevent N+1 queries and bound query parameter sizes.
 */
export async function evaluateHallTicketEligibilityBatch(
  schoolId: string,
  examId: string,
  studentIds: string[],
  opts: EvaluateEligibilityOptions = {},
): Promise<Map<string, HallTicketEligibilityResult>> {
  const uniqueStudentIds = Array.from(new Set(studentIds.filter(Boolean)));
  const results = new Map<string, HallTicketEligibilityResult>();
  if (uniqueStudentIds.length === 0) {
    return results;
  }

  const run = async (tx: TenantTransaction) => {
    const exam = await tx.query.exams.findFirst({
      where: and(
        eq(exams.id, examId),
        eq(exams.schoolId, schoolId),
        isNull(exams.deletedAt),
      ),
      columns: {
        id: true,
        schoolId: true,
        academicYearId: true,
        name: true,
        startDate: true,
        endDate: true,
        isBoardExam: true,
      },
    });

    if (!exam) {
      throw new HallTicketEligibilityError(
        "EXAM_NOT_FOUND",
        "Exam not found in this school.",
        404,
      );
    }

    const settings = await tx.query.examAdmitCardSettings.findFirst({
      where: and(
        eq(examAdmitCardSettings.schoolId, schoolId),
        eq(examAdmitCardSettings.examId, examId),
      ),
    });

    const earliestSchedule = await tx.query.examSchedules.findFirst({
      where: and(
        eq(examSchedules.schoolId, schoolId),
        eq(examSchedules.examId, examId),
      ),
      orderBy: [asc(examSchedules.examDate)],
      columns: { examDate: true },
    });

    const todayIso = new Date().toISOString().slice(0, 10);
    const cutoffDate =
      opts.asOfDate?.slice(0, 10) ||
      earliestSchedule?.examDate ||
      todayIso;
    const cutoffDateObj = new Date(`${cutoffDate}T23:59:59.999Z`);

    const feeLockMode = (settings?.feeLockMode ?? "OFF") as
      | "OFF"
      | "SOFT"
      | "HARD";
    const feeThreshold = parseFloat(settings?.feeLockThresholdAmount ?? "0") || 0;
    const attendanceLockMode = (settings?.attendanceLockMode ?? "OFF") as
      | "OFF"
      | "SOFT"
      | "HARD";
    const minAttendancePct =
      settings?.minAttendancePct != null
        ? parseFloat(settings.minAttendancePct)
        : 75;

    let resolvedPlacedById = opts.actorUserId ?? null;
    if (opts.persistHolds && !resolvedPlacedById) {
      const fallbackUser = await tx.query.users.findFirst({
        where: and(eq(users.schoolId, schoolId), eq(users.isActive, true)),
        columns: { id: true },
      });
      resolvedPlacedById = fallbackUser?.id ?? null;
    }

    const chunkSize = Math.max(
      1,
      Math.min(100, opts.chunkSize ?? ELIGIBILITY_BATCH_CHUNK_SIZE),
    );

    for (let i = 0; i < uniqueStudentIds.length; i += chunkSize) {
      const chunk = uniqueStudentIds.slice(i, i + chunkSize);

      const [studentRows, invoiceRows, attendanceRows, holdRows] =
        await Promise.all([
          tx.query.students.findMany({
            where: and(
              eq(students.schoolId, schoolId),
              inArray(students.id, chunk),
              isNull(students.deletedAt),
            ),
            columns: {
              id: true,
              admissionNumber: true,
              academicYearId: true,
              effectiveFromDate: true,
              previousSchoolDaysPresent: true,
              previousSchoolWorkingDays: true,
            },
          }),
          tx.query.feeInvoices.findMany({
            where: and(
              eq(feeInvoices.schoolId, schoolId),
              inArray(feeInvoices.studentId, chunk),
              inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
            ),
            columns: {
              studentId: true,
              balanceAmount: true,
            },
          }),
          tx.query.studentAttendance.findMany({
            where: and(
              eq(studentAttendance.schoolId, schoolId),
              inArray(studentAttendance.studentId, chunk),
              eq(studentAttendance.academicYearId, exam.academicYearId),
              isNull(studentAttendance.periodId),
              lte(studentAttendance.attendanceDate, cutoffDateObj),
            ),
            columns: {
              studentId: true,
              attendanceDate: true,
              status: true,
            },
          }),
          tx.query.examAdmitCardHolds.findMany({
            where: and(
              eq(examAdmitCardHolds.schoolId, schoolId),
              eq(examAdmitCardHolds.examId, examId),
              inArray(examAdmitCardHolds.studentId, chunk),
            ),
          }),
        ]);

      const studentById = new Map(studentRows.map((s) => [s.id, s]));

      const balanceByStudent = new Map<string, number>();
      for (const inv of invoiceRows) {
        const prev = balanceByStudent.get(inv.studentId) ?? 0;
        const amt = parseFloat(String(inv.balanceAmount || "0")) || 0;
        balanceByStudent.set(inv.studentId, prev + amt);
      }

      const attendanceByStudent = new Map<
        string,
        typeof attendanceRows
      >();
      for (const row of attendanceRows) {
        const list = attendanceByStudent.get(row.studentId) ?? [];
        list.push(row);
        attendanceByStudent.set(row.studentId, list);
      }

      const holdsByStudent = new Map<string, typeof holdRows>();
      for (const h of holdRows) {
        const list = holdsByStudent.get(h.studentId) ?? [];
        list.push(h);
        holdsByStudent.set(h.studentId, list);
      }

      const holdsToUpsert: {
        schoolId: string;
        examId: string;
        studentId: string;
        holdCategory: AdmitCardHoldCategory;
        attendancePercentage: string | null;
        reason: string;
        placedById: string;
      }[] = [];

      for (const sid of chunk) {
        const stu = studentById.get(sid);
        if (!stu) continue;

        const effectiveFrom = formatDateOnly(stu.effectiveFromDate);
        const unpaidBalance = round2(balanceByStudent.get(sid) ?? 0);
        const stuAttendance = attendanceByStudent.get(sid) ?? [];
        const stuHolds = holdsByStudent.get(sid) ?? [];

        let currentPresent = 0;
        let currentWorking = 0;
        for (const att of stuAttendance) {
          const attDateStr = formatDateOnly(att.attendanceDate);
          if (effectiveFrom && attDateStr && attDateStr < effectiveFrom) {
            continue;
          }
          if (att.status === "HOLIDAY") continue;
          currentWorking += 1;
          if (att.status === "PRESENT" || att.status === "LATE") {
            currentPresent += 1;
          } else if (att.status === "HALF_DAY") {
            currentPresent += 0.5;
          }
        }

        const totalDaysPresent =
          (stu.previousSchoolDaysPresent ?? 0) + currentPresent;
        const totalWorkingDays =
          (stu.previousSchoolWorkingDays ?? 0) + currentWorking;
        const attendancePercentage =
          totalWorkingDays > 0
            ? round2((totalDaysPresent / totalWorkingDays) * 100)
            : null;

        const feeHoldRow = stuHolds.find((h) => h.holdCategory === "FEE_DUES");
        const attHoldRow = stuHolds.find(
          (h) => h.holdCategory === "ATTENDANCE_BELOW_75",
        );
        const otherHolds = stuHolds.filter((h) => h.holdCategory === "OTHER");

        const blockedReasons: string[] = [];
        const blockedCategories: AdmitCardHoldCategory[] = [];
        const watermarkTexts: string[] = [];

        // Gate A: Fee Lock
        const hasReleasedFeeOverride = Boolean(feeHoldRow?.releasedAt);
        const hasActiveManualFeeHold = Boolean(
          feeHoldRow && !feeHoldRow.releasedAt,
        );
        const feeExceeded = unpaidBalance > feeThreshold;

        if (hasActiveManualFeeHold) {
          blockedCategories.push("FEE_DUES");
          blockedReasons.push(
            feeHoldRow?.reason ||
              `Fee dues hold: pending balance ₹${unpaidBalance.toFixed(2)}`,
          );
        } else if (feeExceeded && !hasReleasedFeeOverride) {
          if (feeLockMode === "HARD") {
            const msg = `Pending fee balance ₹${unpaidBalance.toFixed(2)} exceeds threshold ₹${feeThreshold.toFixed(2)}`;
            blockedCategories.push("FEE_DUES");
            blockedReasons.push(msg);
            if (opts.persistHolds && resolvedPlacedById) {
              holdsToUpsert.push({
                schoolId,
                examId,
                studentId: sid,
                holdCategory: "FEE_DUES",
                attendancePercentage:
                  attendancePercentage != null
                    ? attendancePercentage.toFixed(2)
                    : null,
                reason: msg,
                placedById: resolvedPlacedById,
              });
            }
          } else if (feeLockMode === "SOFT") {
            watermarkTexts.push("DUES PENDING");
          }
        }

        // Gate B: 75% Cumulative Attendance Gate
        let attendanceStatus: HallTicketEligibilityResult["attendanceStatus"] =
          attendancePercentage === null ? "NO_ATTENDANCE_DATA" : "OK";
        const condonationStatus: AttendanceCondonationStatus =
          attHoldRow?.condonationStatus ?? "NONE";
        const condonationRef = attHoldRow?.condonationRef ?? null;

        const hasValidCondonation = Boolean(
          attHoldRow &&
            attHoldRow.releasedAt &&
            ((!exam.isBoardExam &&
              condonationStatus === "SCHOOL_INTERNAL_APPROVED") ||
              (condonationStatus === "BOARD_CONDONATION_REF_LOGGED" &&
                Boolean(condonationRef?.trim()))),
        );

        const belowAttendanceThreshold =
          attendancePercentage !== null &&
          attendancePercentage < minAttendancePct;

        if (hasValidCondonation) {
          attendanceStatus = "CONDONED";
        } else if (attHoldRow && !attHoldRow.releasedAt) {
          attendanceStatus = "BELOW_THRESHOLD";
          if (attendanceLockMode !== "OFF") {
            blockedCategories.push("ATTENDANCE_BELOW_75");
            blockedReasons.push(
              attHoldRow.reason ||
                `Attendance below ${minAttendancePct.toFixed(0)}% threshold`,
            );
          }
        } else if (belowAttendanceThreshold) {
          attendanceStatus = "BELOW_THRESHOLD";
          if (attendanceLockMode === "HARD") {
            const msg = `Attendance ${attendancePercentage.toFixed(2)}% is below required ${minAttendancePct.toFixed(2)}% (${totalDaysPresent}/${totalWorkingDays} days)`;
            blockedCategories.push("ATTENDANCE_BELOW_75");
            blockedReasons.push(msg);
            if (opts.persistHolds && resolvedPlacedById) {
              holdsToUpsert.push({
                schoolId,
                examId,
                studentId: sid,
                holdCategory: "ATTENDANCE_BELOW_75",
                attendancePercentage: attendancePercentage.toFixed(2),
                reason: msg,
                placedById: resolvedPlacedById,
              });
            }
          } else if (attendanceLockMode === "SOFT") {
            watermarkTexts.push(
              `ATTENDANCE BELOW ${minAttendancePct.toFixed(0)}%`,
            );
          }
        }

        // Gate C: Manual OTHER holds
        for (const oh of otherHolds) {
          if (!oh.releasedAt) {
            blockedCategories.push("OTHER");
            blockedReasons.push(oh.reason);
          }
        }

        const activeHolds: ActiveHoldSummary[] = stuHolds
          .filter((h) => !h.releasedAt)
          .map((h) => ({
            id: h.id,
            holdCategory: h.holdCategory,
            reason: h.reason,
            condonationStatus: h.condonationStatus,
            condonationRef: h.condonationRef ?? null,
            attendancePercentage:
              h.attendancePercentage != null
                ? parseFloat(h.attendancePercentage)
                : null,
          }));

        results.set(sid, {
          studentId: sid,
          admissionNumber: stu.admissionNumber,
          eligible: blockedReasons.length === 0,
          blockedReasons,
          blockedCategories: Array.from(new Set(blockedCategories)),
          watermarkTexts,
          feeLockMode,
          unpaidBalance,
          feeLockThreshold: feeThreshold,
          attendanceLockMode,
          minAttendancePct,
          attendancePercentage,
          attendanceStatus,
          totalDaysPresent,
          totalWorkingDays,
          condonationStatus,
          condonationRef,
          activeHolds,
          hasReleasedFeeOverride,
        });
      }

      if (opts.persistHolds && holdsToUpsert.length > 0) {
        await tx
          .insert(examAdmitCardHolds)
          .values(
            holdsToUpsert.map((h) => ({
              schoolId: h.schoolId,
              examId: h.examId,
              studentId: h.studentId,
              holdCategory: h.holdCategory,
              attendancePercentage: h.attendancePercentage,
              reason: h.reason,
              placedById: h.placedById,
              condonationStatus: "NONE" as const,
            })),
          )
          .onConflictDoUpdate({
            target: [
              examAdmitCardHolds.examId,
              examAdmitCardHolds.studentId,
              examAdmitCardHolds.holdCategory,
            ],
            set: {
              attendancePercentage: sql`excluded.attendance_percentage`,
              reason: sql`excluded.reason`,
              updatedAt: new Date(),
            },
          });
      }
    }

    return results;
  };

  if (opts.tx) {
    return await run(opts.tx);
  }
  return await withTenant(schoolId, run);
}

/**
 * Evaluates a single student's hall-ticket eligibility by delegating to the batched evaluator.
 */
export async function evaluateHallTicketEligibility(
  schoolId: string,
  studentId: string,
  examId: string,
  opts: EvaluateEligibilityOptions = {},
): Promise<HallTicketEligibilityResult> {
  const map = await evaluateHallTicketEligibilityBatch(
    schoolId,
    examId,
    [studentId],
    opts,
  );
  const res = map.get(studentId);
  if (!res) {
    throw new HallTicketEligibilityError(
      "STUDENT_NOT_FOUND",
      "Student not found in this school.",
      404,
    );
  }
  return res;
}

export interface RecordAttendanceCondonationParams {
  schoolId: string;
  examId: string;
  studentId: string;
  condonationStatus: "SCHOOL_INTERNAL_APPROVED" | "BOARD_CONDONATION_REF_LOGGED";
  condonationRef?: string | null | undefined;
  condonationReason: string;
  actor: {
    userId: string;
    email?: string | null | undefined;
    role: string;
  };
  auditCtx?: {
    ipAddress?: string | undefined;
    userAgent?: string | undefined;
  };
}

/**
 * Records Principal / Board attendance condonation on an attendance hold.
 * - Strictly restricted to PRINCIPAL or SUPER_ADMIN.
 * - Board-mapped exams (`exams.isBoardExam = true`) reject `SCHOOL_INTERNAL_APPROVED`
 *   and require `BOARD_CONDONATION_REF_LOGGED` with a valid reference number.
 */
export async function recordAttendanceCondonation(
  params: RecordAttendanceCondonationParams,
) {
  const {
    schoolId,
    examId,
    studentId,
    condonationStatus,
    condonationRef,
    condonationReason,
    actor,
    auditCtx,
  } = params;

  if (!canCondoneExamAttendance(actor.role)) {
    throw new HallTicketEligibilityError(
      "PRINCIPAL_ONLY_CONDONATION",
      "Forbidden: Only the Principal (or Super Admin) can approve attendance condonation.",
      403,
    );
  }

  return await withTenant(schoolId, async (tx) => {
    const exam = await tx.query.exams.findFirst({
      where: and(
        eq(exams.id, examId),
        eq(exams.schoolId, schoolId),
        isNull(exams.deletedAt),
      ),
    });

    if (!exam) {
      throw new HallTicketEligibilityError(
        "EXAM_NOT_FOUND",
        "Exam not found in this school.",
        404,
      );
    }

    if (
      exam.isBoardExam &&
      condonationStatus === "SCHOOL_INTERNAL_APPROVED"
    ) {
      throw new HallTicketEligibilityError(
        "BOARD_EXAM_REQUIRES_BOARD_REF",
        "Board-mapped examinations require a Board/Regional Office condonation reference (BOARD_CONDONATION_REF_LOGGED).",
        422,
      );
    }

    const cleanedRef = condonationRef?.trim() || null;
    if (condonationStatus === "BOARD_CONDONATION_REF_LOGGED" && !cleanedRef) {
      throw new HallTicketEligibilityError(
        "CONDONATION_REF_REQUIRED",
        "A Board/Regional Office condonation reference number is required.",
        422,
      );
    }

    const eligibilityMap = await evaluateHallTicketEligibilityBatch(
      schoolId,
      examId,
      [studentId],
      { persistHolds: false, tx },
    );
    const current = eligibilityMap.get(studentId);
    if (!current) {
      throw new HallTicketEligibilityError(
        "STUDENT_NOT_FOUND",
        "Student not found in this school.",
        404,
      );
    }

    const now = new Date();
    const pctStr =
      current.attendancePercentage != null
        ? current.attendancePercentage.toFixed(2)
        : null;

    const [upserted] = await tx
      .insert(examAdmitCardHolds)
      .values({
        schoolId,
        examId,
        studentId,
        holdCategory: "ATTENDANCE_BELOW_75",
        attendancePercentage: pctStr,
        condonationStatus,
        condonationRef: cleanedRef,
        condonationApprovedById: actor.userId,
        condonationReason: condonationReason.trim(),
        reason: `Attendance condoned (${pctStr ?? "N/A"}% -> ${condonationStatus})`,
        placedById: actor.userId,
        placedAt: now,
        releasedById: actor.userId,
        releasedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          examAdmitCardHolds.examId,
          examAdmitCardHolds.studentId,
          examAdmitCardHolds.holdCategory,
        ],
        set: {
          attendancePercentage: sql`COALESCE(${examAdmitCardHolds.attendancePercentage}, excluded.attendance_percentage)`,
          condonationStatus,
          condonationRef: cleanedRef,
          condonationApprovedById: actor.userId,
          condonationReason: condonationReason.trim(),
          releasedById: actor.userId,
          releasedAt: now,
          updatedAt: now,
        },
      })
      .returning();

    await tx.insert(auditLogs).values({
      userId: actor.userId,
      userEmail: actor.email || "principal@schoolmitra.internal",
      userRole: actor.role,
      schoolId,
      action: "WRITE",
      tableName: "exam_admit_card_holds",
      recordId: upserted!.id,
      purposeId: "attendance_condonation_approved",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "HallTicketEligibility",
      metadata: {
        examId,
        studentId,
        condonationStatus,
        condonationRef: cleanedRef,
        isBoardExam: exam.isBoardExam,
        attendancePercentage: current.attendancePercentage,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: upserted!.id,
      eventType: "AttendanceCondonationRecordedEvent",
      payload: {
        holdId: upserted!.id,
        examId,
        studentId,
        condonationStatus,
        condonationRef: cleanedRef,
        approvedById: actor.userId,
      },
      status: "PENDING",
    });

    return {
      hold: upserted!,
      eligibility: await evaluateHallTicketEligibility(schoolId, studentId, examId, {
        persistHolds: false,
        tx,
      }),
    };
  });
}

export interface CumulativeAttendanceSummary {
  studentId: string;
  totalDaysPresent: number;
  totalWorkingDays: number;
  attendancePercentage: number | null;
  attendanceGatePassed: boolean;
  condonationStatus: AttendanceCondonationStatus;
  condonationRef: string | null;
}

/**
 * Exam-independent batch cumulative attendance helper (WP12b LOC reuse of WP4 formula).
 * Computes cumulative attendance including `previousSchoolDaysPresent` and `effectiveFromDate`
 * even before a board `exams` row exists, with optional `examId` for condonation lookup.
 */
export async function computeCumulativeAttendanceBatch(
  schoolId: string,
  academicYearId: string,
  studentIds: string[],
  asOfDateIso: string,
  tx: TenantTransaction,
  examId?: string | null,
): Promise<Map<string, CumulativeAttendanceSummary>> {
  const result = new Map<string, CumulativeAttendanceSummary>();
  if (studentIds.length === 0) return result;

  const cutoffDateObj = new Date(`${asOfDateIso}T23:59:59.999Z`);

  for (let i = 0; i < studentIds.length; i += ELIGIBILITY_BATCH_CHUNK_SIZE) {
    const chunk = studentIds.slice(i, i + ELIGIBILITY_BATCH_CHUNK_SIZE);
    const [stuRows, attRows, holdRows] = await Promise.all([
      tx.query.students.findMany({
        where: and(
          eq(students.schoolId, schoolId),
          inArray(students.id, chunk),
        ),
        columns: {
          id: true,
          effectiveFromDate: true,
          previousSchoolDaysPresent: true,
          previousSchoolWorkingDays: true,
        },
      }),
      tx.query.studentAttendance.findMany({
        where: and(
          eq(studentAttendance.schoolId, schoolId),
          inArray(studentAttendance.studentId, chunk),
          eq(studentAttendance.academicYearId, academicYearId),
          isNull(studentAttendance.periodId),
          lte(studentAttendance.attendanceDate, cutoffDateObj),
        ),
        columns: {
          studentId: true,
          attendanceDate: true,
          status: true,
        },
      }),
      examId
        ? tx.query.examAdmitCardHolds.findMany({
            where: and(
              eq(examAdmitCardHolds.schoolId, schoolId),
              eq(examAdmitCardHolds.examId, examId),
              inArray(examAdmitCardHolds.studentId, chunk),
            ),
          })
        : Promise.resolve([]),
    ]);

    const attByStu = new Map<string, typeof attRows>();
    for (const r of attRows) {
      const arr = attByStu.get(r.studentId) ?? [];
      arr.push(r);
      attByStu.set(r.studentId, arr);
    }

    const holdByStu = new Map<string, (typeof holdRows)[number]>();
    for (const h of holdRows) {
      if (h.holdCategory === "ATTENDANCE_BELOW_75") {
        holdByStu.set(h.studentId, h);
      }
    }

    for (const stu of stuRows) {
      const effectiveFrom = formatDateOnly(stu.effectiveFromDate);
      const list = attByStu.get(stu.id) ?? [];
      let currentPresent = 0;
      let currentWorking = 0;

      for (const att of list) {
        const attDateStr = formatDateOnly(att.attendanceDate);
        if (effectiveFrom && attDateStr && attDateStr < effectiveFrom) {
          continue;
        }
        if (att.status === "HOLIDAY") continue;
        currentWorking += 1;
        if (att.status === "PRESENT" || att.status === "LATE") {
          currentPresent += 1;
        } else if (att.status === "HALF_DAY") {
          currentPresent += 0.5;
        }
      }

      const totalDaysPresent =
        (stu.previousSchoolDaysPresent ?? 0) + currentPresent;
      const totalWorkingDays =
        (stu.previousSchoolWorkingDays ?? 0) + currentWorking;
      const attendancePercentage =
        totalWorkingDays > 0
          ? round2((totalDaysPresent / totalWorkingDays) * 100)
          : null;

      const attHold = holdByStu.get(stu.id);
      const condonationStatus: AttendanceCondonationStatus =
        attHold?.condonationStatus ?? "NONE";
      const condonationRef = attHold?.condonationRef ?? null;

      const attendanceGatePassed =
        attendancePercentage === null ||
        attendancePercentage >= 75 ||
        condonationStatus === "BOARD_CONDONATION_REF_LOGGED" ||
        condonationStatus === "SCHOOL_INTERNAL_APPROVED";

      result.set(stu.id, {
        studentId: stu.id,
        totalDaysPresent,
        totalWorkingDays,
        attendancePercentage,
        attendanceGatePassed,
        condonationStatus,
        condonationRef,
      });
    }
  }

  return result;
}
