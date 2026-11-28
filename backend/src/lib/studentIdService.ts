import { withTenant, type TenantTransaction } from "./tenant";
import { getNextSequenceValue } from "./sequenceGenerator";
import {
  getSchoolIdentitySettings,
  type IdentityActor,
  type IdentityAuditContext,
} from "./schoolIdentitySettings";
import { resolveGradeToken } from "@schoolmitra/validators";
import {
  students,
  classes,
  academicYears,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database";
import { eq, and, isNull } from "drizzle-orm";

const GENERATE_ALLOWED_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
]);

export type GenerateStudentIdResult =
  | {
      success: true;
      studentId: string;
      studentIdentifier: string;
      alreadyExisted: boolean;
      regenerated: boolean;
    }
  | {
      success: false;
      errorCode: "FORBIDDEN" | "STUDENT_NOT_FOUND" | "COLLISION";
      error: string;
    };

export async function generateStudentId(
  schoolId: string,
  studentId: string,
  actor: IdentityActor,
  options?: { forceRegenerate?: boolean | undefined },
  auditCtx?: IdentityAuditContext,
  externalTx?: TenantTransaction,
): Promise<GenerateStudentIdResult> {
  const forceRegenerate = Boolean(options?.forceRegenerate);

  if (!GENERATE_ALLOWED_ROLES.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Role is not authorized to generate student identifiers.",
    };
  }

  const run = async (tx: TenantTransaction): Promise<GenerateStudentIdResult> => {
    const studentRow = await tx.query.students.findFirst({
      where: and(
        eq(students.id, studentId),
        eq(students.schoolId, schoolId),
        isNull(students.deletedAt),
      ),
      columns: {
        id: true,
        academicYearId: true,
        currentClassId: true,
        admissionDate: true,
        studentIdentifier: true,
      },
    });

    if (!studentRow) {
      return {
        success: false,
        errorCode: "STUDENT_NOT_FOUND",
        error: "Student not found in this school.",
      };
    }

    // Immutable once set unless SUPER_ADMIN explicitly overrides
    if (studentRow.studentIdentifier) {
      if (!forceRegenerate) {
        return {
          success: true,
          studentId: studentRow.id,
          studentIdentifier: studentRow.studentIdentifier,
          alreadyExisted: true,
          regenerated: false,
        };
      }
      if (actor.role !== "SUPER_ADMIN") {
        return {
          success: false,
          errorCode: "FORBIDDEN",
          error:
            "Student Identifier is immutable once issued. SUPER_ADMIN authorization is required to regenerate.",
        };
      }
    }

    const [settings, yearRow, classRow] = await Promise.all([
      getSchoolIdentitySettings(schoolId, tx),
      tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.id, studentRow.academicYearId),
          eq(academicYears.schoolId, schoolId),
        ),
        columns: { label: true, startDate: true },
      }),
      studentRow.currentClassId
        ? tx.query.classes.findFirst({
            where: and(
              eq(classes.id, studentRow.currentClassId),
              eq(classes.schoolId, schoolId),
            ),
            columns: { gradeLevel: true },
          })
        : Promise.resolve(null),
    ]);

    const enrollmentYear =
      (yearRow?.startDate ? new Date(yearRow.startDate).getUTCFullYear() : null) ??
      (yearRow?.label?.match(/^(\d{4})/)?.[1]
        ? Number(yearRow.label.match(/^(\d{4})/)![1])
        : null) ??
      (studentRow.admissionDate
        ? new Date(studentRow.admissionDate).getUTCFullYear()
        : new Date().getUTCFullYear());

    const gradeToken = resolveGradeToken(classRow?.gradeLevel);
    const counterKey = `student_id:${enrollmentYear}`;
    const pattern = settings.studentIdPattern || "STU-{YEAR}-{SEQ}";

    let issuedIdentifier: string | null = null;
    for (let attempt = 1; attempt <= 5; attempt++) {
      const seq = await getNextSequenceValue(schoolId, counterKey, tx);
      const seqToken = String(seq).padStart(4, "0");
      const candidate = pattern
        .replace(/\{YEAR\}/g, String(enrollmentYear))
        .replace(/\{GRADE\}/g, gradeToken)
        .replace(/\{SEQ\}/g, seqToken);

      const existing = await tx.query.students.findFirst({
        where: and(
          eq(students.schoolId, schoolId),
          eq(students.studentIdentifier, candidate),
        ),
        columns: { id: true },
      });

      if (!existing || existing.id === studentRow.id) {
        issuedIdentifier = candidate;
        break;
      }
    }

    if (!issuedIdentifier) {
      return {
        success: false,
        errorCode: "COLLISION",
        error: "Unable to allocate a unique Student Identifier after retries.",
      };
    }

    const previousIdentifier = studentRow.studentIdentifier;
    const now = new Date();

    await tx
      .update(students)
      .set({
        studentIdentifier: issuedIdentifier,
        updatedAt: now,
      })
      .where(and(eq(students.id, studentRow.id), eq(students.schoolId, schoolId)));

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "students",
      recordId: studentRow.id,
      purposeId: "student_identity_management",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "StudentIdService",
      metadata: {
        studentIdentifier: issuedIdentifier,
        previousStudentIdentifier: previousIdentifier,
        regenerated: Boolean(previousIdentifier && forceRegenerate),
        pattern,
        counterKey,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: studentRow.id,
      eventType: previousIdentifier
        ? "StudentIdentifierOverriddenEvent"
        : "StudentIdentifierGeneratedEvent",
      payload: {
        studentId: studentRow.id,
        studentIdentifier: issuedIdentifier,
        previousStudentIdentifier: previousIdentifier,
        issuedByUserId: actor.userId,
      },
      status: "PENDING",
    });

    return {
      success: true,
      studentId: studentRow.id,
      studentIdentifier: issuedIdentifier,
      alreadyExisted: false,
      regenerated: Boolean(previousIdentifier && forceRegenerate),
    };
  };

  if (externalTx) return run(externalTx);
  return withTenant(schoolId, run);
}

export async function generateMissingStudentIds(
  schoolId: string,
  studentIds: string[],
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<{
  success: boolean;
  generatedCount: number;
  skippedCount: number;
  error?: string | undefined;
}> {
  if (!GENERATE_ALLOWED_ROLES.has(actor.role)) {
    return {
      success: false,
      generatedCount: 0,
      skippedCount: 0,
      error: "Forbidden: Role is not permitted to generate student identifiers.",
    };
  }

  return withTenant(schoolId, async (tx) => {
    let generatedCount = 0;
    let skippedCount = 0;

    for (const sid of studentIds) {
      const res = await generateStudentId(
        schoolId,
        sid,
        actor,
        { forceRegenerate: false },
        auditCtx,
        tx,
      );
      if (res.success && !res.alreadyExisted) {
        generatedCount++;
      } else {
        skippedCount++;
      }
    }

    return { success: true, generatedCount, skippedCount };
  });
}

export const StudentIdService = {
  generate: generateStudentId,
  generateMissing: generateMissingStudentIds,
};
