"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export async function createExamSchedule(data: {
  examId: string;
  classId: string;
  subjectId: string;
  examDate: string;
  startTime: string;
  durationMinutes?: number;
  maxMarks: number;
  passingMarks: number;
  roomId?: string | null;
  roomNumber?: string;
  invigilatorId?: string | null;
  overrideConflicts?: boolean;
}) {
  const res = await serverTrpcMutation<any>("exams.createSchedule", data);
  if (res?.success) revalidatePath("/exams/schedule");
  return res;
}

export async function deleteExamSchedule(scheduleId: string, examId?: string) {
  const res = await serverTrpcMutation<any>("exams.deleteSchedule", {
    scheduleId,
    ...(examId ? { examId } : {}),
  });
  if (res?.success) {
    if (examId) revalidatePath(`/exams/${examId}`);
    revalidatePath("/exams/schedule");
  }
  return res;
}

export async function publishDatesheet(scheduleIds: string[]) {
  const res = await serverTrpcMutation<any>("exams.publishDatesheet", {
    scheduleIds,
  });
  if (res?.success) {
    revalidatePath("/exams/schedule");
    revalidatePath("/portal/admit-cards");
  }
  return res;
}

export async function unpublishDatesheet(scheduleIds: string[]) {
  const res = await serverTrpcMutation<any>("exams.unpublishDatesheet", {
    scheduleIds,
  });
  if (res?.success) {
    revalidatePath("/exams/schedule");
    revalidatePath("/portal/admit-cards");
  }
  return res;
}

export async function setMarkDistribution(input: {
  examId: string;
  classId: string;
  subjectId: string;
  componentId?: string | null;
  maxMarks: number;
  passingMarks?: number;
  sortOrder?: number;
}) {
  const res = await serverTrpcMutation<any>("exams.setMarkDistribution", input);
  if (res?.success) revalidatePath("/exams/schedule");
  return res;
}

export async function checkScheduleConflictsAction(data: {
  scheduleId?: string;
  examId: string;
  classId: string;
  subjectId: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  roomId?: string | null;
  roomNumber?: string | null;
  invigilatorId?: string | null;
}) {
  return await serverTrpcMutation<any>("exams.checkScheduleConflicts", data);
}

export async function getAvailableInvigilatorsAction(params: {
  examDate: string;
  startTime: string;
  durationMinutes: number;
}) {
  return await serverTrpcQuery<any>("exams.getAvailableInvigilators", params);
}
