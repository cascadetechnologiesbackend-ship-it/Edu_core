import { z } from "zod";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";
import { TRPCError } from "@trpc/server";
import {
  parentRequestApaarOtpSchema,
  parentSubmitDigitalApaarConsentSchema,
} from "@schoolmitra/validators";
import {
  getWardApaarConsentStatusForParent,
  requestApaarConsentOtpForParent,
  submitDigitalApaarConsentForParent,
} from "@/lib/students/parentDigitalConsentService";
import {
  acknowledgeNoticeForActor,
  applyStudentLeaveForActor,
  bookPTMSlotForActor,
  cancelPTMBookingForActor,
  cancelStudentLeaveForActor,
  createFeeQueryForActor,
  decideProfileChangeRequestForActor,
  decideStopChangeRequestForActor,
  escalateFeeQueryForActor,
  getAvailablePTMSlotsForActor,
  getDocumentRequestsForActor,
  getNoticeAcknowledgmentStatusForActor,
  getParentDashboardDataForActor,
  getParentFeesPageDataForActor,
  getParentProfilePageDataForActor,
  getProfileChangeRequestsForActor,
  getStopChangeRequestsForActor,
  getStudentLeaveRequestsForActor,
  getUnifiedParentWorkflowsForActor,
  prepareCombinedSiblingPaymentForActor,
  requestProfileChangeForActor,
  requestStopChangeForActor,
  resolveFeeQueryForActor,
  submitDocumentRequestForActor,
  verifyDocumentRequestForActor,
} from "@/lib/parent/parentService";
import {
  checkParentConsentStatusForActor,
  fetchParentStudentDocumentsForActor,
  fetchStudentCompleteDataForActor,
  generateConsentChangeOtpForActor,
  getParentStudentFeeLedgerForActor,
  getPortalAdmitCardsDataForActor,
  getPortalConsentPageDataForActor,
  getPortalFeesPageDataForActor,
  getPortalReportCardsDataForActor,
  getPortalRightsPageDataForActor,
  raiseGrievanceTicketForActor,
  raiseRightsRequestForActor,
  submitConsentChangeForActor,
  submitParentLoginConsentForActor,
  uploadParentStudentDocumentForActor,
} from "@/lib/parent/parentPortalService";

export const parentRouter = createTRPCRouter({
  getDashboardData: publicProcedure
    .input(
      z
        .object({
          studentId: z.string().optional(),
          locale: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      return await getParentDashboardDataForActor(input);
    }),

  getFeesPageData: publicProcedure
    .input(
      z
        .object({
          studentId: z.string().optional(),
          invoiceId: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      return await getParentFeesPageDataForActor(input);
    }),

  getProfilePageData: publicProcedure
    .input(z.object({ studentId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getParentProfilePageDataForActor(input);
    }),

  getUnifiedWorkflows: publicProcedure
    .input(z.object({ filterStudentId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getUnifiedParentWorkflowsForActor(input?.filterStudentId);
    }),

  // ─── Bus Stop Change ────────────────────────────────────────────────────────
  requestStopChange: publicProcedure
    .input(
      z.object({
        studentId: z.string().min(1),
        busPassId: z.string().min(1),
        requestedStopId: z.string().min(1),
        reason: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await requestStopChangeForActor(input);
    }),

  getStopChangeRequests: publicProcedure
    .input(z.object({ studentId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getStopChangeRequestsForActor(input.studentId);
    }),

  decideStopChangeRequest: publicProcedure
    .input(
      z.object({
        requestId: z.string().min(1),
        status: z.enum(["APPROVED", "REJECTED"]),
        effectiveDate: z.string().optional(),
        decisionNote: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await decideStopChangeRequestForActor(input);
    }),

  // ─── Document Requests ──────────────────────────────────────────────────────
  submitDocumentRequest: publicProcedure
    .input(
      z.object({
        requestId: z.string().min(1),
        studentId: z.string().min(1),
        fileKey: z.string(),
        filename: z.string(),
        mimeType: z.string(),
        sizeBytes: z.number(),
      }),
    )
    .mutation(async ({ input }) => {
      return await submitDocumentRequestForActor(input);
    }),

  getDocumentRequests: publicProcedure
    .input(z.object({ studentId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getDocumentRequestsForActor(input.studentId);
    }),

  verifyDocumentRequest: publicProcedure
    .input(
      z.object({
        requestId: z.string().min(1),
        status: z.enum(["VERIFIED", "REJECTED"]),
        note: z.string().optional(),
        expiresAt: z.union([z.string(), z.date()]).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await verifyDocumentRequestForActor(input);
    }),

  // ─── Fee Queries & Sibling Combined Payment ─────────────────────────────────
  createFeeQuery: publicProcedure
    .input(
      z.object({
        studentId: z.string().min(1),
        invoiceId: z.string().min(1),
        category: z.enum([
          "BREAKDOWN",
          "LATE_FEE",
          "WAIVER_REQUEST",
          "DOUBLE_PAYMENT",
          "OTHER",
        ]),
        message: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await createFeeQueryForActor(input);
    }),

  resolveFeeQuery: publicProcedure
    .input(z.object({ queryId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await resolveFeeQueryForActor(input.queryId);
    }),

  escalateFeeQuery: publicProcedure
    .input(z.object({ queryId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await escalateFeeQueryForActor(input.queryId);
    }),

  prepareCombinedSiblingPayment: publicProcedure
    .input(z.object({ invoiceIds: z.array(z.string().min(1)) }))
    .mutation(async ({ input }) => {
      return await prepareCombinedSiblingPaymentForActor(input.invoiceIds);
    }),

  // ─── Leave Requests ─────────────────────────────────────────────────────────
  applyStudentLeave: publicProcedure
    .input(
      z.object({
        studentId: z.string().min(1),
        leaveType: z.enum(["CASUAL", "SICK", "EMERGENCY", "OTHER"]),
        startDate: z.string().min(1),
        endDate: z.string().min(1),
        reason: z.string(),
        attachmentS3Key: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const { studentId, ...rest } = input;
      return await applyStudentLeaveForActor(studentId, rest);
    }),

  cancelStudentLeave: publicProcedure
    .input(z.object({ leaveRequestId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await cancelStudentLeaveForActor(input.leaveRequestId);
    }),

  getStudentLeaveRequests: publicProcedure
    .input(z.object({ studentId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getStudentLeaveRequestsForActor(input.studentId);
    }),

  // ─── Notices ────────────────────────────────────────────────────────────────
  acknowledgeNotice: publicProcedure
    .input(
      z.object({
        noticeId: z.string().min(1),
        source: z.enum(["FEED", "PORTAL"]).default("FEED"),
      }),
    )
    .mutation(async ({ input }) => {
      return await acknowledgeNoticeForActor(input.noticeId, input.source);
    }),

  getNoticeAcknowledgmentStatus: publicProcedure
    .input(z.object({ noticeId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getNoticeAcknowledgmentStatusForActor(input.noticeId);
    }),

  // ─── Profile Change ─────────────────────────────────────────────────────────
  requestProfileChange: publicProcedure
    .input(
      z.object({
        studentId: z.string().min(1),
        field: z.enum(["address", "phone", "demographics", "medical"]),
        newValue: z.union([z.record(z.unknown()), z.string()]),
        reason: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await requestProfileChangeForActor(input);
    }),

  getProfileChangeRequests: publicProcedure
    .input(z.object({ studentId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getProfileChangeRequestsForActor(input.studentId);
    }),

  decideProfileChangeRequest: publicProcedure
    .input(
      z.object({
        requestId: z.string().min(1),
        status: z.enum(["APPLIED", "REJECTED"]),
        reason: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await decideProfileChangeRequestForActor(input);
    }),

  // ─── PTM Booking ────────────────────────────────────────────────────────────
  getAvailablePTMSlots: publicProcedure
    .input(z.object({ ptmEventId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getAvailablePTMSlotsForActor(input.ptmEventId);
    }),

  bookPTMSlot: publicProcedure
    .input(
      z.object({
        ptmEventId: z.string().min(1),
        slotId: z.string().min(1),
        studentId: z.string().min(1),
        expectedVersion: z.number(),
      }),
    )
    .mutation(async ({ input }) => {
      return await bookPTMSlotForActor(
        input.ptmEventId,
        input.slotId,
        input.studentId,
        input.expectedVersion,
      );
    }),

  cancelPTMBooking: publicProcedure
    .input(z.object({ bookingId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await cancelPTMBookingForActor(input.bookingId);
    }),

  // ─── Portal Pages & DPDP Actions ────────────────────────────────────────────
  getPortalFeesPageData: publicProcedure
    .input(z.object({ studentId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getPortalFeesPageDataForActor(input?.studentId);
    }),

  getPortalAdmitCardsData: publicProcedure
    .input(z.object({ studentId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getPortalAdmitCardsDataForActor(input?.studentId);
    }),

  getPortalReportCardsData: publicProcedure
    .input(z.object({ studentId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getPortalReportCardsDataForActor(input?.studentId);
    }),

  getPortalConsentPageData: publicProcedure.query(async () => {
    return await getPortalConsentPageDataForActor();
  }),

  getPortalRightsPageData: publicProcedure.query(async () => {
    return await getPortalRightsPageDataForActor();
  }),

  generateConsentChangeOtp: publicProcedure
    .input(z.object({ studentId: z.string().min(1), purposeId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await generateConsentChangeOtpForActor(input.studentId, input.purposeId);
    }),

  submitConsentChange: publicProcedure
    .input(
      z.object({
        studentId: z.string().min(1),
        purposeId: z.string().min(1),
        granted: z.boolean(),
        otpCode: z.string(),
        withdrawalReason: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await submitConsentChangeForActor(input);
    }),

  raiseRightsRequest: publicProcedure
    .input(
      z.object({
        studentId: z.string().min(1),
        requestType: z.enum(["ACCESS", "CORRECTION", "ERASURE", "NOMINATION"]),
        description: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await raiseRightsRequestForActor(input);
    }),

  raiseGrievanceTicket: publicProcedure
    .input(z.object({ subject: z.string(), description: z.string() }))
    .mutation(async ({ input }) => {
      return await raiseGrievanceTicketForActor(input);
    }),

  fetchStudentCompleteData: publicProcedure
    .input(z.object({ studentId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await fetchStudentCompleteDataForActor(input.studentId);
    }),

  getParentStudentFeeLedger: publicProcedure
    .input(z.object({ studentId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getParentStudentFeeLedgerForActor(input.studentId);
    }),

  checkParentConsentStatus: publicProcedure.query(async () => {
    return await checkParentConsentStatusForActor();
  }),

  submitParentLoginConsent: publicProcedure
    .input(
      z.object({
        consents: z.array(
          z.object({
            studentId: z.string().min(1),
            purposeId: z.string().min(1),
            granted: z.boolean(),
          }),
        ),
      }),
    )
    .mutation(async ({ input }) => {
      return await submitParentLoginConsentForActor(input);
    }),

  uploadParentStudentDocument: publicProcedure
    .input(
      z.object({
        studentId: z.string().min(1),
        documentType: z.string().min(1),
        s3Key: z.string().min(1),
        fileName: z.string().min(1),
        mimeType: z.string().min(1),
        fileSizeBytes: z.number(),
      }),
    )
    .mutation(async ({ input }) => {
      return await uploadParentStudentDocumentForActor(input);
    }),

  fetchParentStudentDocuments: publicProcedure
    .input(z.object({ studentId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await fetchParentStudentDocumentsForActor(input?.studentId);
    }),

  // ─── Digital Annexure-1 APAAR Consent (DPDP Act 2023 · PARENT ONLY) ────────
  getWardApaarConsentStatus: protectedProcedure
    .input(z.object({ studentId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const user = ctx.session!.user!;
      if (user.role !== "PARENT" || !user.schoolId) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only linked parent accounts may access APAAR consent.",
        });
      }
      try {
        return await getWardApaarConsentStatusForParent(
          user.schoolId,
          { userId: user.id, email: user.email || "", role: user.role, name: user.name ?? null },
          input.studentId,
        );
      } catch (e: any) {
        const msg = String(e?.message || "Failed to load APAAR consent status");
        throw new TRPCError({
          code: msg.startsWith("FORBIDDEN")
            ? "FORBIDDEN"
            : msg.startsWith("NOT_FOUND")
              ? "NOT_FOUND"
              : "BAD_REQUEST",
          message: msg,
        });
      }
    }),

  requestApaarConsentOtp: protectedProcedure
    .input(parentRequestApaarOtpSchema)
    .mutation(async ({ ctx, input }) => {
      const user = ctx.session!.user!;
      if (user.role !== "PARENT" || !user.schoolId) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only linked parent accounts may request APAAR consent OTP.",
        });
      }
      try {
        return await requestApaarConsentOtpForParent(
          user.schoolId,
          { userId: user.id, email: user.email || "", role: user.role, name: user.name ?? null },
          input,
        );
      } catch (e: any) {
        const msg = String(e?.message || "Failed to send verification code");
        throw new TRPCError({
          code: msg.startsWith("FORBIDDEN")
            ? "FORBIDDEN"
            : msg.startsWith("TOO_MANY_REQUESTS")
              ? "TOO_MANY_REQUESTS"
              : msg.startsWith("NOT_FOUND")
                ? "NOT_FOUND"
                : "BAD_REQUEST",
          message: msg,
        });
      }
    }),

  submitDigitalApaarConsent: protectedProcedure
    .input(parentSubmitDigitalApaarConsentSchema)
    .mutation(async ({ ctx, input }) => {
      const user = ctx.session!.user!;
      if (user.role !== "PARENT" || !user.schoolId) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only linked parent accounts may submit APAAR consent.",
        });
      }
      try {
        return await submitDigitalApaarConsentForParent(
          user.schoolId,
          { userId: user.id, email: user.email || "", role: user.role, name: user.name ?? null },
          input,
          { ipAddress: ctx.ip, userAgent: ctx.userAgent },
        );
      } catch (e: any) {
        const msg = String(e?.message || "Failed to record APAAR consent");
        throw new TRPCError({
          code: msg.startsWith("FORBIDDEN")
            ? "FORBIDDEN"
            : msg.startsWith("NOT_FOUND")
              ? "NOT_FOUND"
              : "BAD_REQUEST",
          message: msg,
        });
      }
    }),
});
