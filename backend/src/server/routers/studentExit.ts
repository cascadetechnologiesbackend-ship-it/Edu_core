import { createTRPCRouter, protectedProcedure } from "../trpc";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  createExitRequestSchema,
  checkExitRequestSchema,
  issueTcSchema,
  issueDuplicateTcSchema,
  revokeTcSchema,
  udiseDropboxReleaseSchema,
} from "@schoolmitra/validators";
import {
  initiateStudentExit,
  checkStudentExit,
  issueTransferCertificate,
  issueDuplicateTransferCertificate,
  revokeTransferCertificate,
  getStudentExitWorkspace,
  markTcUdiseDropboxReleased,
} from "@/lib/studentExitService";

function getSchoolId(ctx: any): string {
  const schoolId = ctx.session?.user?.schoolId;
  if (!schoolId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Missing school context" });
  }
  return schoolId;
}

function getActor(ctx: any) {
  return {
    userId: ctx.session.user.id as string,
    email: (ctx.session.user.email as string) || "system@schoolmitra.internal",
    role: ctx.session.user.role as string,
  };
}

function mapServiceError(err: unknown): never {
  const msg = err instanceof Error ? err.message : "Operation failed";
  if (msg.startsWith("FORBIDDEN") || msg.startsWith("SELF_CHECK_FORBIDDEN")) {
    throw new TRPCError({ code: "FORBIDDEN", message: msg });
  }
  if (msg.startsWith("NOT_FOUND")) {
    throw new TRPCError({ code: "NOT_FOUND", message: msg });
  }
  if (msg.startsWith("CONFLICT") || (err as any)?.code === "EXIT_FEES_DUE") {
    throw new TRPCError({ code: "CONFLICT", message: msg });
  }
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: msg });
}

export const studentExitRouter = createTRPCRouter({
  getWorkspace: protectedProcedure
    .input(z.object({ studentId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const role = ctx.session.user.role;
      if (!["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      try {
        return await getStudentExitWorkspace(getSchoolId(ctx), input.studentId);
      } catch (err) {
        mapServiceError(err);
      }
    }),

  initiateExit: protectedProcedure
    .input(createExitRequestSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await initiateStudentExit(
          getSchoolId(ctx),
          input,
          getActor(ctx),
        );
      } catch (err) {
        mapServiceError(err);
      }
    }),

  checkExit: protectedProcedure
    .input(checkExitRequestSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await checkStudentExit(
          getSchoolId(ctx),
          input.exitRequestId,
          getActor(ctx),
        );
      } catch (err) {
        mapServiceError(err);
      }
    }),

  issueTc: protectedProcedure
    .input(issueTcSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await issueTransferCertificate(
          getSchoolId(ctx),
          input,
          getActor(ctx),
        );
      } catch (err) {
        mapServiceError(err);
      }
    }),

  issueDuplicateTc: protectedProcedure
    .input(issueDuplicateTcSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await issueDuplicateTransferCertificate(
          getSchoolId(ctx),
          input,
          getActor(ctx),
        );
      } catch (err) {
        mapServiceError(err);
      }
    }),

  revokeTc: protectedProcedure
    .input(revokeTcSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await revokeTransferCertificate(
          getSchoolId(ctx),
          input,
          getActor(ctx),
        );
      } catch (err) {
        mapServiceError(err);
      }
    }),

  markUdiseDropboxReleased: protectedProcedure
    .input(udiseDropboxReleaseSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await markTcUdiseDropboxReleased(
          getSchoolId(ctx),
          input.tcId,
          input.released,
          {
            id: ctx.session.user.id,
            email: ctx.session.user.email || "system@schoolmitra.internal",
            role: ctx.session.user.role,
          },
        );
      } catch (err) {
        mapServiceError(err);
      }
    }),
});
