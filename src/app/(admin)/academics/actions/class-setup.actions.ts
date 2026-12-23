import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export async function createClassSetup(data: {
  gradeLevel: string;
  displayName: string;
  sortOrder: number;
  sections: {
    name: string;
    capacity: number;
    classTeacherId?: string | null;
    roomId?: string | null;
    roomNumber?: string | null;
  }[];
  subjectIds: string[];
}): Promise<{ success: boolean; classId?: string; error?: string }> {
  try {
    return await trpcMutation<{
      success: boolean;
      classId?: string;
      error?: string;
    }>("academics.classSetup.create", data);
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to create class setup",
    };
  }
}

export async function getClassWithDetails(classId: string) {
  return await trpcQuery<any>("academics.classSetup.getWithDetails", {
    classId,
  });
}

export async function getClassHubOverview(classId: string) {
  return await trpcQuery<any>("academics.classSetup.getHubOverview", {
    classId,
  });
}

export async function getSectionSubjectTeachers(classSubjectId: string) {
  return await trpcQuery<any[]>(
    "academics.classSetup.getSectionSubjectTeachers",
    { classSubjectId },
  );
}

export async function assignSectionTeacher(data: {
  classSubjectId: string;
  sectionId: string;
  teacherId?: string | null | undefined;
  effectiveFrom?: string | undefined;
  isPrimary?: boolean | undefined;
  periodsPerWeek?: number | undefined;
  overrideReason?: string | null | undefined;
  removeCoTeacherId?: string | null | undefined;
}) {
  return await trpcMutation<{ success: true }>(
    "academics.classSetup.assignSectionTeacher",
    data,
  );
}

export async function deleteClass(
  classId: string,
): Promise<{ success: true; message: string }> {
  return await trpcMutation<{ success: true; message: string }>(
    "academics.classSetup.deleteClass",
    { classId },
  );
}
