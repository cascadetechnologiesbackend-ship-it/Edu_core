"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { schools, type RoomType } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { getClientRequestContext } from "@/lib/requestContext";
import { logger } from "@/lib/logger";
import {
  RoomsService,
  type UpsertRoomInput,
  type RoomWithUsage,
  type UpsertRoomResult,
  type SoftDeleteRoomResult,
  type BackfillRoomsResult,
} from "@/lib/roomsService";
import type { Role } from "@schoolmitra/validators";

const ALL_STAFF_ROLES: readonly Role[] = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "TEACHER",
  "ACCOUNTANT",
  "HR_MANAGER",
  "LIBRARIAN",
  "TRANSPORT_MANAGER",
];

const ROOM_WRITE_ROLES: readonly Role[] = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
];

async function resolveSchoolIdForRooms(ctx: Awaited<ReturnType<typeof requireAuth>>): Promise<string> {
  if (ctx.schoolId) {
    const school = await requireSchool(ctx);
    return school.id;
  }
  if (ctx.role === "SUPER_ADMIN") {
    const activeSchool = await db.query.schools.findFirst({
      where: eq(schools.isActive, true),
      columns: { id: true },
    });
    if (activeSchool?.id) return activeSchool.id;
  }
  throw new Error("School context could not be resolved.");
}

export async function listRoomsAction(filters?: {
  includeInactive?: boolean;
  examUsableOnly?: boolean;
  cwsnAccessibleOnly?: boolean;
  roomType?: RoomType;
}): Promise<{ success: true; rooms: RoomWithUsage[] } | { success: false; error: string }> {
  try {
    const ctx = await requireAuth(ALL_STAFF_ROLES);
    const schoolId = await resolveSchoolIdForRooms(ctx);
    const rooms = await RoomsService.listRooms(schoolId, filters);
    return { success: true, rooms };
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error({ traceId, err }, "[rooms/actions] listRoomsAction failed");
    return {
      success: false,
      error: `Unable to load school rooms right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function listAccessibleExamRoomsAction(): Promise<
  { success: true; rooms: RoomWithUsage[] } | { success: false; error: string }
> {
  try {
    const ctx = await requireAuth(ALL_STAFF_ROLES);
    const schoolId = await resolveSchoolIdForRooms(ctx);
    const rooms = await RoomsService.listAccessibleExamRooms(schoolId);
    return { success: true, rooms };
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[rooms/actions] listAccessibleExamRoomsAction failed",
    );
    return {
      success: false,
      error: `Unable to load accessible exam rooms right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function upsertRoomAction(
  input: UpsertRoomInput,
): Promise<UpsertRoomResult> {
  const ctx = await requireAuth(ROOM_WRITE_ROLES);
  try {
    const schoolId = await resolveSchoolIdForRooms(ctx);
    const reqCtx = getClientRequestContext();
    const res = await RoomsService.upsertRoom(
      schoolId,
      input,
      {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) {
      try {
        revalidatePath("/school/rooms");
        revalidatePath("/academics");
      } catch {}
    }
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error({ traceId, err }, "[rooms/actions] upsertRoomAction failed");
    return {
      success: false,
      errorCode: "INVALID_INPUT",
      error: `Unable to save room right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function softDeleteRoomAction(
  roomId: string,
): Promise<SoftDeleteRoomResult> {
  const ctx = await requireAuth(ROOM_WRITE_ROLES);
  try {
    const schoolId = await resolveSchoolIdForRooms(ctx);
    const reqCtx = getClientRequestContext();
    const res = await RoomsService.softDeleteRoom(
      schoolId,
      roomId,
      {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) {
      try {
        revalidatePath("/school/rooms");
        revalidatePath("/academics");
      } catch {}
    }
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error({ traceId, err }, "[rooms/actions] softDeleteRoomAction failed");
    return {
      success: false,
      error: `Unable to delete room right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function backfillRoomsAction(): Promise<
  BackfillRoomsResult | { success: false; error: string }
> {
  const ctx = await requireAuth(ROOM_WRITE_ROLES);
  try {
    const schoolId = await resolveSchoolIdForRooms(ctx);
    const reqCtx = getClientRequestContext();
    const res = await RoomsService.backfillRoomsFromSections(
      schoolId,
      {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    try {
      revalidatePath("/school/rooms");
      revalidatePath("/academics");
    } catch {}
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error({ traceId, err }, "[rooms/actions] backfillRoomsAction failed");
    return {
      success: false,
      error: `Unable to backfill rooms right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}
