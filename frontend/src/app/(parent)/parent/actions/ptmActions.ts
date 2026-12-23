"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface AvailablePTMSlot {
  id: string;
  startAt: string;
  endAt: string;
  status: "FREE" | "BOOKED" | "BLOCKED";
  version: number;
}

export interface PTMEventsDetails {
  id: string;
  eventId: string;
  title: string;
  venue: string | null;
  bookingOpensAt: string;
  bookingClosesAt: string;
  slotMinutes: number;
  teacherName: string;
  className?: string | null;
  isOpen: boolean;
  isUpcoming: boolean;
  isClosed: boolean;
}

export async function getAvailablePTMSlots(ptmEventId: string) {
  return await serverTrpcQuery<{
    success: boolean;
    error?: string;
    event?: PTMEventsDetails;
    slots?: AvailablePTMSlot[];
  }>("parent.getAvailablePTMSlots", { ptmEventId });
}

export async function bookPTMSlot(
  ptmEventId: string,
  slotId: string,
  studentId: string,
  expectedVersion: number,
) {
  const res = await serverTrpcMutation<{
    success: boolean;
    conflict?: boolean;
    bookingId?: string;
    message?: string;
    error?: string;
  }>("parent.bookPTMSlot", { ptmEventId, slotId, studentId, expectedVersion });
  if (res.success) {
    revalidatePath("/parent/dashboard");
    revalidatePath("/parent/profile");
    revalidatePath("/parent/more/ptm");
  }
  return res;
}

export async function cancelPTMBooking(bookingId: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    message?: string;
    error?: string;
  }>("parent.cancelPTMBooking", { bookingId });
  if (res.success) {
    revalidatePath("/parent/dashboard");
    revalidatePath("/parent/profile");
    revalidatePath("/parent/more/ptm");
  }
  return res;
}
