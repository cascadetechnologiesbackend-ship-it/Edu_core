"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";
import type { ExamInvigilatorRole, HallTicketEligibilityResult } from "@/types/exams";

export async function proposeSeatingAction(input: {
  examId: string;
  scheduleId: string;
}) {
  return await serverTrpcMutation<any>("exams.proposeSeating", input);
}

export async function allocateSeatingAction(input: {
  examId: string;
  scheduleId: string;
  roomAssignments: Array<{
    roomId: string;
    capacityOverride?: number | null;
    invigilators?: { userId: string; role: ExamInvigilatorRole }[];
    invigilatorIds?: string[];
  }>;
  strategy?: {
    interleaveSections?: boolean;
    cwsnGroundFloorFirst?: boolean;
    separateRoomForScribe?: boolean;
    colsPerRow?: number;
    sortBy?: "ROLL_NUMBER" | "ADMISSION_NUMBER" | "NAME";
  };
  excludeHeldStudents?: boolean;
  confirmRegenerate?: boolean;
}) {
  const res = await serverTrpcMutation<any>("exams.allocateSeating", input);
  if (res?.success) {
    revalidatePath(`/exams/${input.examId}/seating`);
    revalidatePath(`/exams/${input.examId}/seating/grid/${input.scheduleId}`);
  }
  return res;
}

export async function publishSeatingAction(input: {
  examId: string;
  scheduleId: string;
}) {
  const res = await serverTrpcMutation<any>("exams.publishSeating", input);
  if (res?.success) {
    revalidatePath(`/exams/${input.examId}/seating`);
    revalidatePath(`/exams/${input.examId}/seating/grid/${input.scheduleId}`);
    revalidatePath("/teacher/exam-seating");
  }
  return res;
}

export async function getSeatingGridAction(input: {
  scheduleId: string;
  roomId?: string;
  mode?: "INVIGILATOR" | "NOTICE_BOARD";
}) {
  return await serverTrpcQuery<any>("exams.getSeatingGrid", input);
}

export async function evaluateClassEligibilityAction(input: {
  examId: string;
  classId: string;
  persistHolds?: boolean;
  asOfDate?: string;
}) {
  const res = await serverTrpcMutation<
    | { success: true; data: HallTicketEligibilityResult[] }
    | { success: false; message: string }
  >("exams.evaluateClassEligibility", input);
  if (res?.success && input.persistHolds) {
    revalidatePath("/exams/admit-cards");
  }
  return res;
}

export async function recordAttendanceCondonationAction(input: {
  examId: string;
  studentId: string;
  condonationStatus:
    | "SCHOOL_INTERNAL_APPROVED"
    | "BOARD_CONDONATION_REF_LOGGED";
  condonationRef?: string | null;
  condonationReason: string;
}) {
  const res = await serverTrpcMutation<any>(
    "exams.recordAttendanceCondonation",
    input,
  );
  if (res?.success) {
    revalidatePath("/exams/admit-cards");
    revalidatePath("/portal/admit-cards");
  }
  return res;
}

export async function startBulkHallTicketJobAction(input: {
  examId: string;
  classId: string;
}) {
  const res = await serverTrpcMutation<any>("exams.startBulkHallTicketJob", input);
  if (res?.success) revalidatePath("/exams/admit-cards");
  return res;
}

export async function listHallTicketJobsAction(input: {
  examId: string;
  classId?: string;
}) {
  return await serverTrpcQuery<
    | {
        success: true;
        data: Array<{
          id: string;
          classId: string;
          status: "QUEUED" | "PROCESSING" | "DONE" | "FAILED";
          totalStudents: number;
          processedCount: number;
          failedCount: number;
          zipS3Key: string | null;
          errorLog: unknown;
          createdAt: string | Date;
        }>;
      }
    | { success: false; message: string }
  >("exams.listHallTicketJobs", input);
}

export async function retryFailedHallTicketRowsAction(input: { jobId: string }) {
  const res = await serverTrpcMutation<any>(
    "exams.retryFailedHallTicketRows",
    input,
  );
  if (res?.success) revalidatePath("/exams/admit-cards");
  return res;
}

export async function getHallTicketZipDownloadUrlAction(input: { jobId: string }) {
  return await serverTrpcQuery<any>("exams.getHallTicketZipDownloadUrl", input);
}
