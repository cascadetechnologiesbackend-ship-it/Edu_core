import { db, withTenant } from "@schoolmitra/database";
import {
  academicYears,
  sections,
  classSubjects,
  sectionSubjectTeachers,
} from "@schoolmitra/database/schema";
import { eq, and, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

export interface AcademicsActor {
  userId: string;
  schoolId: string;
  role: string;
  email: string;
}

const activeYearCache = new Map<string, { data: any; expiresAt: number }>();

export function invalidateActiveYearCache(schoolId?: string) {
  if (schoolId) {
    activeYearCache.delete(schoolId);
  } else {
    activeYearCache.clear();
  }
}

export async function getActiveAcademicYear(schoolId: string) {
  if (!schoolId) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Cannot fetch academic year: School ID is required.",
    });
  }

  const now = Date.now();
  const cached = activeYearCache.get(schoolId);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const { activeYears, latestYear } = await withTenant(schoolId, async (tx) => {
    const exec =
      typeof (tx as any)?.query?.academicYears?.findMany === "function" ? tx : db;
    const foundActive =
      typeof (exec.query.academicYears as any)?.findMany === "function"
        ? await exec.query.academicYears.findMany({
            where: and(
              eq(academicYears.schoolId, schoolId),
              eq(academicYears.isActive, true),
            ),
          })
        : [
            await exec.query.academicYears.findFirst({
              where: and(
                eq(academicYears.schoolId, schoolId),
                eq(academicYears.isActive, true),
              ),
            }),
          ].filter(Boolean);

    if (foundActive.length > 0) {
      return { activeYears: foundActive, latestYear: null };
    }

    const latest = await exec.query.academicYears.findFirst({
      where: eq(academicYears.schoolId, schoolId),
      orderBy: (t, { desc }) => [desc(t.startDate)],
    });
    return { activeYears: [], latestYear: latest ?? null };
  });

  if (activeYears.length === 0) {
    if (latestYear) {
      activeYearCache.set(schoolId, { data: latestYear, expiresAt: now + 60_000 });
      return latestYear;
    }
    throw new TRPCError({
      code: "NOT_FOUND",
      message:
        "No active academic year found for this school. Please configure and activate an academic year.",
    });
  }

  if (activeYears.length > 1) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `Multiple active academic years found for this school (${activeYears.length} active). Exactly one academic year must be active at a time.`,
    });
  }

  const result = activeYears[0]!;
  activeYearCache.set(schoolId, { data: result, expiresAt: now + 60_000 });
  return result;
}

export async function verifyTeacherAccessToClassSubject(
  actor: AcademicsActor,
  classSubjectId: string,
  sectionId?: string,
): Promise<void> {
  return withTenant(actor.schoolId, async (tx) => {
    const cs = await tx.query.classSubjects.findFirst({
      where: and(
        eq(classSubjects.id, classSubjectId),
        eq(classSubjects.schoolId, actor.schoolId),
      ),
      with: { class: true },
    });

    if (!cs || !cs.class || !cs.class.isActive) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Invalid or inactive class subject",
      });
    }

    const activeYear = await getActiveAcademicYear(actor.schoolId);
    if (cs.class.academicYearId !== activeYear.id) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Class subject does not belong to the active academic year",
      });
    }

    if (sectionId) {
      const sec = await tx.query.sections.findFirst({
        where: and(
          eq(sections.id, sectionId),
          eq(sections.schoolId, actor.schoolId),
          eq(sections.classId, cs.classId),
          eq(sections.isActive, true),
        ),
      });
      if (!sec) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Invalid section: section does not belong to this class or is inactive",
        });
      }
    }

    if (["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(actor.role)) {
      return;
    }

    if (actor.role === "TEACHER") {
      if (sectionId) {
        const sectionAlloc = await tx.query.sectionSubjectTeachers.findFirst({
          where: and(
            eq(sectionSubjectTeachers.schoolId, actor.schoolId),
            eq(sectionSubjectTeachers.classSubjectId, classSubjectId),
            eq(sectionSubjectTeachers.sectionId, sectionId),
            eq(sectionSubjectTeachers.isActive, true),
            isNull(sectionSubjectTeachers.effectiveTo),
          ),
        });

        if (sectionAlloc) {
          if (sectionAlloc.teacherId === actor.userId) {
            return;
          }
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "Access Denied: Another teacher is specifically allocated to this section.",
          });
        }
      } else {
        const anySectionAlloc = await tx.query.sectionSubjectTeachers.findFirst({
          where: and(
            eq(sectionSubjectTeachers.schoolId, actor.schoolId),
            eq(sectionSubjectTeachers.classSubjectId, classSubjectId),
            eq(sectionSubjectTeachers.teacherId, actor.userId),
            eq(sectionSubjectTeachers.isActive, true),
            isNull(sectionSubjectTeachers.effectiveTo),
          ),
        });
        if (anySectionAlloc) {
          return;
        }
      }

      if (cs.assignedTeacherId === actor.userId) {
        return;
      }
    }

    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "Access Denied: You are not assigned or authorized for this subject/section.",
    });
  });
}

export function calculateSyllabusProgress(
  totalActiveTopics: number,
  completedTopics: number,
): number {
  if (totalActiveTopics <= 0) return 0;
  return Math.min(
    100,
    Math.max(0, Math.round((completedTopics / totalActiveTopics) * 100)),
  );
}
