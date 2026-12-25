import crypto from "node:crypto";
import { withTenant } from "@schoolmitra/database";
import {
  students,
  schools,
  academicYears,
  classes,
  sections,
  studentExitRequests,
  scholarRegisterEntries,
  transferCertificates,
  studentSdmsFacilities,
  libraryMembers,
  bookIssues,
  studentBusPasses,
  hostelAllocations,
  feeInvoices,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database/schema";
import { and, eq, desc, inArray, sql } from "drizzle-orm";
import { decryptData } from "@/lib/encryption";
import { generateTcNumber } from "@/lib/sequenceGenerator";
import { getSchoolIdentitySettings } from "@/lib/schoolIdentitySettings";
import { applyExitFeeCap, fromPaise, toPaise } from "@/lib/feeAssignmentEngine";
import { getBoardIdentityForClass } from "@/lib/boardProfileService";
import { postTcExitSettlementVoucher } from "@/lib/erpAccountingPostingService";
import {
  ensureScholarRegisterEntry,
  updateScholarRegisterOnExit,
} from "@/lib/scholarRegisterService";
import type {
  CreateExitRequestInput,
  IssueTcInput,
  IssueDuplicateTcInput,
  RevokeTcInput,
} from "@schoolmitra/validators";
import type { IdentityActor, IdentityAuditContext } from "@/lib/schoolIdentitySettings";

const INITIATE_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
const PRINCIPAL_ROLES = new Set(["PRINCIPAL", "SUPER_ADMIN"]);

function getTcHmacSecret(): string {
  const secret = process.env.TC_VERIFICATION_HMAC_SECRET || process.env.ENCRYPTION_KEY;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "CRITICAL: TC_VERIFICATION_HMAC_SECRET (or ENCRYPTION_KEY) is missing in production.",
    );
  }
  return "dev-only-schoolmitra-tc-verification-secret-v1";
}

/**
 * Full 256-bit HMAC-SHA256 TC verification digest (quantum-safe symmetric MAC).
 * Use verifyTcVerificationHash() to verify both new 64-hex and legacy 32-hex hashes.
 */
export function computeTcVerificationHash(
  schoolId: string,
  tcNumber: string,
  studentId: string,
): string {
  return crypto
    .createHmac("sha256", getTcHmacSecret())
    .update(`${schoolId}:${tcNumber}:${studentId}`)
    .digest("hex");
}

export function verifyTcVerificationHash(
  schoolId: string,
  tcNumber: string,
  studentId: string,
  providedHash: string,
): boolean {
  if (!providedHash) return false;
  const full = computeTcVerificationHash(schoolId, tcNumber, studentId);
  const candidate = providedHash.trim().toLowerCase();
  const expected = candidate.length === 32 ? full.slice(0, 32) : full;
  if (candidate.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(expected, "hex"));
  } catch {
    return false;
  }
}

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) ?? "";
  } catch {
    return "";
  }
}

export interface NocClearanceStatus {
  libraryPendingBooks: number;
  transportActivePasses: number;
  hostelActiveAllocations: number;
  allCleared: boolean;
}

export async function getStudentNocClearance(
  schoolId: string,
  studentId: string,
  tx: any,
): Promise<NocClearanceStatus> {
  const member = await tx.query.libraryMembers.findFirst({
    where: and(
      eq(libraryMembers.schoolId, schoolId),
      eq(libraryMembers.memberType, "STUDENT"),
      eq(libraryMembers.memberRefId, studentId),
    ),
    columns: { id: true },
  });

  const [libraryIssues, activeBusPasses, activeHostels] = await Promise.all([
    member
      ? tx.query.bookIssues.findMany({
          where: and(
            eq(bookIssues.schoolId, schoolId),
            eq(bookIssues.libraryMemberId, member.id),
            inArray(bookIssues.status, ["ISSUED", "OVERDUE", "LOST"]),
          ),
          columns: { id: true },
        })
      : Promise.resolve([]),
    tx.query.studentBusPasses.findMany({
      where: and(
        eq(studentBusPasses.schoolId, schoolId),
        eq(studentBusPasses.studentId, studentId),
        eq(studentBusPasses.isActive, true),
      ),
      columns: { id: true },
    }),
    tx.query.hostelAllocations.findMany({
      where: and(
        eq(hostelAllocations.schoolId, schoolId),
        eq(hostelAllocations.studentId, studentId),
        eq(hostelAllocations.isActive, true),
      ),
      columns: { id: true },
    }),
  ]);

  const libraryPendingBooks = libraryIssues.length;
  const transportActivePasses = activeBusPasses.length;
  const hostelActiveAllocations = activeHostels.length;

  return {
    libraryPendingBooks,
    transportActivePasses,
    hostelActiveAllocations,
    allCleared:
      libraryPendingBooks === 0 &&
      transportActivePasses === 0 &&
      hostelActiveAllocations === 0,
  };
}

export async function initiateStudentExit(
  schoolId: string,
  input: CreateExitRequestInput,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
) {
  if (!INITIATE_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only School Admin or Principal may initiate exit.");
  }

  return withTenant(schoolId, async (tx) => {
    const student = await tx.query.students.findFirst({
      where: and(eq(students.id, input.studentId), eq(students.schoolId, schoolId)),
    });

    if (!student) {
      throw new Error("NOT_FOUND: Student not found in this school.");
    }
    if (!student.isActive) {
      throw new Error("CONFLICT: Student is already inactive/exited.");
    }

    const existingOpen = await tx.query.studentExitRequests.findFirst({
      where: and(
        eq(studentExitRequests.schoolId, schoolId),
        eq(studentExitRequests.studentId, input.studentId),
        inArray(studentExitRequests.status, ["DRAFT", "FEES_CHECKED", "TC_PREPARED"]),
      ),
      columns: { id: true, status: true },
    });
    if (existingOpen) {
      throw new Error(
        `CONFLICT: An active exit request (${existingOpen.status}) already exists for this student.`,
      );
    }

    const scholarRegisterEntryId = await ensureScholarRegisterEntry(
      schoolId,
      input.studentId,
      tx,
    );

    const unpaidInvoices = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, schoolId),
        eq(feeInvoices.studentId, input.studentId),
        inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
      ),
      columns: { balanceAmount: true },
    });

    let outstandingFeesPaise = 0n;
    for (const inv of unpaidInvoices) {
      const bal = toPaise(inv.balanceAmount || "0");
      if (bal > 0n) outstandingFeesPaise += bal;
    }

    const settings = await getSchoolIdentitySettings(schoolId, tx);

    const [created] = await tx
      .insert(studentExitRequests)
      .values({
        schoolId,
        studentId: input.studentId,
        academicYearId: student.academicYearId,
        exitType: input.exitType,
        effectiveLeavingDate: input.effectiveLeavingDate,
        reason: input.reason,
        tcDuesPolicy: settings.tcDuesPolicy,
        outstandingFeesPaise,
        feeCapApplied: false,
        preparedById: actor.userId,
        status: "DRAFT",
        scholarRegisterEntryId,
        libraryNoc: input.libraryNoc,
        transportNoc: input.transportNoc,
        hostelNoc: input.hostelNoc,
      })
      .returning();

    if (!created) {
      throw new Error("Failed to create exit request.");
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "student_exit_requests",
      recordId: created.id,
      purposeId: "student_exit_tc",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "StudentExitService",
      metadata: {
        action: "INITIATE_EXIT",
        studentId: input.studentId,
        exitType: input.exitType,
        outstandingFeesPaise: outstandingFeesPaise.toString(),
      },
    });

    return {
      exitRequest: created,
      outstandingFeesPaise,
      scholarRegisterEntryId,
    };
  });
}

/**
 * Maker-checker verification step:
 * Enforces checkedById !== preparedById in the service layer (Indian Education Act maker-checker principle).
 * Applies `applyExitFeeCap` according to `tcDuesPolicy` (STATUTORY_NON_BLOCKING vs HARD_BLOCK).
 */
export async function checkStudentExit(
  schoolId: string,
  exitRequestId: string,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
) {
  if (!INITIATE_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only School Admin or Principal may check exit.");
  }

  return withTenant(schoolId, async (tx) => {
    const req = await tx.query.studentExitRequests.findFirst({
      where: and(
        eq(studentExitRequests.id, exitRequestId),
        eq(studentExitRequests.schoolId, schoolId),
      ),
    });

    if (!req) {
      throw new Error("NOT_FOUND: Exit request not found.");
    }
    if (req.status !== "DRAFT") {
      throw new Error(`CONFLICT: Exit request is ${req.status}, expected DRAFT.`);
    }

    // Statutory maker-checker separation: preparer cannot self-verify exit clearance
    if (req.preparedById === actor.userId) {
      throw new Error(
        "SELF_CHECK_FORBIDDEN: Maker-checker rule requires a different staff member/Principal to verify exit.",
      );
    }

    const capResult = await applyExitFeeCap(
      schoolId,
      req.studentId,
      req.id,
      req.tcDuesPolicy,
      tx,
    );

    const [updated] = await tx
      .update(studentExitRequests)
      .set({
        checkedById: actor.userId,
        status: "FEES_CHECKED",
        feeCapApplied: capResult.feeCapApplied,
        outstandingFeesPaise: capResult.outstandingPaise,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(studentExitRequests.id, req.id),
          eq(studentExitRequests.schoolId, schoolId),
        ),
      )
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "student_exit_requests",
      recordId: req.id,
      purposeId: "student_exit_tc",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "StudentExitService",
      metadata: {
        action: "CHECK_EXIT",
        feeCapApplied: capResult.feeCapApplied,
        cappedPaise: capResult.cappedPaise.toString(),
        invoicesWaived: capResult.invoicesWaived,
      },
    });

    return {
      exitRequest: updated,
      capResult,
    };
  });
}

/**
 * Principal-only TC issuance:
 * - Requires PRINCIPAL | SUPER_ADMIN role
 * - Requires exitRequest.status === "FEES_CHECKED"
 * - Generates fresh TC-YYYY-NNNN serial and 32-char HMAC verificationHash
 * - Deactivates student (`isActive = false`, `leavingDate`, `leavingReason`)
 * - Updates Scholar Register leaving fields
 * - Emits `StudentExitedEvent` to `domain_events`
 */
export async function issueTransferCertificate(
  schoolId: string,
  input: IssueTcInput,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
) {
  if (!PRINCIPAL_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only Principal or Super Admin may issue a Transfer Certificate.");
  }

  return withTenant(schoolId, async (tx) => {
    const req = await tx.query.studentExitRequests.findFirst({
      where: and(
        eq(studentExitRequests.id, input.exitRequestId),
        eq(studentExitRequests.schoolId, schoolId),
      ),
    });

    if (!req) {
      throw new Error("NOT_FOUND: Exit request not found.");
    }
    if (req.status !== "FEES_CHECKED" && req.status !== "TC_PREPARED") {
      throw new Error(
        `CONFLICT: Exit request must pass maker-checker verification (FEES_CHECKED) before TC issuance. Current status: ${req.status}.`,
      );
    }
    if (!req.checkedById || req.checkedById === req.preparedById) {
      throw new Error(
        "SELF_CHECK_FORBIDDEN: Valid maker-checker verification is required before TC issuance.",
      );
    }

    const [student, school, academicYear] = await Promise.all([
      tx.query.students.findFirst({
        where: and(eq(students.id, req.studentId), eq(students.schoolId, schoolId)),
      }),
      tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
      }),
      req.academicYearId
        ? tx.query.academicYears.findFirst({
            where: eq(academicYears.id, req.academicYearId),
          })
        : Promise.resolve(null),
    ]);

    if (!student || !school) {
      throw new Error("NOT_FOUND: Student or school record not found.");
    }

    const [classRow, sectionRow, sdmsFacility] = await Promise.all([
      student.currentClassId
        ? tx.query.classes.findFirst({
            where: and(
              eq(classes.id, student.currentClassId),
              eq(classes.schoolId, schoolId),
            ),
            columns: { displayName: true, gradeLevel: true },
          })
        : Promise.resolve(null),
      student.currentSectionId
        ? tx.query.sections.findFirst({
            where: and(
              eq(sections.id, student.currentSectionId),
              eq(sections.schoolId, schoolId),
            ),
            columns: { name: true },
          })
        : Promise.resolve(null),
      tx.query.studentSdmsFacilities.findFirst({
        where: and(
          eq(studentSdmsFacilities.schoolId, schoolId),
          eq(studentSdmsFacilities.studentId, student.id),
        ),
        columns: { nccScoutParticipated: true },
      }),
    ]);

    const classAtLeaving = classRow?.displayName || classRow?.gradeLevel || "UNKNOWN";
    const sectionAtLeaving = sectionRow?.name || null;

    const year = new Date().getFullYear();
    const tcNumber = await generateTcNumber(schoolId, { year }, tx);
    const verificationHash = computeTcVerificationHash(
      schoolId,
      tcNumber,
      student.id,
    );

    const boardIdentity = await getBoardIdentityForClass(
      schoolId,
      student.currentClassId,
      tx,
    );
    const udiseSchoolCode =
      boardIdentity.udiseCode !== "UNKNOWN"
        ? boardIdentity.udiseCode
        : school.udiseCode?.trim() || "UNKNOWN";
    const boardAffiliationCode = boardIdentity.affiliationCode;

    const duesCleared = req.outstandingFeesPaise === 0n || req.feeCapApplied;
    const tcDuesPolicyNote = req.feeCapApplied
      ? "RTE Act 2009 Sec 5 — pending dues capped; TC issued without financial hold."
      : null;

    const [tc] = await tx
      .insert(transferCertificates)
      .values({
        schoolId,
        studentId: student.id,
        exitRequestId: req.id,
        tcNumber,
        verificationHash,
        academicYear: academicYear?.label || `${year}-${String((year + 1) % 100).padStart(2, "0")}`,
        classAtLeaving,
        sectionAtLeaving,
        conductGrade: input.conductGrade,
        promotionStatus: input.promotionStatus,
        feesPaidUpToDate: input.feesPaidUpToDate ?? req.effectiveLeavingDate,
        duesCleared,
        tcDuesPolicyNote,
        boardAffiliationCode,
        udiseSchoolCode,
        preparedById: req.preparedById,
        checkedById: req.checkedById,
        issuedByPrincipalId: actor.userId,
        isDuplicate: false,
        publicVerificationEnabled: true,
      })
      .returning();

    if (!tc) {
      throw new Error("Failed to insert transfer certificate.");
    }

    await tx
      .update(studentExitRequests)
      .set({
        status: "TC_ISSUED",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(studentExitRequests.id, req.id),
          eq(studentExitRequests.schoolId, schoolId),
        ),
      );

    await tx
      .update(students)
      .set({
        isActive: false,
        leavingDate: new Date(`${req.effectiveLeavingDate}T00:00:00.000Z`),
        leavingReason: req.reason,
        updatedAt: new Date(),
      })
      .where(and(eq(students.id, student.id), eq(students.schoolId, schoolId)));

    await updateScholarRegisterOnExit(
      schoolId,
      student.id,
      {
        leavingDate: req.effectiveLeavingDate,
        leavingReason: req.reason,
        leavingClass: classAtLeaving,
        promotedToClass:
          input.promotionStatus === "PROMOTED" ? "NEXT_GRADE" : null,
        leavingRemarks: input.remarks ?? null,
        conductRemarks: input.conductRemarks ?? null,
      },
      tx,
    );

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: student.id,
      eventType: "StudentExitedEvent",
      payload: {
        studentId: student.id,
        exitRequestId: req.id,
        tcId: tc.id,
        tcNumber: tc.tcNumber,
        exitType: req.exitType,
        effectiveLeavingDate: req.effectiveLeavingDate,
      },
      status: "PENDING",
    });

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "transfer_certificates",
      recordId: tc.id,
      purposeId: "student_exit_tc",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "StudentExitService",
      metadata: {
        action: "ISSUE_TC",
        tcNumber: tc.tcNumber,
        studentId: student.id,
        exitRequestId: req.id,
        nccScoutAutoFilled: Boolean(sdmsFacility?.nccScoutParticipated),
      },
    });

    const cappedWaiverPaise =
      req.feeCapApplied &&
      typeof req.outstandingFeesPaise === "bigint" &&
      req.outstandingFeesPaise > 0n
        ? req.outstandingFeesPaise
        : 0n;
    const tcCautionRefund = Number((input as any).cautionRefundAmount || 0);
    const tcCautionForfeit = Number((input as any).cautionForfeitAmount || 0);
    if (cappedWaiverPaise > 0n || tcCautionRefund > 0 || tcCautionForfeit > 0) {
      await postTcExitSettlementVoucher(
        schoolId,
        {
          tcId: tc.id,
          studentId: student.id,
          tcNumber: tc.tcNumber,
          ...(tcCautionRefund > 0 ? { cautionRefundAmount: tcCautionRefund } : {}),
          ...(tcCautionForfeit > 0 ? { cautionForfeitAmount: tcCautionForfeit } : {}),
          ...(cappedWaiverPaise > 0n
            ? { cappedFeeWaiverAmount: fromPaise(cappedWaiverPaise) }
            : {}),
          bankAccountId: (input as any).bankAccountId || null,
        },
        actor.userId,
        tx,
      );
    }

    return {
      ...tc,
      nccScoutAutoFilled: Boolean(sdmsFacility?.nccScoutParticipated),
      coCurricularAutoFillLine: sdmsFacility?.nccScoutParticipated
        ? "NCC / Bharat Scouts & Guides"
        : null,
    };
  });
}

/**
 * Principal-only Duplicate TC issuance.
 * Allocates a fresh `TC-YYYY-NNNN` serial from `generateTcNumber()` (never suffixes original TC number).
 */
export async function issueDuplicateTransferCertificate(
  schoolId: string,
  input: IssueDuplicateTcInput,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
) {
  if (!PRINCIPAL_ROLES.has(actor.role)) {
    throw new Error(
      "FORBIDDEN: Only Principal or Super Admin may issue a Duplicate Transfer Certificate.",
    );
  }

  return withTenant(schoolId, async (tx) => {
    const original = await tx.query.transferCertificates.findFirst({
      where: and(
        eq(transferCertificates.id, input.originalTcId),
        eq(transferCertificates.schoolId, schoolId),
      ),
    });

    if (!original) {
      throw new Error("NOT_FOUND: Original Transfer Certificate not found.");
    }
    if (original.isRevoked) {
      throw new Error("CONFLICT: Cannot duplicate a revoked Transfer Certificate.");
    }

    const tcNumber = await generateTcNumber(schoolId, { year: new Date().getFullYear() }, tx);
    const verificationHash = computeTcVerificationHash(
      schoolId,
      tcNumber,
      original.studentId,
    );

    const [duplicate] = await tx
      .insert(transferCertificates)
      .values({
        schoolId,
        studentId: original.studentId,
        exitRequestId: original.exitRequestId,
        tcNumber,
        verificationHash,
        academicYear: original.academicYear,
        classAtLeaving: original.classAtLeaving,
        sectionAtLeaving: original.sectionAtLeaving,
        conductGrade: original.conductGrade,
        attendanceWorkingDays: original.attendanceWorkingDays,
        attendancePresentDays: original.attendancePresentDays,
        promotionStatus: original.promotionStatus,
        feesPaidUpToDate: original.feesPaidUpToDate,
        duesCleared: original.duesCleared,
        tcDuesPolicyNote: original.tcDuesPolicyNote,
        boardAffiliationCode: original.boardAffiliationCode,
        udiseSchoolCode: original.udiseSchoolCode,
        preparedById: original.preparedById,
        checkedById: original.checkedById,
        issuedByPrincipalId: actor.userId,
        isDuplicate: true,
        originalTcId: original.id,
        publicVerificationEnabled: true,
      })
      .returning();

    if (!duplicate) {
      throw new Error("Failed to create duplicate Transfer Certificate.");
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "transfer_certificates",
      recordId: duplicate.id,
      purposeId: "student_exit_tc",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "StudentExitService",
      metadata: {
        action: "ISSUE_DUPLICATE_TC",
        originalTcId: original.id,
        originalTcNumber: original.tcNumber,
        newTcNumber: duplicate.tcNumber,
        reason: input.reason,
      },
    });

    return duplicate;
  });
}

/**
 * Principal-only TC revocation.
 */
export async function revokeTransferCertificate(
  schoolId: string,
  input: RevokeTcInput,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
) {
  if (!PRINCIPAL_ROLES.has(actor.role)) {
    throw new Error(
      "FORBIDDEN: Only Principal or Super Admin may revoke a Transfer Certificate.",
    );
  }

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.transferCertificates.findFirst({
      where: and(
        eq(transferCertificates.id, input.tcId),
        eq(transferCertificates.schoolId, schoolId),
      ),
    });

    if (!existing) {
      throw new Error("NOT_FOUND: Transfer Certificate not found.");
    }
    if (existing.isRevoked) {
      throw new Error("CONFLICT: Transfer Certificate is already revoked.");
    }

    const [revoked] = await tx
      .update(transferCertificates)
      .set({
        isRevoked: true,
        revokedAt: new Date(),
        revocationReason: input.reason,
        revokedById: actor.userId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(transferCertificates.id, existing.id),
          eq(transferCertificates.schoolId, schoolId),
        ),
      )
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "transfer_certificates",
      recordId: existing.id,
      purposeId: "student_exit_tc",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "StudentExitService",
      metadata: {
        action: "REVOKE_TC",
        tcNumber: existing.tcNumber,
        reason: input.reason,
      },
    });

    return revoked;
  });
}

export async function getStudentExitWorkspace(
  schoolId: string,
  studentId: string,
) {
  return withTenant(schoolId, async (tx) => {
    const [student, exitRequests, certificates, scholarEntry, noc, settings, school] =
      await Promise.all([
        tx.query.students.findFirst({
          where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
        }),
        tx.query.studentExitRequests.findMany({
          where: and(
            eq(studentExitRequests.schoolId, schoolId),
            eq(studentExitRequests.studentId, studentId),
          ),
          orderBy: [desc(studentExitRequests.createdAt)],
        }),
        tx.query.transferCertificates.findMany({
          where: and(
            eq(transferCertificates.schoolId, schoolId),
            eq(transferCertificates.studentId, studentId),
          ),
          orderBy: [desc(transferCertificates.createdAt)],
        }),
        tx.query.scholarRegisterEntries.findFirst({
          where: and(
            eq(scholarRegisterEntries.schoolId, schoolId),
            eq(scholarRegisterEntries.studentId, studentId),
          ),
        }),
        getStudentNocClearance(schoolId, studentId, tx),
        getSchoolIdentitySettings(schoolId, tx),
        tx.query.schools.findFirst({
          where: eq(schools.id, schoolId),
          columns: { id: true, name: true, slug: true, udiseCode: true },
        }),
      ]);

    if (!student) {
      throw new Error("NOT_FOUND: Student not found.");
    }

    const fullName = [
      safeDecrypt(student.firstNameEncrypted),
      safeDecrypt(student.middleNameEncrypted),
      safeDecrypt(student.lastNameEncrypted),
    ]
      .filter(Boolean)
      .join(" ")
      .trim();

    return {
      student: {
        id: student.id,
        admissionNumber: student.admissionNumber,
        name: fullName || "Student",
        isActive: student.isActive,
        leavingDate: student.leavingDate ? student.leavingDate.toISOString().slice(0, 10) : null,
        leavingReason: student.leavingReason ?? null,
        penNumber: student.penNumber ?? null,
        apaarId: student.apaarId ?? null,
      },
      exitRequests: exitRequests.map((r) => ({
        ...r,
        outstandingFeesPaise: r.outstandingFeesPaise.toString(),
      })),
      certificates,
      scholarRegisterSerial: scholarEntry?.serialNumber ?? null,
      noc,
      tcDuesPolicy: settings.tcDuesPolicy,
      schoolSlug: school?.slug ?? null,
      schoolUdiseCode: school?.udiseCode ?? null,
    };
  });
}

/**
 * Marks/unmarks an outgoing Transfer Certificate as released in the official
 * UDISE+ Dropbox ("Left School with TC") so the student's new school can import
 * their 11-digit PEN without duplicate errors.
 */
export async function markTcUdiseDropboxReleased(
  schoolId: string,
  tcId: string,
  released: boolean,
  actor: { id: string; email: string; role: string },
) {
  if (!["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(actor.role)) {
    throw new Error("FORBIDDEN: Only Admin or Principal may update UDISE+ Dropbox release status.");
  }
  return await withTenant(schoolId, async (tx) => {
    const [updated] = await tx
      .update(transferCertificates)
      .set({
        udiseDropboxReleased: released,
        udiseDropboxReleasedAt: released ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(transferCertificates.id, tcId),
          eq(transferCertificates.schoolId, schoolId),
        ),
      )
      .returning({
        id: transferCertificates.id,
        tcNumber: transferCertificates.tcNumber,
        udiseDropboxReleased: transferCertificates.udiseDropboxReleased,
        udiseDropboxReleasedAt: transferCertificates.udiseDropboxReleasedAt,
      });

    if (!updated) {
      throw new Error("NOT_FOUND: Transfer Certificate not found.");
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.id,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "transfer_certificates",
      recordId: updated.id,
      ipAddress: "system",
      userAgent: "schoolmitra-erp",
      metadata: {
        event: "TC_UDISE_DROPBOX_RELEASE_UPDATED",
        tcNumber: updated.tcNumber,
        udiseDropboxReleased: updated.udiseDropboxReleased,
      },
    });

    return updated;
  });
}
