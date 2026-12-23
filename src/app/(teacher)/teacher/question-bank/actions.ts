"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export type QuestionTypeValue =
  | "MCQ"
  | "MSQ"
  | "TRUE_FALSE"
  | "FILL_BLANK"
  | "MATCH"
  | "VSA"
  | "SA"
  | "LA"
  | "CASE_BASED"
  | "SOURCE_BASED"
  | "DIAGRAM"
  | "NUMERICAL"
  | "PRACTICAL";

export type DifficultyValue = "EASY" | "MEDIUM" | "HARD";
export type CognitiveLevelValue =
  | "REMEMBER"
  | "UNDERSTAND"
  | "APPLY"
  | "ANALYZE"
  | "EVALUATE"
  | "CREATE";
export type ReviewStatusValue = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";

export interface QuestionBankFilters {
  subjectId?: string | undefined;
  chapterId?: string | undefined;
  questionType?: QuestionTypeValue | "" | undefined;
  difficulty?: DifficultyValue | "" | undefined;
  competencyTag?: string | undefined;
  reviewStatus?: ReviewStatusValue | "" | undefined;
  search?: string | undefined;
}

export interface SaveQuestionInput {
  id?: string | undefined;
  board?: string;
  classId: string;
  subjectId: string;
  syllabusChapterId?: string | null;
  learningOutcome?: string;
  questionType: QuestionTypeValue;
  questionText: string;
  optionsJson?: string[];
  correctAnswer?: string;
  markingScheme?: string;
  explanation?: string;
  maxMarks: number;
  difficulty: DifficultyValue;
  cognitiveLevel: CognitiveLevelValue;
  competencyTag?: string;
  language?: string;
  reviewStatus?: ReviewStatusValue;
}

export async function getQuestionBankData(filters: QuestionBankFilters = {}) {
  return await serverTrpcQuery<{
    questions: any[];
    classes: Array<{ id: string; name: string }>;
    subjects: Array<{ id: string; name: string }>;
    chapters: Array<{ id: string; name: string; ncertReference: string | null }>;
  }>("teacher.getQuestionBankData", filters);
}

export async function saveQuestionBankItem(input: SaveQuestionInput) {
  const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
    "teacher.saveQuestionBankItem",
    input,
  );
  if (res.success) {
    revalidatePath("/teacher/question-bank");
  }
  return res;
}

export async function updateQuestionReviewStatus(
  id: string,
  reviewStatus: ReviewStatusValue,
) {
  const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
    "teacher.updateQuestionReviewStatus",
    { id, reviewStatus },
  );
  if (res.success) {
    revalidatePath("/teacher/question-bank");
  }
  return res;
}
