"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface TeacherHomeworkItem {
  id: string;
  classSubjectId: string;
  sectionId: string;
  className: string;
  sectionName: string;
  subjectName: string;
  title: string;
  description: string;
  dueDate: string;
  maxMarks: number | null;
  status: "DRAFT" | "PUBLISHED" | "CLOSED" | "GRADED";
  attachmentS3Key: string | null;
  totalSubmissions: number;
  gradedSubmissions: number;
  totalStudents: number;
}

export interface TeacherAllocationOption {
  classSubjectId: string;
  sectionId: string;
  className: string;
  sectionName: string;
  subjectName: string;
  subjectId: string;
}

export interface SyllabusTopicOption {
  id: string;
  title: string;
  chapterTitle: string;
  unitTitle: string;
}

export async function getTeacherHomeworkData(filters?: {
  sectionId?: string;
  classSubjectId?: string;
}) {
  return await serverTrpcQuery<{
    allocations: TeacherAllocationOption[];
    homeworkList: TeacherHomeworkItem[];
    syllabusTopics: SyllabusTopicOption[];
  }>("teacher.getHomeworkData", filters);
}

export async function createHomeworkAction(input: {
  classSubjectId: string;
  sectionId?: string;
  targetSectionIds?: string[];
  title: string;
  description: string;
  dueDate: string | Date;
  maxMarks?: number;
  attachmentS3Key?: string;
  syllabusTopicId?: string;
  status?: "DRAFT" | "PUBLISHED";
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    assignmentId?: string;
    assignmentIds: string[];
    createdCount: number;
  }>("teacher.createHomework", {
    ...input,
    dueDate:
      input.dueDate instanceof Date
        ? input.dueDate.toISOString()
        : input.dueDate,
  });
  revalidatePath("/teacher/homework");
  revalidatePath("/teacher/dashboard");
  return res;
}

export async function updateHomeworkAction(input: {
  id: string;
  title?: string;
  description?: string;
  dueDate?: string | Date;
  maxMarks?: number;
  attachmentS3Key?: string;
  status?: "DRAFT" | "PUBLISHED" | "CLOSED";
}) {
  const res = await serverTrpcMutation<{ success: boolean }>(
    "teacher.updateHomework",
    {
      ...input,
      dueDate:
        input.dueDate instanceof Date
          ? input.dueDate.toISOString()
          : input.dueDate,
    },
  );
  revalidatePath("/teacher/homework");
  revalidatePath("/teacher/dashboard");
  return res;
}

export async function getHomeworkSubmissionsRoster(assignmentId: string) {
  return await serverTrpcQuery<{
    assignment: {
      id: string;
      title: string;
      subjectName: string;
      className: string;
      sectionName: string;
      dueDate: string;
      maxMarks: number;
      status: string;
    };
    roster: Array<{
      studentId: string;
      studentName: string;
      admissionNumber: string;
      rollNumber: string | null;
      submissionId: string | null;
      isSubmitted: boolean;
      submittedAt: string | null;
      marksAwarded: number | null;
      remarks: string | null;
      isLate: boolean;
    }>;
  }>("teacher.getHomeworkSubmissionsRoster", { assignmentId });
}

export async function updateSubmissionGradeAction(input: {
  assignmentId: string;
  studentId: string;
  marksAwarded?: number | null;
  remarks?: string | null;
}) {
  const res = await serverTrpcMutation<{ success: boolean }>(
    "teacher.updateSubmissionGrade",
    input,
  );
  revalidatePath("/teacher/homework");
  revalidatePath("/teacher/dashboard");
  return res;
}
