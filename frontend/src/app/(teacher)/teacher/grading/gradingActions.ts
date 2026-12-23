"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface TeacherAssignmentItem {
  id: string;
  title: string;
  description: string;
  className: string;
  sectionName: string;
  subjectName: string;
  maxMarks: number;
  dueDate: string;
  status: string;
  plagiarismCheckEnabled: boolean;
  totalSubmissions: number;
  gradedCount: number;
  ungradedCount: number;
  lateCount: number;
  plagiarismCount: number;
}

export interface StudentSubmissionItem {
  submissionId: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  rollNumber: string | null;
  marksAwarded: number | null;
  remarks: string | null;
  isLate: boolean;
  plagiarismFlagged: boolean;
  submittedAt: string;
  maxMarks: number;
}

export interface ExamAllocationItem {
  classId: string;
  className: string;
  sectionId?: string;
  sectionName?: string;
  subjectId: string;
  subjectName: string;
  maxMarks: number;
}

export interface ExamOptionItem {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isLocked: boolean;
}

export interface StudentExamMarkItem {
  studentId: string;
  name: string;
  admissionNumber: string;
  rollNumber: string | null;
  marksObtained: number | null;
  isAbsent: boolean;
  isMedicalExempt?: boolean | undefined;
  grade?: string | null | undefined;
  gradePoint?: string | null | undefined;
  status?: string | undefined;
  remarks?: string | null;
}

export async function getTeacherGradingAssignments(): Promise<
  TeacherAssignmentItem[]
> {
  return await serverTrpcQuery<TeacherAssignmentItem[]>(
    "teacher.getGradingAssignments",
  );
}

export async function getAssignmentSubmissionsForGrading(
  assignmentId: string,
): Promise<{
  assignment: TeacherAssignmentItem;
  submissions: StudentSubmissionItem[];
}> {
  return await serverTrpcQuery(
    "teacher.getAssignmentSubmissionsForGrading",
    { assignmentId },
  );
}

export async function saveAssignmentGrades(
  assignmentId: string,
  grades: Array<{
    submissionId: string;
    studentId: string;
    marksAwarded: number | null;
    remarks?: string | undefined;
  }>,
) {
  const res = await serverTrpcMutation<{
    success: boolean;
    savedCount: number;
    message?: string;
  }>(
    "teacher.saveAssignmentGrades",
    { assignmentId, grades },
  );
  revalidatePath("/teacher/grading");
  revalidatePath("/teacher/dashboard");
  return res;
}

export async function getTeacherExamsAndAllocations(): Promise<{
  exams: ExamOptionItem[];
  allocations: ExamAllocationItem[];
  locksMap: Record<string, boolean>;
}> {
  return await serverTrpcQuery("teacher.getExamsAndAllocations");
}

export async function getExamMarksRoster(
  examId: string,
  classId: string,
  subjectId: string,
  sectionId?: string | undefined,
): Promise<{
  students: StudentExamMarkItem[];
  isLocked: boolean;
  lockReason?: string | undefined;
  maxMarks: number;
}> {
  return await serverTrpcQuery("teacher.getExamMarksRoster", {
    examId,
    classId,
    subjectId,
    ...(sectionId !== undefined ? { sectionId } : {}),
  });
}

export async function saveExamMarks(payload: {
  examId: string;
  classId: string;
  subjectId: string;
  sectionId?: string | undefined;
  submitMode?: "DRAFT" | "SUBMITTED" | undefined;
  entries: Array<{
    studentId: string;
    marksObtained: number | null;
    isAbsent: boolean;
    isMedicalExempt?: boolean | undefined;
    remarks?: string | undefined;
  }>;
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    submitMode: "DRAFT" | "SUBMITTED";
    count: number;
    message?: string;
  }>("teacher.saveExamMarks", payload);
  revalidatePath("/teacher/grading");
  revalidatePath("/teacher/dashboard");
  return res;
}
