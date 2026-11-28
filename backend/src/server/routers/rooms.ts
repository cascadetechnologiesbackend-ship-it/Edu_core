import { createTRPCRouter, principalProcedure, withRole, protectedProcedure } from "../trpc";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { RoomsService, ROOM_TYPES, LAB_CATEGORIES } from "@/lib/roomsService";
import type { Role } from "@schoolmitra/validators";

const ALL_STAFF_ROLES: readonly Role[] = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
  "TEACHER",
  "ACCOUNTANT",
  "HR_MANAGER",
  "LIBRARIAN",
  "TRANSPORT_MANAGER",
];

const roomTypeSchema = z.enum(ROOM_TYPES as [
  "CLASSROOM",
  "LAB",
  "HALL",
  "LIBRARY",
  "OTHER",
]);

const labCategorySchema = z.enum(LAB_CATEGORIES as [
  "NONE",
  "PHYSICS",
  "CHEMISTRY",
  "BIOLOGY",
  "COMPUTER",
  "COMPOSITE",
  "VOCATIONAL",
  "LANGUAGE",
]);

function resolveTenantSchoolId(ctx: { session: any }): string {
  const schoolId = ctx.session?.user?.schoolId;
  if (!schoolId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "School context could not be derived from authenticated session.",
    });
  }
  return schoolId;
}

export const roomsRouter = createTRPCRouter({
  list: protectedProcedure
    .use(withRole(ALL_STAFF_ROLES))
    .input(
      z
        .object({
          includeInactive: z.boolean().optional(),
          examUsableOnly: z.boolean().optional(),
          cwsnAccessibleOnly: z.boolean().optional(),
          roomType: roomTypeSchema.optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await RoomsService.listRooms(schoolId, input);
    }),

  listAccessibleExamRooms: protectedProcedure
    .use(withRole(ALL_STAFF_ROLES))
    .query(async ({ ctx }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await RoomsService.listAccessibleExamRooms(schoolId);
    }),

  upsert: principalProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        code: z.string().min(1).max(60),
        name: z.string().min(1).max(120),
        building: z.string().max(100).nullable().optional(),
        floor: z.number().int().min(-5).max(50).nullable().optional(),
        capacity: z.number().int().min(1).max(999),
        roomType: roomTypeSchema.optional(),
        labCategory: labCategorySchema.optional(),
        isWheelchairAccessible: z.boolean().optional(),
        isExamUsable: z.boolean().optional(),
        isActive: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      const result = await RoomsService.upsertRoom(
        schoolId,
        input,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );

      if (!result.success) {
        throw new TRPCError({
          code: result.errorCode === "NOT_FOUND" ? "NOT_FOUND" : "BAD_REQUEST",
          message: result.error || "Failed to save room.",
        });
      }

      return result;
    }),

  delete: principalProcedure
    .input(z.object({ roomId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await RoomsService.softDeleteRoom(
        schoolId,
        input.roomId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
    }),

  backfill: principalProcedure.mutation(async ({ ctx }) => {
    const schoolId = resolveTenantSchoolId(ctx);
    const user = ctx.session!.user!;
    return await RoomsService.backfillRoomsFromSections(
      schoolId,
      {
        userId: user.id,
        email: user.email || "admin@schoolmitra.internal",
        role: user.role,
      },
      { ipAddress: ctx.ip, userAgent: ctx.userAgent },
    );
  }),
});
