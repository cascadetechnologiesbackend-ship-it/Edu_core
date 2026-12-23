import { trpcQuery } from "@/lib/apiClient";

export async function getClassSyllabusProgress(classId: string) {
  return await trpcQuery<any>("academics.reports.getClassSyllabusProgress", {
    classId,
  });
}

export async function getSubjectSyllabusProgress(classSubjectId: string) {
  return await trpcQuery<any>("academics.reports.getSubjectSyllabusProgress", {
    classSubjectId,
  });
}

export async function getTeacherWorkloadReport() {
  return await trpcQuery<any[]>("academics.reports.getTeacherWorkloadReport");
}

export async function getAssignmentCompletionReport(sectionId: string) {
  return await trpcQuery<any>(
    "academics.reports.getAssignmentCompletionReport",
    { sectionId },
  );
}

export async function getAcademicActivityReport(classId: string) {
  return await trpcQuery<any>("academics.reports.getAcademicActivityReport", {
    classId,
  });
}

export async function getClassSyllabusProgressReport() {
  return await trpcQuery<any[]>(
    "academics.reports.getClassSyllabusProgressReport",
  );
}
