import { trpcMutation } from "@/lib/apiClient";

export interface PromoteStudentInput {
  academicYearId: string;
  classId: string;
  sectionId: string;
}

export async function promoteStudent(
  studentIdOrInput:
    | string
    | (PromoteStudentInput & {
        studentId?: string;
        newAcademicYearId?: string;
        newClassId?: string;
        newSectionId?: string;
      }),
  inputOrFormData?: PromoteStudentInput | FormData,
) {
  try {
    let studentId: string;
    let academicYearId: string;
    let classId: string;
    let sectionId: string;

    if (typeof studentIdOrInput === "object" && studentIdOrInput !== null) {
      studentId = studentIdOrInput.studentId || "";
      academicYearId =
        studentIdOrInput.academicYearId ||
        studentIdOrInput.newAcademicYearId ||
        "";
      classId =
        studentIdOrInput.classId || studentIdOrInput.newClassId || "";
      sectionId =
        studentIdOrInput.sectionId || studentIdOrInput.newSectionId || "";
    } else {
      studentId = studentIdOrInput;
      if (inputOrFormData instanceof FormData) {
        academicYearId = inputOrFormData.get("academicYearId") as string;
        classId = inputOrFormData.get("classId") as string;
        sectionId = inputOrFormData.get("sectionId") as string;
      } else if (inputOrFormData) {
        academicYearId = inputOrFormData.academicYearId;
        classId = inputOrFormData.classId;
        sectionId = inputOrFormData.sectionId;
      } else {
        return { success: false, message: "Missing input parameters" };
      }
    }

    if (!studentId || !academicYearId || !classId || !sectionId) {
      return { success: false, message: "Missing required fields" };
    }

    return await trpcMutation<{ success: boolean; message?: string }>(
      "students.classHistory.promote",
      {
        studentId,
        academicYearId,
        classId,
        sectionId,
      },
    );
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to promote student",
    };
  }
}
