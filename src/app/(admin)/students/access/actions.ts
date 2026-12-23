import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export interface StudentAccessQueueItem {
  id: string;
  admissionNumber: string;
  studentName: string;
  className: string;
  sectionName: string;
  userId: string | null;
  accessStatus: "ACTIVE" | "DISABLED" | "UNPROVISIONED";
  claimStatus: "CLAIMED" | "ISSUED" | "UNPROVISIONED";
  isClaimed: boolean;
  lastClaimUrl?: string | null;
  createdAt: string;
}

export async function fetchStudentAccessQueueAction(options?: {
  search?: string;
  status?: "UNPROVISIONED" | "ACTIVE" | "DISABLED" | "ALL";
}) {
  try {
    return await trpcQuery<{ success: true; items: StudentAccessQueueItem[] }>(
      "students.access.getQueue",
      options ?? {},
    );
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to fetch student access queue",
      items: [] as StudentAccessQueueItem[],
    };
  }
}

export async function enableStudentAccessAction(studentId: string) {
  try {
    return await trpcMutation<any>("students.access.enable", { studentId });
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to enable student access",
    };
  }
}

export async function disableStudentAccessAction(studentId: string) {
  try {
    return await trpcMutation<any>("students.access.disable", { studentId });
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to disable student access",
    };
  }
}

export async function resendStudentClaimAction(studentId: string) {
  try {
    return await trpcMutation<any>("students.access.resendClaim", {
      studentId,
    });
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to generate claim link",
    };
  }
}
