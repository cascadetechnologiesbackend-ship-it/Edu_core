import { z } from "zod";
import { strongPasswordSchema } from "@schoolmitra/validators";
import { createTRPCRouter, superAdminProcedure } from "../trpc";
import {
  broadcastAnnouncementForPlatform,
  createSchoolForPlatform,
  deleteSchoolForPlatform,
  dryRunProvisionSchoolForPlatform,
  getAnnouncementsDataForPlatform,
  getAuditLogPageDataForPlatform,
  getDpdpVaultPageDataForPlatform,
  getInfrastructureTelemetryForPlatform,
  getSchoolProvisionStatusForPlatform,
  getSchoolsDirectoryForPlatform,
  getSuperAdminDashboardDataForPlatform,
  provisionNewSchoolFromPlatformForActor,
  provisionSchoolForPlatform,
  startImpersonationForPlatform,
  toggleSchoolStatusForPlatform,
  topUpSchoolProvisionForPlatform,
  updateSchoolForPlatform,
} from "@/lib/platform/platformService";

const schoolFormSchema = z.object({
  name: z.string().min(1),
  board: z.enum(["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"]),
  udiseCode: z.string().nullable().optional(),
  address: z.string(),
  city: z.string(),
  state: z.string(),
  pincode: z.string(),
  phone: z.string(),
  email: z.string(),
  principalName: z.string(),
  establishedYear: z.number(),
  schoolType: z.enum(["PRIMARY", "SECONDARY", "SENIOR_SECONDARY", "INTEGRATED"]).optional(),
  website: z.string().optional(),
  slug: z.string().optional(),
  academicYearLabel: z.string().optional(),
});

export const platformRouter = createTRPCRouter({
  getDashboardData: superAdminProcedure.query(async () => {
    return await getSuperAdminDashboardDataForPlatform();
  }),

  getInfrastructureTelemetry: superAdminProcedure.query(async () => {
    return await getInfrastructureTelemetryForPlatform();
  }),

  getSchoolsDirectory: superAdminProcedure.query(async () => {
    return await getSchoolsDirectoryForPlatform();
  }),

  getAnnouncementsData: superAdminProcedure.query(async () => {
    return await getAnnouncementsDataForPlatform();
  }),

  broadcastAnnouncement: superAdminProcedure
    .input(
      z.object({
        title: z.string().min(1),
        body: z.string().min(1),
        targetType: z.enum(["ALL", "SPECIFIC"]),
        targetSchoolId: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await broadcastAnnouncementForPlatform(input);
    }),

  getAuditLogs: superAdminProcedure.query(async () => {
    return await getAuditLogPageDataForPlatform();
  }),

  getDpdpVaultData: superAdminProcedure.query(async () => {
    return await getDpdpVaultPageDataForPlatform();
  }),

  startImpersonation: superAdminProcedure
    .input(z.object({ schoolId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await startImpersonationForPlatform(input.schoolId);
    }),

  toggleSchoolStatus: superAdminProcedure
    .input(z.object({ schoolId: z.string().min(1), currentStatus: z.string() }))
    .mutation(async ({ input }) => {
      return await toggleSchoolStatusForPlatform(input);
    }),

  createSchool: superAdminProcedure
    .input(schoolFormSchema)
    .mutation(async ({ input }) => {
      return await createSchoolForPlatform(input);
    }),

  updateSchool: superAdminProcedure
    .input(
      z.object({
        schoolId: z.string().min(1),
        data: schoolFormSchema.partial(),
      }),
    )
    .mutation(async ({ input }) => {
      return await updateSchoolForPlatform(input.schoolId, input.data);
    }),

  deleteSchool: superAdminProcedure
    .input(z.object({ schoolId: z.string().min(1), confirmSchoolName: z.string() }))
    .mutation(async ({ input }) => {
      return await deleteSchoolForPlatform(input.schoolId, input.confirmSchoolName);
    }),

  dryRunProvisionSchool: superAdminProcedure
    .input(z.object({ schoolId: z.string(), blueprintId: z.string() }))
    .mutation(async ({ input }) => {
      return await dryRunProvisionSchoolForPlatform(input.schoolId, input.blueprintId);
    }),

  provisionSchool: superAdminProcedure
    .input(
      z.object({
        schoolId: z.string(),
        blueprintId: z.string(),
        notes: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await provisionSchoolForPlatform(input.schoolId, input.blueprintId, input.notes);
    }),

  getSchoolProvisionStatus: superAdminProcedure
    .input(z.object({ schoolId: z.string().min(1) }))
    .query(async ({ input }) => {
      return await getSchoolProvisionStatusForPlatform(input.schoolId);
    }),

  topUpSchoolProvision: superAdminProcedure
    .input(z.object({ schoolId: z.string(), blueprintId: z.string().optional() }))
    .mutation(async ({ input }) => {
      return await topUpSchoolProvisionForPlatform(input.schoolId, input.blueprintId);
    }),

  provisionNewSchoolOnboard: superAdminProcedure
    .input(
      z.object({
        name: z.string().min(1),
        udiseCode: z.string().min(1),
        adminEmail: z.string().email(),
        adminPassword: strongPasswordSchema,
        adminFirstName: z.string().optional(),
        adminLastName: z.string().optional(),
        adminPhone: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await provisionNewSchoolFromPlatformForActor(input);
    }),
});
