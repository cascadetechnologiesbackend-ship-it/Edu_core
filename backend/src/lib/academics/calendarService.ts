import { withTenant } from "@schoolmitra/database";
import {
  academicTerms,
  academicCalendarEvents,
  academicYears,
} from "@schoolmitra/database/schema";
import { eq, and, asc, desc, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  AcademicsActor,
  getActiveAcademicYear,
  invalidateActiveYearCache,
} from "./academicsAuthHelper";

const ADMIN_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);

function assertAdmin(actor: AcademicsActor) {
  if (!ADMIN_ROLES.has(actor.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }
}

export async function getAcademicYears(schoolId: string) {
  return await withTenant(schoolId, async (tx) => {
    return tx.query.academicYears.findMany({
      where: eq(academicYears.schoolId, schoolId),
      orderBy: [desc(academicYears.startDate)],
    });
  });
}

export async function saveAcademicYear(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    label: string;
    startDate: string;
    endDate: string;
    isActive?: boolean | undefined;
  },
) {
  assertAdmin(actor);
  if (data.startDate > data.endDate) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Start date must be before or equal to end date",
    });
  }

  const startDateObj = new Date(data.startDate);
  const endDateObj = new Date(data.endDate);

  const id = await withTenant(actor.schoolId, async (tx) => {
    if (data.id) {
      await tx
        .update(academicYears)
        .set({
          label: data.label,
          startDate: startDateObj,
          endDate: endDateObj,
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(academicYears.id, data.id),
            eq(academicYears.schoolId, actor.schoolId),
          ),
        );
      return data.id;
    }

    if (data.isActive) {
      await tx
        .update(academicYears)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(academicYears.schoolId, actor.schoolId));
    }

    const [created] = await tx
      .insert(academicYears)
      .values({
        schoolId: actor.schoolId,
        label: data.label,
        startDate: startDateObj,
        endDate: endDateObj,
        isActive: data.isActive ?? false,
      })
      .returning({ id: academicYears.id });
    return created!.id;
  });

  invalidateActiveYearCache(actor.schoolId);
  return { success: true as const, id };
}

export async function activateAcademicYear(actor: AcademicsActor, id: string) {
  assertAdmin(actor);

  await withTenant(actor.schoolId, async (tx) => {
    const year = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.id, id),
        eq(academicYears.schoolId, actor.schoolId),
      ),
    });
    if (!year) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Academic year not found" });
    }

    await tx
      .update(academicYears)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(academicYears.schoolId, actor.schoolId));

    await tx
      .update(academicYears)
      .set({ isActive: true, updatedAt: new Date() })
      .where(
        and(eq(academicYears.id, id), eq(academicYears.schoolId, actor.schoolId)),
      );
  });

  invalidateActiveYearCache(actor.schoolId);
  return { success: true as const };
}

export async function getAcademicTerms(schoolId: string, academicYearId?: string) {
  const yearId = academicYearId || (await getActiveAcademicYear(schoolId)).id;
  return await withTenant(schoolId, async (tx) => {
    return tx.query.academicTerms.findMany({
      where: and(
        eq(academicTerms.schoolId, schoolId),
        eq(academicTerms.academicYearId, yearId),
        eq(academicTerms.isActive, true),
        isNull(academicTerms.deletedAt),
      ),
      orderBy: [asc(academicTerms.sortOrder)],
    });
  });
}

export async function saveAcademicTerm(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    name: string;
    startDate: string;
    endDate: string;
    sortOrder?: number | undefined;
    academicYearId?: string | undefined;
  },
) {
  assertAdmin(actor);
  if (data.startDate > data.endDate) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Start date must be before or equal to end date",
    });
  }

  const activeYear = data.academicYearId
    ? { id: data.academicYearId }
    : await getActiveAcademicYear(actor.schoolId);

  await withTenant(actor.schoolId, async (tx) => {
    if (data.id) {
      await tx
        .update(academicTerms)
        .set({
          name: data.name,
          startDate: data.startDate,
          endDate: data.endDate,
          sortOrder: data.sortOrder ?? 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(academicTerms.id, data.id),
            eq(academicTerms.schoolId, actor.schoolId),
          ),
        );
    } else {
      await tx.insert(academicTerms).values({
        schoolId: actor.schoolId,
        academicYearId: activeYear.id,
        name: data.name,
        startDate: data.startDate,
        endDate: data.endDate,
        sortOrder: data.sortOrder ?? 1,
      });
    }
  });

  return { success: true };
}

export async function deleteAcademicTerm(actor: AcademicsActor, id: string) {
  assertAdmin(actor);
  await withTenant(actor.schoolId, async (tx) => {
    await tx
      .update(academicTerms)
      .set({
        isActive: false,
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(eq(academicTerms.id, id), eq(academicTerms.schoolId, actor.schoolId)),
      );
  });
  return { success: true };
}

export async function getCalendarEvents(schoolId: string, academicYearId?: string) {
  const yearId = academicYearId || (await getActiveAcademicYear(schoolId)).id;
  return await withTenant(schoolId, async (tx) => {
    return tx.query.academicCalendarEvents.findMany({
      where: and(
        eq(academicCalendarEvents.schoolId, schoolId),
        eq(academicCalendarEvents.academicYearId, yearId),
        eq(academicCalendarEvents.isActive, true),
        isNull(academicCalendarEvents.deletedAt),
      ),
      with: {
        term: { columns: { id: true, name: true } },
      },
      orderBy: [asc(academicCalendarEvents.startDate)],
    });
  });
}

export async function saveCalendarEvent(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    title: string;
    eventType:
      | "HOLIDAY"
      | "EVENT"
      | "EXAM"
      | "PTM"
      | "SPORTS"
      | "CULTURAL"
      | "WORKING_SATURDAY"
      | "VACATION";
    startDate: string;
    endDate: string;
    description?: string | null | undefined;
    isWorkingDay?: boolean | undefined;
    termId?: string | null | undefined;
    academicYearId?: string | undefined;
  },
) {
  assertAdmin(actor);
  if (data.startDate > data.endDate) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Start date must be before or equal to end date",
    });
  }

  const activeYear = data.academicYearId
    ? { id: data.academicYearId }
    : await getActiveAcademicYear(actor.schoolId);

  await withTenant(actor.schoolId, async (tx) => {
    if (data.termId) {
      const term = await tx.query.academicTerms.findFirst({
        where: and(
          eq(academicTerms.id, data.termId),
          eq(academicTerms.schoolId, actor.schoolId),
        ),
      });
      if (!term) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Invalid academic term selected",
        });
      }
    }

    const termIdVal = data.termId || null;
    const descriptionVal = data.description || null;

    if (data.id) {
      await tx
        .update(academicCalendarEvents)
        .set({
          title: data.title,
          eventType: data.eventType,
          startDate: data.startDate,
          endDate: data.endDate,
          description: descriptionVal,
          isWorkingDay: data.isWorkingDay ?? false,
          termId: termIdVal,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(academicCalendarEvents.id, data.id),
            eq(academicCalendarEvents.schoolId, actor.schoolId),
          ),
        );
    } else {
      await tx.insert(academicCalendarEvents).values({
        schoolId: actor.schoolId,
        academicYearId: activeYear.id,
        termId: termIdVal,
        title: data.title,
        eventType: data.eventType,
        startDate: data.startDate,
        endDate: data.endDate,
        description: descriptionVal,
        isWorkingDay: data.isWorkingDay ?? false,
      });
    }
  });

  return { success: true };
}

export async function archiveCalendarEvent(actor: AcademicsActor, id: string) {
  assertAdmin(actor);
  await withTenant(actor.schoolId, async (tx) => {
    await tx
      .update(academicCalendarEvents)
      .set({
        isActive: false,
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(academicCalendarEvents.id, id),
          eq(academicCalendarEvents.schoolId, actor.schoolId),
        ),
      );
  });
  return { success: true };
}

export async function getCalendarPageData(schoolId: string) {
  const activeYear = await getActiveAcademicYear(schoolId).catch(() => null);
  const [terms, events] = await Promise.all([
    getAcademicTerms(schoolId, activeYear?.id).catch(() => []),
    getCalendarEvents(schoolId, activeYear?.id).catch(() => []),
  ]);

  return {
    activeYearName: activeYear?.label || "Active Session",
    terms,
    events,
  };
}
