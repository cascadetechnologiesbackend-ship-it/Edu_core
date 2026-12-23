"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface ComposableTeacherRecipient {
  teacherUserId: string;
  teacherName: string;
  roleTitle: string;
  subjectName?: string | null;
  isClassTeacher: boolean;
  studentId: string;
  studentName: string;
  className: string;
  sectionName: string;
}

export interface ConversationThreadSummary {
  threadId: string;
  studentId: string;
  studentName: string;
  className: string;
  sectionName: string;
  counterpartUserId: string;
  counterpartName: string;
  counterpartRole: string;
  counterpartAvatar?: string | null;
  subject: string;
  lastMessageSnippet: string;
  lastMessageAt: Date;
  lastMessageSenderId: string;
  unreadCount: number;
  totalMessages: number;
}

export interface ThreadMessageItem {
  id: string;
  threadId: string;
  senderUserId: string;
  senderName: string;
  senderRole: string;
  recipientUserId: string;
  studentId: string;
  subject: string;
  content: string;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
  isMe: boolean;
}

export type SendMessageResult =
  | { success: true; messageId: string }
  | {
      success: false;
      blocked: true;
      decision: "BLOCKED";
      detectedTypes: string[];
      error: string;
    }
  | {
      success: false;
      requiresConfirmation: true;
      riskLevel: "HIGH";
      detectedTypes: string[];
      message: string;
    }
  | { success: false; error: string };

export async function sendParentTeacherMessage(input: {
  recipientUserId: string;
  studentId: string;
  subject?: string | undefined;
  content: string;
  parentMessageId?: string | undefined;
  decisionOverride?: ("CONFIRMED_SEND" | "MASKED") | undefined;
}): Promise<SendMessageResult> {
  const res = await serverTrpcMutation<SendMessageResult>(
    "communication.sendParentTeacherMessage",
    input,
  );
  if (res.success) {
    revalidatePath("/parent/messages");
    revalidatePath("/teacher/messages");
    revalidatePath("/parent/dashboard");
    revalidatePath("/teacher/dashboard");
  }
  return res;
}

export async function resolveChildTeachersAction(
  studentIdFilter?: string,
): Promise<{
  success: boolean;
  teachers: ComposableTeacherRecipient[];
  error?: string;
}> {
  return await serverTrpcQuery("communication.resolveChildTeachers", {
    ...(studentIdFilter !== undefined ? { studentIdFilter } : {}),
  });
}

export async function getParentConversationsAction(studentId?: string): Promise<{
  success: boolean;
  threads: ConversationThreadSummary[];
  error?: string;
}> {
  return await serverTrpcQuery("communication.getParentConversations", {
    ...(studentId !== undefined ? { studentId } : {}),
  });
}

export async function getThreadMessagesAction(threadId: string): Promise<{
  success: boolean;
  subject?: string;
  messages: ThreadMessageItem[];
  error?: string;
}> {
  return await serverTrpcQuery("communication.getThreadMessages", { threadId });
}

export async function markThreadReadAction(
  threadId: string,
): Promise<{ success: boolean; updatedCount: number; error?: string }> {
  const res = await serverTrpcMutation<{
    success: boolean;
    updatedCount: number;
    error?: string;
  }>("communication.markThreadRead", { threadId });
  if (res.success) {
    revalidatePath("/parent/messages");
    revalidatePath("/teacher/messages");
  }
  return res;
}

export async function getAdminModerationConversationsAction(options?: {
  limit?: number;
  offset?: number;
}): Promise<{
  success: boolean;
  threads: ConversationThreadSummary[];
  error?: string;
}> {
  return await serverTrpcQuery(
    "communication.getAdminModerationConversations",
    options,
  );
}
