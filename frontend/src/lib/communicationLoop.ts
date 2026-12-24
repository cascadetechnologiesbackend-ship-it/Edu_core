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
