"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export async function createExam(
  input:
    | {
        name: string;
        examTypeId: string;
        startDate: string;
        endDate: string;
        classIds?: string[];
      }
    | FormData,
) {
  let payload: {
    name: string;
    examTypeId: string;
    startDate: string;
    endDate: string;
    classIds?: string[];
  };
  const isForm = input instanceof FormData;
  if (isForm) {
    const classIdsRaw = input.getAll("classIds").map(String).filter(Boolean);
    payload = {
      name: String(input.get("name") || ""),
      examTypeId: String(input.get("examTypeId") || ""),
      startDate: String(input.get("startDate") || ""),
      endDate: String(input.get("endDate") || ""),
      ...(classIdsRaw.length > 0 ? { classIds: classIdsRaw } : {}),
    };
  } else {
    payload = input;
  }

  const res = await serverTrpcMutation<any>("exams.createExam", payload);
  if (res?.success) {
    revalidatePath("/exams/dashboard");
    revalidatePath("/exams/manage");
    if (isForm) redirect("/exams/manage");
  }
  return res;
}

export async function updateExam(
  examId: string,
  input: {
    name?: string;
    startDate?: string;
    endDate?: string;
    classIds?: string[];
  },
) {
  const res = await serverTrpcMutation<any>("exams.updateExam", {
    examId,
    ...input,
  });
  if (res?.success) {
    revalidatePath("/exams/dashboard");
    revalidatePath("/exams/manage");
  }
  return res;
}

export async function deleteExam(examId: string) {
  const res = await serverTrpcMutation<any>("exams.deleteExam", { examId });
  if (res?.success) {
    revalidatePath("/exams/dashboard");
    revalidatePath("/exams/manage");
  }
  return res;
}

export async function createExamComponent(input: {
  examId: string;
  examTypeId: string;
  name: string;
  sortOrder?: number;
  weightagePercent?: number;
  showOnReportCard?: boolean;
}) {
  const res = await serverTrpcMutation<any>("exams.createExamComponent", input);
  if (res?.success) revalidatePath("/exams/manage");
  return res;
}

export async function deleteExamComponent(componentId: string) {
  const res = await serverTrpcMutation<any>("exams.deleteExamComponent", {
    componentId,
  });
  if (res?.success) revalidatePath("/exams/manage");
  return res;
}

export async function createCocurricularArea(input: {
  name: string;
  description?: string;
}) {
  const res = await serverTrpcMutation<any>(
    "exams.createCocurricularArea",
    input,
  );
  if (res?.success) revalidatePath("/exams/manage");
  return res;
}

export async function saveCocurricularGrade(input: {
  examId: string;
  studentId: string;
  areaId: string;
  grade: string;
  remark?: string;
}) {
  return await serverTrpcMutation<any>("exams.saveCocurricularGrade", input);
}

export async function saveClassSpecificGradeRule(input: {
  classId?: string | null;
  classGroup:
    | "NURSERY_UKG"
    | "CLASS_1_5"
    | "CLASS_6_8"
    | "CLASS_9_10"
    | "CLASS_11_12";
  minPercent: number;
  maxPercent: number;
  grade: string;
  gradePoint: number;
  description?: string;
}) {
  const res = await serverTrpcMutation<any>(
    "exams.saveClassSpecificGradeRule",
    input,
  );
  if (res?.success) {
    revalidatePath("/exams/manage");
    revalidatePath("/settings/grading");
  }
  return res;
}

export async function loadBoardDefaultsForSchool(input?: {
  gradingScaleOverride?: "CBSE_9_POINT" | "PERCENTAGE" | "GPA";
}) {
  const res = await serverTrpcMutation<any>("exams.loadBoardDefaults", input);
  if (res?.success) {
    revalidatePath("/exams/dashboard");
    revalidatePath("/exams/manage");
  }
  return res;
}

export async function getBoardTermPlanPreview() {
  return await serverTrpcQuery<any>("exams.getBoardTermPlanPreview");
}

export async function createBoardTermPlan() {
  const res = await serverTrpcMutation<any>("exams.createBoardTermPlan");
  if (res?.success) {
    revalidatePath("/exams/dashboard");
    revalidatePath("/exams/manage");
  }
  return res;
}
