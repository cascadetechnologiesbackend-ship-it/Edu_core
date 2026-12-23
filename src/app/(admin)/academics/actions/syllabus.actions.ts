import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export async function getSyllabusUnits(classSubjectId: string) {
  return await trpcQuery<any[]>("academics.syllabus.getUnits", {
    classSubjectId,
  });
}

export async function saveSyllabusUnit(data: {
  id?: string;
  classSubjectId: string;
  academicTermId?: string | null;
  name: string;
  description?: string | null;
  sortOrder?: number;
}) {
  return await trpcMutation<{ success: true }>(
    "academics.syllabus.saveUnit",
    data,
  );
}

export async function archiveSyllabusUnit(id: string, force = false) {
  return await trpcMutation<{
    success: boolean;
    referenced?: boolean;
    count?: number;
    message?: string;
  }>("academics.syllabus.archiveUnit", { id, force });
}

export async function restoreSyllabusUnit(id: string) {
  return await trpcMutation<{ success: true }>(
    "academics.syllabus.restoreUnit",
    { id },
  );
}

export async function getSyllabusChapters(unitId: string) {
  return await trpcQuery<any[]>("academics.syllabus.getChapters", { unitId });
}

export async function saveSyllabusChapter(data: {
  id?: string;
  unitId: string;
  name: string;
  ncertReference?: string | null;
  sortOrder?: number;
}) {
  return await trpcMutation<{ success: true }>(
    "academics.syllabus.saveChapter",
    data,
  );
}

export async function archiveSyllabusChapter(id: string, force = false) {
  return await trpcMutation<{
    success: boolean;
    referenced?: boolean;
    count?: number;
    message?: string;
  }>("academics.syllabus.archiveChapter", { id, force });
}

export async function restoreSyllabusChapter(id: string) {
  return await trpcMutation<{ success: true }>(
    "academics.syllabus.restoreChapter",
    { id },
  );
}

export async function getSyllabusTopics(chapterId: string) {
  return await trpcQuery<any[]>("academics.syllabus.getTopics", {
    chapterId,
  });
}

export async function saveSyllabusTopic(data: {
  id?: string;
  chapterId: string;
  name: string;
  description?: string | null;
  sortOrder?: number;
  estimatedPeriods?: number;
}) {
  return await trpcMutation<{ success: true }>(
    "academics.syllabus.saveTopic",
    data,
  );
}

export async function archiveSyllabusTopic(id: string, force = false) {
  return await trpcMutation<{
    success: boolean;
    referenced?: boolean;
    count?: number;
    message?: string;
  }>("academics.syllabus.archiveTopic", { id, force });
}

export async function restoreSyllabusTopic(id: string) {
  return await trpcMutation<{ success: true }>(
    "academics.syllabus.restoreTopic",
    { id },
  );
}
