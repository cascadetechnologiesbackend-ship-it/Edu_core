"use server";

import { db, withTenant } from "@/db";
import {
  students,
  sections,
  sectionSubjectTeachers,
  classSubjects,
  studentDocuments,
  auditLogs,
} from "@/db/schema";
import { desc, eq, and, inArray, or, ilike, lt, gte, lte, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { decryptData, computeSearchHash, computeLegacySearchHash } from "@/lib/encryption";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getClientRequestContext } from "@/lib/requestContext";
import type { StudentListItem } from "./StudentDirectoryClient";

export interface SearchStudentsParams {
  search?: string;
  classId?: string;
  status?: string;
  cursor?: string; // createdAt ISO string for cursor pagination
  limit?: number;
}

export interface SearchStudentsResult {
  students: StudentListItem[];
  nextCursor: string | null;
  totalReturned: number;
}

export async function searchStudentsAction(
  params: SearchStudentsParams = {}
): Promise<SearchStudentsResult> {
  const ctx = await requireAuth();
  const access = assertRouteAccess(ctx.role, "/students", { id: ctx.userId, email: ctx.email });
  if (!access.allowed) {
    throw new Error("Unauthorized access to students directory.");
  }

  const school = await requireSchool(ctx);
  const limit = Math.min(params.limit || 30, 50);

  // Determine role-based scoping
  let allowedSectionIds: string[] | null = null;

  if (ctx.role === "TEACHER") {
    const [ctSections, saSections, dtClasses] = await Promise.all([
      db.query.sections.findMany({
        where: and(
          eq(sections.schoolId, school.id),
          eq(sections.classTeacherId, ctx.userId),
          eq(sections.isActive, true),
        ),
        columns: { id: true },
      }),
      db.query.sectionSubjectTeachers.findMany({
        where: and(
          eq(sectionSubjectTeachers.schoolId, school.id),
          eq(sectionSubjectTeachers.teacherId, ctx.userId),
          eq(sectionSubjectTeachers.isActive, true),
        ),
        columns: { sectionId: true },
      }),
      db.query.classSubjects.findMany({
        where: and(
          eq(classSubjects.schoolId, school.id),
          eq(classSubjects.assignedTeacherId, ctx.userId),
        ),
        columns: { classId: true },
      }),
    ]);

    const allSections = await db.query.sections.findMany({
      where: eq(sections.schoolId, school.id),
      columns: { id: true, classId: true, isActive: true },
    });

    const defaultTeacherSections = dtClasses.length > 0
      ? allSections.filter((s) => dtClasses.some((c) => c.classId === s.classId) && s.isActive).map((s) => s.id)
      : [];

    const sectionIdSet = new Set<string>([
      ...ctSections.map((s) => s.id),
      ...saSections.map((s) => s.sectionId),
      ...defaultTeacherSections,
    ]);
    allowedSectionIds = Array.from(sectionIdSet);
  }

  // Build filter conditions
  const conditions = [eq(students.schoolId, school.id)];

  if (allowedSectionIds !== null) {
    if (allowedSectionIds.length > 0) {
      conditions.push(inArray(students.currentSectionId, allowedSectionIds));
    } else {
      conditions.push(eq(students.id, "00000000-0000-0000-0000-000000000000"));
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
        eq(students.lastNameSearchHash, legacyHash)
      )!
    );
  }

  const [studentRows, allSections] = await Promise.all([
    db.query.students.findMany({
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
      },
      orderBy: [desc(students.createdAt)],
      limit: limit + 1, // +1 to determine if next page exists
    }),
    db.query.sections.findMany({
      where: eq(sections.schoolId, school.id),
      with: { class: true },
    }),
  ]);

  const hasNextPage = studentRows.length > limit;
  const pagedRows = hasNextPage ? studentRows.slice(0, limit) : studentRows;
  const nextCursor = hasNextPage && pagedRows.length > 0
    ? new Date(pagedRows[pagedRows.length - 1]!.createdAt).toISOString()
    : null;

  const sectionMap = new Map(allSections.map((s) => [s.id, s]));

  const mappedStudents: StudentListItem[] = pagedRows.map((s) => {
    const sec = s.currentSectionId ? sectionMap.get(s.currentSectionId) : null;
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
      createdAt: s.createdAt ? new Date(s.createdAt).toISOString() : new Date().toISOString(),
    };
  });

  return {
    students: mappedStudents,
    nextCursor,
    totalReturned: mappedStudents.length,
  };
}

/**
 * Verify a student document. Sets isVerified=true, verifiedById, verifiedAt,
 * and records an immutable WRITE entry in auditLogs.
 */
/**
 * Temporary dev-testing helper: hard-deletes a student and all related records
 * (documents, enrollments, fees, attendance, marks, etc.) within tenant scope.
 */
export async function deleteStudentCompletely(studentId: string) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    await withTenant(school.id, async (tx) => {
      // Capture application_id before deleting student
      const stuRes: any = await tx.execute(
        sql`SELECT application_id FROM students WHERE id = ${studentId} AND school_id = ${school.id} LIMIT 1`
      );
      const applicationId = (stuRes.rows || stuRes)[0]?.application_id as string | undefined;

      // Dynamically find all tables in public schema that have a student_id column
      const tablesRes: any = await tx.execute(sql`
        SELECT DISTINCT table_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND column_name = 'student_id'
          AND table_name <> 'students'
      `);
      const rows = (tablesRes.rows || tablesRes) as Array<{ table_name: string }>;
      for (const { table_name } of rows) {
        if (!/^[a-zA-Z0-9_]+$/.test(table_name)) continue;
        await tx.execute(
          sql.raw(`DELETE FROM "${table_name}" WHERE student_id = '${studentId.replace(/'/g, "''")}'`)
        );
      }
      await tx.execute(sql`DELETE FROM students WHERE id = ${studentId} AND school_id = ${school.id}`);

      if (applicationId) {
        await tx.execute(sql`DELETE FROM admission_waitlist WHERE application_id = ${applicationId} AND school_id = ${school.id}`);
        await tx.execute(sql`DELETE FROM admission_documents WHERE application_id = ${applicationId} AND school_id = ${school.id}`);
        await tx.execute(sql`DELETE FROM admission_workflow_steps WHERE application_id = ${applicationId} AND school_id = ${school.id}`);
        await tx.execute(sql`DELETE FROM admission_applications WHERE id = ${applicationId} AND school_id = ${school.id}`);
      }
    });

    revalidatePath("/students");
    return { success: true as const };
  } catch (error: any) {
    console.error("[deleteStudentCompletely] Error:", error);
    return {
      success: false as const,
      message: error?.message || "Failed to delete student",
    };
  }
}

export async function verifyStudentDocument(documentId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();

    const doc = await withTenant(school.id, async (tx) => {
      const found = await tx.query.studentDocuments.findFirst({
        where: and(
          eq(studentDocuments.id, documentId),
          eq(studentDocuments.schoolId, school.id),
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
            eq(studentDocuments.schoolId, school.id),
          ),
        );

      return found;
    });

    if (!doc) {
      return { success: false, message: "Student document not found" };
    }

    const { insertTenantAuditLogSafely } = await import("@/lib/auditLogger");
    await insertTenantAuditLogSafely({
      schoolId: school.id,
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "student_documents",
      recordId: documentId,
      ipAddress: clientContext.ipAddress || "127.0.0.1",
      userAgent: clientContext.userAgent || "ServerAction/VerifyStudentDocument",
      metadata: {
        event: "DOCUMENT_VERIFIED",
        studentId: doc.studentId,
        documentType: doc.documentType,
        fileName: doc.originalFileName,
      },
    });

    try {
      revalidatePath(`/students/${doc.studentId}`);
    } catch {}

    return { success: true as const };
  } catch (error: any) {
    console.error("Failed to verify student document:", error);
    return { success: false, message: error?.message || "Verification failed" };
  }
}

/**
 * Reject a student document. Sets isVerified=false, clears verification metadata,
 * and records an immutable WRITE entry in auditLogs with rejection reason.
 */
export async function rejectStudentDocument(
  documentId: string,
  rejectionReason?: string,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();

    const doc = await withTenant(school.id, async (tx) => {
      const found = await tx.query.studentDocuments.findFirst({
        where: and(
          eq(studentDocuments.id, documentId),
          eq(studentDocuments.schoolId, school.id),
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
            eq(studentDocuments.schoolId, school.id),
          ),
        );

      return found;
    });

    if (!doc) {
      return { success: false, message: "Student document not found" };
    }

    const { insertTenantAuditLogSafely } = await import("@/lib/auditLogger");
    await insertTenantAuditLogSafely({
      schoolId: school.id,
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "student_documents",
      recordId: documentId,
      ipAddress: clientContext.ipAddress || "127.0.0.1",
      userAgent: clientContext.userAgent || "ServerAction/RejectStudentDocument",
      metadata: {
        event: "DOCUMENT_REJECTED",
        reason: rejectionReason || "Rejected by administrator",
        studentId: doc.studentId,
        documentType: doc.documentType,
        fileName: doc.originalFileName,
      },
    });

    try {
      revalidatePath(`/students/${doc.studentId}`);
    } catch {}

    return { success: true as const };
  } catch (error: any) {
    console.error("Failed to reject student document:", error);
    return { success: false, message: error?.message || "Rejection failed" };
  }
}

// ─── Parent Linkage Repair Queue Server Actions ──────────────────────────────

export async function getUnlinkedStudentsAction() {
  const ctx = await requireAuth();
  const access = assertRouteAccess(ctx.role, "/students", { id: ctx.userId, email: ctx.email });
  if (!access.allowed || !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(ctx.role)) {
    throw new Error("Unauthorized to access parent linkage repair queue.");
  }

  const school = await requireSchool(ctx);
  const { getUnlinkedStudents } = await import("@schoolmitra/backend/lib/parentLinkage");
  const unlinked = await getUnlinkedStudents(school.id);
  return { success: true as const, students: unlinked };
}

export async function findParentCandidatesAction(studentId: string) {
  const ctx = await requireAuth();
  const access = assertRouteAccess(ctx.role, "/students", { id: ctx.userId, email: ctx.email });
  if (!access.allowed || !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(ctx.role)) {
    throw new Error("Unauthorized to search parent candidates.");
  }

  const school = await requireSchool(ctx);
  const { findParentCandidates } = await import("@schoolmitra/backend/lib/parentLinkage");
  const candidates = await findParentCandidates(school.id, studentId);
  return { success: true as const, candidates };
}

export async function linkStudentToParentAction(studentId: string, parentUserId: string) {
  try {
    const ctx = await requireAuth();
    const access = assertRouteAccess(ctx.role, "/students", { id: ctx.userId, email: ctx.email });
    if (!access.allowed || !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(ctx.role)) {
      return { success: false, message: "Unauthorized to link parent account." };
    }

    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();
    const { linkStudentToParentUser } = await import("@schoolmitra/backend/lib/parentLinkage");

    await linkStudentToParentUser({
      schoolId: school.id,
      studentId,
      parentUserId,
      performedByUserId: ctx.userId,
      clientIp: clientContext.ipAddress || "0.0.0.0",
    });

    try {
      revalidatePath("/students");
      revalidatePath("/students/linkage");
      revalidatePath(`/students/${studentId}`);
    } catch {}

    return { success: true as const };
  } catch (err: any) {
    console.error("Failed to link student to parent:", err);
    return { success: false, message: err?.message || "Linkage failed" };
  }
}

export async function inviteAndLinkParentAction(studentId: string) {
  try {
    const ctx = await requireAuth();
    const access = assertRouteAccess(ctx.role, "/students", { id: ctx.userId, email: ctx.email });
    if (!access.allowed || !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(ctx.role)) {
      return { success: false, message: "Unauthorized to invite parent." };
    }

    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();

    // 1. Fetch student and family members
    const student = await db.query.students.findFirst({
      where: and(
        eq(students.id, studentId),
        eq(students.schoolId, school.id),
      ),
      with: {
        familyMembers: true,
      },
    });

    if (!student) {
      return { success: false, message: "Student record not found." };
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

    if ((!primaryEmail || !primaryEmail.trim()) && (!primaryMobile || !primaryMobile.trim())) {
      return {
        success: false,
        message: "Neither guardian email nor mobile found on student profile. Please add contact details before inviting.",
      };
    }

    const { provisionOrLinkParent } = await import("@schoolmitra/backend/lib/parentLinkage");
    const result = await provisionOrLinkParent({
      schoolId: school.id,
      studentId,
      primaryEmail: primaryEmail?.trim() ?? null,
      primaryMobile: primaryMobile?.trim() ?? null,
      guardianName: guardianName.trim(),
      performedByUserId: ctx.userId,
    });

    // Write audit log via withTenant
    const { insertTenantAuditLogSafely } = await import("@/lib/auditLogger");
    await insertTenantAuditLogSafely({
      schoolId: school.id,
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "students",
      recordId: studentId,
      ipAddress: clientContext.ipAddress || "0.0.0.0",
      userAgent: clientContext.userAgent || "ServerAction/InviteParent",
      metadata: {
        event: "PARENT_INVITED_AND_LINKED",
        studentId,
        parentUserId: result.parentUserId,
        isNewlyProvisioned: result.isNewlyProvisioned,
      },
    });

    try {
      revalidatePath("/students");
      revalidatePath("/students/linkage");
      revalidatePath(`/students/${studentId}`);
    } catch {}

    return {
      success: true as const,
      isNewlyProvisioned: result.isNewlyProvisioned,
      credentials: result.parentCredentials,
    };
  } catch (err: any) {
    console.error("Failed to invite and link parent:", err);
    return { success: false, message: err?.message || "Invitation failed" };
  }
}

export async function fetchClaimTrackingQueueAction(options?: {
  classId?: string | undefined;
  status?: ("CLAIMED" | "ISSUED" | "EXPIRED" | "UNPROVISIONED" | "ALL") | undefined;
  search?: string | undefined;
}) {
  try {
    const ctx = await requireAuth();
    const access = assertRouteAccess(ctx.role, "/students", { id: ctx.userId, email: ctx.email });
    if (!access.allowed || !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(ctx.role)) {
      return { success: false, message: "Unauthorized to view claim tracking queue." };
    }

    const school = await requireSchool(ctx);
    const { getClaimTrackingQueue } = await import("@schoolmitra/backend/lib/claimDistribution");
    const data = await getClaimTrackingQueue(school.id, {
      ...(options?.classId ? { classId: options.classId } : {}),
      ...(options?.status ? { status: options.status } : {}),
      ...(options?.search ? { search: options.search } : {}),
    });

    return { success: true as const, data };
  } catch (err: any) {
    console.error("Failed to fetch claim tracking queue:", err);
    return { success: false, message: err?.message || "Failed to load claim tracking queue" };
  }
}

export async function resendParentClaimAction(studentId: string) {
  try {
    const ctx = await requireAuth();
    const access = assertRouteAccess(ctx.role, "/students", { id: ctx.userId, email: ctx.email });
    if (!access.allowed || !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(ctx.role)) {
      return { success: false, message: "Unauthorized to resend parent claim." };
    }

    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();
    const { resendParentClaim } = await import("@schoolmitra/backend/lib/parentLinkage");

    const result = await resendParentClaim({
      schoolId: school.id,
      studentId,
      performedByUserId: ctx.userId,
      ipAddress: clientContext.ipAddress,
      userAgent: clientContext.userAgent,
    });

    try {
      revalidatePath("/students/linkage");
    } catch {}

    return result;
  } catch (err: any) {
    console.error("Failed to resend parent claim:", err);
    return { success: false, message: err?.message || "Failed to resend parent claim" };
  }
}

export async function queueSmsClaimRemindersAction(classId?: string) {
  try {
    const ctx = await requireAuth();
    const access = assertRouteAccess(ctx.role, "/students", { id: ctx.userId, email: ctx.email });
    if (!access.allowed || !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(ctx.role)) {
      return { success: false, message: "Unauthorized to dispatch SMS reminders." };
    }

    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();
    const { queueSmsRemindersForPendingClaims } = await import("@schoolmitra/backend/lib/claimDistribution");

    const result = await queueSmsRemindersForPendingClaims({
      schoolId: school.id,
      performedByUserId: ctx.userId,
      ...(classId ? { classId } : {}),
      ipAddress: clientContext.ipAddress,
      userAgent: clientContext.userAgent,
    });

    try {
      revalidatePath("/students/linkage");
    } catch {}

    return result;
  } catch (err: any) {
    console.error("Failed to queue SMS claim reminders:", err);
    return { success: false, message: err?.message || "Failed to queue SMS reminders" };
  }
}

export async function fetchClassClaimSheetAction(classId?: string) {
  try {
    const ctx = await requireAuth();
    const access = assertRouteAccess(ctx.role, "/students", { id: ctx.userId, email: ctx.email });
    if (!access.allowed || !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(ctx.role)) {
      return { success: false, message: "Unauthorized to view claim sheet." };
    }

    const school = await requireSchool(ctx);
    const { getClassClaimSheetData } = await import("@schoolmitra/backend/lib/claimDistribution");
    const rows = await getClassClaimSheetData(school.id, classId);

    return { success: true as const, rows };
  } catch (err: any) {
    console.error("Failed to fetch class claim sheet:", err);
    return { success: false, message: err?.message || "Failed to generate claim sheet" };
  }
}

export async function updateStudentPhotoAction(studentId: string, photoS3Key: string | null) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const s = await db.query.students.findFirst({
      where: and(eq(students.id, studentId), eq(students.schoolId, school.id)),
    });
    if (!s) return { success: false, message: "Student not found or unauthorized." };

    await db.update(students)
      .set({ photoS3Key, updatedAt: new Date() })
      .where(and(eq(students.id, studentId), eq(students.schoolId, school.id)));

    return { success: true };
  } catch (err: any) {
    console.error("Failed to update student photo:", err);
    return { success: false, message: err?.message || "Failed to update student photo" };
  }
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

export async function exportStudentsAction(
  params: ExportStudentsParams = {}
): Promise<Record<string, unknown>[]> {
  const ctx = await requireAuth();
  const access = assertRouteAccess(ctx.role, "/students", { id: ctx.userId, email: ctx.email });
  if (!access.allowed) {
    throw new Error("Unauthorized access to export students.");
  }

  const school = await requireSchool(ctx);
  const conditions = [eq(students.schoolId, school.id)];

  if (ctx.role === "TEACHER") {
    const [ctSections, saSections, dtClasses, allSections] = await Promise.all([
      db.query.sections.findMany({
        where: and(eq(sections.schoolId, school.id), eq(sections.classTeacherId, ctx.userId), eq(sections.isActive, true)),
        columns: { id: true },
      }),
      db.query.sectionSubjectTeachers.findMany({
        where: and(eq(sectionSubjectTeachers.schoolId, school.id), eq(sectionSubjectTeachers.teacherId, ctx.userId), eq(sectionSubjectTeachers.isActive, true)),
        columns: { sectionId: true },
      }),
      db.query.classSubjects.findMany({
        where: and(eq(classSubjects.schoolId, school.id), eq(classSubjects.assignedTeacherId, ctx.userId)),
        columns: { classId: true },
      }),
      db.query.sections.findMany({
        where: eq(sections.schoolId, school.id),
        columns: { id: true, classId: true, isActive: true },
      }),
    ]);

    const defaultTeacherSections = dtClasses.length > 0
      ? allSections.filter((s) => dtClasses.some((c) => c.classId === s.classId) && s.isActive).map((s) => s.id)
      : [];

    const allowedSectionIds = Array.from(new Set([
      ...ctSections.map((s) => s.id),
      ...saSections.map((s) => s.sectionId),
      ...defaultTeacherSections,
    ]));

    if (allowedSectionIds.length > 0) {
      conditions.push(inArray(students.currentSectionId, allowedSectionIds));
    } else {
      return [];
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
    if (!isNaN(fromDate.getTime())) conditions.push(gte(students.createdAt, fromDate));
  }
  if (params.dateTo) {
    const toDate = new Date(`${params.dateTo}T23:59:59.999Z`);
    if (!isNaN(toDate.getTime())) conditions.push(lte(students.createdAt, toDate));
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
        eq(students.lastNameSearchHash, legacyHash)
      )!
    );
  }

  const [studentRows, allSections] = await Promise.all([
    db.query.students.findMany({
      where: and(...conditions),
      orderBy: [desc(students.createdAt)],
      limit: 5000,
    }),
    db.query.sections.findMany({
      where: eq(sections.schoolId, school.id),
      with: { class: true },
    }),
  ]);

  const sectionMap = new Map(allSections.map((s) => [s.id, s]));

  return studentRows.map((s) => {
    const sec = s.currentSectionId ? sectionMap.get(s.currentSectionId) : null;
    const firstName = decryptData(s.firstNameEncrypted) || "";
    const lastName = s.lastNameEncrypted ? decryptData(s.lastNameEncrypted) || "" : "";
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



