"use server";

import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface StudentHomeworkItem {
  id: string;
  title: string;
  description: string | null;
  subjectName: string;
  className: string;
  sectionName: string;
  teacherName: string;
  dueDate: string;
  isPastDue: boolean;
  maxMarks: number | null;
  attachmentS3Key: string | null;
  status: string;
  isSubmitted: boolean;
  submission: {
    id: string;
    submittedAt: string | null;
    isLate: boolean;
    studentContent: string | null;
    attachmentS3Key: string | null;
    marksAwarded: number | null;
    remarks: string | null;
    gradedAt: string | null;
    isGraded: boolean;
  } | null;
}

export interface StudentHomeworkData {
  success: boolean;
  error?: string;
  disabled?: boolean;
  studentInfo?: {
    studentId: string;
    studentName: string;
    className: string;
    sectionName: string;
    rollNumber: string | null;
    admissionNumber: string;
  };
  pending: StudentHomeworkItem[];
  submitted: StudentHomeworkItem[];
  graded: StudentHomeworkItem[];
}

export async function getStudentHomeworkAction(
  previewStudentId?: string,
): Promise<StudentHomeworkData> {
  try {
    return await serverTrpcQuery<StudentHomeworkData>("student.getHomework", {
      previewStudentId: previewStudentId ?? null,
    });
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to load homework",
      pending: [],
      submitted: [],
      graded: [],
    };
  }
}

export interface SubmitHomeworkInput {
  assignmentId: string;
  studentContent?: string | undefined;
  attachmentS3Key?: string | undefined;
  previewStudentId?: string | undefined;
}

export interface SubmitHomeworkResult {
  success: boolean;
  error?: string | undefined;
  blocked?: boolean | undefined;
  detectedTypes?: string[] | undefined;
  isLate?: boolean | undefined;
  submittedAt?: string | undefined;
  resubmitted?: boolean | undefined;
  offlineQueued?: boolean | undefined;
}

export async function submitHomeworkAction(
  input: SubmitHomeworkInput,
): Promise<SubmitHomeworkResult> {
  try {
    return await serverTrpcMutation<SubmitHomeworkResult>(
      "student.submitHomework",
      input,
    );
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to submit homework",
    };
  }
}
