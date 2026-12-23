import { trpcMutation, trpcQuery } from "@/lib/apiClient";
import type {
  BackfillRoomsResult,
  RoomType,
  RoomWithUsage,
  SoftDeleteRoomResult,
  UpsertRoomInput,
  UpsertRoomResult,
} from "./types";

export async function listRoomsAction(filters?: {
  includeInactive?: boolean;
  examUsableOnly?: boolean;
  cwsnAccessibleOnly?: boolean;
  roomType?: RoomType;
}): Promise<
  { success: true; rooms: RoomWithUsage[] } | { success: false; error: string }
> {
  try {
    const rooms = await trpcQuery<RoomWithUsage[]>("rooms.list", filters);
    return { success: true, rooms };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to load school rooms right now.",
    };
  }
}

export async function listAccessibleExamRoomsAction(): Promise<
  { success: true; rooms: RoomWithUsage[] } | { success: false; error: string }
> {
  try {
    const rooms = await trpcQuery<RoomWithUsage[]>(
      "rooms.listAccessibleExamRooms",
    );
    return { success: true, rooms };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to load accessible exam rooms right now.",
    };
  }
}

export async function upsertRoomAction(
  input: UpsertRoomInput,
): Promise<UpsertRoomResult> {
  try {
    return await trpcMutation<UpsertRoomResult>("rooms.upsert", input);
  } catch (err: any) {
    return {
      success: false,
      errorCode: "INVALID_INPUT",
      error: err?.message || "Unable to save room right now.",
    };
  }
}

export async function softDeleteRoomAction(
  roomId: string,
): Promise<SoftDeleteRoomResult> {
  try {
    return await trpcMutation<SoftDeleteRoomResult>("rooms.delete", { roomId });
  } catch (err: any) {
    return {
      success: false,
      errorCode: "NOT_FOUND",
      error: err?.message || "Unable to delete room right now.",
      referencingEntities: [],
    };
  }
}

export async function backfillRoomsAction(): Promise<
  BackfillRoomsResult | { success: false; error: string }
> {
  try {
    return await trpcMutation<BackfillRoomsResult>("rooms.backfill", {});
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to backfill rooms right now.",
    };
  }
}
