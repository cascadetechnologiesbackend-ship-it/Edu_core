"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";
import { isNoticeInStudentScope } from "../../../../lib/studentEventEngine/noticeScoping";

export { isNoticeInStudentScope };

export interface StudentNoticeItem {
  id: string;
  title: string;
  content: string;
  audienceType: string;
  publishedAt: string | null;
  expiresAt: string | null;
  isPinned: boolean;
  requiresAcknowledgment: boolean;
  attachmentS3Key: string | null;
  isAcknowledged: boolean;
  acknowledgedAt: string | null;
}

export interface GetStudentNoticesResult {
  success: boolean;
  notices: StudentNoticeItem[];
  studentName?: string;
  className?: string;
  sectionName?: string;
  error?: string;
}

export interface AcknowledgeStudentNoticeResult {
  success: boolean;
  acknowledgedAt?: string;
  alreadyAcknowledged?: boolean;
  error?: string;
}

export async function getStudentNoticesAction(
  studentIdParam?: string,
): Promise<GetStudentNoticesResult> {
  try {
    return await serverTrpcQuery<GetStudentNoticesResult>("student.getNotices", {
      studentId: studentIdParam ?? null,
    });
  } catch (error: any) {
    return {
      success: false,
      notices: [],
      error: error?.message || "Failed to load notices.",
    };
  }
}

export async function acknowledgeStudentNoticeAction(
  noticeId: string,
  studentIdParam?: string,
): Promise<AcknowledgeStudentNoticeResult> {
  try {
    const res = await serverTrpcMutation<AcknowledgeStudentNoticeResult>(
      "student.acknowledgeNotice",
      {
        noticeId,
        studentId: studentIdParam,
      },
    );
    if (res.success) {
      revalidatePath("/student/notices");
      revalidatePath("/student/dashboard");
    }
    return res;
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to acknowledge notice.",
    };
  }
}
