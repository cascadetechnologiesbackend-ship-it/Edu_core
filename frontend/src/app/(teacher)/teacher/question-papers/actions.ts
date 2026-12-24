"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface BlueprintSection {
  label: string;
  questionCount: number;
  marksPerQuestion: number;
}

export interface CreateBlueprintInput {
  name: string;
  examId?: string | null;
  classId: string;
  subjectId: string;
  totalMarks: number;
  durationMinutes: number;
  sections: BlueprintSection[];
}

export interface AssemblePaperInput {
  title: string;
  blueprintId?: string | null;
  examId?: string | null;
  classId: string;
  subjectId: string;
  setCode: "A" | "B" | "C";
  totalMarks: number;
  durationMinutes: number;
  items: {
    questionId: string;
    sectionLabel: string;
    orderIndex: number;
    marks: number;
    isOptional?: boolean;
  }[];
}

export async function getQuestionPapersWorkspaceData() {
  return await serverTrpcQuery<{
    blueprints: any[];
    papers: any[];
    bankQuestions: any[];
    classes: Array<{ id: string; name: string }>;
    subjects: Array<{ id: string; name: string }>;
    exams: Array<{ id: string; name: string }>;
  }>("teacher.getQuestionPapersWorkspaceData");
}

export async function saveBlueprint(input: CreateBlueprintInput) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    blueprint?: any;
  }>("teacher.saveBlueprint", input);
  if (res.success) {
    revalidatePath("/teacher/question-papers");
  }
  return res;
}

export async function createBlueprint(input: CreateBlueprintInput) {
  return saveBlueprint(input);
}

export async function saveQuestionPaper(input: AssemblePaperInput) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    paper?: any;
  }>("teacher.saveQuestionPaper", input);
  if (res.success) {
    revalidatePath("/teacher/question-papers");
  }
  return res;
}

export async function assembleQuestionPaper(input: AssemblePaperInput) {
  return saveQuestionPaper(input);
}

export async function getAnswerKeyPreview(questionPaperId: string) {
  return await serverTrpcQuery<any[]>("teacher.getAnswerKeyPreview", {
    questionPaperId,
  });
}

export async function submitQuestionPaperForModeration(
  questionPaperId: string,
  targetStatus: "MODERATED" | "APPROVED" | "LOCKED" = "MODERATED",
) {
  const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
    "teacher.submitQuestionPaperForModeration",
    { questionPaperId, targetStatus },
  );
  if (res.success) {
    revalidatePath("/teacher/question-papers");
  }
  return res;
}

export async function submitPaperForModeration(
  questionPaperId: string,
  targetStatus: "MODERATED" | "APPROVED" | "LOCKED" = "MODERATED",
) {
  return submitQuestionPaperForModeration(questionPaperId, targetStatus);
}
