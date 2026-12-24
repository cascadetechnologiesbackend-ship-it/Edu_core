import { trpcMutation } from "@/lib/apiClient";

export async function createEntranceAssessmentAction(input: {
  academicYearId: string;
  gradeLevel: string;
  title: string;
  assessmentDate: string;
  maxScore?: number;
  passingScore?: number;
}) {
  return await trpcMutation<any>("admissions.entrance.createAssessment", input);
}

export async function recordEntranceScoreAction(input: {
  assessmentId: string;
  applicationId: string;
  rawScore: number;
  interviewScore: number;
  remarks?: string | null;
}) {
  return await trpcMutation<any>("admissions.entrance.recordScore", input);
}

export async function approveMeritListAction(
  assessmentId: string,
  availableGeneralSeats: number,
) {
  return await trpcMutation<any>("admissions.entrance.approveMeritList", {
    assessmentId,
    availableGeneralSeats,
  });
}

export async function overrideDuplicateFlagAction(
  applicationId: string,
  reason: string,
) {
  return await trpcMutation<any>(
    "admissions.entrance.overrideDuplicateFlag",
    { applicationId, reason },
  );
}
