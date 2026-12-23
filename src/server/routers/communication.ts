import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "../trpc";
import {
  getAdminModerationConversationsForActor,
  getParentConversationsForActor,
  getTeacherConversationsForActor,
  getThreadMessagesForActor,
  markThreadReadForActor,
  resolveChildTeachersForActor,
  sendParentTeacherMessageForActor,
} from "@/lib/communication/communicationService";

export const communicationRouter = createTRPCRouter({
  sendParentTeacherMessage: publicProcedure
    .input(
      z.object({
        recipientUserId: z.string().min(1),
        studentId: z.string().min(1),
        subject: z.string().optional(),
        content: z.string(),
        parentMessageId: z.string().optional(),
        decisionOverride: z.enum(["CONFIRMED_SEND", "MASKED"]).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await sendParentTeacherMessageForActor(input);
    }),

  resolveChildTeachers: publicProcedure
    .input(z.object({ studentIdFilter: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await resolveChildTeachersForActor(input?.studentIdFilter);
    }),

  getParentConversations: publicProcedure
    .input(z.object({ studentId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getParentConversationsForActor(input?.studentId);
    }),

  getTeacherConversations: publicProcedure
    .input(
      z
        .object({
          limit: z.number().optional(),
          offset: z.number().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      return await getTeacherConversationsForActor(input);
    }),

  getThreadMessages: publicProcedure
    .input(z.object({ threadId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getThreadMessagesForActor(input.threadId);
    }),

  markThreadRead: publicProcedure
    .input(z.object({ threadId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await markThreadReadForActor(input.threadId);
    }),

  getAdminModerationConversations: publicProcedure
    .input(
      z
        .object({
          limit: z.number().optional(),
          offset: z.number().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      return await getAdminModerationConversationsForActor(input);
    }),
});
