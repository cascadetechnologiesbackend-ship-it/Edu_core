import { z } from "zod";
import { createTRPCRouter, protectedProcedure } from "../trpc";
import {
  bulkRemindUnacknowledgedParentsForActor,
  createOrUpdateNoticeForActor,
  createVendorForActor,
  getDashboardNorthStarForActor,
  getDashboardOperationalPulseForActor,
  getDashboardPageDataForActor,
  getDayOnePageDataForActor,
  getDpdpDashboardDataForActor,
  getNoticeAcknowledgmentReportForActor,
  getNotificationDeliveryHealthForActor,
  markBreachBoardNotifiedForActor,
  markBreachParentsNotifiedForActor,
  publishPrivacyNoticeForActor,
  reportDataBreachForActor,
  resolveGrievanceForActor,
  resolveRightsRequestForActor,
  searchEverythingForActor,
  toggleLegalHoldForActor,
  triggerManualRetentionRunForActor,
  updateVendorDpaStatusForActor,
} from "@/lib/admin/adminOpsService";
import { getEssentialSetupReadinessForActor } from "@/lib/settings/setupReadinessService";
import {
  commitStaffImportForActor,
  commitStudentImportForActor,
  getImportCenterPageDataForActor,
  importHistoricalFeeBalancesForActor,
  validateHistoricalFeeBalancesForActor,
  validateStaffImportForActor,
  validateStudentImportForActor,
} from "@/lib/admin/importCenterService";

export const adminOpsRouter = createTRPCRouter({
  searchEverything: protectedProcedure
    .input(z.object({ query: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await searchEverythingForActor(input?.query ?? "");
    }),

  getDayOnePageData: protectedProcedure
    .input(z.object({ schoolId: z.string().optional() }).optional())
    .query(async ({ input }) => {
      return await getDayOnePageDataForActor(input?.schoolId);
    }),

  getEssentialSetupReadiness: protectedProcedure.query(async () => {
    return await getEssentialSetupReadinessForActor();
  }),

  getNotificationDeliveryHealth: protectedProcedure.query(async () => {
    return await getNotificationDeliveryHealthForActor();
  }),

  getDashboardPageData: protectedProcedure.query(async () => {
    return await getDashboardPageDataForActor();
  }),

  getDashboardNorthStar: protectedProcedure.query(async () => {
    return await getDashboardNorthStarForActor();
  }),

  getDashboardOperationalPulse: protectedProcedure.query(async () => {
    return await getDashboardOperationalPulseForActor();
  }),

  getNoticeAcknowledgmentReport: protectedProcedure
    .input(z.object({ noticeId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getNoticeAcknowledgmentReportForActor(input.noticeId);
    }),

  bulkRemindUnacknowledgedParents: protectedProcedure
    .input(z.object({ noticeId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await bulkRemindUnacknowledgedParentsForActor(input.noticeId);
    }),

  createOrUpdateNotice: protectedProcedure
    .input(
      z.object({
        id: z.string().optional(),
        title: z.string(),
        content: z.string(),
        audienceType: z.enum(["ALL", "PARENTS", "TEACHERS", "STUDENTS", "STAFF", "CLASS", "SECTION"]),
        audienceFilter: z.unknown().optional(),
        decisionOverride: z.enum(["CONFIRMED_SEND", "MASKED"]).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await createOrUpdateNoticeForActor(input);
    }),

  getDpdpDashboardData: protectedProcedure.query(async () => {
    return await getDpdpDashboardDataForActor();
  }),

  toggleLegalHold: protectedProcedure
    .input(
      z.object({
        recordId: z.string().min(1),
        targetTable: z.enum(["students", "staff"]),
        hold: z.boolean(),
      }),
    )
    .mutation(async ({ input }) => {
      return await toggleLegalHoldForActor(input.recordId, input.targetTable, input.hold);
    }),

  createVendor: protectedProcedure
    .input(
      z.object({
        vendorName: z.string().min(1),
        vendorType: z.string().min(1),
        dataShared: z.array(z.string()),
        purposeOfSharing: z.string().min(1),
        dpaStatus: z.enum(["SIGNED", "PENDING", "EXPIRED"]),
        dpaExpiresAt: z.string().optional(),
        contactEmail: z.string().optional(),
        privacyPolicyUrl: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await createVendorForActor(input);
    }),

  updateVendorDpaStatus: protectedProcedure
    .input(
      z.object({
        vendorId: z.string().min(1),
        status: z.string().min(1),
        expiry: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await updateVendorDpaStatusForActor(input.vendorId, input.status, input.expiry);
    }),

  publishPrivacyNotice: protectedProcedure
    .input(
      z.object({
        version: z.string().min(1),
        titleEn: z.string().min(1),
        titleHi: z.string().min(1),
        contentEn: z.string().min(1),
        contentHi: z.string().min(1),
        changedPurposeIds: z.array(z.string()),
      }),
    )
    .mutation(async ({ input }) => {
      return await publishPrivacyNoticeForActor(input);
    }),

  reportDataBreach: protectedProcedure
    .input(
      z.object({
        description: z.string().min(1),
        affectedRecordsCount: z.number(),
        affectedDataCategories: z.array(z.string()),
        containmentActions: z.string(),
        severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
      }),
    )
    .mutation(async ({ input }) => {
      return await reportDataBreachForActor(input);
    }),

  markBreachBoardNotified: protectedProcedure
    .input(z.object({ breachId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await markBreachBoardNotifiedForActor(input.breachId);
    }),

  markBreachParentsNotified: protectedProcedure
    .input(z.object({ breachId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await markBreachParentsNotifiedForActor(input.breachId);
    }),

  resolveRightsRequest: protectedProcedure
    .input(
      z.object({
        id: z.string().min(1),
        approve: z.boolean(),
        responseDetails: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await resolveRightsRequestForActor(input.id, input.approve, input.responseDetails);
    }),

  resolveGrievance: protectedProcedure
    .input(
      z.object({
        id: z.string().min(1),
        responseDetails: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await resolveGrievanceForActor(input.id, input.responseDetails);
    }),

  triggerManualRetentionRun: protectedProcedure.mutation(async () => {
    return await triggerManualRetentionRunForActor();
  }),

  getImportCenterPageData: protectedProcedure.query(async () => {
    return await getImportCenterPageDataForActor();
  }),

  validateHistoricalFeeBalances: protectedProcedure
    .input(
      z.object({
        academicYearId: z.string().min(1),
        rows: z.array(
          z.object({
            admissionNumber: z.string(),
            grossAmount: z.number(),
            dueDate: z.string().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ input }) => {
      return await validateHistoricalFeeBalancesForActor(input.academicYearId, input.rows);
    }),

  importHistoricalFeeBalances: protectedProcedure
    .input(
      z.object({
        academicYearId: z.string().min(1),
        rows: z.array(
          z.object({
            admissionNumber: z.string(),
            grossAmount: z.number(),
            dueDate: z.string().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ input }) => {
      return await importHistoricalFeeBalancesForActor(input.academicYearId, input.rows);
    }),

  validateStudentImport: protectedProcedure
    .input(z.object({ rows: z.array(z.record(z.string())) }))
    .mutation(async ({ input }) => {
      return await validateStudentImportForActor(input.rows);
    }),

  commitStudentImport: protectedProcedure
    .input(
      z.object({
        rows: z.array(z.record(z.string())),
        options: z
          .object({
            allOrNothing: z.boolean().optional(),
            resilient: z.boolean().optional(),
          })
          .optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await commitStudentImportForActor(input.rows, input.options);
    }),

  validateStaffImport: protectedProcedure
    .input(z.object({ rows: z.array(z.record(z.string())) }))
    .mutation(async ({ input }) => {
      return await validateStaffImportForActor(input.rows);
    }),

  commitStaffImport: protectedProcedure
    .input(
      z.object({
        rows: z.array(z.record(z.string())),
        options: z
          .object({
            allOrNothing: z.boolean().optional(),
            resilient: z.boolean().optional(),
          })
          .optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await commitStaffImportForActor(input.rows, input.options);
    }),
});
