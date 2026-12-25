import { withTenant } from "@schoolmitra/database";
import {
  academicTerms,
  academicCalendarEvents,
  academicYears,
  auditLogs,
  schools,
} from "@schoolmitra/database/schema";
import { eq, and, asc, desc, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  AcademicsActor,
  getActiveAcademicYear,
  invalidateActiveYearCache,
} from "./academicsAuthHelper";
import {
  filterPresetHolidaysByWindow,
  normalizeStateCode,
  type HolidayCandidate,
} from "./holidayPresets";
import {
  fetchGoogleHolidayFeed,
  generateIcsFromCalendarEvents,
  validateGoogleIcsUrl,
} from "./googleCalendarIcs";
import { getClientRequestContext } from "@/lib/requestContext";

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

  const savedId = await withTenant(actor.schoolId, async (tx) => {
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
      return data.id;
    } else {
      const [created] = await tx
        .insert(academicCalendarEvents)
        .values({
          schoolId: actor.schoolId,
          academicYearId: activeYear.id,
          termId: termIdVal,
          title: data.title,
          eventType: data.eventType,
          startDate: data.startDate,
          endDate: data.endDate,
          description: descriptionVal,
          isWorkingDay: data.isWorkingDay ?? false,
        })
        .returning({ id: academicCalendarEvents.id });
      return created!.id;
    }
  });

  return { success: true as const, id: savedId };
}

export interface HolidayImportPreviewItem extends HolidayCandidate {
  alreadyExists: boolean;
}

function toIsoDateOnly(val: Date | string | null | undefined, fallback: string): string {
  if (!val) return fallback;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const s = String(val);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : fallback;
}

export async function previewHolidayImport(
  actor: AcademicsActor,
  input: {
    source: "PRESET" | "GOOGLE_INDIA" | "CUSTOM_ICS";
    customUrl?: string | undefined;
    stateCode?: string | null | undefined;
    academicYearId?: string | undefined;
  },
): Promise<{
  source: "preset" | "google_calendar" | "preset_fallback";
  warning?: string | undefined;
  windowStart: string;
  windowEnd: string;
  stateCode: string | null;
  items: HolidayImportPreviewItem[];
}> {
  assertAdmin(actor);

  const yearRow = input.academicYearId
    ? await withTenant(actor.schoolId, (tx) =>
        tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.id, input.academicYearId!),
            eq(academicYears.schoolId, actor.schoolId),
          ),
        }),
      )
    : await getActiveAcademicYear(actor.schoolId);

  if (!yearRow) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Active academic year not found.",
    });
  }

  const windowStart = toIsoDateOnly(yearRow.startDate, "2026-04-01");
  const windowEnd = toIsoDateOnly(yearRow.endDate, "2027-03-31");

  const meta = await withTenant(actor.schoolId, async (tx) => {
    const schoolRow = await tx.query.schools.findFirst({
      where: eq(schools.id, actor.schoolId),
      columns: { state: true },
    });
    // Strictly filter deletedAt IS NULL so archived holidays can be re-imported cleanly
    const existingRows = await tx.query.academicCalendarEvents.findMany({
      where: and(
        eq(academicCalendarEvents.schoolId, actor.schoolId),
        eq(academicCalendarEvents.academicYearId, yearRow.id),
        eq(academicCalendarEvents.isActive, true),
        isNull(academicCalendarEvents.deletedAt),
      ),
      columns: { title: true, startDate: true },
    });
    return { schoolState: schoolRow?.state ?? null, existingRows };
  });

  const resolvedState = normalizeStateCode(input.stateCode ?? meta.schoolState);
  let resolvedSource: "preset" | "google_calendar" | "preset_fallback" = "preset";
  let warning: string | undefined;
  let candidates: HolidayCandidate[] = [];

  if (input.source === "PRESET") {
    candidates = filterPresetHolidaysByWindow(windowStart, windowEnd, resolvedState);
  } else if (input.source === "GOOGLE_INDIA") {
    const fetched = await fetchGoogleHolidayFeed({
      windowStart,
      windowEnd,
      stateCode: resolvedState,
      allowFallback: true,
    });
    resolvedSource = fetched.source;
    warning = fetched.warning;
    candidates = fetched.events;
  } else if (input.source === "CUSTOM_ICS") {
    if (!input.customUrl?.trim()) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Please enter a public Google Calendar .ics URL.",
      });
    }
    try {
      validateGoogleIcsUrl(input.customUrl);
    } catch (err: unknown) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: err instanceof Error ? err.message : "Invalid Google Calendar .ics URL.",
      });
    }
    try {
      const fetched = await fetchGoogleHolidayFeed({
        url: input.customUrl,
        windowStart,
        windowEnd,
        stateCode: resolvedState,
        allowFallback: false,
      });
      resolvedSource = fetched.source;
      candidates = fetched.events;
    } catch (err: unknown) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: err instanceof Error ? err.message : "Failed to fetch custom Google Calendar feed.",
      });
    }
  }

  const existingKeys = new Set(
    meta.existingRows.map((r) => `${r.startDate}|${r.title.trim().toLowerCase()}`),
  );

  const items: HolidayImportPreviewItem[] = candidates.map((c) => {
    const alreadyExists = existingKeys.has(`${c.startDate}|${c.title.trim().toLowerCase()}`);
    return {
      ...c,
      alreadyExists,
      selectedByDefault: alreadyExists ? false : c.selectedByDefault,
    };
  });

  return {
    source: resolvedSource,
    ...(warning ? { warning } : {}),
    windowStart,
    windowEnd,
    stateCode: resolvedState,
    items,
  };
}

export async function bulkSaveCalendarEvents(
  actor: AcademicsActor,
  input: {
    academicYearId?: string | undefined;
    sourceLabel?: string | undefined;
    events: Array<{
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
    }>;
  },
) {
  assertAdmin(actor);
  if (!input.events || input.events.length === 0 || input.events.length > 200) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Please select between 1 and 200 events to import.",
    });
  }

  for (const ev of input.events) {
    if (!ev.title.trim()) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Every event must have a non-empty title.",
      });
    }
    if (ev.startDate > ev.endDate) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Invalid date range for "${ev.title.trim()}" (start date after end date).`,
      });
    }
  }

  const activeYear = input.academicYearId
    ? { id: input.academicYearId }
    : await getActiveAcademicYear(actor.schoolId);

  const outcome = await withTenant(actor.schoolId, async (tx) => {
    const existingRows = await tx.query.academicCalendarEvents.findMany({
      where: and(
        eq(academicCalendarEvents.schoolId, actor.schoolId),
        eq(academicCalendarEvents.academicYearId, activeYear.id),
        eq(academicCalendarEvents.isActive, true),
        isNull(academicCalendarEvents.deletedAt),
      ),
      columns: { title: true, startDate: true },
    });

    const existingKeys = new Set(
      existingRows.map((r) => `${r.startDate}|${r.title.trim().toLowerCase()}`),
    );

    let insertedCount = 0;
    let skippedCount = 0;
    const insertedEvents: Array<{
      id: string;
      title: string;
      eventType: string;
      startDate: string;
      endDate: string;
      description: string | null;
      isWorkingDay: boolean;
      termId: string | null;
    }> = [];

    for (const ev of input.events) {
      const cleanTitle = ev.title.trim();
      const key = `${ev.startDate}|${cleanTitle.toLowerCase()}`;
      if (existingKeys.has(key)) {
        skippedCount++;
        continue;
      }
      existingKeys.add(key);

      const defaultWorkingDay =
        ev.eventType === "EVENT" || ev.eventType === "WORKING_SATURDAY";
      const isWorkingDay =
        ev.isWorkingDay !== undefined ? ev.isWorkingDay : defaultWorkingDay;

      const [created] = await tx
        .insert(academicCalendarEvents)
        .values({
          schoolId: actor.schoolId,
          academicYearId: activeYear.id,
          termId: ev.termId || null,
          title: cleanTitle,
          eventType: ev.eventType,
          startDate: ev.startDate,
          endDate: ev.endDate,
          description: ev.description?.trim() || null,
          isWorkingDay,
        })
        .returning({
          id: academicCalendarEvents.id,
          title: academicCalendarEvents.title,
          eventType: academicCalendarEvents.eventType,
          startDate: academicCalendarEvents.startDate,
          endDate: academicCalendarEvents.endDate,
          description: academicCalendarEvents.description,
          isWorkingDay: academicCalendarEvents.isWorkingDay,
          termId: academicCalendarEvents.termId,
        });

      if (created) {
        insertedEvents.push(created);
        insertedCount++;
      }
    }

    if (insertedCount > 0) {
      const reqCtx = getClientRequestContext();
      await tx.insert(auditLogs).values({
        userId: actor.userId,
        userEmail: actor.email || "[audit-system]",
        userRole: actor.role as any,
        schoolId: actor.schoolId,
        action: "WRITE",
        tableName: "academic_calendar_events",
        recordId: activeYear.id,
        purposeId: "academic_calendar_import",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: {
          source: input.sourceLabel || "holiday_import",
          insertedCount,
          skippedCount,
        },
      });
    }

    return { insertedCount, skippedCount, events: insertedEvents };
  });

  return { success: true as const, ...outcome };
}

export async function exportCalendarIcs(
  schoolId: string,
  academicYearId?: string,
): Promise<{ filename: string; content: string; count: number }> {
  const activeYear = academicYearId
    ? await withTenant(schoolId, (tx) =>
        tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.id, academicYearId),
            eq(academicYears.schoolId, schoolId),
          ),
        }),
      )
    : await getActiveAcademicYear(schoolId).catch(() => null);

  const result = await withTenant(schoolId, async (tx) => {
    const schoolRow = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { name: true },
    });
    const rows = activeYear
      ? await tx.query.academicCalendarEvents.findMany({
          where: and(
            eq(academicCalendarEvents.schoolId, schoolId),
            eq(academicCalendarEvents.academicYearId, activeYear.id),
            eq(academicCalendarEvents.isActive, true),
            isNull(academicCalendarEvents.deletedAt),
          ),
          orderBy: [asc(academicCalendarEvents.startDate)],
        })
      : [];
    return { schoolName: schoolRow?.name || "SchoolMitra", rows };
  });

  const slug = result.schoolName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const yearLabel = (activeYear?.label || "calendar").replace(/[^a-zA-Z0-9-]+/g, "-");
  return {
    filename: `${slug || "school"}-calendar-${yearLabel}.ics`,
    content: generateIcsFromCalendarEvents(result.rows, result.schoolName),
    count: result.rows.length,
  };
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
  const schoolMeta = await withTenant(schoolId, (tx) =>
    tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { state: true },
    }),
  ).catch(() => null);

  const [terms, events] = await Promise.all([
    getAcademicTerms(schoolId, activeYear?.id).catch(() => []),
    getCalendarEvents(schoolId, activeYear?.id).catch(() => []),
  ]);

  return {
    activeYearName: activeYear?.label || "Active Session",
    activeYearStartDate: toIsoDateOnly(activeYear?.startDate, "2026-04-01"),
    activeYearEndDate: toIsoDateOnly(activeYear?.endDate, "2027-03-31"),
    schoolState: schoolMeta?.state || null,
    terms,
    events,
  };
}
