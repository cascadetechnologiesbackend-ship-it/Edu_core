import { withTenant } from "@schoolmitra/database";
import {
  syllabusUnits,
  syllabusChapters,
  syllabusTopics,
  lessonPlans,
} from "@schoolmitra/database/schema";
import { eq, and, asc, isNull, inArray, count } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  AcademicsActor,
  verifyTeacherAccessToClassSubject,
} from "./academicsAuthHelper";

const SYLLABUS_WRITE_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "TEACHER",
]);

function assertWriter(actor: AcademicsActor) {
  if (!SYLLABUS_WRITE_ROLES.has(actor.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }
}

export async function getSyllabusUnits(
  actor: AcademicsActor,
  classSubjectId: string,
) {
  await verifyTeacherAccessToClassSubject(actor, classSubjectId);
  return await withTenant(actor.schoolId, async (tx) => {
    return tx.query.syllabusUnits.findMany({
      where: and(
        eq(syllabusUnits.schoolId, actor.schoolId),
        eq(syllabusUnits.classSubjectId, classSubjectId),
        eq(syllabusUnits.isActive, true),
        isNull(syllabusUnits.deletedAt),
      ),
      with: {
        term: { columns: { id: true, name: true } },
        chapters: {
          where: and(
            eq(syllabusChapters.isActive, true),
            isNull(syllabusChapters.deletedAt),
          ),
          orderBy: [asc(syllabusChapters.sortOrder)],
          with: {
            topics: {
              where: and(
                eq(syllabusTopics.isActive, true),
                isNull(syllabusTopics.deletedAt),
              ),
              orderBy: [asc(syllabusTopics.sortOrder)],
            },
          },
        },
      },
      orderBy: [asc(syllabusUnits.sortOrder)],
    });
  });
}

export async function saveSyllabusUnit(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    classSubjectId: string;
    academicTermId?: string | null | undefined;
    name: string;
    description?: string | null | undefined;
    sortOrder?: number | undefined;
  },
) {
  assertWriter(actor);
  await verifyTeacherAccessToClassSubject(actor, data.classSubjectId);

  const academicTermIdVal = data.academicTermId || null;
  const descriptionVal = data.description || null;

  await withTenant(actor.schoolId, async (tx) => {
    if (data.id) {
      await tx
        .update(syllabusUnits)
        .set({
          name: data.name,
          academicTermId: academicTermIdVal,
          description: descriptionVal,
          sortOrder: data.sortOrder ?? 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(syllabusUnits.id, data.id),
            eq(syllabusUnits.schoolId, actor.schoolId),
          ),
        );
    } else {
      await tx.insert(syllabusUnits).values({
        schoolId: actor.schoolId,
        classSubjectId: data.classSubjectId,
        academicTermId: academicTermIdVal,
        name: data.name,
        description: descriptionVal,
        sortOrder: data.sortOrder ?? 1,
      });
    }
  });

  return { success: true };
}

export async function archiveSyllabusUnit(
  actor: AcademicsActor,
  id: string,
  force = false,
) {
  assertWriter(actor);
  return await withTenant(actor.schoolId, async (tx) => {
    const unit = await tx.query.syllabusUnits.findFirst({
      where: and(
        eq(syllabusUnits.id, id),
        eq(syllabusUnits.schoolId, actor.schoolId),
      ),
      with: { chapters: { with: { topics: true } } },
    });
    if (!unit) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Syllabus unit not found" });
    }

    await verifyTeacherAccessToClassSubject(actor, unit.classSubjectId);

    const topicIds = unit.chapters.flatMap((c) => c.topics.map((t) => t.id));
    if (topicIds.length > 0) {
      const linkedPlans = await tx
        .select({ c: count() })
        .from(lessonPlans)
        .where(
          and(
            eq(lessonPlans.schoolId, actor.schoolId),
            inArray(lessonPlans.syllabusTopicId, topicIds),
          ),
        );
      const refCount = Number(linkedPlans[0]?.c ?? 0);
      if (refCount > 0 && !force) {
        return {
          success: false,
          referenced: true,
          count: refCount,
          message: `This unit has ${refCount} linked lesson plan(s). Confirm archiving to proceed.`,
        };
      }
    }

    const now = new Date();
    if (topicIds.length > 0) {
      await tx
        .update(syllabusTopics)
        .set({ isActive: false, deletedAt: now, updatedAt: now })
        .where(
          and(
            inArray(syllabusTopics.id, topicIds),
            eq(syllabusTopics.schoolId, actor.schoolId),
          ),
        );
    }
    const chapterIds = unit.chapters.map((c) => c.id);
    if (chapterIds.length > 0) {
      await tx
        .update(syllabusChapters)
        .set({ isActive: false, deletedAt: now, updatedAt: now })
        .where(
          and(
            inArray(syllabusChapters.id, chapterIds),
            eq(syllabusChapters.schoolId, actor.schoolId),
          ),
        );
    }
    await tx
      .update(syllabusUnits)
      .set({ isActive: false, deletedAt: now, updatedAt: now })
      .where(
        and(eq(syllabusUnits.id, id), eq(syllabusUnits.schoolId, actor.schoolId)),
      );

    return { success: true, referenced: false };
  });
}

export async function restoreSyllabusUnit(actor: AcademicsActor, id: string) {
  assertWriter(actor);
  return await withTenant(actor.schoolId, async (tx) => {
    const unit = await tx.query.syllabusUnits.findFirst({
      where: and(
        eq(syllabusUnits.id, id),
        eq(syllabusUnits.schoolId, actor.schoolId),
      ),
    });
    if (!unit) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Syllabus unit not found" });
    }
    await verifyTeacherAccessToClassSubject(actor, unit.classSubjectId);

    await tx
      .update(syllabusUnits)
      .set({ isActive: true, deletedAt: null, updatedAt: new Date() })
      .where(
        and(eq(syllabusUnits.id, id), eq(syllabusUnits.schoolId, actor.schoolId)),
      );

    return { success: true };
  });
}

export async function getSyllabusChapters(schoolId: string, unitId: string) {
  return await withTenant(schoolId, async (tx) => {
    return tx.query.syllabusChapters.findMany({
      where: and(
        eq(syllabusChapters.schoolId, schoolId),
        eq(syllabusChapters.unitId, unitId),
        eq(syllabusChapters.isActive, true),
        isNull(syllabusChapters.deletedAt),
      ),
      with: {
        topics: {
          where: and(
            eq(syllabusTopics.isActive, true),
            isNull(syllabusTopics.deletedAt),
          ),
          orderBy: [asc(syllabusTopics.sortOrder)],
        },
      },
      orderBy: [asc(syllabusChapters.sortOrder)],
    });
  });
}

export async function saveSyllabusChapter(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    unitId: string;
    name: string;
    ncertReference?: string | null | undefined;
    sortOrder?: number | undefined;
  },
) {
  assertWriter(actor);
  return await withTenant(actor.schoolId, async (tx) => {
    const unit = await tx.query.syllabusUnits.findFirst({
      where: and(
        eq(syllabusUnits.id, data.unitId),
        eq(syllabusUnits.schoolId, actor.schoolId),
      ),
    });
    if (!unit) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Parent syllabus unit not found",
      });
    }

    await verifyTeacherAccessToClassSubject(actor, unit.classSubjectId);
    const ncertReferenceVal = data.ncertReference || null;

    if (data.id) {
      await tx
        .update(syllabusChapters)
        .set({
          name: data.name,
          ncertReference: ncertReferenceVal,
          sortOrder: data.sortOrder ?? 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(syllabusChapters.id, data.id),
            eq(syllabusChapters.schoolId, actor.schoolId),
          ),
        );
    } else {
      await tx.insert(syllabusChapters).values({
        schoolId: actor.schoolId,
        unitId: data.unitId,
        name: data.name,
        ncertReference: ncertReferenceVal,
        sortOrder: data.sortOrder ?? 1,
      });
    }
    return { success: true };
  });
}

export async function archiveSyllabusChapter(
  actor: AcademicsActor,
  id: string,
  force = false,
) {
  assertWriter(actor);
  return await withTenant(actor.schoolId, async (tx) => {
    const chapter = await tx.query.syllabusChapters.findFirst({
      where: and(
        eq(syllabusChapters.id, id),
        eq(syllabusChapters.schoolId, actor.schoolId),
      ),
      with: { topics: true, unit: true },
    });
    if (!chapter) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Syllabus chapter not found",
      });
    }

    await verifyTeacherAccessToClassSubject(actor, chapter.unit.classSubjectId);

    const topicIds = chapter.topics.map((t) => t.id);
    if (topicIds.length > 0) {
      const linkedPlans = await tx
        .select({ c: count() })
        .from(lessonPlans)
        .where(
          and(
            eq(lessonPlans.schoolId, actor.schoolId),
            inArray(lessonPlans.syllabusTopicId, topicIds),
          ),
        );
      const refCount = Number(linkedPlans[0]?.c ?? 0);
      if (refCount > 0 && !force) {
        return {
          success: false,
          referenced: true,
          count: refCount,
          message: `This chapter has ${refCount} linked lesson plan(s). Confirm archiving to proceed.`,
        };
      }
    }

    const now = new Date();
    if (topicIds.length > 0) {
      await tx
        .update(syllabusTopics)
        .set({ isActive: false, deletedAt: now, updatedAt: now })
        .where(
          and(
            inArray(syllabusTopics.id, topicIds),
            eq(syllabusTopics.schoolId, actor.schoolId),
          ),
        );
    }
    await tx
      .update(syllabusChapters)
      .set({ isActive: false, deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(syllabusChapters.id, id),
          eq(syllabusChapters.schoolId, actor.schoolId),
        ),
      );
    return { success: true, referenced: false };
  });
}

export async function restoreSyllabusChapter(actor: AcademicsActor, id: string) {
  assertWriter(actor);
  return await withTenant(actor.schoolId, async (tx) => {
    const chapter = await tx.query.syllabusChapters.findFirst({
      where: and(
        eq(syllabusChapters.id, id),
        eq(syllabusChapters.schoolId, actor.schoolId),
      ),
      with: { unit: true },
    });
    if (!chapter) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Syllabus chapter not found",
      });
    }
    await verifyTeacherAccessToClassSubject(actor, chapter.unit.classSubjectId);

    const now = new Date();
    if (!chapter.unit.isActive || chapter.unit.deletedAt) {
      await tx
        .update(syllabusUnits)
        .set({ isActive: true, deletedAt: null, updatedAt: now })
        .where(
          and(
            eq(syllabusUnits.id, chapter.unitId),
            eq(syllabusUnits.schoolId, actor.schoolId),
          ),
        );
    }
    await tx
      .update(syllabusChapters)
      .set({ isActive: true, deletedAt: null, updatedAt: now })
      .where(
        and(
          eq(syllabusChapters.id, id),
          eq(syllabusChapters.schoolId, actor.schoolId),
        ),
      );
    return { success: true };
  });
}

export async function getSyllabusTopics(schoolId: string, chapterId: string) {
  return await withTenant(schoolId, async (tx) => {
    return tx.query.syllabusTopics.findMany({
      where: and(
        eq(syllabusTopics.schoolId, schoolId),
        eq(syllabusTopics.chapterId, chapterId),
        eq(syllabusTopics.isActive, true),
        isNull(syllabusTopics.deletedAt),
      ),
      orderBy: [asc(syllabusTopics.sortOrder)],
    });
  });
}

export async function saveSyllabusTopic(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    chapterId: string;
    name: string;
    description?: string | null | undefined;
    sortOrder?: number | undefined;
    estimatedPeriods?: number | undefined;
  },
) {
  assertWriter(actor);
  return await withTenant(actor.schoolId, async (tx) => {
    const chapter = await tx.query.syllabusChapters.findFirst({
      where: and(
        eq(syllabusChapters.id, data.chapterId),
        eq(syllabusChapters.schoolId, actor.schoolId),
      ),
      with: { unit: true },
    });
    if (!chapter) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Parent syllabus chapter not found",
      });
    }

    await verifyTeacherAccessToClassSubject(actor, chapter.unit.classSubjectId);
    const descriptionVal = data.description || null;

    if (data.id) {
      await tx
        .update(syllabusTopics)
        .set({
          name: data.name,
          description: descriptionVal,
          sortOrder: data.sortOrder ?? 1,
          estimatedPeriods: data.estimatedPeriods ?? 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(syllabusTopics.id, data.id),
            eq(syllabusTopics.schoolId, actor.schoolId),
          ),
        );
    } else {
      await tx.insert(syllabusTopics).values({
        schoolId: actor.schoolId,
        chapterId: data.chapterId,
        name: data.name,
        description: descriptionVal,
        sortOrder: data.sortOrder ?? 1,
        estimatedPeriods: data.estimatedPeriods ?? 1,
      });
    }
    return { success: true };
  });
}

export async function archiveSyllabusTopic(
  actor: AcademicsActor,
  id: string,
  force = false,
) {
  assertWriter(actor);
  return await withTenant(actor.schoolId, async (tx) => {
    const topic = await tx.query.syllabusTopics.findFirst({
      where: and(
        eq(syllabusTopics.id, id),
        eq(syllabusTopics.schoolId, actor.schoolId),
      ),
      with: { chapter: { with: { unit: true } } },
    });
    if (!topic) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Syllabus topic not found" });
    }
    await verifyTeacherAccessToClassSubject(actor, topic.chapter.unit.classSubjectId);

    const linkedPlans = await tx
      .select({ c: count() })
      .from(lessonPlans)
      .where(
        and(
          eq(lessonPlans.schoolId, actor.schoolId),
          eq(lessonPlans.syllabusTopicId, id),
        ),
      );
    const refCount = Number(linkedPlans[0]?.c ?? 0);
    if (refCount > 0 && !force) {
      return {
        success: false,
        referenced: true,
        count: refCount,
        message: `This topic is linked to ${refCount} lesson plan(s). Confirm archiving to proceed.`,
      };
    }

    await tx
      .update(syllabusTopics)
      .set({
        isActive: false,
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(eq(syllabusTopics.id, id), eq(syllabusTopics.schoolId, actor.schoolId)),
      );
    return { success: true, referenced: false };
  });
}

export async function restoreSyllabusTopic(actor: AcademicsActor, id: string) {
  assertWriter(actor);
  return await withTenant(actor.schoolId, async (tx) => {
    const topic = await tx.query.syllabusTopics.findFirst({
      where: and(
        eq(syllabusTopics.id, id),
        eq(syllabusTopics.schoolId, actor.schoolId),
      ),
      with: { chapter: { with: { unit: true } } },
    });
    if (!topic) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Syllabus topic not found" });
    }
    await verifyTeacherAccessToClassSubject(actor, topic.chapter.unit.classSubjectId);

    const now = new Date();
    if (!topic.chapter.unit.isActive || topic.chapter.unit.deletedAt) {
      await tx
        .update(syllabusUnits)
        .set({ isActive: true, deletedAt: null, updatedAt: now })
        .where(
          and(
            eq(syllabusUnits.id, topic.chapter.unitId),
            eq(syllabusUnits.schoolId, actor.schoolId),
          ),
        );
    }
    if (!topic.chapter.isActive || topic.chapter.deletedAt) {
      await tx
        .update(syllabusChapters)
        .set({ isActive: true, deletedAt: null, updatedAt: now })
        .where(
          and(
            eq(syllabusChapters.id, topic.chapterId),
            eq(syllabusChapters.schoolId, actor.schoolId),
          ),
        );
    }
    await tx
      .update(syllabusTopics)
      .set({ isActive: true, deletedAt: null, updatedAt: now })
      .where(
        and(eq(syllabusTopics.id, id), eq(syllabusTopics.schoolId, actor.schoolId)),
      );
    return { success: true };
  });
}
