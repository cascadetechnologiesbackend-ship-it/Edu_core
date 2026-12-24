import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export async function getAssessments(
  classSubjectId: string,
  sectionId?: string,
) {
  return await trpcQuery<any[]>("academics.assessments.list", {
    classSubjectId,
    ...(sectionId ? { sectionId } : {}),
  });
}

export async function saveAssessment(data: {
  id?: string;
  classSubjectId: string;
  sectionId?: string | null;
  termId?: string | null;
  title: string;
  assessmentType:
    | "UNIT_TEST"
    | "MIDTERM"
    | "FINAL"
    | "QUIZ"
    | "PRACTICAL"
    | "PROJECT"
    | "FA"
    | "SA";
  date?: string | null;
  maxMarks?: number;
  syllabusCoverage?: string | null;
  status: "DRAFT" | "SCHEDULED" | "ONGOING" | "COMPLETED" | "CANCELLED";
}) {
  return await trpcMutation<{ success: true }>(
    "academics.assessments.save",
    data,
  );
}

export async function archiveAssessment(id: string) {
  return await trpcMutation<{ success: true }>(
    "academics.assessments.archive",
    { id },
  );
}
