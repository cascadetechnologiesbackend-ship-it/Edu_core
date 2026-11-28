import { withTenant, type TenantTransaction } from "./tenant";
import {
  rooms,
  sections,
  classes,
  timetablePeriods,
  examSchedules,
  auditLogs,
  domainEvents,
  type RoomType,
  type LabCategory,
} from "@schoolmitra/database";
import { eq, and, ne, or, isNull, asc, inArray, sql } from "drizzle-orm";

export const ROOM_TYPES: readonly RoomType[] = [
  "CLASSROOM",
  "LAB",
  "HALL",
  "LIBRARY",
  "OTHER",
] as const;

export const LAB_CATEGORIES: readonly LabCategory[] = [
  "NONE",
  "PHYSICS",
  "CHEMISTRY",
  "BIOLOGY",
  "COMPUTER",
  "COMPOSITE",
  "VOCATIONAL",
  "LANGUAGE",
] as const;

export interface RoomActor {
  userId: string;
  email: string;
  role: string;
}

export interface RoomAuditContext {
  ipAddress?: string | undefined;
  userAgent?: string | undefined;
}

export interface ListRoomsFilter {
  includeInactive?: boolean | undefined;
  examUsableOnly?: boolean | undefined;
  cwsnAccessibleOnly?: boolean | undefined;
  roomType?: RoomType | undefined;
}

export interface RoomWithUsage {
  id: string;
  schoolId: string;
  code: string;
  name: string;
  building: string | null;
  floor: number | null;
  capacity: number;
  roomType: RoomType;
  labCategory: LabCategory;
  isWheelchairAccessible: boolean;
  isExamUsable: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  linkedSectionsCount: number;
  linkedPeriodsCount: number;
  linkedExamSchedulesCount: number;
}

export interface UpsertRoomInput {
  id?: string | undefined;
  code: string;
  name: string;
  building?: string | null | undefined;
  floor?: number | null | undefined;
  capacity: number;
  roomType?: RoomType | undefined;
  labCategory?: LabCategory | undefined;
  isWheelchairAccessible?: boolean | undefined;
  isExamUsable?: boolean | undefined;
  isActive?: boolean | undefined;
}

export interface UpsertRoomResult {
  success: boolean;
  room?: typeof rooms.$inferSelect | undefined;
  errorCode?: "INVALID_INPUT" | "INVALID_CAPACITY" | "ROOM_CODE_EXISTS" | "NOT_FOUND" | undefined;
  error?: string | undefined;
}

export interface RoomReferencingEntity {
  type: "SECTION" | "TIMETABLE_PERIOD" | "EXAM_SCHEDULE" | "EXAM_ROOM_ALLOCATION";
  id: string;
  label: string;
}

export interface SoftDeleteRoomResult {
  success: boolean;
  roomId?: string | undefined;
  errorCode?: "NOT_FOUND" | "ROOM_IN_USE" | undefined;
  error?: string | undefined;
  referencingEntities?: RoomReferencingEntity[] | undefined;
}

export interface BackfillRoomsResult {
  success: boolean;
  createdCount: number;
  linkedCount: number;
}

/**
 * Single canonicalization rule for room codes across backfill, validation,
 * and clash resolution: trim outer whitespace and uppercase.
 */
export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function validateRoomCapacity(capacity: number): boolean {
  return Number.isInteger(capacity) && capacity >= 1 && capacity <= 999;
}

/**
 * BL2: `labCategory` must be `NONE` unless `roomType` is `LAB`.
 */
export function validateLabCategory(
  roomType: RoomType,
  labCategory: LabCategory,
): boolean {
  return roomType === "LAB" || labCategory === "NONE";
}

async function recordRoomAuditAndEvent(
  tx: TenantTransaction,
  params: {
    schoolId: string;
    actor: RoomActor;
    auditCtx?: RoomAuditContext | undefined;
    action: "WRITE" | "DELETE";
    recordId: string;
    eventType: string;
    aggregateId: string;
    metadata: Record<string, unknown>;
    payload: Record<string, unknown>;
  },
): Promise<void> {
  await tx.insert(auditLogs).values({
    userId: params.actor.userId,
    userEmail: params.actor.email || "system@schoolmitra.internal",
    userRole: params.actor.role,
    schoolId: params.schoolId,
    action: params.action,
    tableName: "rooms",
    recordId: params.recordId,
    purposeId: "facility_management",
    ipAddress: params.auditCtx?.ipAddress || "127.0.0.1",
    userAgent: params.auditCtx?.userAgent || "RoomsService",
    metadata: params.metadata,
  });

  await tx.insert(domainEvents).values({
    schoolId: params.schoolId,
    aggregateId: params.aggregateId,
    eventType: params.eventType,
    payload: params.payload,
    status: "PENDING",
  });
}

/**
 * BL3: Ensures a roomId belongs to the exact school tenant and is active.
 */
export async function validateSectionRoom(
  tx: TenantTransaction,
  schoolId: string,
  roomId: string,
): Promise<{
  id: string;
  code: string;
  name: string;
  capacity: number;
  roomType: RoomType;
}> {
  const room = await tx.query.rooms.findFirst({
    where: and(
      eq(rooms.id, roomId),
      eq(rooms.schoolId, schoolId),
      eq(rooms.isActive, true),
      isNull(rooms.deletedAt),
    ),
  });

  if (!room) {
    throw new Error(
      "INVALID_ROOM: Selected room does not exist, is inactive, or belongs to another school.",
    );
  }

  return {
    id: room.id,
    code: room.code,
    name: room.name,
    capacity: room.capacity,
    roomType: room.roomType,
  };
}

export async function listRooms(
  schoolId: string,
  filters?: ListRoomsFilter,
): Promise<RoomWithUsage[]> {
  return await withTenant(schoolId, async (tx) => {
    const conditions = [eq(rooms.schoolId, schoolId), isNull(rooms.deletedAt)];
    if (!filters?.includeInactive) {
      conditions.push(eq(rooms.isActive, true));
    }
    if (filters?.examUsableOnly) {
      conditions.push(eq(rooms.isExamUsable, true));
    }
    if (filters?.cwsnAccessibleOnly) {
      const accessibleCond = or(
        eq(rooms.floor, 0),
        eq(rooms.isWheelchairAccessible, true),
      );
      if (accessibleCond) conditions.push(accessibleCond);
    }
    if (filters?.roomType) {
      conditions.push(eq(rooms.roomType, filters.roomType));
    }

    const roomRows = await tx.query.rooms.findMany({
      where: and(...conditions),
      orderBy: [asc(rooms.building), asc(rooms.floor), asc(rooms.code)],
    });

    if (roomRows.length === 0) {
      return [];
    }

    const roomIds = roomRows.map((r) => r.id);

    const [activeSections, activePeriods, linkedExams] = await Promise.all([
      tx.query.sections.findMany({
        where: and(
          eq(sections.schoolId, schoolId),
          eq(sections.isActive, true),
          isNull(sections.deletedAt),
          inArray(sections.roomId, roomIds),
        ),
        columns: { id: true, roomId: true },
      }),
      tx.query.timetablePeriods.findMany({
        where: and(
          eq(timetablePeriods.schoolId, schoolId),
          eq(timetablePeriods.isActive, true),
          inArray(timetablePeriods.roomId, roomIds),
        ),
        columns: { id: true, roomId: true },
      }),
      tx.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.schoolId, schoolId),
          inArray(examSchedules.roomId, roomIds),
        ),
        columns: { id: true, roomId: true },
      }),
    ]);

    const sectionCounts = new Map<string, number>();
    for (const s of activeSections) {
      if (s.roomId) sectionCounts.set(s.roomId, (sectionCounts.get(s.roomId) ?? 0) + 1);
    }

    const periodCounts = new Map<string, number>();
    for (const p of activePeriods) {
      if (p.roomId) periodCounts.set(p.roomId, (periodCounts.get(p.roomId) ?? 0) + 1);
    }

    const examCounts = new Map<string, number>();
    for (const e of linkedExams) {
      if (e.roomId) examCounts.set(e.roomId, (examCounts.get(e.roomId) ?? 0) + 1);
    }

    return roomRows.map((r) => ({
      ...r,
      linkedSectionsCount: sectionCounts.get(r.id) ?? 0,
      linkedPeriodsCount: periodCounts.get(r.id) ?? 0,
      linkedExamSchedulesCount: examCounts.get(r.id) ?? 0,
    }));
  });
}

export async function upsertRoom(
  schoolId: string,
  input: UpsertRoomInput,
  actor: RoomActor,
  auditCtx?: RoomAuditContext,
): Promise<UpsertRoomResult> {
  const canonicalCode = normalizeRoomCode(input.code || "");
  const cleanName = (input.name || "").trim();
  const cleanBuilding = input.building?.trim() || null;
  const floorVal =
    input.floor !== undefined && input.floor !== null && !Number.isNaN(Number(input.floor))
      ? Math.trunc(Number(input.floor))
      : null;
  const capacityVal = Number(input.capacity);
  const roomTypeVal: RoomType = input.roomType && ROOM_TYPES.includes(input.roomType)
    ? input.roomType
    : "CLASSROOM";
  const requestedLabCategory: LabCategory | undefined =
    input.labCategory !== undefined && LAB_CATEGORIES.includes(input.labCategory)
      ? input.labCategory
      : input.labCategory !== undefined
        ? ("__INVALID__" as LabCategory)
        : undefined;
  const labCategoryVal: LabCategory = requestedLabCategory ?? "NONE";
  const isWheelchairAccessibleVal = input.isWheelchairAccessible ?? false;
  const isExamUsableVal = input.isExamUsable ?? true;
  const isActiveVal = input.isActive ?? true;

  if (!canonicalCode || !cleanName) {
    return {
      success: false,
      errorCode: "INVALID_INPUT",
      error: "Room code and room name are required.",
    };
  }

  if (input.labCategory !== undefined && !LAB_CATEGORIES.includes(input.labCategory)) {
    return {
      success: false,
      errorCode: "INVALID_INPUT",
      error: "Invalid lab category specified.",
    };
  }

  // BL2: labCategory must be NONE unless roomType is LAB
  if (!validateLabCategory(roomTypeVal, labCategoryVal)) {
    return {
      success: false,
      errorCode: "INVALID_INPUT",
      error: "BL2 violation: labCategory must be NONE unless roomType is LAB.",
    };
  }

  // BL2: capacity must be an integer between 1 and 999
  if (!validateRoomCapacity(capacityVal)) {
    return {
      success: false,
      errorCode: "INVALID_CAPACITY",
      error: "Room capacity must be a whole number between 1 and 999.",
    };
  }

  return await withTenant(schoolId, async (tx) => {
    const now = new Date();

    if (input.id) {
      const existing = await tx.query.rooms.findFirst({
        where: and(
          eq(rooms.id, input.id),
          eq(rooms.schoolId, schoolId),
          isNull(rooms.deletedAt),
        ),
      });
      if (!existing) {
        return {
          success: false,
          errorCode: "NOT_FOUND",
          error: "Room not found in this school.",
        };
      }

      // BL2: Unique canonicalized code per school
      const duplicate = await tx.query.rooms.findFirst({
        where: and(
          eq(rooms.schoolId, schoolId),
          eq(rooms.code, canonicalCode),
          ne(rooms.id, input.id),
        ),
      });
      if (duplicate) {
        return {
          success: false,
          errorCode: "ROOM_CODE_EXISTS",
          error: `Room code "${canonicalCode}" already exists for this school.`,
        };
      }

      const effectiveLabCategory: LabCategory =
        input.labCategory !== undefined
          ? labCategoryVal
          : roomTypeVal === "LAB"
            ? existing.labCategory
            : "NONE";
      const effectiveWheelchair =
        input.isWheelchairAccessible !== undefined
          ? input.isWheelchairAccessible
          : existing.isWheelchairAccessible;

      if (!validateLabCategory(roomTypeVal, effectiveLabCategory)) {
        return {
          success: false,
          errorCode: "INVALID_INPUT",
          error: "BL2 violation: labCategory must be NONE unless roomType is LAB.",
        };
      }

      const [updated] = await tx
        .update(rooms)
        .set({
          code: canonicalCode,
          name: cleanName,
          building: cleanBuilding,
          floor: floorVal,
          capacity: capacityVal,
          roomType: roomTypeVal,
          labCategory: effectiveLabCategory,
          isWheelchairAccessible: effectiveWheelchair,
          isExamUsable: isExamUsableVal,
          isActive: isActiveVal,
          updatedAt: now,
        })
        .where(and(eq(rooms.id, input.id), eq(rooms.schoolId, schoolId)))
        .returning();

      // Keep display fallback roomNumber synchronized when code changes
      if (existing.code !== canonicalCode) {
        await Promise.all([
          tx
            .update(sections)
            .set({ roomNumber: canonicalCode, updatedAt: now })
            .where(and(eq(sections.schoolId, schoolId), eq(sections.roomId, input.id))),
          tx
            .update(timetablePeriods)
            .set({ roomNumber: canonicalCode, updatedAt: now })
            .where(
              and(
                eq(timetablePeriods.schoolId, schoolId),
                eq(timetablePeriods.roomId, input.id),
              ),
            ),
          tx
            .update(examSchedules)
            .set({ roomNumber: canonicalCode, updatedAt: now })
            .where(
              and(
                eq(examSchedules.schoolId, schoolId),
                eq(examSchedules.roomId, input.id),
              ),
            ),
        ]);
      }

      await recordRoomAuditAndEvent(tx, {
        schoolId,
        actor,
        auditCtx,
        action: "WRITE",
        recordId: input.id,
        eventType: "RoomUpdatedEvent",
        aggregateId: input.id,
        metadata: {
          code: canonicalCode,
          previousCode: existing.code,
          capacity: capacityVal,
          roomType: roomTypeVal,
          labCategory: effectiveLabCategory,
          isWheelchairAccessible: effectiveWheelchair,
          isExamUsable: isExamUsableVal,
          isActive: isActiveVal,
        },
        payload: {
          roomId: input.id,
          code: canonicalCode,
          name: cleanName,
          capacity: capacityVal,
          roomType: roomTypeVal,
          labCategory: effectiveLabCategory,
          isWheelchairAccessible: effectiveWheelchair,
          updatedByUserId: actor.userId,
        },
      });

      return { success: true, room: updated };
    }

    // Create path: check existing row with same canonical code (including soft-deleted)
    const existingByCode = await tx.query.rooms.findFirst({
      where: and(eq(rooms.schoolId, schoolId), eq(rooms.code, canonicalCode)),
    });

    if (existingByCode && !existingByCode.deletedAt) {
      return {
        success: false,
        errorCode: "ROOM_CODE_EXISTS",
        error: `Room code "${canonicalCode}" already exists for this school.`,
      };
    }

    if (existingByCode && existingByCode.deletedAt) {
      // Reactivate previously soft-deleted room with same canonical code
      const [restored] = await tx
        .update(rooms)
        .set({
          name: cleanName,
          building: cleanBuilding,
          floor: floorVal,
          capacity: capacityVal,
          roomType: roomTypeVal,
          labCategory: labCategoryVal,
          isWheelchairAccessible: isWheelchairAccessibleVal,
          isExamUsable: isExamUsableVal,
          isActive: isActiveVal,
          deletedAt: null,
          updatedAt: now,
        })
        .where(and(eq(rooms.id, existingByCode.id), eq(rooms.schoolId, schoolId)))
        .returning();

      await recordRoomAuditAndEvent(tx, {
        schoolId,
        actor,
        auditCtx,
        action: "WRITE",
        recordId: existingByCode.id,
        eventType: "RoomCreatedEvent",
        aggregateId: existingByCode.id,
        metadata: {
          code: canonicalCode,
          restoredFromSoftDelete: true,
          capacity: capacityVal,
          roomType: roomTypeVal,
          labCategory: labCategoryVal,
          isWheelchairAccessible: isWheelchairAccessibleVal,
        },
        payload: {
          roomId: existingByCode.id,
          code: canonicalCode,
          name: cleanName,
          capacity: capacityVal,
          roomType: roomTypeVal,
          labCategory: labCategoryVal,
          isWheelchairAccessible: isWheelchairAccessibleVal,
          createdByUserId: actor.userId,
        },
      });

      return { success: true, room: restored };
    }

    const [created] = await tx
      .insert(rooms)
      .values({
        schoolId,
        code: canonicalCode,
        name: cleanName,
        building: cleanBuilding,
        floor: floorVal,
        capacity: capacityVal,
        roomType: roomTypeVal,
        labCategory: labCategoryVal,
        isWheelchairAccessible: isWheelchairAccessibleVal,
        isExamUsable: isExamUsableVal,
        isActive: isActiveVal,
      })
      .returning();

    if (created) {
      await recordRoomAuditAndEvent(tx, {
        schoolId,
        actor,
        auditCtx,
        action: "WRITE",
        recordId: created.id,
        eventType: "RoomCreatedEvent",
        aggregateId: created.id,
        metadata: {
          code: canonicalCode,
          capacity: capacityVal,
          roomType: roomTypeVal,
          labCategory: labCategoryVal,
          isWheelchairAccessible: isWheelchairAccessibleVal,
          isExamUsable: isExamUsableVal,
        },
        payload: {
          roomId: created.id,
          code: canonicalCode,
          name: cleanName,
          capacity: capacityVal,
          roomType: roomTypeVal,
          labCategory: labCategoryVal,
          isWheelchairAccessible: isWheelchairAccessibleVal,
          createdByUserId: actor.userId,
        },
      });
    }

    return { success: true, room: created };
  });
}

export async function softDeleteRoom(
  schoolId: string,
  roomId: string,
  actor: RoomActor,
  auditCtx?: RoomAuditContext,
): Promise<SoftDeleteRoomResult> {
  return await withTenant(schoolId, async (tx) => {
    const existing = await tx.query.rooms.findFirst({
      where: and(
        eq(rooms.id, roomId),
        eq(rooms.schoolId, schoolId),
        isNull(rooms.deletedAt),
      ),
    });

    if (!existing) {
      return {
        success: false,
        errorCode: "NOT_FOUND",
        error: "Room not found or already deleted.",
      };
    }

    // BL1: Gather all active referencing entities
    const referencingEntities: RoomReferencingEntity[] = [];

    const linkedSections = await tx.query.sections.findMany({
      where: and(
        eq(sections.schoolId, schoolId),
        eq(sections.roomId, roomId),
        eq(sections.isActive, true),
        isNull(sections.deletedAt),
      ),
      with: {
        class: { columns: { displayName: true } },
      },
    });

    for (const sec of linkedSections) {
      const className = (sec as any).class?.displayName;
      referencingEntities.push({
        type: "SECTION",
        id: sec.id,
        label: className ? `${className} — Section ${sec.name}` : `Section ${sec.name}`,
      });
    }

    const linkedPeriods = await tx.query.timetablePeriods.findMany({
      where: and(
        eq(timetablePeriods.schoolId, schoolId),
        eq(timetablePeriods.roomId, roomId),
        eq(timetablePeriods.isActive, true),
      ),
      with: {
        section: {
          columns: { name: true },
          with: { class: { columns: { displayName: true } } },
        },
      },
    });

    for (const period of linkedPeriods) {
      const secName = (period as any).section?.name;
      const clsName = (period as any).section?.class?.displayName;
      const cohort = clsName && secName ? `${clsName}-${secName}` : "Timetable";
      referencingEntities.push({
        type: "TIMETABLE_PERIOD",
        id: period.id,
        label: `${cohort} · ${period.dayOfWeek} Period ${period.periodNumber}`,
      });
    }

    const linkedSchedules = await tx.query.examSchedules.findMany({
      where: and(
        eq(examSchedules.schoolId, schoolId),
        eq(examSchedules.roomId, roomId),
      ),
      with: {
        subject: { columns: { name: true } },
        class: { columns: { displayName: true } },
      },
    });

    for (const sched of linkedSchedules) {
      const subj = (sched as any).subject?.name || "Exam";
      const cls = (sched as any).class?.displayName || "Class";
      referencingEntities.push({
        type: "EXAM_SCHEDULE",
        id: sched.id,
        label: `${cls} ${subj} (${sched.examDate})`,
      });
    }

    // Forward-compatible guard for WP4 exam_room_allocations without static DDL dependency
    try {
      const regRes = await tx.execute(
        sql`SELECT to_regclass('public.exam_room_allocations') AS tbl`,
      );
      const regRow = (regRes as any).rows?.[0] || (regRes as any)[0];
      if (regRow?.tbl) {
        const allocRes = await tx.execute(
          sql`SELECT id::text, status::text FROM exam_room_allocations WHERE school_id = ${schoolId}::uuid AND room_id = ${roomId}::uuid AND is_current = true`,
        );
        const allocRows = ((allocRes as any).rows || allocRes || []) as Array<{
          id: string;
          status: string;
        }>;
        for (const alloc of allocRows) {
          referencingEntities.push({
            type: "EXAM_ROOM_ALLOCATION",
            id: alloc.id,
            label: `Exam Room Allocation (${alloc.status})`,
          });
        }
      }
    } catch {
      // Non-fatal if exam_room_allocations table is not yet present (pre-WP4)
    }

    if (referencingEntities.length > 0) {
      return {
        success: false,
        errorCode: "ROOM_IN_USE",
        error: `ROOM_IN_USE: Room "${existing.code}" cannot be deleted because it is referenced by ${referencingEntities.length} active record(s).`,
        referencingEntities,
      };
    }

    const now = new Date();
    await tx
      .update(rooms)
      .set({
        isActive: false,
        deletedAt: now,
        updatedAt: now,
      })
      .where(and(eq(rooms.id, roomId), eq(rooms.schoolId, schoolId)));

    await recordRoomAuditAndEvent(tx, {
      schoolId,
      actor,
      auditCtx,
      action: "DELETE",
      recordId: roomId,
      eventType: "RoomDeletedEvent",
      aggregateId: roomId,
      metadata: {
        code: existing.code,
        softDeletedAt: now.toISOString(),
      },
      payload: {
        roomId,
        code: existing.code,
        deletedByUserId: actor.userId,
      },
    });

    return { success: true, roomId };
  });
}

export async function backfillRoomsFromSections(
  schoolId: string,
  actor?: RoomActor,
  auditCtx?: RoomAuditContext,
): Promise<BackfillRoomsResult> {
  return await withTenant(schoolId, async (tx) => {
    const candidateSections = await tx.query.sections.findMany({
      where: and(
        eq(sections.schoolId, schoolId),
        isNull(sections.deletedAt),
      ),
      columns: {
        id: true,
        roomId: true,
        roomNumber: true,
      },
    });

    const distinctByCode = new Map<string, { displayName: string; sectionIdsToLink: string[] }>();

    for (const sec of candidateSections) {
      const raw = sec.roomNumber?.trim();
      if (!raw) continue;
      const canonical = normalizeRoomCode(raw);
      const entry = distinctByCode.get(canonical) ?? {
        displayName: raw,
        sectionIdsToLink: [],
      };
      if (!sec.roomId) {
        entry.sectionIdsToLink.push(sec.id);
      }
      distinctByCode.set(canonical, entry);
    }

    if (distinctByCode.size === 0) {
      return { success: true, createdCount: 0, linkedCount: 0 };
    }

    const codes = Array.from(distinctByCode.keys());
    const existingRooms = await tx.query.rooms.findMany({
      where: and(eq(rooms.schoolId, schoolId), inArray(rooms.code, codes)),
    });

    const roomIdByCode = new Map<string, string>();
    for (const r of existingRooms) {
      roomIdByCode.set(normalizeRoomCode(r.code), r.id);
    }

    let createdCount = 0;
    const now = new Date();

    for (const [canonicalCode, info] of distinctByCode.entries()) {
      if (!roomIdByCode.has(canonicalCode)) {
        const [inserted] = await tx
          .insert(rooms)
          .values({
            schoolId,
            code: canonicalCode,
            name: info.displayName,
            capacity: 30,
            roomType: "CLASSROOM",
            labCategory: "NONE",
            isWheelchairAccessible: false,
            isExamUsable: true,
            isActive: true,
          })
          .returning({ id: rooms.id, code: rooms.code });

        if (inserted) {
          roomIdByCode.set(canonicalCode, inserted.id);
          createdCount++;
        }
      }
    }

    let linkedCount = 0;
    for (const [canonicalCode, info] of distinctByCode.entries()) {
      const resolvedRoomId = roomIdByCode.get(canonicalCode);
      if (!resolvedRoomId || info.sectionIdsToLink.length === 0) continue;

      await tx
        .update(sections)
        .set({
          roomId: resolvedRoomId,
          updatedAt: now,
        })
        .where(
          and(
            eq(sections.schoolId, schoolId),
            inArray(sections.id, info.sectionIdsToLink),
            isNull(sections.roomId),
          ),
        );
      linkedCount += info.sectionIdsToLink.length;
    }

    if (createdCount > 0 || linkedCount > 0) {
      const effectiveActor: RoomActor = actor || {
        userId: "00000000-0000-0000-0000-000000000000",
        email: "system@schoolmitra.internal",
        role: "SYSTEM",
      };
      await recordRoomAuditAndEvent(tx, {
        schoolId,
        actor: effectiveActor,
        auditCtx,
        action: "WRITE",
        recordId: schoolId,
        eventType: "RoomsBackfilledEvent",
        aggregateId: schoolId,
        metadata: {
          createdCount,
          linkedCount,
        },
        payload: {
          schoolId,
          createdCount,
          linkedCount,
        },
      });
    }

    return { success: true, createdCount, linkedCount };
  });
}

/**
 * BL4 (CWSN accessibility): returns active, exam-usable rooms on the ground floor (floor = 0)
 * or explicitly marked wheelchair-accessible (isWheelchairAccessible = true) for WP4 exam seating.
 */
export async function listAccessibleExamRooms(
  schoolId: string,
): Promise<RoomWithUsage[]> {
  const rows = await listRooms(schoolId, {
    examUsableOnly: true,
    cwsnAccessibleOnly: true,
  });

  return rows.sort((a, b) => {
    const score = (r: RoomWithUsage) =>
      (r.isWheelchairAccessible ? 2 : 0) + (r.floor === 0 ? 1 : 0);
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    return a.code.localeCompare(b.code);
  });
}

export const RoomsService = {
  normalizeRoomCode,
  validateRoomCapacity,
  validateLabCategory,
  validateSectionRoom,
  listRooms,
  listAccessibleExamRooms,
  upsertRoom,
  softDeleteRoom,
  backfillRoomsFromSections,
};
