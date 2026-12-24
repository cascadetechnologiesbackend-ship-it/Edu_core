import { trpcMutation, trpcQuery } from "@/lib/apiClient";
import type { StudentListItem } from "./StudentDirectoryClient";

export interface SearchStudentsParams {
  search?: string;
  classId?: string;
  status?: string;
  cursor?: string;
  limit?: number;
}

export interface SearchStudentsResult {
  students: StudentListItem[];
  nextCursor: string | null;
  totalReturned: number;
}

export interface ExportStudentsParams {
  search?: string | undefined;
  academicYearId?: string | undefined;
  classId?: string | undefined;
  sectionId?: string | undefined;
  status?: string | undefined;
  gender?: string | undefined;
  category?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

export async function searchStudentsAction(
  params: SearchStudentsParams = {},
): Promise<SearchStudentsResult> {
  return await trpcQuery<SearchStudentsResult>("students.search", params);
}

export async function deleteStudentCompletely(studentId: string) {
  try {
    return await trpcMutation<{ success: boolean; message?: string }>(
      "students.deleteCompletely",
      { studentId },
    );
  } catch (error: any) {
    return {
      success: false as const,
      message: error?.message || "Failed to delete student",
    };
  }
}

export async function verifyStudentDocument(documentId: string) {
  try {
    return await trpcMutation<{ success: boolean; message?: string }>(
      "students.verifyDocument",
      { documentId },
    );
  } catch (error: any) {
    return { success: false, message: error?.message || "Verification failed" };
  }
}

export async function rejectStudentDocument(
  documentId: string,
  rejectionReason?: string,
) {
  try {
    return await trpcMutation<{ success: boolean; message?: string }>(
      "students.rejectDocument",
      {
        documentId,
        ...(rejectionReason ? { rejectionReason } : {}),
      },
    );
  } catch (error: any) {
    return { success: false, message: error?.message || "Rejection failed" };
  }
}

export async function getUnlinkedStudentsAction() {
  return await trpcQuery<{ success: true; students: any[] }>(
    "students.linkage.getUnlinked",
  );
}

export async function findParentCandidatesAction(studentId: string) {
  return await trpcQuery<{ success: true; candidates: any[] }>(
    "students.linkage.findParentCandidates",
    { studentId },
  );
}

export async function linkStudentToParentAction(
  studentId: string,
  parentUserId: string,
) {
  try {
    return await trpcMutation<{ success: boolean; message?: string }>(
      "students.linkage.linkParent",
      { studentId, parentUserId },
    );
  } catch (err: any) {
    return { success: false, message: err?.message || "Linkage failed" };
  }
}

export async function inviteAndLinkParentAction(studentId: string) {
  try {
    return await trpcMutation<any>("students.linkage.inviteAndLink", {
      studentId,
    });
  } catch (err: any) {
    return { success: false, message: err?.message || "Invitation failed" };
  }
}

export async function fetchClaimTrackingQueueAction(options?: {
  classId?: string | undefined;
  status?: ("CLAIMED" | "ISSUED" | "EXPIRED" | "UNPROVISIONED" | "ALL") | undefined;
  search?: string | undefined;
}) {
  try {
    return await trpcQuery<any>(
      "students.linkage.getClaimTrackingQueue",
      options ?? {},
    );
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to load claim tracking queue",
    };
  }
}

export async function resendParentClaimAction(studentId: string) {
  try {
    return await trpcMutation<any>("students.linkage.resendParentClaim", {
      studentId,
    });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to resend parent claim",
    };
  }
}

export async function queueSmsClaimRemindersAction(classId?: string) {
  try {
    return await trpcMutation<any>(
      "students.linkage.queueSmsClaimReminders",
      classId ? { classId } : {},
    );
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to queue SMS reminders",
    };
  }
}

export async function fetchClassClaimSheetAction(classId?: string) {
  try {
    return await trpcQuery<any>(
      "students.linkage.getClassClaimSheet",
      classId ? { classId } : {},
    );
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to generate claim sheet",
    };
  }
}

export async function updateStudentProfileAction(input: {
  studentId: string;
  firstName: string;
  middleName?: string | null;
  lastName: string;
  dateOfBirth: string;
  gender: "MALE" | "FEMALE" | "OTHER";
  category: "GENERAL" | "SC" | "ST" | "OBC" | "EWS";
  bloodGroup?: string | null;
  state?: string | null;
  district?: string | null;
  pincode?: string | null;
  aadhaarLast4?: string | null;
  penNumber?: string | null;
  stateStudentCode?: string | null;
  apaarId?: string | null;
  guardianName?: string | null;
  guardianMobile?: string | null;
  guardianEmail?: string | null;
  editReason?: string | null;
}): Promise<{ success: boolean; message?: string; changedFields?: string[] }> {
  try {
    return await trpcMutation("students.updateProfile", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to update student profile.",
    };
  }
}

export async function updateStudentPhotoAction(
  studentId: string,
  photoS3Key: string | null,
) {
  try {
    return await trpcMutation<{ success: boolean; message?: string }>(
      "students.updatePhoto",
      { studentId, photoS3Key },
    );
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to update student photo",
    };
  }
}

export async function exportStudentsAction(
  params: ExportStudentsParams = {},
): Promise<Record<string, unknown>[]> {
  return await trpcQuery<Record<string, unknown>[]>(
    "students.exportRows",
    params,
  );
}
