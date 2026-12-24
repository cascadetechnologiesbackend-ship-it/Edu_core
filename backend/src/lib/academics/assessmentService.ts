import { withTenant } from "@schoolmitra/database";
import { assessments } from "@schoolmitra/database/schema";
import { eq, and, desc, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  AcademicsActor,
  verifyTeacherAccessToClassSubject,
} from "./academicsAuthHelper";

const WRITE_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "TEACHER",
]);

export async function getAssessments(
  actor: AcademicsActor,
  classSubjectId: string,
  sectionId?: string,
) {
  await verifyTeacherAccessToClassSubject(actor, classSubjectId, sectionId);
  return await withTenant(actor.schoolId, async (tx) => {
    return tx.query.assessments.findMany({
      where: and(
        eq(assessments.schoolId, actor.schoolId),
        eq(assessments.classSubjectId, classSubjectId),
        sectionId ? eq(assessments.sectionId, sectionId) : undefined,
        isNull(assessments.deletedAt),
      ),
      with: {
        createdByTeacher: { columns: { id: true, email: true } },
        section: { columns: { id: true, name: true } },
        term: { columns: { id: true, name: true } },
      },
      orderBy: [desc(assessments.date)],
    });
  });
}

export async function saveAssessment(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    classSubjectId: string;
    sectionId?: string | null | undefined;
    termId?: string | null | undefined;
    title: string;
    assessmentType:
      | "UNIT_TEST"
      | "MIDTERM"
      | "FINAL"
      | "QUIZ"
      | "PRACTICAL"
      | "PROJECT"
      | "FA"
      | "SA";
    date?: string | null | undefined;
    maxMarks?: number | undefined;
    syllabusCoverage?: string | null | undefined;
    status: "DRAFT" | "SCHEDULED" | "ONGOING" | "COMPLETED" | "CANCELLED";
  },
) {
  if (!WRITE_ROLES.has(actor.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }
  await verifyTeacherAccessToClassSubject(
    actor,
    data.classSubjectId,
    data.sectionId || undefined,
  );

  const sectionIdVal = data.sectionId || null;
  const termIdVal = data.termId || null;
  const dateVal = data.date || null;
  const syllabusCoverageVal = data.syllabusCoverage || null;
  const maxMarksVal = data.maxMarks ?? 100;

  await withTenant(actor.schoolId, async (tx) => {
    if (data.id) {
      await tx
        .update(assessments)
        .set({
          sectionId: sectionIdVal,
          termId: termIdVal,
          title: data.title,
          assessmentType: data.assessmentType,
          date: dateVal,
          maxMarks: maxMarksVal,
          syllabusCoverage: syllabusCoverageVal,
          status: data.status,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(assessments.id, data.id),
            eq(assessments.schoolId, actor.schoolId),
          ),
        );
    } else {
      await tx.insert(assessments).values({
        schoolId: actor.schoolId,
        classSubjectId: data.classSubjectId,
        sectionId: sectionIdVal,
        termId: termIdVal,
        title: data.title,
        assessmentType: data.assessmentType,
        date: dateVal,
        maxMarks: maxMarksVal,
        syllabusCoverage: syllabusCoverageVal,
        status: data.status,
        createdByTeacherId: actor.userId,
      });
    }
  });

  return { success: true };
}

export async function archiveAssessment(actor: AcademicsActor, id: string) {
  if (!WRITE_ROLES.has(actor.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }

  await withTenant(actor.schoolId, async (tx) => {
    const existing = await tx.query.assessments.findFirst({
      where: and(
        eq(assessments.id, id),
        eq(assessments.schoolId, actor.schoolId),
      ),
    });
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Assessment not found" });
    }

    await verifyTeacherAccessToClassSubject(
      actor,
      existing.classSubjectId,
      existing.sectionId || undefined,
    );

    await tx
      .update(assessments)
      .set({
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(eq(assessments.id, id), eq(assessments.schoolId, actor.schoolId)),
      );
  });

  return { success: true };
}
