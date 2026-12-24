"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface PublishPTMSlotsInput {
  eventId: string;
  classId?: string;
  teacherUserId?: string;
  venue?: string;
  bookingOpensAt: string;
  bookingClosesAt: string;
  slotMinutes?: number;
  slots: {
    startAt: string;
    endAt: string;
  }[];
}

export interface TeacherPTMSlotItem {
  id: string;
  ptmEventId: string;
  startAt: string;
  endAt: string;
  status: "FREE" | "BOOKED" | "BLOCKED";
  version: number;
  booking?:
    | {
        id: string;
        studentId: string;
        studentName: string;
        parentUserId: string;
        status: "BOOKED" | "HELD" | "CANCELLED";
        bookedAt: string;
        teacherNote?: string | null;
      }
    | null;
}

export async function publishPTMSlots(input: PublishPTMSlotsInput) {
  const res = await serverTrpcMutation<{
    success: boolean;
    ptmEventId?: string;
    slotsCreated?: number;
    message?: string;
    error?: string;
  }>("teacher.publishPTMSlots", input);
  if (res.success) {
    revalidatePath("/teacher/ptm");
    revalidatePath("/parent/dashboard");
  }
  return res;
}

export async function getTeacherPTMSlots(
  ptmEventId: string,
): Promise<TeacherPTMSlotItem[]> {
  return await serverTrpcQuery<TeacherPTMSlotItem[]>("teacher.getPTMSlots", {
    ptmEventId,
  });
}

export async function markPTMSlotHeld(bookingId: string, teacherNote?: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    message?: string;
    error?: string;
  }>("teacher.markPTMSlotHeld", {
    bookingId,
    ...(teacherNote !== undefined ? { teacherNote } : {}),
  });
  if (res.success) {
    revalidatePath("/teacher/ptm");
    revalidatePath("/teacher/dashboard");
  }
  return res;
}
