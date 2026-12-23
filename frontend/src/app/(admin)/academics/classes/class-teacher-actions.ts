import { trpcQuery } from "@/lib/apiClient";
import { upsertClassTeacherAssignment } from "../actions/teacher-assignment.actions";

export async function getClassTeacherAssignmentsAction(sectionId?: string) {
  return await trpcQuery<any[]>(
    "academics.teacherAssignment.getClassTeacherAssignments",
    sectionId ? { sectionId } : undefined,
  );
}

export async function assignClassTeacherAction(params: {
  sectionId: string;
  teacherId: string | null;
  role?: "PRIMARY" | "DEPUTY";
  effectiveFrom?: string;
  forceTransfer?: boolean;
  notes?: string;
}) {
  try {
    const res = await upsertClassTeacherAssignment({
      sectionId: params.sectionId,
      teacherId: params.teacherId,
      role: params.role,
      effectiveFrom: params.effectiveFrom,
      forceTransfer: params.forceTransfer,
      notes: params.notes,
      checkSectionConflict: true,
    });

    if (!res.success) {
      if (res.conflict) {
        return {
          success: false as const,
          conflict: {
            type: (res.conflict.type || "teacher_already_assigned") as
              | "teacher_already_assigned"
              | "section_has_teacher",
            message: res.conflict.message,
          },
        };
      }
      return {
        success: false as const,
        error: res.error || "Failed to assign class teacher.",
      };
    }

    return { success: true as const };
  } catch (error: any) {
    console.error("Failed to assign class teacher:", error);
    return {
      success: false as const,
      error: error?.message || "Failed to assign class teacher.",
    };
  }
}
