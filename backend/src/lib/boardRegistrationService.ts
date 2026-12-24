import ExcelJS from "exceljs";
import { withTenant } from "@schoolmitra/database";
import {
  auditLogs,
  boardRegistrations,
  domainEvents,
  students,
} from "@schoolmitra/database/schema";
import { and, eq } from "drizzle-orm";
import { decryptData } from "@/lib/encryption";
import { getLatestApaarConsentRecord } from "./apaarConsentService";
import { computeCumulativeAttendanceBatch } from "./hallTicketEligibility";
import { getBoardIdentityForClass } from "./boardProfileService";
import { postSystemVoucher } from "./voucherPostingService";
import { sanitizeForSpreadsheet } from "./exportService";

export type BoardRegistrationType =
  | "CLASS_9_11_REG"
  | "CLASS_10_LOC"
  | "CLASS_12_LOC"
  | "CLASS_X_SECOND_BOARD"
  | "CLASS_XII_SUPPLEMENTARY"
  | "CHECKPOINT"
  | "DP";

export type ApaarReportingStatusValue =
  | "PROVIDED"
  | "REFUSED"
  | "NOGEN"
  | "OPTIONAL_OMITTED";

export interface LocActor {
  userId: string;
  email: string;
  role: string;
}

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) || "";
  } catch {
    return "";
  }
}

/**
 * Resolves APAAR LOC reporting status per CBSE 09.09.2025 relaxation circular:
 * - WITHDRAWN consent -> OPTIONAL_OMITTED with apaarIdSnapshot = null
 * - OPTION_B_REFUSED -> REFUSED (never blocks LOC)
 * - OPTION_A_CONSENT + valid 12-digit APAAR + aadhaarNameParityVerified -> PROVIDED
 * - Otherwise -> NOGEN or OPTIONAL_OMITTED
 */
export function resolveApaarLocStatus(params: {
  apaarId: string | null;
  apaarIdStatus: string | null;
  latestConsentChoice: string | null;
  aadhaarNameParityVerified: boolean;
}): { status: ApaarReportingStatusValue; apaarIdSnapshot: string | null } {
  if (
    params.latestConsentChoice === "WITHDRAWN" ||
    params.apaarIdStatus === "WITHDRAWN"
  ) {
    return { status: "OPTIONAL_OMITTED", apaarIdSnapshot: null };
  }
  if (
    params.latestConsentChoice === "OPTION_B_REFUSED" ||
    params.apaarIdStatus === "CONSENT_DENIED"
  ) {
    return { status: "REFUSED", apaarIdSnapshot: null };
  }
  const cleanApaar = params.apaarId?.trim() || "";
  if (
    params.latestConsentChoice === "OPTION_A_CONSENT" &&
    /^\d{12}$/.test(cleanApaar) &&
    params.aadhaarNameParityVerified
  ) {
    return { status: "PROVIDED", apaarIdSnapshot: cleanApaar };
  }
  if (!cleanApaar) {
    return { status: "NOGEN", apaarIdSnapshot: null };
  }
  return { status: "OPTIONAL_OMITTED", apaarIdSnapshot: null };
}

export async function runLocPreSubmissionAudit(
  schoolId: string,
  academicYearId: string,
  classId: string,
  registrationType: BoardRegistrationType,
  asOfDateIso: string = new Date().toISOString().slice(0, 10),
  examId?: string | null,
) {
  return withTenant(schoolId, async (tx) => {
    const [boardIdentity, classStudents] = await Promise.all([
      getBoardIdentityForClass(schoolId, classId, tx),
      tx.query.students.findMany({
        where: and(
          eq(students.schoolId, schoolId),
          eq(students.currentClassId, classId),
          eq(students.isActive, true),
        ),
      }),
    ]);

    const studentIds = classStudents.map((s) => s.id);
    const attMap = await computeCumulativeAttendanceBatch(
      schoolId,
      academicYearId,
      studentIds,
      asOfDateIso,
      tx,
      examId,
    );

    const auditedRows = [];
    for (const stu of classStudents) {
      const latestConsent = await getLatestApaarConsentRecord(
        schoolId,
        stu.id,
        tx,
      );
      const att = attMap.get(stu.id);
      const aadhaarNameParityVerified = Boolean(
        stu.aadhaarLast4 && stu.firstNameEncrypted,
      );
      const apaarLoc = resolveApaarLocStatus({
        apaarId: stu.apaarId ?? null,
        apaarIdStatus: stu.apaarIdStatus ?? null,
        latestConsentChoice: latestConsent?.consentChoice ?? null,
        aadhaarNameParityVerified,
      });

      const attPct = att?.attendancePercentage ?? 100;
      const attPassed = att?.attendanceGatePassed ?? true;
      const cwsnReq = Boolean(stu.isCwsn);

      const warnings: string[] = [];
      if (!stu.penNumber) warnings.push("MISSING_PEN");
      if (!attPassed) warnings.push("ATTENDANCE_BELOW_75");
      if (
        apaarLoc.status === "REFUSED" &&
        !latestConsent?.signedDocumentS3Key
      ) {
        warnings.push("MISSING_SIGNED_APAAR_REFUSAL_COPY");
      }

      const [saved] = await tx
        .insert(boardRegistrations)
        .values({
          schoolId,
          academicYearId,
          classId,
          studentId: stu.id,
          board: (boardIdentity.board === "UNKNOWN"
            ? "CBSE"
            : boardIdentity.board) as any,
          registrationType,
          status: "DATA_PREPARED",
          boardRollNumber: stu.boardRollNumber ?? null,
          penNumberSnapshot: stu.penNumber ?? null,
          apaarReportingStatus: apaarLoc.status,
          apaarIdSnapshot: apaarLoc.apaarIdSnapshot,
          attendancePercentage: attPct.toFixed(2),
          attendanceGatePassed: attPassed,
          condonationRef: att?.condonationRef ?? null,
          cwsnExemptionRequired: cwsnReq,
          aadhaarNameParityVerified,
        })
        .onConflictDoUpdate({
          target: [
            boardRegistrations.studentId,
            boardRegistrations.registrationType,
            boardRegistrations.academicYearId,
          ],
          set: {
            penNumberSnapshot: stu.penNumber ?? null,
            apaarReportingStatus: apaarLoc.status,
            apaarIdSnapshot: apaarLoc.apaarIdSnapshot,
            attendancePercentage: attPct.toFixed(2),
            attendanceGatePassed: attPassed,
            condonationRef: att?.condonationRef ?? null,
            cwsnExemptionRequired: cwsnReq,
            aadhaarNameParityVerified,
            updatedAt: new Date(),
          },
        })
        .returning();

      auditedRows.push({
        registration: saved,
        studentName:
          `${safeDecrypt(stu.firstNameEncrypted)} ${safeDecrypt(stu.lastNameEncrypted)}`.trim() ||
          stu.admissionNumber,
        admissionNumber: stu.admissionNumber,
        warnings,
      });
    }

    return auditedRows;
  });
}

export async function collectLocFeeAndLinkVoucher(
  schoolId: string,
  registrationId: string,
  amount: number,
  debitAccountId: string,
  creditAccountId: string,
  actor: LocActor,
) {
  return withTenant(schoolId, async (tx) => {
    const reg = await tx.query.boardRegistrations.findFirst({
      where: and(
        eq(boardRegistrations.id, registrationId),
        eq(boardRegistrations.schoolId, schoolId),
      ),
    });
    if (!reg) throw new Error("Board registration not found.");

    const posted = await postSystemVoucher({
      schoolId,
      academicYearId: reg.academicYearId,
      voucherType: "RECEIPT",
      voucherDate: new Date(),
      narration: `Board Exam LOC Fee (${reg.registrationType})`,
      partyType: "STUDENT",
      partyId: reg.studentId,
      sourceType: "BOARD_EXAM_FEE",
      sourceId: reg.id,
      actorUserId: actor.userId,
      lines: [
        {
          accountId: debitAccountId,
          debitAmount: amount.toFixed(2),
          particulars: `LOC Fee Receipt`,
        },
        {
          accountId: creditAccountId,
          creditAmount: amount.toFixed(2),
          particulars: `Board Exam Fee Payable`,
        },
      ],
      tx,
    });

    await tx
      .update(boardRegistrations)
      .set({
        feeVoucherId: posted.voucher.id,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(boardRegistrations.id, registrationId),
          eq(boardRegistrations.schoolId, schoolId),
        ),
      );

    return { feeVoucherId: posted.voucher.id, voucherNumber: posted.voucher.voucherNumber };
  });
}

/**
 * Confirms LOC registration and atomically syncs `board_registrations.board_roll_number`
 * into `students.board_roll_number` so WP4 Hall Tickets render confirmed roll numbers.
 */
export async function confirmBoardRegistration(
  schoolId: string,
  registrationId: string,
  boardRollNumber: string,
  actor: LocActor,
  overrideReason?: string,
) {
  const cleanRoll = boardRollNumber.trim();
  if (!cleanRoll) throw new Error("Board roll number is required.");

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.boardRegistrations.findFirst({
      where: and(
        eq(boardRegistrations.id, registrationId),
        eq(boardRegistrations.schoolId, schoolId),
      ),
    });
    if (!existing) throw new Error("Board registration not found.");

    if (
      existing.status === "CONFIRMED" &&
      existing.boardRollNumber &&
      existing.boardRollNumber !== cleanRoll
    ) {
      if (actor.role !== "PRINCIPAL" && actor.role !== "SUPER_ADMIN") {
        throw new Error(
          "Confirmed board roll number is locked. Only PRINCIPAL or SUPER_ADMIN can override.",
        );
      }
      if (!overrideReason || overrideReason.trim().length < 3) {
        throw new Error("Override reason is required to modify a confirmed board roll number.");
      }
    }

    const now = new Date();
    const [updated] = await tx
      .update(boardRegistrations)
      .set({
        status: "CONFIRMED",
        boardRollNumber: cleanRoll,
        submittedAt: existing.submittedAt ?? now,
        updatedAt: now,
      })
      .where(
        and(
          eq(boardRegistrations.id, registrationId),
          eq(boardRegistrations.schoolId, schoolId),
        ),
      )
      .returning();

    await tx
      .update(students)
      .set({
        boardRollNumber: cleanRoll,
        updatedAt: now,
      })
      .where(
        and(
          eq(students.id, existing.studentId),
          eq(students.schoolId, schoolId),
        ),
      );

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "board_registrations",
      recordId: registrationId,
      purposeId: "board_registration_confirm",
      ipAddress: "0.0.0.0",
      userAgent: "BoardRegistrationService",
      metadata: {
        boardRollNumber: cleanRoll,
        previousRollNumber: existing.boardRollNumber,
        overrideReason: overrideReason ?? null,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: registrationId,
      eventType: "BoardRollNumberConfirmedEvent",
      payload: {
        schoolId,
        studentId: existing.studentId,
        registrationId,
        boardRollNumber: cleanRoll,
      },
      status: "PENDING",
    });

    return updated;
  });
}

/**
 * Generates sanitized LOC XLSX export with text formatting (`numFmt = '@'`) on
 * 11/12-digit PEN, APAAR, and Board Roll Number columns.
 */
export async function exportLocXlsxBuffer(
  rows: Array<{
    admissionNumber: string;
    studentName: string;
    penNumber: string | null;
    apaarReportingStatus: string;
    apaarId: string | null;
    boardRollNumber: string | null;
    attendancePercentage: string;
    status: string;
  }>,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("LOC Export");
  ws.addRow([
    "Admission No",
    "Candidate Name",
    "UDISE+ PEN (11-Digit)",
    "APAAR Status",
    "APAAR ID (12-Digit)",
    "Board Roll Number",
    "Attendance %",
    "Registration Status",
  ]);

  for (const r of rows) {
    const row = ws.addRow([
      sanitizeForSpreadsheet(r.admissionNumber),
      sanitizeForSpreadsheet(r.studentName),
      sanitizeForSpreadsheet(r.penNumber || ""),
      sanitizeForSpreadsheet(r.apaarReportingStatus),
      sanitizeForSpreadsheet(r.apaarId || ""),
      sanitizeForSpreadsheet(r.boardRollNumber || ""),
      sanitizeForSpreadsheet(r.attendancePercentage),
      sanitizeForSpreadsheet(r.status),
    ]);
    // Force text formatting on PEN (col 3), APAAR ID (col 5), and Board Roll Number (col 6)
    row.getCell(3).numFmt = "@";
    row.getCell(5).numFmt = "@";
    row.getCell(6).numFmt = "@";
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
