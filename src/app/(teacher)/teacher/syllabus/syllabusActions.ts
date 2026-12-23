"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export async function saveIbUnitPlannerAction(input: {
  id?: string;
  classId: string;
  subjectId: string;
  statementOfInquiry: string;
  keyConcepts: string[];
  relatedConcepts?: string | null;
  globalContext?: string | null;
  atlSkills: string[];
  learningOutcomes?: string | null;
  resources?: string | null;
  status: "DRAFT" | "COLLABORATED" | "REFLECTED";
}) {
  const saved = await serverTrpcMutation<any>(
    "teacher.saveIbUnitPlanner",
    input,
  );
  revalidatePath("/teacher/syllabus");
  return saved;
}

export interface SyllabusTopicItem {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  estimatedPeriods: number | null;
  isTaught: boolean;
  taughtDate: string | null;
}

export interface SyllabusChapterItem {
  id: string;
  name: string;
  ncertReference: string | null;
  sortOrder: number;
  topics: SyllabusTopicItem[];
  totalTopics: number;
  taughtTopics: number;
  progressPercent: number;
}

export interface SyllabusUnitItem {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  chapters: SyllabusChapterItem[];
  totalTopics: number;
  taughtTopics: number;
  progressPercent: number;
}

export interface TeacherSyllabusSubjectOption {
  classSubjectId: string;
  className: string;
  subjectName: string;
  totalTopics: number;
  taughtTopics: number;
  progressPercent: number;
}

export interface SyllabusPaceInsight {
  status: "AHEAD" | "ON_TRACK" | "BEHIND";
  progressPercent: number;
  expectedPercent: number;
  message: string;
  messageHi: string;
}

export interface TeacherSyllabusData {
  subjects: TeacherSyllabusSubjectOption[];
  selectedSubject: TeacherSyllabusSubjectOption | null;
  units: SyllabusUnitItem[];
  overallProgress: {
    totalUnits: number;
    totalChapters: number;
    totalTopics: number;
    taughtTopics: number;
    progressPercent: number;
  };
  paceInsight: SyllabusPaceInsight;
}

export async function getTeacherSyllabusData(
  selectedClassSubjectId?: string,
): Promise<TeacherSyllabusData> {
  return await serverTrpcQuery<TeacherSyllabusData>(
    "teacher.getSyllabusData",
    selectedClassSubjectId !== undefined ? { selectedClassSubjectId } : undefined,
  );
}

export async function markTopicTaughtAction(input: {
  topicId: string;
  isTaught: boolean;
  taughtDate?: string | Date;
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    isTaught?: boolean;
    taughtDate?: string | null;
    message?: string;
  }>("teacher.markTopicTaught", {
    topicId: input.topicId,
    isTaught: input.isTaught,
    ...(input.taughtDate !== undefined
      ? {
          taughtDate:
            input.taughtDate instanceof Date
              ? input.taughtDate.toISOString()
              : input.taughtDate,
        }
      : {}),
  });
  revalidatePath("/teacher/syllabus");
  revalidatePath("/teacher/dashboard");
  return res;
}
