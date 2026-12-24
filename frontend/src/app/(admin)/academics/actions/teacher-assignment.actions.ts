import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export interface UpsertClassTeacherParams {
  sectionId: string;
  teacherId?: string | null | undefined;
  role?: "PRIMARY" | "DEPUTY" | undefined;
  effectiveFrom?: string | undefined;
  notes?: string | undefined;
  forceTransfer?: boolean | undefined;
  checkSectionConflict?: boolean | undefined;
}

export interface ClassTeacherConflictInfo {
  type?: "teacher_already_assigned" | "section_has_teacher" | undefined;
  teacherId: string;
  existingTeacherId?: string | undefined;
  existingSectionId: string;
  existingSectionName: string;
  existingClassName: string;
  message: string;
}

export interface UpsertClassTeacherResult {
  success: boolean;
  conflict?: ClassTeacherConflictInfo | undefined;
  assignmentId?: string | undefined;
  error?: string | undefined;
}

export interface SetClassSubjectLeadParams {
  schoolId?: string;
  classSubjectId: string;
  teacherId: string | null;
  periodsPerWeek?: number;
  isElective?: boolean;
  overrideReason?: string | null;
  recordAudit?: boolean;
}

export interface SetClassSubjectLeadResult {
  success: boolean;
  oldTeacherId?: string | null;
  newTeacherId?: string | null;
  classId?: string;
  error?: string;
}

export async function checkClassTeacherAssignmentConflict(
  teacherId: string,
  sectionId: string,
  role: "PRIMARY" | "DEPUTY" = "PRIMARY",
): Promise<ClassTeacherConflictInfo | null> {
  return await trpcQuery<ClassTeacherConflictInfo | null>(
    "academics.teacherAssignment.checkConflict",
    { teacherId, sectionId, role },
  );
}

export async function upsertClassTeacherAssignment(
  params: UpsertClassTeacherParams,
): Promise<UpsertClassTeacherResult> {
  return await trpcMutation<UpsertClassTeacherResult>(
    "academics.teacherAssignment.upsert",
    params,
  );
}

export async function setClassSubjectLead(
  params: SetClassSubjectLeadParams,
): Promise<SetClassSubjectLeadResult> {
  return await trpcMutation<SetClassSubjectLeadResult>(
    "academics.teacherAssignment.setLead",
    params,
  );
}
