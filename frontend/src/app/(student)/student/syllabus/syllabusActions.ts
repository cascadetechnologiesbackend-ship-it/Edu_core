"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";
import type {
  SyllabusProgressSummary,
  SyllabusTopicStatus,
} from "../../../../lib/studentEventEngine/syllabusDerivation";

export interface EnrolledSubjectOption {
  id: string;
  name: string;
  code: string | null;
  isElective: boolean;
}

export interface StudentSyllabusTopic {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  estimatedPeriods: number | null;
  status: SyllabusTopicStatus;
}

export interface StudentSyllabusChapter {
  id: string;
  name: string;
  ncertReference: string | null;
  sortOrder: number;
  topics: StudentSyllabusTopic[];
}

export interface StudentSyllabusUnit {
  id: string;
  name: string;
  sortOrder: number;
  chapters: StudentSyllabusChapter[];
}

export interface GetStudentSyllabusResult {
  success: boolean;
  subjects: EnrolledSubjectOption[];
  selectedSubjectId: string | null;
  selectedSubjectName: string | null;
  units: StudentSyllabusUnit[];
  progress: SyllabusProgressSummary;
  studentName?: string;
  className?: string;
  sectionName?: string;
  error?: string;
}

export async function getStudentSyllabusAction(
  selectedSubjectIdParam?: string,
  studentIdParam?: string,
): Promise<GetStudentSyllabusResult> {
  try {
    return await serverTrpcQuery<GetStudentSyllabusResult>("student.getSyllabus", {
      selectedSubjectId: selectedSubjectIdParam ?? null,
      studentId: studentIdParam ?? null,
    });
  } catch (error: any) {
    return {
      success: false,
      subjects: [],
      selectedSubjectId: null,
      selectedSubjectName: null,
      units: [],
      progress: {
        totalTopics: 0,
        taughtTopics: 0,
        nextTopics: 0,
        upcomingTopics: 0,
        coveragePercentage: 0,
      },
      error: error?.message || "Failed to load syllabus.",
    };
  }
}
