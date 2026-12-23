"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface TeacherSubstitutionItem {
  id: string;
  direction: "INCOMING" | "OUTGOING";
  date: string;
  timetablePeriodId: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  className: string;
  sectionName: string;
  sectionId: string;
  subjectName: string;
  otherTeacherName: string;
  otherTeacherId: string;
  reason: string | null;
  status: "PENDING" | "CONFIRMED" | "CANCELLED";
  hasConflict?: boolean | undefined;
  conflictReason?: string | undefined;
  createdAt: string;
}

export async function getTeacherSubstitutions(): Promise<{
  incoming: TeacherSubstitutionItem[];
  outgoing: TeacherSubstitutionItem[];
}> {
  return await serverTrpcQuery("teacher.getSubstitutions");
}

export async function getTeacherTimetablePeriodsForDate(dateStr: string) {
  return await serverTrpcQuery<
    Array<{
      id: string;
      periodNumber: number;
      startTime: string;
      endTime: string;
      className: string;
      sectionName: string;
      subjectName: string;
    }>
  >("teacher.getTimetablePeriodsForDate", { dateStr });
}

export async function requestAbsenceCoverageAction(input: {
  date: string;
  timetablePeriodIds: string[];
  reason: string;
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    createdCount: number;
    createdIds: string[];
  }>("teacher.requestAbsenceCoverage", input);
  revalidatePath("/teacher/classes");
  revalidatePath("/teacher/dashboard");
  return res;
}

export async function acceptSubstitutionAction(substitutionId: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    substitutionId: string;
    status: "CONFIRMED";
  }>("teacher.acceptSubstitution", { substitutionId });
  revalidatePath("/teacher/classes");
  revalidatePath("/teacher/dashboard");
  return res;
}

export async function declineSubstitutionAction(
  substitutionId: string,
  reason?: string,
) {
  const res = await serverTrpcMutation<{
    success: boolean;
    substitutionId: string;
    status: "PENDING";
    unassigned: boolean;
    message: string;
  }>("teacher.declineSubstitution", {
    substitutionId,
    ...(reason !== undefined ? { reason } : {}),
  });
  revalidatePath("/teacher/classes");
  revalidatePath("/teacher/dashboard");
  return res;
}

export async function cancelAbsenceRequestAction(substitutionId: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    substitutionId: string;
    status: "CANCELLED";
  }>("teacher.cancelAbsenceRequest", { substitutionId });
  revalidatePath("/teacher/classes");
  revalidatePath("/teacher/dashboard");
  return res;
}
