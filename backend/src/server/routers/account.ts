import { z } from "zod";
import { selfProfileUpdateSchema } from "@schoolmitra/validators";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";
import {
  claimParentAccountPublic,
  claimStudentAccountPublic,
  confirmMyTotpForActor,
  deleteMyStaffDocumentForActor,
  forceChangePasswordForActor,
  getMyOnboardingDocumentsStatusForActor,
  getMyStaffDocumentPreviewUrlForActor,
  getPublicResultsPageDataPublic,
  getPublicSchoolMetaPublic,
  getSelfProfileForActor,
  initiateMyTotpForActor,
  registerSchoolTenantPublic,
  saveMyStaffDocumentForActor,
  updateSelfProfileForActor,
} from "@/lib/account/accountService";

export const accountRouter = createTRPCRouter({
  forceChangePassword: protectedProcedure
    .input(
      z.object({
        newPassword: z.string(),
        confirmPassword: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await forceChangePasswordForActor(input.newPassword, input.confirmPassword);
    }),

  initiateMyTotp: protectedProcedure.mutation(async () => {
    return await initiateMyTotpForActor();
  }),

  confirmMyTotp: protectedProcedure
    .input(z.object({ code: z.string() }))
    .mutation(async ({ input }) => {
      return await confirmMyTotpForActor(input.code);
    }),

  claimParentAccount: publicProcedure
    .input(
      z.object({
        token: z.string(),
        newPassword: z.string(),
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
        newPassword: z.string(),
        confirmPassword: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return await claimStudentAccountPublic(input);
    }),

  registerSchoolTenant: publicProcedure
    .input(
      z.object({
        academicYearLabel: z.string(),
        startDate: z.string(),
        endDate: z.string(),
        schoolName: z.string(),
        board: z.enum(["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"]),
        udiseCode: z.string(),
        address: z.string(),
        city: z.string(),
        state: z.string(),
        pincode: z.string(),
        phone: z.string(),
        email: z.string(),
        principalName: z.string().optional(),
        currencySymbol: z.string().optional(),
        classesSetup: z.array(
          z.object({
            gradeLevel: z.string(),
            displayName: z.string(),
            sections: z.array(z.string()),
            subjectCodes: z.array(z.string()).optional(),
          }),
        ),
        subjectsSetup: z.array(
          z.object({
            name: z.string(),
            code: z.string(),
            subjectType: z.enum(["THEORY", "PRACTICAL", "CO_SCHOLASTIC", "LANGUAGE", "ACTIVITY"]),
            applicableClassGroups: z.array(z.string()).optional(),
          }),
        ),
        feeHeadsSetup: z.array(
          z.object({
            name: z.string(),
            code: z.string(),
            category: z.enum(["RECURRING", "ONE_TIME", "OPTIONAL"]),
            headType: z.enum([
              "TUITION",
              "ADMISSION",
              "TRANSPORT",
              "HOSTEL",
              "LAB",
              "LIBRARY",
              "EXAM",
              "EXAMINATION",
              "MISCELLANEOUS",
            ]),
            isRefundable: z.boolean().optional(),
          }),
        ),
        gradingScale: z.enum(["CBSE_9_POINT", "PERCENTAGE", "GPA"]).optional(),
        loadExamDefaults: z.boolean().optional(),
        adminName: z.string(),
        adminEmail: z.string(),
        adminPassword: z.string(),
      }),
    )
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
