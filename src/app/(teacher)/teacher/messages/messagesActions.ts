"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";
import {
  sendParentTeacherMessage as sendMsgAction,
  markThreadReadAction as markReadAction,
  getThreadMessagesAction as getMessagesAction,
  type ConversationThreadSummary,
  type ThreadMessageItem,
  type SendMessageResult,
} from "@/app/(parent)/parent/messages/actions";

export type { ConversationThreadSummary, ThreadMessageItem, SendMessageResult };

export async function sendParentTeacherMessage(
  input: Parameters<typeof sendMsgAction>[0],
): Promise<SendMessageResult> {
  return sendMsgAction(input);
}

export async function markThreadReadAction(
  threadId: string,
): Promise<{ success: boolean; updatedCount?: number; error?: string }> {
  return markReadAction(threadId);
}

export async function getThreadMessagesAction(threadId: string): Promise<{
  success: boolean;
  subject?: string;
  messages: ThreadMessageItem[];
  error?: string;
}> {
  return getMessagesAction(threadId);
}

export async function getTeacherConversationsAction(options?: {
  limit?: number;
  offset?: number;
}): Promise<{
  success: boolean;
  threads: ConversationThreadSummary[];
  error?: string;
}> {
  try {
    const res = await serverTrpcQuery<{
      success: boolean;
      threads: ConversationThreadSummary[];
      error?: string;
    }>("communication.getTeacherConversations", options);
    return res;
  } catch (err: any) {
    return {
      success: false,
      threads: [],
      error: err?.message || "Failed to load teacher conversations",
    };
  }
}
