import { z } from "zod";
import {
  changePasswordSchema,
  comprehensiveOnboardSchema,
  selfProfileUpdateSchema,
  strongPasswordSchema,
  updateNotificationPreferencesSchema,
} from "@schoolmitra/validators";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";
import { hashToken } from "@/lib/auth/refreshToken";

function getRefreshTokenHashFromReq(req: any): string | null {
  try {
    const cookiesObj = req?.cookies;
    let raw: string | undefined;
    if (cookiesObj) {
      if (typeof cookiesObj.get === "function") {
        raw = cookiesObj.get("schoolmitra_refresh")?.value;
      } else if (typeof cookiesObj.schoolmitra_refresh === "string") {
        raw = cookiesObj.schoolmitra_refresh;
      }
    }
    if (!raw && req?.headers) {
      const header =
        typeof req.headers.get === "function"
          ? req.headers.get("cookie")
          : req.headers.cookie ?? req.headers.Cookie;
      const str = Array.isArray(header) ? header[0] : header;
      if (typeof str === "string") {
        for (const part of str.split(";")) {
          const idx = part.indexOf("=");
          if (idx > 0 && part.slice(0, idx).trim() === "schoolmitra_refresh") {
            raw = decodeURIComponent(part.slice(idx + 1).trim());
            break;
          }
        }
      }
    }
    return raw ? hashToken(raw) : null;
  } catch {
    return null;
  }
}
import {
  adminResetTotpForActor,
  changePasswordForActor,
  claimParentAccountPublic,
  claimStudentAccountPublic,
  confirmMyTotpForActor,
  deleteAvatarForActor,
  deleteMyStaffDocumentForActor,
  forceChangePasswordForActor,
  getMyOnboardingDocumentsStatusForActor,
  getMySecurityEventsForActor,
  getMyStaffDocumentPreviewUrlForActor,
  getPublicResultsPageDataPublic,
  getPublicSchoolMetaPublic,
  getSelfProfileForActor,
  initiateMyTotpForActor,
  listMySessionsForActor,
  registerSchoolTenantPublic,
  revokeAllOtherSessionsForActor,
  revokeMySessionForActor,
  saveMyStaffDocumentForActor,
  updateMyNotificationPreferencesForActor,
  updateSelfProfileForActor,
} from "@/lib/account/accountService";

export const accountRouter = createTRPCRouter({
  forceChangePassword: protectedProcedure
    .input(
      z.object({
        newPassword: strongPasswordSchema,
        confirmPassword: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await forceChangePasswordForActor(input.newPassword, input.confirmPassword);
    }),

  changePassword: protectedProcedure
    .input(changePasswordSchema)
    .mutation(async ({ input }) => {
      return await changePasswordForActor(input);
    }),

  listMySessions: protectedProcedure.query(async ({ ctx }) => {
    return await listMySessionsForActor(getRefreshTokenHashFromReq(ctx.req));
  }),

  revokeMySession: protectedProcedure
    .input(z.object({ sessionId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      return await revokeMySessionForActor(
        input.sessionId,
        getRefreshTokenHashFromReq(ctx.req),
      );
    }),

  revokeAllOtherSessions: protectedProcedure.mutation(async ({ ctx }) => {
    return await revokeAllOtherSessionsForActor(getRefreshTokenHashFromReq(ctx.req));
  }),

  getMySecurityEvents: protectedProcedure.query(async () => {
    return await getMySecurityEventsForActor();
  }),

  updateMyNotificationPreferences: protectedProcedure
    .input(updateNotificationPreferencesSchema)
    .mutation(async ({ input }) => {
      return await updateMyNotificationPreferencesForActor(input);
    }),

  deleteAvatar: protectedProcedure.mutation(async () => {
    return await deleteAvatarForActor();
  }),

  initiateMyTotp: protectedProcedure.mutation(async () => {
    return await initiateMyTotpForActor();
  }),

  confirmMyTotp: protectedProcedure
    .input(z.object({ code: z.string() }))
    .mutation(async ({ input }) => {
      return await confirmMyTotpForActor(input.code);
    }),

  adminResetTotp: protectedProcedure
    .input(
      z.object({
        targetUserId: z.string().uuid(),
        targetSchoolId: z.string().uuid().optional(),
        reason: z.string().min(5).max(200),
      }),
    )
    .mutation(async ({ input }) => {
      return await adminResetTotpForActor(input);
    }),

  claimParentAccount: publicProcedure
    .input(
      z.object({
        token: z.string(),
        newPassword: strongPasswordSchema,
        confirmPassword: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await claimParentAccountPublic(input);
    }),

  claimStudentAccount: publicProcedure
    .input(
      z.object({
        admissionNumber: z.string(),
        dateOfBirth: z.string(),
        token: z.string(),
        newPassword: strongPasswordSchema,
        confirmPassword: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await claimStudentAccountPublic(input);
    }),

  registerSchoolTenant: publicProcedure
    .input(comprehensiveOnboardSchema)
    .mutation(async ({ input }) => {
      return await registerSchoolTenantPublic(input);
    }),

  getSelfProfile: protectedProcedure.query(async () => {
    return await getSelfProfileForActor();
  }),

  updateSelfProfile: protectedProcedure
    .input(selfProfileUpdateSchema)
    .mutation(async ({ input }) => {
      return await updateSelfProfileForActor(input);
    }),

  getMyOnboardingDocumentsStatus: protectedProcedure.query(async () => {
    return await getMyOnboardingDocumentsStatusForActor();
  }),

  saveMyStaffDocument: protectedProcedure
    .input(
      z.object({
        documentType: z.string(),
        fileName: z.string(),
        fileS3Key: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await saveMyStaffDocumentForActor(input);
    }),

  deleteMyStaffDocument: protectedProcedure
    .input(z.object({ docId: z.string() }))
    .mutation(async ({ input }) => {
      return await deleteMyStaffDocumentForActor(input.docId);
    }),

  getMyStaffDocumentPreviewUrl: protectedProcedure
    .input(z.object({ docId: z.string() }))
    .query(async ({ input }) => {
      return await getMyStaffDocumentPreviewUrlForActor(input.docId);
    }),

  getPublicSchoolMeta: publicProcedure
    .input(z.object({ schoolSlug: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getPublicSchoolMetaPublic(input.schoolSlug);
    }),

  getPublicResultsPageData: publicProcedure
    .input(z.object({ slug: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getPublicResultsPageDataPublic(input.slug);
    }),
});
