import {
  and,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import {
  academicYears,
  admissionApplications,
  assignmentSubmissions,
  auditLogs,
  boardRegistrations,
  classes,
  classSubjects,
  dpCoreTracker,
  feeConcessions,
  feeInvoices,
  feePayments,
  feeStructures,
  markEntries,
  resultSnapshots,
  sections,
  sectionSubjectTeachers,
  staff,
  studentAttendance,
  studentClassHistory,
  studentDocuments,
  studentFamilyMembers,
  students,
  studentSdmsFacilities,
} from "@schoolmitra/database/schema";
import { withTenant } from "../tenant";
import {
  computeLegacySearchHash,
  computeSearchHash,
  decryptData,
  encryptData,
} from "../encryption";
import type { UpdateStudentProfileInput } from "@schoolmitra/validators";
import { getClientRequestContext } from "../requestContext";
import { insertTenantAuditLogSafely } from "../auditLogger";
import { BUCKET_NAME, getSignedDownloadUrl } from "../s3";
import { provisionOrLinkParent } from "../parentLinkage";
import { autoAssignFeeStructuresToStudent } from "../feeAssignmentEngine";

export interface StudentsActor {
  userId: string;
  email: string;
  role: string;
}

export interface SearchStudentsParams {
  search?: string | undefined;
  classId?: string | undefined;
  status?: string | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

export interface ExportStudentsParams {
  search?: string | undefined;
  academicYearId?: string | undefined;
  classId?: string | undefined;
  sectionId?: string | undefined;
  status?: string | undefined;
  gender?: string | undefined;
  category?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

async function resolveTeacherAllowedSections(
  tx: any,
  schoolId: string,
  userId: string,
): Promise<string[]> {
  const ctSections = await tx.query.sections.findMany({
    where: and(
      eq(sections.schoolId, schoolId),
      eq(sections.classTeacherId, userId),
      eq(sections.isActive, true),
    ),
    columns: { id: true },
  });
  const saSections = await tx.query.sectionSubjectTeachers.findMany({
    where: and(
      eq(sectionSubjectTeachers.schoolId, schoolId),
      eq(sectionSubjectTeachers.teacherId, userId),
      eq(sectionSubjectTeachers.isActive, true),
    ),
    columns: { sectionId: true },
  });
  const dtClasses = await tx.query.classSubjects.findMany({
    where: and(
      eq(classSubjects.schoolId, schoolId),
      eq(classSubjects.assignedTeacherId, userId),
    ),
    columns: { classId: true },
  });
  const allSections = await tx.query.sections.findMany({
    where: eq(sections.schoolId, schoolId),
    columns: { id: true, classId: true, isActive: true },
  });

  const defaultTeacherSections =
    dtClasses.length > 0
      ? allSections
          .filter(
            (s: any) =>
              dtClasses.some((c: any) => c.classId === s.classId) && s.isActive,
          )
          .map((s: any) => s.id)
      : [];

  return Array.from(
    new Set<string>([
      ...ctSections.map((s: any) => s.id),
      ...saSections.map((s: any) => s.sectionId),
      ...defaultTeacherSections,
    ]),
  );
}

export async function getStudentsDirectoryData(
  schoolId: string,
  actor: StudentsActor,
) {
  const INITIAL_PAGE_SIZE = 30;
  const isAdmin = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(
    actor.role,
  );

  const studentCondition = isAdmin
    ? eq(students.schoolId, schoolId)
    : and(
        eq(students.schoolId, schoolId),
        sql`${students.currentSectionId} IN (
          SELECT s.id FROM sections s WHERE s.school_id = ${schoolId} AND s.is_active = true AND (
            s.class_teacher_id = ${actor.userId}
            OR s.id IN (SELECT sst.section_id FROM section_subject_teachers sst WHERE sst.school_id = ${schoolId} AND sst.teacher_id = ${actor.userId} AND sst.is_active = true)
            OR s.class_id IN (SELECT cs.class_id FROM class_subjects cs WHERE cs.school_id = ${schoolId} AND cs.assigned_teacher_id = ${actor.userId})
          )
        )`,
      );

  const { classesList, allSections, initialStudentRows, photoMap } =
    await withTenant(schoolId, async (tx) => {
      const classesList = await tx.query.classes.findMany({
        where: and(eq(classes.schoolId, schoolId), eq(classes.isActive, true)),
        orderBy: [classes.sortOrder, classes.displayName],
      });
      const allSections = await tx.query.sections.findMany({
        where: eq(sections.schoolId, schoolId),
        with: { class: true },
      });
      const initialStudentRows = await tx.query.students.findMany({
        where: studentCondition,
        columns: {
          id: true,
          admissionNumber: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          gender: true,
          currentClassId: true,
          currentSectionId: true,
          isActive: true,
          createdAt: true,
          penStatus: true,
          udiseTransferStatus: true,
          apaarIdStatus: true,
          apaarConsentStatus: true,
          aadhaarNameMatch: true,
          aadhaarDobMatch: true,
          aadhaarGenderMatch: true,
        },
        orderBy: [desc(students.createdAt)],
        limit: INITIAL_PAGE_SIZE + 1,
      });

      const studentIds = initialStudentRows.map((s) => s.id);
      const photoDocs =
        studentIds.length > 0
          ? await tx.query.studentDocuments.findMany({
              where: and(
                eq(studentDocuments.schoolId, schoolId),
                eq(studentDocuments.documentType, "PASSPORT_PHOTO"),
                inArray(studentDocuments.studentId, studentIds),
              ),
              columns: { studentId: true, s3Key: true },
            })
          : [];
      const photoMap = new Map(photoDocs.map((d) => [d.studentId, d.s3Key]));

      return { classesList, allSections, initialStudentRows, photoMap };
    });

  const hasNextPage = initialStudentRows.length > INITIAL_PAGE_SIZE;
  const pagedRows = hasNextPage
    ? initialStudentRows.slice(0, INITIAL_PAGE_SIZE)
    : initialStudentRows;
  const nextCursor =
    hasNextPage && pagedRows.length > 0
      ? new Date(pagedRows[pagedRows.length - 1]!.createdAt).toISOString()
      : null;

  const sectionMap = new Map(allSections.map((s) => [s.id, s]));

  const mapped = pagedRows.map((s) => {
    const sec = s.currentSectionId
      ? sectionMap.get(s.currentSectionId)
      : null;
    const firstName = decryptData(s.firstNameEncrypted) || "Unknown";
    const lastName = decryptData(s.lastNameEncrypted) || "";
    const fullName = `${firstName} ${lastName}`.trim();

    return {
      id: s.id,
      admissionNumber: s.admissionNumber,
      fullName,
      gender: s.gender,
      photoUrl: photoMap.get(s.id)
        ? `/api/files?key=${encodeURIComponent(photoMap.get(s.id)!)}`
        : null,
      className: sec?.class?.displayName || "",
      sectionName: sec?.name || "",
      classId: s.currentClassId || null,
      sectionId: s.currentSectionId || null,
      isActive: s.isActive,
      createdAt: s.createdAt
        ? new Date(s.createdAt).toISOString()
        : new Date().toISOString(),
      penStatus: s.penStatus,
      udiseTransferStatus: s.udiseTransferStatus,
      apaarIdStatus: s.apaarIdStatus,
      apaarConsentStatus: s.apaarConsentStatus,
      aadhaarNameMatch: s.aadhaarNameMatch,
      aadhaarDobMatch: s.aadhaarDobMatch,
      aadhaarGenderMatch: s.aadhaarGenderMatch,
    };
  });

  return {
    schoolClasses: classesList.map((c) => ({ id: c.id, name: c.displayName })),
    mappedStudents: mapped,
    initialNextCursor: nextCursor,
  };
}

export async function searchStudentsService(
  schoolId: string,
  actor: StudentsActor,
  params: SearchStudentsParams = {},
) {
  const limit = Math.min(params.limit || 30, 50);

  const { studentRows, allSections } = await withTenant(
    schoolId,
    async (tx) => {
      const conditions = [eq(students.schoolId, schoolId)];

      if (actor.role === "TEACHER") {
        const allowedSectionIds = await resolveTeacherAllowedSections(
          tx,
          schoolId,
          actor.userId,
        );
        if (allowedSectionIds.length > 0) {
          conditions.push(inArray(students.currentSectionId, allowedSectionIds));
        } else {
          conditions.push(
            eq(students.id, "00000000-0000-0000-0000-000000000000"),
          );
        }
      }

      if (params.classId && params.classId !== "ALL") {
        conditions.push(eq(students.currentClassId, params.classId));
      }

      if (params.status === "ACTIVE") {
        conditions.push(eq(students.isActive, true));
      } else if (params.status === "INACTIVE") {
        conditions.push(eq(students.isActive, false));
      }

      if (params.cursor) {
        const cursorDate = new Date(params.cursor);
        if (!isNaN(cursorDate.getTime())) {
          conditions.push(lt(students.createdAt, cursorDate));
        }
      }

      if (params.search && params.search.trim()) {
        const term = params.search.trim();
        const hash = computeSearchHash(term);
        const legacyHash = computeLegacySearchHash(term);
        conditions.push(
          or(
            ilike(students.admissionNumber, `%${term}%`),
            eq(students.firstNameSearchHash, hash),
            eq(students.lastNameSearchHash, hash),
            eq(students.firstNameSearchHash, legacyHash),
            eq(students.lastNameSearchHash, legacyHash),
          )!,
        );
      }

      const rows = await tx.query.students.findMany({
        where: and(...conditions),
        columns: {
          id: true,
          admissionNumber: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          gender: true,
          currentClassId: true,
          currentSectionId: true,
          isActive: true,
          createdAt: true,
          penStatus: true,
          udiseTransferStatus: true,
          apaarIdStatus: true,
          apaarConsentStatus: true,
          aadhaarNameMatch: true,
          aadhaarDobMatch: true,
          aadhaarGenderMatch: true,
        },
        orderBy: [desc(students.createdAt)],
        limit: limit + 1,
      });

      const secs = await tx.query.sections.findMany({
        where: eq(sections.schoolId, schoolId),
        with: { class: true },
      });

      return { studentRows: rows, allSections: secs };
    },
  );

  const hasNextPage = studentRows.length > limit;
  const pagedRows = hasNextPage ? studentRows.slice(0, limit) : studentRows;
  const nextCursor =
    hasNextPage && pagedRows.length > 0
      ? new Date(pagedRows[pagedRows.length - 1]!.createdAt).toISOString()
      : null;

  const sectionMap = new Map(allSections.map((s) => [s.id, s]));

  const mappedStudents = pagedRows.map((s) => {
    const sec = s.currentSectionId
      ? sectionMap.get(s.currentSectionId)
      : null;
    const firstName = decryptData(s.firstNameEncrypted) || "Unknown";
    const lastName = decryptData(s.lastNameEncrypted) || "";
    const fullName = `${firstName} ${lastName}`.trim();

    return {
      id: s.id,
      admissionNumber: s.admissionNumber,
      fullName,
      gender: s.gender,
      className: sec?.class?.displayName || "",
      sectionName: sec?.name || "",
      classId: s.currentClassId || null,
      sectionId: s.currentSectionId || null,
      isActive: s.isActive,
      createdAt: s.createdAt
        ? new Date(s.createdAt).toISOString()
        : new Date().toISOString(),
      penStatus: s.penStatus,
      udiseTransferStatus: s.udiseTransferStatus,
      apaarIdStatus: s.apaarIdStatus,
      apaarConsentStatus: s.apaarConsentStatus,
      aadhaarNameMatch: s.aadhaarNameMatch,
      aadhaarDobMatch: s.aadhaarDobMatch,
      aadhaarGenderMatch: s.aadhaarGenderMatch,
    };
  });

  return {
    students: mappedStudents,
    nextCursor,
    totalReturned: mappedStudents.length,
  };
}

export async function exportStudentsService(
  schoolId: string,
  actor: StudentsActor,
  params: ExportStudentsParams = {},
): Promise<Record<string, unknown>[]> {
  const { studentRows, allSections } = await withTenant(
    schoolId,
    async (tx) => {
      const conditions = [eq(students.schoolId, schoolId)];

      if (actor.role === "TEACHER") {
        const allowedSectionIds = await resolveTeacherAllowedSections(
          tx,
          schoolId,
          actor.userId,
        );
        if (allowedSectionIds.length > 0) {
          conditions.push(inArray(students.currentSectionId, allowedSectionIds));
        } else {
          return { studentRows: [] as any[], allSections: [] as any[] };
        }
      }

      if (params.classId && params.classId !== "ALL") {
        conditions.push(eq(students.currentClassId, params.classId));
      }
      if (params.sectionId && params.sectionId !== "ALL") {
        conditions.push(eq(students.currentSectionId, params.sectionId));
      }
      if (params.status === "ACTIVE") {
        conditions.push(eq(students.isActive, true));
      } else if (params.status === "INACTIVE") {
        conditions.push(eq(students.isActive, false));
      }
      if (params.gender && params.gender !== "ALL") {
        conditions.push(eq(students.gender, params.gender as any));
      }
      if (params.category && params.category !== "ALL") {
        conditions.push(eq(students.category, params.category as any));
      }
      if (params.dateFrom) {
        const fromDate = new Date(params.dateFrom);
        if (!isNaN(fromDate.getTime())) {
          conditions.push(gte(students.createdAt, fromDate));
        }
      }
      if (params.dateTo) {
        const toDate = new Date(`${params.dateTo}T23:59:59.999Z`);
        if (!isNaN(toDate.getTime())) {
          conditions.push(lte(students.createdAt, toDate));
        }
      }
      if (params.search && params.search.trim()) {
        const term = params.search.trim();
        const hash = computeSearchHash(term);
        const legacyHash = computeLegacySearchHash(term);
        conditions.push(
          or(
            ilike(students.admissionNumber, `%${term}%`),
            eq(students.firstNameSearchHash, hash),
            eq(students.lastNameSearchHash, hash),
            eq(students.firstNameSearchHash, legacyHash),
            eq(students.lastNameSearchHash, legacyHash),
          )!,
        );
      }

      const rows = await tx.query.students.findMany({
        where: and(...conditions),
        orderBy: [desc(students.createdAt)],
        limit: 5000,
      });
      const secs = await tx.query.sections.findMany({
        where: eq(sections.schoolId, schoolId),
        with: { class: true },
      });
      return { studentRows: rows, allSections: secs };
    },
  );

  const sectionMap = new Map(allSections.map((s) => [s.id, s]));

  return studentRows.map((s) => {
    const sec = s.currentSectionId
      ? sectionMap.get(s.currentSectionId)
      : null;
    const firstName = decryptData(s.firstNameEncrypted) || "";
    const lastName = s.lastNameEncrypted
      ? decryptData(s.lastNameEncrypted) || ""
      : "";
    return {
      admission_number: s.admissionNumber,
      first_name: firstName,
      last_name: lastName,
      gender: s.gender || "",
      date_of_birth: s.dateOfBirth || "",
      class_name: sec?.class?.displayName || "",
      section_name: sec?.name || "",
      category: s.category || "",
      status: s.isActive ? "ACTIVE" : "INACTIVE",
    };
  });
}

export async function deleteStudentCompletelyService(
  schoolId: string,
  studentId: string,
) {
  try {
    await withTenant(schoolId, async (tx) => {
      const stuRes: any = await tx.execute(
        sql`SELECT application_id FROM students WHERE id = ${studentId} AND school_id = ${schoolId} LIMIT 1`,
      );
      const applicationId = (stuRes.rows || stuRes)[0]?.application_id as
        | string
        | undefined;

      const tablesRes: any = await tx.execute(sql`
        SELECT DISTINCT table_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND column_name = 'student_id'
          AND table_name <> 'students'
      `);
      const rows = (tablesRes.rows || tablesRes) as Array<{
        table_name: string;
      }>;
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(studentId);
      if (!isUuid) {
        throw new Error("Invalid student ID format.");
      }
      for (const { table_name } of rows) {
        if (!/^[a-zA-Z0-9_]+$/.test(table_name)) continue;
        await tx.execute(
          sql`DELETE FROM ${sql.identifier(table_name)} WHERE student_id = ${studentId}`,
        );
      }
      await tx.execute(
        sql`DELETE FROM students WHERE id = ${studentId} AND school_id = ${schoolId}`,
      );

      if (applicationId) {
        await tx.execute(
          sql`DELETE FROM admission_waitlist WHERE application_id = ${applicationId} AND school_id = ${schoolId}`,
        );
        await tx.execute(
          sql`DELETE FROM admission_documents WHERE application_id = ${applicationId} AND school_id = ${schoolId}`,
        );
        await tx.execute(
          sql`DELETE FROM admission_workflow_steps WHERE application_id = ${applicationId} AND school_id = ${schoolId}`,
        );
        await tx.execute(
          sql`DELETE FROM admission_applications WHERE id = ${applicationId} AND school_id = ${schoolId}`,
        );
      }
    });

    return { success: true as const };
  } catch (error: any) {
    console.error("[deleteStudentCompletelyService] Error:", error);
    return {
      success: false as const,
      message: error?.message || "Failed to delete student",
    };
  }
}

export async function verifyStudentDocumentService(
  schoolId: string,
  ctx: StudentsActor,
  documentId: string,
) {
  try {
    const clientContext = getClientRequestContext();
    const doc = await withTenant(schoolId, async (tx) => {
      const found = await tx.query.studentDocuments.findFirst({
        where: and(
          eq(studentDocuments.id, documentId),
          eq(studentDocuments.schoolId, schoolId),
        ),
      });
      if (!found) return null;

      const now = new Date();
      await tx
        .update(studentDocuments)
        .set({
          isVerified: true,
          verifiedById: ctx.userId,
          verifiedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(studentDocuments.id, documentId),
            eq(studentDocuments.schoolId, schoolId),
          ),
        );
      return found;
    });

    if (!doc) {
      return { success: false as const, message: "Student document not found" };
    }

    await insertTenantAuditLogSafely({
      schoolId,
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "student_documents",
      recordId: documentId,
      ipAddress: clientContext.ipAddress || "127.0.0.1",
      userAgent: clientContext.userAgent || "Fastify/VerifyStudentDocument",
      metadata: {
        event: "DOCUMENT_VERIFIED",
        studentId: doc.studentId,
        documentType: doc.documentType,
        fileName: doc.originalFileName,
      },
    });

    return { success: true as const, studentId: doc.studentId };
  } catch (error: any) {
    console.error("Failed to verify student document:", error);
    return {
      success: false as const,
      message: error?.message || "Verification failed",
    };
  }
}

export async function rejectStudentDocumentService(
  schoolId: string,
  ctx: StudentsActor,
  documentId: string,
  rejectionReason?: string,
) {
  try {
    const clientContext = getClientRequestContext();
    const doc = await withTenant(schoolId, async (tx) => {
      const found = await tx.query.studentDocuments.findFirst({
        where: and(
          eq(studentDocuments.id, documentId),
          eq(studentDocuments.schoolId, schoolId),
        ),
      });
      if (!found) return null;

      const now = new Date();
      await tx
        .update(studentDocuments)
        .set({
          isVerified: false,
          verifiedById: null,
          verifiedAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(studentDocuments.id, documentId),
            eq(studentDocuments.schoolId, schoolId),
          ),
        );
      return found;
    });

    if (!doc) {
      return { success: false as const, message: "Student document not found" };
    }

    await insertTenantAuditLogSafely({
      schoolId,
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "student_documents",
      recordId: documentId,
      ipAddress: clientContext.ipAddress || "127.0.0.1",
      userAgent: clientContext.userAgent || "Fastify/RejectStudentDocument",
      metadata: {
        event: "DOCUMENT_REJECTED",
        reason: rejectionReason || "Rejected by administrator",
        studentId: doc.studentId,
        documentType: doc.documentType,
        fileName: doc.originalFileName,
      },
    });

    return { success: true as const, studentId: doc.studentId };
  } catch (error: any) {
    console.error("Failed to reject student document:", error);
    return {
      success: false as const,
      message: error?.message || "Rejection failed",
    };
  }
}

export async function inviteAndLinkParentService(
  schoolId: string,
  ctx: StudentsActor,
  studentId: string,
) {
  try {
    const clientContext = getClientRequestContext();
    const student = await withTenant(schoolId, (tx) =>
      tx.query.students.findFirst({
        where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
        with: {
          familyMembers: true,
        },
      }),
    );

    if (!student) {
      return { success: false as const, message: "Student record not found." };
    }

    const primaryGuardian =
      student.familyMembers.find((f) => f.isPrimaryContact) ||
      student.familyMembers.find((f) => f.emailEncrypted) ||
      student.familyMembers[0];

    let guardianName = "Parent Guardian";
    let primaryMobile: string | null = null;
    let primaryEmail: string | null = null;

    if (primaryGuardian) {
      guardianName = decryptData(primaryGuardian.nameEncrypted) || "Parent Guardian";
      primaryMobile = primaryGuardian.mobileEncrypted
        ? decryptData(primaryGuardian.mobileEncrypted)
        : null;
      primaryEmail = primaryGuardian.emailEncrypted
        ? decryptData(primaryGuardian.emailEncrypted)
        : null;
    }

    if (
      (!primaryEmail || !primaryEmail.trim()) &&
      (!primaryMobile || !primaryMobile.trim())
    ) {
      return {
        success: false as const,
        message:
          "Neither guardian email nor mobile found on student profile. Please add contact details before inviting.",
      };
    }

    const result = await provisionOrLinkParent({
      schoolId,
      studentId,
      primaryEmail: primaryEmail?.trim() ?? null,
      primaryMobile: primaryMobile?.trim() ?? null,
      guardianName: guardianName.trim(),
      performedByUserId: ctx.userId,
    });

    await insertTenantAuditLogSafely({
      schoolId,
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "students",
      recordId: studentId,
      ipAddress: clientContext.ipAddress || "0.0.0.0",
      userAgent: clientContext.userAgent || "Fastify/InviteParent",
      metadata: {
        event: "PARENT_INVITED_AND_LINKED",
        studentId,
        parentUserId: result.parentUserId,
        isNewlyProvisioned: result.isNewlyProvisioned,
      },
    });

    return {
      success: true as const,
      isNewlyProvisioned: result.isNewlyProvisioned,
      credentials: result.parentCredentials,
    };
  } catch (err: any) {
    console.error("Failed to invite and link parent:", err);
    return {
      success: false as const,
      message: err?.message || "Invitation failed",
    };
  }
}

export async function updateStudentPhotoService(
  schoolId: string,
  studentId: string,
  photoS3Key: string | null,
) {
  try {
    if (
      photoS3Key &&
      !photoS3Key.startsWith(`${schoolId}/`) &&
      !photoS3Key.startsWith(`schools/${schoolId}/`)
    ) {
      return {
        success: false as const,
        message: "Cross-tenant storage photo key rejected.",
      };
    }

    const updated = await withTenant(schoolId, async (tx) => {
      const s = await tx.query.students.findFirst({
        where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
      });
      if (!s) return false;
      await tx
        .update(students)
        .set({ photoS3Key, updatedAt: new Date() })
        .where(
          and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
        );
      return true;
    });

    if (!updated) {
      return {
        success: false as const,
        message: "Student not found or unauthorized.",
      };
    }
    return { success: true as const };
  } catch (err: any) {
    console.error("Failed to update student photo:", err);
    return {
      success: false as const,
      message: err?.message || "Failed to update student photo",
    };
  }
}

export async function getStudent360PageData(
  schoolId: string,
  actor: StudentsActor,
  rawStudentId: string,
) {
  const studentId = decodeURIComponent(rawStudentId).trim();
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      studentId,
    );
  const studentWhere = isUuid
    ? and(eq(students.id, studentId), eq(students.schoolId, schoolId))
    : and(
        eq(students.admissionNumber, studentId),
        eq(students.schoolId, schoolId),
      );

  const result: any = await withTenant(schoolId, async (tx): Promise<any> => {
    const student = await tx.query.students.findFirst({
      where: studentWhere,
      with: { academicYear: true },
    });

    if (!student) {
      return null;
    }

    let isTeacherAssigned = false;
    if (actor.role === "TEACHER") {
      const isClassTeacher = student.currentSectionId
        ? await tx.query.sections.findFirst({
            where: and(
              eq(sections.id, student.currentSectionId),
              eq(sections.classTeacherId, actor.userId),
            ),
          })
        : null;
      const isSubjectTeacher =
        !isClassTeacher && student.currentSectionId
          ? await tx.query.sectionSubjectTeachers.findFirst({
              where: and(
                eq(sectionSubjectTeachers.sectionId, student.currentSectionId),
                eq(sectionSubjectTeachers.teacherId, actor.userId),
                eq(sectionSubjectTeachers.isActive, true),
              ),
            })
          : null;
      const isClassSubjectTeacher =
        !isClassTeacher && !isSubjectTeacher && student.currentClassId
          ? await tx.query.classSubjects.findFirst({
              where: and(
                eq(classSubjects.classId, student.currentClassId),
                eq(classSubjects.assignedTeacherId, actor.userId),
              ),
            })
          : null;

      if (!isClassTeacher && !isSubjectTeacher && !isClassSubjectTeacher) {
        return { accessDenied: true as const };
      }
      isTeacherAssigned = true;
    }

    const canViewFees = [
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "ACCOUNTANT",
      "PARENT",
    ].includes(actor.role);
    const canMutateFees = [
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "ACCOUNTANT",
    ].includes(actor.role);
    const canViewExams = actor.role !== "TEACHER" || isTeacherAssigned;

    const currentClass = student.currentClassId
      ? await tx.query.classes.findFirst({
          where: eq(classes.id, student.currentClassId),
        })
      : null;
    const currentSection = student.currentSectionId
      ? await tx.query.sections.findFirst({
          where: eq(sections.id, student.currentSectionId),
          with: { classTeacher: true },
        })
      : null;
    const classSubjectsList = student.currentClassId
      ? await tx.query.classSubjects.findMany({
          where: eq(classSubjects.classId, student.currentClassId),
          with: { subject: true, teacher: true },
        })
      : [];
    const sectionAllocations = student.currentSectionId
      ? await tx.query.sectionSubjectTeachers.findMany({
          where: and(
            eq(sectionSubjectTeachers.sectionId, student.currentSectionId),
            eq(sectionSubjectTeachers.isActive, true),
          ),
          with: { teacher: true },
        })
      : [];
    const attendanceEntries = await tx.query.studentAttendance.findMany({
      where: and(
        eq(studentAttendance.studentId, student.id),
        eq(studentAttendance.schoolId, schoolId),
      ),
      orderBy: [desc(studentAttendance.attendanceDate)],
      limit: 50,
    });
    const feeStructuresList =
      canViewFees && student.currentClassId
        ? await tx.query.feeStructures.findMany({
            where: and(
              eq(feeStructures.classId, student.currentClassId),
              eq(feeStructures.schoolId, schoolId),
            ),
            with: { feeHead: true },
          })
        : [];
    const studentInvoicesList = canViewFees
      ? await tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.studentId, student.id),
            eq(feeInvoices.schoolId, schoolId),
          ),
          with: { feeStructure: { with: { feeHead: true } } },
          orderBy: [desc(feeInvoices.createdAt)],
        })
      : [];
    const studentConcessionsList = canViewFees
      ? await tx.query.feeConcessions.findMany({
          where: and(
            eq(feeConcessions.studentId, student.id),
            eq(feeConcessions.schoolId, schoolId),
          ),
        })
      : [];
    const familyMembers = await tx.query.studentFamilyMembers.findMany({
      where: and(
        eq(studentFamilyMembers.studentId, student.id),
        eq(studentFamilyMembers.schoolId, schoolId),
      ),
    });
    const documents = await tx.query.studentDocuments.findMany({
      where: and(
        eq(studentDocuments.studentId, student.id),
        eq(studentDocuments.schoolId, schoolId),
      ),
      orderBy: [desc(studentDocuments.createdAt)],
    });
    const history = await tx.query.studentClassHistory.findMany({
      where: and(
        eq(studentClassHistory.studentId, student.id),
        eq(studentClassHistory.schoolId, schoolId),
      ),
      with: { academicYear: true },
      orderBy: [desc(studentClassHistory.createdAt)],
    });
    const allClasses = await tx.query.classes.findMany({
      where: eq(classes.schoolId, schoolId),
    });
    const allSecs = await tx.query.sections.findMany({
      where: eq(sections.schoolId, schoolId),
    });
    const studentMarkEntriesList = canViewExams
      ? await tx.query.markEntries.findMany({
          where: and(
            eq(markEntries.studentId, student.id),
            eq(markEntries.schoolId, schoolId),
          ),
          with: { exam: true, subject: true, component: true },
          orderBy: [desc(markEntries.enteredAt)],
        })
      : [];
    const studentResultSnapshotsList = canViewExams
      ? await tx.query.resultSnapshots.findMany({
          where: and(
            eq(resultSnapshots.studentId, student.id),
            eq(resultSnapshots.schoolId, schoolId),
            eq(resultSnapshots.isCurrent, true),
          ),
          with: { setup: true },
          orderBy: [desc(resultSnapshots.frozenAt)],
        })
      : [];
    const studentSubmissionsList = await tx.query.assignmentSubmissions.findMany(
      {
        where: and(
          eq(assignmentSubmissions.studentId, student.id),
          eq(assignmentSubmissions.schoolId, schoolId),
        ),
        with: {
          assignment: {
            with: { classSubject: { with: { subject: true } } },
          },
        },
        orderBy: [desc(assignmentSubmissions.submittedAt)],
      },
    );
    const termAttendanceAgg = await tx
      .select({
        status: studentAttendance.status,
        count: sql<number>`count(*)::int`,
      })
      .from(studentAttendance)
      .where(
        and(
          eq(studentAttendance.studentId, student.id),
          eq(studentAttendance.schoolId, schoolId),
          student.academicYearId
            ? eq(studentAttendance.academicYearId, student.academicYearId)
            : undefined,
        ),
      )
      .groupBy(studentAttendance.status);

    const classTeacherUser = currentSection?.classTeacher;
    const allocationMap = new Map(
      sectionAllocations.map((a) => [a.classSubjectId, a.teacher]),
    );
    const teacherUserIds = Array.from(
      new Set(
        [
          currentSection?.classTeacherId,
          ...sectionAllocations.map((a) => a.teacherId),
          ...classSubjectsList.map((cs) => cs.assignedTeacherId),
        ].filter(Boolean) as string[],
      ),
    );
    const staffProfiles =
      teacherUserIds.length > 0
        ? await tx.query.staff.findMany({
            where: and(
              eq(staff.schoolId, schoolId),
              inArray(staff.userId, teacherUserIds),
            ),
          })
        : [];
    const staffNameMap = new Map<string, string>();
    for (const s of staffProfiles) {
      if (s.userId) {
        const fName = decryptData(s.firstNameEncrypted) || "";
        const lName = decryptData(s.lastNameEncrypted) || "";
        const fullName = `${fName} ${lName}`.trim();
        if (fullName) staffNameMap.set(s.userId, fullName);
      }
    }

    const subjects = classSubjectsList.map((cs) => {
      const overrideTeacher = allocationMap.get(cs.id);
      const teacherId = overrideTeacher?.id || cs.teacher?.id;
      const teacherName =
        (teacherId && staffNameMap.get(teacherId)) ||
        overrideTeacher?.email?.split("@")[0] ||
        cs.teacher?.email?.split("@")[0] ||
        "Not Assigned";
      return {
        id: cs.id,
        name: cs.subject?.name || "Subject",
        code: cs.subject?.code || "SUB",
        teacherName,
      };
    });

    let termTotal = 0;
    let termPresent = 0;
    let termAbsent = 0;
    let termLate = 0;
    if (termAttendanceAgg && termAttendanceAgg.length > 0) {
      for (const row of termAttendanceAgg) {
        const c = Number(row.count || 0);
        termTotal += c;
        if (row.status === "PRESENT") termPresent += c;
        else if (row.status === "ABSENT") termAbsent += c;
        else if (row.status === "LATE") termLate += c;
      }
    } else {
      termTotal = attendanceEntries.length;
      termPresent = attendanceEntries.filter(
        (a) => a.status === "PRESENT",
      ).length;
      termAbsent = attendanceEntries.filter(
        (a) => a.status === "ABSENT",
      ).length;
      termLate = attendanceEntries.filter((a) => a.status === "LATE").length;
    }
    const attendancePercentage =
      termTotal > 0 ? Math.round((termPresent / termTotal) * 100) : null;

    const classMap = new Map(allClasses.map((c) => [c.id, c.displayName]));
    const secMap = new Map(allSecs.map((s) => [s.id, s.name]));
    const mappedHistory = history.map((h) => ({
      id: h.id,
      academicYearLabel: h.academicYear?.label || "Session",
      className: classMap.get(h.classId) || "Class",
      sectionName: secMap.get(h.sectionId) || "A",
      promotionStatus: h.promotionStatus,
      createdAt: h.createdAt
        ? new Date(h.createdAt).toISOString()
        : new Date().toISOString(),
    }));

    const timelineEvents: Array<any> = [];
    let linkedApplication: any = null;
    if (student.admissionApplicationId) {
      const app = await tx.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, student.admissionApplicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
        with: { workflowSteps: true },
      });
      if (app) {
        linkedApplication = app;
        timelineEvents.push({
          id: `app-${app.id}`,
          date: app.createdAt
            ? new Date(app.createdAt).toISOString()
            : new Date().toISOString(),
          title: `Application Submitted (${app.applicationNumber})`,
          description: `Admission application submitted for Grade ${app.gradeAppliedFor}.`,
          type: "ADMISSION",
        });
        if (app.workflowSteps) {
          for (const step of app.workflowSteps) {
            if (step.stepName !== "APPLICATION_SUBMITTED" && step.completedAt) {
              timelineEvents.push({
                id: `step-${step.id}`,
                date: step.completedAt
                  ? new Date(step.completedAt).toISOString()
                  : new Date().toISOString(),
                title: `Workflow: ${step.stepName}`,
                description:
                  step.notes || `Application progressed to ${step.stepName}.`,
                type: "ADMISSION",
              });
            }
          }
        }
      }
    }

    timelineEvents.push({
      id: `enroll-${student.id}`,
      date: student.admissionDate
        ? new Date(student.admissionDate).toISOString()
        : new Date().toISOString(),
      title: `Enrolled into ${currentClass?.displayName || "Class"} • Section ${currentSection?.name || "A"}`,
      description: `Official institutional admission record established under Admission No ${student.admissionNumber}.`,
      type: "ENROLLMENT",
    });

    for (const h of mappedHistory) {
      if (h.promotionStatus === "PROMOTED") {
        timelineEvents.push({
          id: `history-${h.id}`,
          date: h.createdAt,
          title: `Promoted to ${h.className} • Section ${h.sectionName}`,
          description: `Academic advancement recorded for session ${h.academicYearLabel}.`,
          type: "ACADEMIC",
        });
      }
    }
    for (const inv of studentInvoicesList) {
      if (parseFloat(inv.paidAmount || "0") > 0) {
        const rawDate = (inv as any).updatedAt || (inv as any).createdAt;
        timelineEvents.push({
          id: `fee-paid-${inv.id}`,
          date: rawDate
            ? new Date(rawDate).toISOString()
            : new Date().toISOString(),
          title: `Fee Payment Received (₹${inv.paidAmount})`,
          description: `Payment recorded towards invoice #${inv.invoiceNumber} (${(inv as any).feeStructure?.feeHead?.name || inv.term}).`,
          type: "FEE",
        });
      }
    }
    for (const entry of studentMarkEntriesList) {
      timelineEvents.push({
        id: `exam-${entry.id}`,
        date: entry.enteredAt
          ? new Date(entry.enteredAt).toISOString()
          : new Date().toISOString(),
        title: `Exam Score: ${entry.exam?.name || "Exam"} • ${entry.subject?.name || "Subject"}`,
        description: entry.isAbsent
          ? "Marked absent for this examination."
          : `Recorded ${entry.marksObtained} / ${entry.maxMarks}${entry.grade ? ` (Grade ${entry.grade})` : ""}.`,
        type: "ACADEMIC",
      });
    }
    for (const snap of studentResultSnapshotsList) {
      if (snap.publishedAt) {
        timelineEvents.push({
          id: `report-${snap.id}`,
          date: new Date(snap.publishedAt).toISOString(),
          title: `Report Card Released: ${snap.setup?.name || "Evaluation Report"}`,
          description:
            "Official consolidated performance report card published for academic record.",
          type: "ACADEMIC",
        });
      }
    }
    for (const sub of studentSubmissionsList) {
      timelineEvents.push({
        id: `homework-${sub.id}`,
        date: sub.submittedAt
          ? new Date(sub.submittedAt).toISOString()
          : new Date().toISOString(),
        title: `Homework Submitted: ${sub.assignment?.title || "Assignment"}`,
        description: `${sub.assignment?.classSubject?.subject?.name || "Subject"} assignment submitted${sub.isLate ? " (late submission)" : ""}.`,
        type: "ACADEMIC",
      });
    }
    timelineEvents.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );

    const availableClasses = await tx.query.classes.findMany({
      where: and(eq(classes.schoolId, schoolId), eq(classes.isActive, true)),
      with: { sections: { where: eq(sections.isActive, true) } },
      orderBy: [classes.sortOrder, classes.displayName],
    });
    const availableYears = await tx.query.academicYears.findMany({
      where: eq(academicYears.schoolId, schoolId),
      orderBy: [desc(academicYears.startDate)],
    });

    const canViewRestrictedFacilities = [
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "SUPER_ADMIN",
    ].includes(actor.role);
    const boardRegRows = await tx
      .select()
      .from(boardRegistrations)
      .where(
        and(
          eq(boardRegistrations.studentId, student.id),
          eq(boardRegistrations.schoolId, schoolId),
        ),
      )
      .orderBy(desc(boardRegistrations.createdAt));
    const sdmsFacilityRow = canViewRestrictedFacilities
      ? await tx.query.studentSdmsFacilities.findFirst({
          where: and(
            eq(studentSdmsFacilities.schoolId, schoolId),
            eq(studentSdmsFacilities.studentId, student.id),
          ),
        })
      : null;
    const dpCoreRows = await tx.query.dpCoreTracker.findMany({
      where: and(
        eq(dpCoreTracker.schoolId, schoolId),
        eq(dpCoreTracker.studentId, student.id),
      ),
    });

    return {
      student,
      linkedApplication,
      currentClass,
      currentSection,
      classTeacherUser,
      staffNameMap,
      familyMembers,
      subjects,
      totalAtt: termTotal,
      presentCount: termPresent,
      absentCount: termAbsent,
      lateCount: termLate,
      attendancePercentage,
      attendanceEntries,
      applicableFeeStructures: feeStructuresList,
      studentInvoices: studentInvoicesList,
      studentConcessions: studentConcessionsList,
      documents,
      mappedHistory,
      timelineEvents,
      canViewFees,
      canMutateFees,
      canViewExams,
      studentMarkEntriesList,
      studentResultSnapshotsList,
      studentSubmissionsList,
      availableClasses,
      availableYears,
      canViewRestrictedFacilities,
      boardRegRows,
      sdmsFacilityRow,
      dpCoreRows,
    };
  });

  if (!result) return { found: false as const };
  if ("accessDenied" in result) return { accessDenied: true as const };

  const {
    student,
    linkedApplication,
    currentClass,
    currentSection,
    classTeacherUser,
    staffNameMap,
    familyMembers,
    subjects,
    totalAtt,
    presentCount,
    absentCount,
    lateCount,
    attendancePercentage,
    attendanceEntries,
    applicableFeeStructures,
    studentInvoices,
    studentConcessions,
    documents,
    mappedHistory,
    timelineEvents,
    canViewFees,
    canMutateFees,
    canViewExams,
    studentMarkEntriesList,
    studentResultSnapshotsList,
    studentSubmissionsList,
    availableClasses,
    availableYears,
    canViewRestrictedFacilities,
    boardRegRows,
    sdmsFacilityRow,
    dpCoreRows,
  } = result;

  const photoUrl = student.photoS3Key
    ? await getSignedDownloadUrl(
        student.photoS3Key,
        process.env.S3_BUCKET_NAME || BUCKET_NAME,
        900,
        schoolId,
      ).catch(() => null)
    : null;

  let entryRecord: any = null;
  if (linkedApplication?.isMidYear) {
    const tcDoc = documents.find((d: any) => d.documentType === "PREVIOUS_TC");
    const rcDoc = documents.find(
      (d: any) => d.documentType === "PREVIOUS_REPORT_CARD",
    );
    const previousTcSignedUrl = tcDoc?.s3Key
      ? await getSignedDownloadUrl(tcDoc.s3Key, BUCKET_NAME, 900, schoolId).catch(
          () => null,
        )
      : null;
    const previousReportCardSignedUrl = rcDoc?.s3Key
      ? await getSignedDownloadUrl(rcDoc.s3Key, BUCKET_NAME, 900, schoolId).catch(
          () => null,
        )
      : null;

    entryRecord = {
      isMidYear: true,
      applicationId: linkedApplication.id,
      applicationNumber: linkedApplication.applicationNumber,
      joiningDate: linkedApplication.joiningDate ?? null,
      effectiveFromDate: student.effectiveFromDate
        ? String(student.effectiveFromDate).slice(0, 10)
        : null,
      previousSchoolName:
        linkedApplication.previousSchoolName ?? student.previousSchool ?? null,
      previousSchoolUdiseCode:
        linkedApplication.previousSchoolUdiseCode ?? null,
      previousSchoolTcNumber: linkedApplication.previousSchoolTcNumber ?? null,
      previousSchoolBoard: linkedApplication.previousSchoolBoard ?? null,
      previousSchoolWorkingDays:
        student.previousSchoolWorkingDays ??
        linkedApplication.previousSchoolWorkingDays ??
        0,
      previousSchoolDaysPresent:
        student.previousSchoolDaysPresent ??
        linkedApplication.previousSchoolDaysPresent ??
        0,
      previousMarksPercentage:
        linkedApplication.previousMarksPercentage ?? null,
      previousTcVerificationMethod:
        linkedApplication.previousTcVerificationMethod ?? null,
      tcVerifiedAt: linkedApplication.tcVerifiedAt
        ? new Date(linkedApplication.tcVerifiedAt).toISOString()
        : null,
      previousTcPortalUrl: linkedApplication.previousTcPortalUrl ?? null,
      sdmsDropboxStatus: linkedApplication.sdmsDropboxStatus ?? null,
      previousTcSignedUrl,
      previousReportCardSignedUrl,
    };
  }

  const firstNameDecrypted = decryptData(student.firstNameEncrypted);
  const lastNameDecrypted = decryptData(student.lastNameEncrypted);
  const isNameRecorded = Boolean(
    firstNameDecrypted && firstNameDecrypted.trim(),
  );
  const fullName = isNameRecorded
    ? `${firstNameDecrypted} ${lastNameDecrypted || ""}`.trim()
    : "Name not recorded";

  const examMarks = studentMarkEntriesList.map((entry: any) => {
    const obtained =
      entry.marksObtained !== null ? parseFloat(entry.marksObtained) : null;
    const max = parseFloat(entry.maxMarks || "100");
    const pct =
      obtained !== null && max > 0 ? Math.round((obtained / max) * 100) : null;
    return {
      id: entry.id,
      examName: entry.exam?.name || "Exam",
      subjectName: entry.subject?.name || "Subject",
      subjectCode: entry.subject?.code || "",
      componentName: entry.component?.displayName || null,
      marksObtained: obtained,
      maxMarks: max,
      percentage: pct,
      grade: entry.grade,
      isAbsent: entry.isAbsent,
      isMedicalExempt: entry.isMedicalExempt,
      remarks: entry.remarks,
      enteredAt: entry.enteredAt
        ? new Date(entry.enteredAt).toISOString()
        : new Date().toISOString(),
    };
  });

  const reportCards = studentResultSnapshotsList.map((snap: any) => {
    const p = (snap.payload as any) || {};
    return {
      id: snap.id,
      setupName: snap.setup?.name || "Evaluation Report",
      version: snap.version,
      frozenAt: snap.frozenAt
        ? new Date(snap.frozenAt).toISOString()
        : new Date().toISOString(),
      publishedAt: snap.publishedAt
        ? new Date(snap.publishedAt).toISOString()
        : null,
      rank: p.rank ?? p.classRank ?? null,
      percentage: p.percentage ?? p.overallPercentage ?? null,
      totalMarks: p.totalMarks ?? p.marksObtained ?? null,
      maxMarks: p.maxMarks ?? p.totalMaxMarks ?? null,
      grade: p.grade ?? p.overallGrade ?? null,
    };
  });

  const homeworkSubmissions = studentSubmissionsList.map((sub: any) => {
    const asgn = sub.assignment;
    return {
      id: sub.id,
      assignmentTitle: asgn?.title || "Assignment",
      subjectName: asgn?.classSubject?.subject?.name || "Subject",
      subjectCode: asgn?.classSubject?.subject?.code || "",
      dueDate: asgn?.dueDate ? new Date(asgn.dueDate).toISOString() : null,
      submittedAt: sub.submittedAt
        ? new Date(sub.submittedAt).toISOString()
        : new Date().toISOString(),
      isLate: sub.isLate,
      marksAwarded: sub.marksAwarded,
      maxMarks: asgn?.maxMarks ?? null,
      plagiarismFlagged: sub.plagiarismFlagged,
      remarks: sub.remarks,
    };
  });

  const boardHistory = [
    ...boardRegRows.map((reg: any) => ({
      id: `reg-${reg.id}`,
      label: `${reg.board} · ${reg.registrationType.replace(/_/g, " ")}`,
      status: reg.status,
      detail: [
        reg.boardRollNumber ? `Roll: ${reg.boardRollNumber}` : null,
        reg.penNumberSnapshot ? `PEN: ${reg.penNumberSnapshot}` : null,
        reg.apaarReportingStatus !== "REFUSED"
          ? `APAAR: ${reg.apaarReportingStatus}`
          : "APAAR: Optional",
      ]
        .filter(Boolean)
        .join(" · "),
    })),
    ...mappedHistory
      .filter(
        (h: any) =>
          typeof h.notes === "string" && h.notes.includes("[Board Result "),
      )
      .map((h: any) => ({
        id: `hist-${h.id}`,
        label: `${h.academicYearName || "Board"} Result`,
        status: h.status || "RECORDED",
        detail: h.notes,
      })),
  ];

  const data = {
    id: student.id,
    admissionNumber: student.admissionNumber,
    studentIdentifier: student.studentIdentifier ?? null,
    rollNumber: student.rollNumber ?? null,
    rollNumberStatus: student.rollNumberStatus,
    penNumber: student.penNumber ?? null,
    penStatus: student.penStatus,
    stateStudentCode: student.stateStudentCode ?? null,
    udiseEnrolledUnder: student.udiseEnrolledUnder ?? null,
    fullName,
    isNameRecorded,
    dateOfBirth: student.dateOfBirth
      ? new Date(student.dateOfBirth).toISOString()
      : null,
    gender: student.gender,
    category: student.category,
    bloodGroup: student.bloodGroup,
    aadhaarLast4: student.aadhaarLast4,
    aadhaarNameMatch: student.aadhaarNameMatch ?? null,
    aadhaarDobMatch: student.aadhaarDobMatch ?? null,
    aadhaarGenderMatch: student.aadhaarGenderMatch ?? null,
    apaarId: student.apaarId,
    apaarIdStatus: student.apaarIdStatus,
    apaarConsentStatus: student.apaarConsentStatus,
    apaarNotes: student.apaarNotes ?? null,
    photoUrl,
    photoS3Key: student.photoS3Key,
    isActive: student.isActive,
    admissionDate: student.admissionDate
      ? new Date(student.admissionDate).toISOString()
      : new Date().toISOString(),
    leavingDate: student.leavingDate
      ? new Date(student.leavingDate).toISOString()
      : null,
    leavingReason: student.leavingReason,
    classId: student.currentClassId || null,
    className: currentClass?.displayName || "",
    sectionName: currentSection?.name || "",
    academicYearLabel: student.academicYear?.label || "",
    classTeacherName:
      (classTeacherUser?.id && staffNameMap.get(classTeacherUser.id)) ||
      classTeacherUser?.email?.split("@")[0] ||
      null,
    familyMembers: familyMembers.map((fm: any) => ({
      id: fm.id,
      relation: fm.relation,
      name: decryptData(fm.nameEncrypted) || "Guardian",
      mobile: decryptData(fm.mobileEncrypted),
      email: decryptData(fm.emailEncrypted),
      isPrimaryContact: fm.isPrimaryContact,
      isEmergencyContact: fm.isEmergencyContact,
      hasConsentAuthority: fm.hasConsentAuthority,
    })),
    subjects,
    attendanceSummary: {
      total: totalAtt,
      present: presentCount,
      absent: absentCount,
      late: lateCount,
      percentage: attendancePercentage,
      scopeLabel: "this term",
    },
    attendanceLogs: attendanceEntries.map((log: any) => ({
      id: log.id,
      date: log.attendanceDate
        ? new Date(log.attendanceDate).toISOString()
        : new Date().toISOString(),
      status: log.status,
      remarks: log.remarks,
    })),
    canViewFees,
    canMutateFees,
    feeStructures: applicableFeeStructures.map((fs: any) => ({
      id: fs.id,
      name: fs.feeHead?.name || "Fee",
      term: fs.term,
      amount: fs.amount,
      dueDate: fs.dueDate
        ? new Date(fs.dueDate).toISOString()
        : new Date().toISOString(),
    })),
    invoices: studentInvoices.map((inv: any) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      feeTypeName: inv.feeStructure?.feeHead?.name || "Tuition / General Fee",
      netAmount: inv.netAmount,
      paidAmount: inv.paidAmount,
      balanceAmount: inv.balanceAmount,
      status: inv.status,
      dueDate: inv.dueDate
        ? new Date(inv.dueDate).toISOString()
        : new Date().toISOString(),
      term: inv.term,
    })),
    concessions: studentConcessions.map((c: any) => ({
      id: c.id,
      concessionName: c.concessionName,
      concessionType: c.concessionType,
      discountPercentage: c.discountPercentage,
      discountAmount: c.discountAmount,
    })),
    documents: documents.map((doc: any) => ({
      id: doc.id,
      documentType: doc.documentType,
      originalFileName: doc.originalFileName,
      isVerified: doc.isVerified,
      createdAt: doc.createdAt
        ? new Date(doc.createdAt).toISOString()
        : new Date().toISOString(),
    })),
    classHistory: mappedHistory,
    timelineEvents,
    canViewExams,
    examMarks,
    reportCards,
    homeworkSubmissions,
    entryRecord,
    boardHistory,
    sdmsFacility: canViewRestrictedFacilities ? sdmsFacilityRow ?? null : null,
    dpCoreProgress: dpCoreRows.map((d: any) => ({
      component: d.component,
      status: d.status,
    })),
  };

  return {
    found: true as const,
    data,
    schoolId,
    userRole: actor.role,
    availableClasses: availableClasses.map((c: any) => ({
      id: c.id,
      name: c.displayName,
      sections: c.sections?.map((s: any) => ({ id: s.id, name: s.name })),
    })),
    availableYears: availableYears.map((y: any) => ({
      id: y.id,
      label: y.label,
    })),
  };
}

export async function getStudentClassHistoryData(
  schoolId: string,
  studentId: string,
) {
  return await withTenant(schoolId, async (tx) => {
    const student = await tx.query.students.findFirst({
      where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
    });
    if (!student) return null;

    const history = await tx.query.studentClassHistory.findMany({
      where: and(
        eq(studentClassHistory.studentId, studentId),
        eq(studentClassHistory.schoolId, schoolId),
      ),
      orderBy: [desc(studentClassHistory.createdAt)],
    });

    return {
      student: { id: student.id, schoolId: student.schoolId },
      history: history.map((record) => ({
        id: record.id,
        academicYearId: record.academicYearId,
        classId: record.classId,
        sectionId: record.sectionId,
        rollNumber: record.rollNumber,
        createdAt: record.createdAt.toISOString(),
      })),
    };
  });
}

export async function promoteStudentService(
  schoolId: string,
  actor: StudentsActor,
  input: {
    studentId: string;
    academicYearId: string;
    classId: string;
    sectionId: string;
  },
) {
  try {
    if (
      !input.studentId ||
      !input.academicYearId ||
      !input.classId ||
      !input.sectionId
    ) {
      return { success: false as const, message: "Missing required fields" };
    }

    return await withTenant(schoolId, async (tx) => {
      const student = await tx.query.students.findFirst({
        where: and(
          eq(students.id, input.studentId),
          eq(students.schoolId, schoolId),
        ),
      });
      if (!student) {
        return {
          success: false as const,
          message: "Student not found or access denied",
        };
      }

      const year = await tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.id, input.academicYearId),
          eq(academicYears.schoolId, schoolId),
        ),
      });
      if (!year) {
        return {
          success: false as const,
          message: "Academic year not found or invalid",
        };
      }

      const targetClass = await tx.query.classes.findFirst({
        where: and(
          eq(classes.id, input.classId),
          eq(classes.schoolId, schoolId),
          eq(classes.isActive, true),
        ),
      });
      if (!targetClass) {
        return {
          success: false as const,
          message: "Target class not found or inactive",
        };
      }

      const targetSection = await tx.query.sections.findFirst({
        where: and(
          eq(sections.id, input.sectionId),
          eq(sections.classId, input.classId),
          eq(sections.schoolId, schoolId),
          eq(sections.isActive, true),
        ),
      });
      if (!targetSection) {
        return {
          success: false as const,
          message: "Target section not found or does not belong to class",
        };
      }

      await tx
        .insert(studentClassHistory)
        .values({
          studentId: input.studentId,
          schoolId,
          academicYearId: input.academicYearId,
          classId: input.classId,
          sectionId: input.sectionId,
          promotionStatus: "PROMOTED",
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [
            studentClassHistory.studentId,
            studentClassHistory.academicYearId,
          ],
          set: {
            classId: input.classId,
            sectionId: input.sectionId,
            promotionStatus: "PROMOTED",
            updatedAt: new Date(),
          },
        });

      await tx
        .update(students)
        .set({
          currentClassId: input.classId,
          currentSectionId: input.sectionId,
          academicYearId: input.academicYearId,
          updatedAt: new Date(),
        })
        .where(
          and(eq(students.id, input.studentId), eq(students.schoolId, schoolId)),
        );

      const reqCtx = getClientRequestContext();
      await tx.insert(auditLogs).values({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email,
        userRole: actor.role,
        action: "WRITE",
        tableName: "student_class_history",
        recordId: input.studentId,
        purposeId: "student_promotion",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: {
          previousClassId: student.currentClassId,
          previousSectionId: student.currentSectionId,
          newClassId: input.classId,
          newSectionId: input.sectionId,
          academicYearId: input.academicYearId,
        },
      });

      return { success: true as const };
    });
  } catch (error: any) {
    console.error("Promotion error:", error);
    return {
      success: false as const,
      message: error?.message || "Failed to promote student",
    };
  }
}

export async function getStudentFeeLedgerData(
  schoolId: string,
  rawStudentId: string,
) {
  const studentId = decodeURIComponent(rawStudentId).trim();
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      studentId,
    );
  const studentWhere = isUuid
    ? and(eq(students.id, studentId), eq(students.schoolId, schoolId))
    : and(
        eq(students.admissionNumber, studentId),
        eq(students.schoolId, schoolId),
      );

  const result = await withTenant(schoolId, async (tx) => {
    const student = await tx.query.students.findFirst({
      where: studentWhere,
    });
    if (!student) return null;

    const studentInvoices = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.studentId, student.id),
        eq(feeInvoices.schoolId, schoolId),
      ),
      with: { feeStructure: { with: { feeHead: true } } },
      orderBy: [desc(feeInvoices.dueDate)],
    });

    const studentPayments = await tx.query.feePayments.findMany({
      where: and(
        eq(feePayments.studentId, student.id),
        eq(feePayments.schoolId, schoolId),
      ),
      orderBy: [desc(feePayments.paymentDate)],
    });

    return { student, studentInvoices, studentPayments };
  });

  if (!result) return null;

  const { student, studentInvoices, studentPayments } = result;
  const name = `${decryptData(student.firstNameEncrypted) || "Student"} ${decryptData(student.lastNameEncrypted) || ""}`.trim();

  let totalBilled = 0;
  let totalPaid = 0;
  let totalBalance = 0;
  let totalConcessions = 0;

  for (const inv of studentInvoices) {
    totalBilled += parseFloat(inv.grossAmount || "0");
    totalConcessions += parseFloat(inv.discountAmount || "0");
    totalPaid += parseFloat(inv.paidAmount || "0");
    totalBalance += parseFloat(inv.balanceAmount || "0");
  }

  return {
    student: {
      id: student.id,
      admissionNumber: student.admissionNumber,
      name,
    },
    totals: {
      totalBilled,
      totalPaid,
      totalBalance,
      totalConcessions,
    },
    invoices: studentInvoices.map((inv: any) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      feeHeadName: inv.feeStructure?.feeHead?.name || "Fee Invoice",
      term: inv.term,
      dueDate: inv.dueDate ? new Date(inv.dueDate).toISOString() : null,
      netAmount: inv.netAmount,
      paidAmount: inv.paidAmount,
      balanceAmount: inv.balanceAmount,
      status: inv.status,
    })),
    payments: studentPayments.map((pay: any) => ({
      id: pay.id,
      receiptNumber: pay.receiptNumber,
      paymentDate: pay.paymentDate
        ? new Date(pay.paymentDate).toISOString()
        : null,
      paymentMethod: pay.paymentMethod,
      transactionReference: pay.transactionReference ?? null,
      amountPaid: pay.amountPaid,
    })),
  };
}

export async function generateInvoicesForStudentService(
  schoolId: string,
  studentId: string,
) {
  try {
    const info = await withTenant(schoolId, async (tx) => {
      const student = await tx.query.students.findFirst({
        where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
      });
      if (!student) return { missing: true as const };
      if (!student.currentClassId) return { noClass: true as const };

      let prorationContext: { joiningDate: string } | undefined;
      if (student.admissionApplicationId && student.effectiveFromDate) {
        const app = await tx.query.admissionApplications.findFirst({
          where: and(
            eq(admissionApplications.id, student.admissionApplicationId),
            eq(admissionApplications.schoolId, schoolId),
          ),
          columns: { isMidYear: true },
        });
        if (app?.isMidYear) {
          prorationContext = {
            joiningDate: String(student.effectiveFromDate),
          };
        }
      }
      return { student, prorationContext };
    });

    if ("missing" in info) {
      return {
        success: false as const,
        message: "Student not found in this school",
      };
    }
    if ("noClass" in info) {
      return {
        success: false as const,
        message: "Student is not assigned to a class",
      };
    }

    const generatedCount = await autoAssignFeeStructuresToStudent(
      info.student.id,
      undefined,
      schoolId,
      info.prorationContext,
    );

    if (generatedCount === 0) {
      return {
        success: true as const,
        message: "No missing fee bills to generate. Ledger is up to date.",
      };
    }
    return {
      success: true as const,
      message: `Successfully generated ${generatedCount} missing fee bill(s)${info.prorationContext ? " (mid-year prorated)" : ""}.`,
    };
  } catch (error: any) {
    console.error("generateInvoicesForStudentService Error:", error);
    return {
      success: false as const,
      message: error?.message || "An error occurred",
    };
  }
}

export async function updateStudentProfileService(
  schoolId: string,
  actor: StudentsActor,
  input: UpdateStudentProfileInput,
) {
  const ALLOWED_EDIT_ROLES = new Set([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  if (!ALLOWED_EDIT_ROLES.has(actor.role)) {
    return {
      success: false as const,
      message: "Forbidden: You do not have permission to edit student profiles.",
    };
  }

  return await withTenant(schoolId, async (tx) => {
    const existing = await tx.query.students.findFirst({
      where: and(
        eq(students.id, input.studentId),
        eq(students.schoolId, schoolId),
      ),
    });

    if (!existing) {
      return {
        success: false as const,
        message: "Student not found in this school.",
      };
    }

    const changedFields: string[] = [];
    const studentPatch: Record<string, any> = {
      updatedAt: new Date(),
    };

    const nextFirst = input.firstName.trim();
    const nextMiddle = input.middleName?.trim() || null;
    const nextLast = input.lastName.trim();

    studentPatch.firstNameEncrypted = encryptData(nextFirst);
    studentPatch.firstNameSearchHash = computeSearchHash(nextFirst.toLowerCase());
    changedFields.push("firstName");

    studentPatch.middleNameEncrypted = nextMiddle ? encryptData(nextMiddle) : null;
    if (nextMiddle !== undefined) changedFields.push("middleName");

    studentPatch.lastNameEncrypted = encryptData(nextLast);
    studentPatch.lastNameSearchHash = computeSearchHash(nextLast.toLowerCase());
    changedFields.push("lastName");

    const parsedDob = new Date(`${input.dateOfBirth}T00:00:00.000Z`);
    if (!Number.isNaN(parsedDob.getTime())) {
      studentPatch.dateOfBirth = parsedDob;
      changedFields.push("dateOfBirth");
    }

    studentPatch.gender = input.gender;
    studentPatch.category = input.category;
    studentPatch.bloodGroup = input.bloodGroup ?? null;
    changedFields.push("gender", "category", "bloodGroup");

    if (input.state !== undefined) {
      studentPatch.state = input.state || null;
      changedFields.push("state");
    }
    if (input.district !== undefined) {
      studentPatch.district = input.district || null;
      changedFields.push("district");
    }
    if (input.pincode !== undefined) {
      studentPatch.pincode = input.pincode || null;
      changedFields.push("pincode");
    }
    if (input.aadhaarLast4 !== undefined) {
      studentPatch.aadhaarLast4 = input.aadhaarLast4 || null;
      changedFields.push("aadhaarLast4");
    }
    if (input.penNumber !== undefined) {
      studentPatch.penNumber = input.penNumber || null;
      studentPatch.penStatus = input.penNumber ? "PENDING_SDMS_IMPORT" : "MISSING";
      changedFields.push("penNumber");
    }
    if (input.stateStudentCode !== undefined) {
      studentPatch.stateStudentCode = input.stateStudentCode || null;
      changedFields.push("stateStudentCode");
    }
    if (input.apaarId !== undefined) {
      studentPatch.apaarId = input.apaarId || null;
      changedFields.push("apaarId");
    }

    await tx
      .update(students)
      .set(studentPatch)
      .where(
        and(eq(students.id, existing.id), eq(students.schoolId, schoolId)),
      );

    // Update primary guardian contact in student_family_members WITHOUT touching claimed users login record
    const hasGuardianUpdate =
      input.guardianName !== undefined ||
      input.guardianMobile !== undefined ||
      input.guardianEmail !== undefined;

    if (hasGuardianUpdate) {
      const familyRows = await tx.query.studentFamilyMembers.findMany({
        where: and(
          eq(studentFamilyMembers.studentId, existing.id),
          eq(studentFamilyMembers.schoolId, schoolId),
        ),
      });
      const primaryGuardian =
        familyRows.find((f) => f.isPrimaryContact) || familyRows[0] || null;

      if (primaryGuardian) {
        const gPatch: Record<string, any> = {};
        if (input.guardianName !== undefined && input.guardianName?.trim()) {
          gPatch.nameEncrypted = encryptData(input.guardianName.trim());
          changedFields.push("guardianName");
        }
        if (input.guardianMobile !== undefined) {
          const cleanMob = input.guardianMobile?.trim() || null;
          gPatch.mobileEncrypted = cleanMob ? encryptData(cleanMob) : null;
          gPatch.mobileSearchHash = cleanMob
            ? computeSearchHash(cleanMob)
            : null;
          changedFields.push("guardianMobile");
        }
        if (input.guardianEmail !== undefined) {
          const cleanEmail = input.guardianEmail?.trim().toLowerCase() || null;
          gPatch.emailEncrypted = cleanEmail ? encryptData(cleanEmail) : null;
          gPatch.emailSearchHash = cleanEmail
            ? computeSearchHash(cleanEmail)
            : null;
          changedFields.push("guardianEmail");
        }

        if (Object.keys(gPatch).length > 0) {
          await tx
            .update(studentFamilyMembers)
            .set(gPatch)
            .where(
              and(
                eq(studentFamilyMembers.id, primaryGuardian.id),
                eq(studentFamilyMembers.schoolId, schoolId),
              ),
            );
        }
      }
    }

    const reqCtx = getClientRequestContext();
    await insertTenantAuditLogSafely({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "[audit-system]",
      userRole: actor.role,
      action: "WRITE",
      tableName: "students",
      recordId: existing.id,
      purposeId: "student_profile_edit",
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      metadata: {
        action: "UPDATE_STUDENT_PROFILE",
        changedFields: Array.from(new Set(changedFields)),
        editReason: input.editReason?.trim() || null,
      },
    });

    return {
      success: true as const,
      message: "Student profile updated successfully.",
      changedFields: Array.from(new Set(changedFields)),
    };
  });
}
