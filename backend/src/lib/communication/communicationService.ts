import { parentTeacherMessages } from "@schoolmitra/database/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { withTenant } from "@/lib/tenant";
import { scanContentForPII } from "@/lib/pii/scanEnforcement";
import { redactPII } from "@/lib/pii/dpdpNer";
import {
  dispatchMessagePushNotification,
  getAdminModerationConversations,
  getParentConversations,
  getTeacherConversations,
  getThreadMessages,
  markThreadRead,
  resolveChildTeachers,
  validateMessageRecipient,
} from "@/lib/communicationLoop";

const MSG_ALLOWED_ROLES = [
  "PARENT",
  "TEACHER",
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
] as const;

const PARENT_ALLOWED_ROLES = [
  "PARENT",
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
] as const;

const TEACHER_ALLOWED_ROLES = [
  "TEACHER",
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
] as const;

const MODERATION_ROLES = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const;

export async function sendParentTeacherMessageForActor(input: {
  recipientUserId: string;
  studentId: string;
  subject?: string | undefined;
  content: string;
  parentMessageId?: string | undefined;
  decisionOverride?: ("CONFIRMED_SEND" | "MASKED") | undefined;
}) {
  const ctx = await requireAuth(MSG_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  try {
    await validateMessageRecipient(
      school.id,
      ctx.userId,
      ctx.role,
      input.recipientUserId,
      input.studentId,
      input.parentMessageId,
    );
  } catch (err: any) {
    return { success: false as const, error: err?.message || "Unauthorized recipient." };
  }

  const surface =
    ctx.role === "PARENT" ? "parent.message.send" : "teacher.message.send";

  const piiCheck = await scanContentForPII({
    schoolId: school.id,
    actorUserId: ctx.userId,
    surface,
    sourceTable: "parent_teacher_messages",
    text: input.content,
    isRelaxedHighWarn: true,
    ...(input.decisionOverride ? { decisionOverride: input.decisionOverride } : {}),
  });

  if (piiCheck.decision === "BLOCKED") {
    return {
      success: false as const,
      blocked: true as const,
      decision: "BLOCKED" as const,
      detectedTypes: piiCheck.detectedTypes,
      error: `Message contains critical personal data (${piiCheck.detectedTypes.join(", ")}). Please remove this sensitive data before sending.`,
    };
  }

  if (piiCheck.riskLevel === "HIGH" && !input.decisionOverride) {
    return {
      success: false as const,
      requiresConfirmation: true as const,
      riskLevel: "HIGH" as const,
      detectedTypes: piiCheck.detectedTypes,
      message:
        "Message contains sensitive contact details. Choose whether to mask these values or confirm sending as-is.",
    };
  }

  let finalContent = input.content;
  if (input.decisionOverride === "MASKED") {
    const red = redactPII(input.content, { mode: "MASK_PARTIAL" });
    finalContent = red.redactedText;
  }

  return await withTenant(school.id, async (tx) => {
    const [inserted] = await tx
      .insert(parentTeacherMessages)
      .values({
        schoolId: school.id,
        senderUserId: ctx.userId,
        recipientUserId: input.recipientUserId,
        studentId: input.studentId,
        subject: input.subject || "Message",
        content: finalContent,
        parentMessageId: input.parentMessageId || null,
        isRead: false,
      })
      .returning({ id: parentTeacherMessages.id });

    try {
      await dispatchMessagePushNotification(
        school.id,
        ctx.userId,
        input.recipientUserId,
        input.subject || "Message",
        finalContent,
        { txDb: tx },
      );
    } catch (pushErr) {
      console.error("Non-blocking message push notification error:", pushErr);
    }

    return { success: true as const, messageId: inserted?.id || "" };
  });
}

export async function resolveChildTeachersForActor(studentIdFilter?: string) {
  try {
    const ctx = await requireAuth(PARENT_ALLOWED_ROLES);
    const school = await requireSchool(ctx);
    const teachers = await resolveChildTeachers(school.id, ctx.userId, studentIdFilter);
    return { success: true, teachers };
  } catch (err: any) {
    return {
      success: false,
      teachers: [],
      error: err?.message || "Failed to load teachers",
    };
  }
}

export async function getParentConversationsForActor(studentId?: string) {
  try {
    const ctx = await requireAuth(PARENT_ALLOWED_ROLES);
    const school = await requireSchool(ctx);
    const threads = await getParentConversations(
      school.id,
      ctx.userId,
      studentId ? { studentId } : undefined,
    );
    return { success: true, threads };
  } catch (err: any) {
    return {
      success: false,
      threads: [],
      error: err?.message || "Failed to load conversations",
    };
  }
}

export async function getTeacherConversationsForActor(options?: {
  limit?: number | undefined;
  offset?: number | undefined;
}) {
  try {
    const ctx = await requireAuth(TEACHER_ALLOWED_ROLES);
    const school = await requireSchool(ctx);
    const cleanOpts: { limit?: number; offset?: number } = {};
    if (options?.limit !== undefined) cleanOpts.limit = options.limit;
    if (options?.offset !== undefined) cleanOpts.offset = options.offset;
    const threads = await getTeacherConversations(school.id, ctx.userId, cleanOpts);
    return { success: true, threads, currentUserId: ctx.userId };
  } catch (err: any) {
    return {
      success: false,
      threads: [],
      currentUserId: "",
      error: err?.message || "Failed to load teacher conversations",
    };
  }
}

export async function getThreadMessagesForActor(threadId: string) {
  try {
    const ctx = await requireAuth(MSG_ALLOWED_ROLES);
    const school = await requireSchool(ctx);
    const res = await getThreadMessages(school.id, ctx.userId, threadId, ctx.role);
    return { success: true, subject: res.subject, messages: res.messages };
  } catch (err: any) {
    return {
      success: false,
      messages: [],
      error: err?.message || "Failed to load thread messages",
    };
  }
}

export async function markThreadReadForActor(threadId: string) {
  try {
    const ctx = await requireAuth(MSG_ALLOWED_ROLES);
    const school = await requireSchool(ctx);
    const res = await markThreadRead(school.id, ctx.userId, threadId);
    return { success: true, updatedCount: res.updatedCount };
  } catch (err: any) {
    return {
      success: false,
      updatedCount: 0,
      error: err?.message || "Failed to mark thread as read",
    };
  }
}

export async function getAdminModerationConversationsForActor(options?: {
  limit?: number | undefined;
  offset?: number | undefined;
}) {
  try {
    const ctx = await requireAuth(MODERATION_ROLES);
    const school = await requireSchool(ctx);
    const cleanOpts: { limit?: number; offset?: number } = {};
    if (options?.limit !== undefined) cleanOpts.limit = options.limit;
    if (options?.offset !== undefined) cleanOpts.offset = options.offset;
    const threads = await getAdminModerationConversations(school.id, ctx.userId, cleanOpts);
    return { success: true, threads };
  } catch (err: any) {
    return {
      success: false,
      threads: [],
      error: err?.message || "Failed to load moderation conversations",
    };
  }
}
