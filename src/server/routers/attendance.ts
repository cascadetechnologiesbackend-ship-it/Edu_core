import { createTRPCRouter, protectedProcedure } from "../trpc";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { db } from "@schoolmitra/database";
import { schools } from "@schoolmitra/database/schema";
import { eq } from "drizzle-orm";
import {
  attendancePolicySchema,
  reviewPunchOverrideSchema,
  staffGeofenceConfigSchema,
  staffGeoPunchSchema,
} from "@schoolmitra/validators";
import {
  getGeofenceConfigForSchool,
  getMyPunchStatus,
  getPendingPunchOverridesForSchool,
  reviewOutsidePunchOverride,
  submitStaffGeoPunch,
  updateGeofenceConfigForSchool,
} from "@/lib/attendance/staffGeofenceService";
import { withTenant } from "@schoolmitra/database";
import {
  getAssignedSectionsForActor,
  getSectionStudentsForActor,
  markSectionAttendanceForActor,
  getAttendanceMonitorPageData,
  markStaffAttendanceForActor,
} from "@/lib/attendance/attendanceService";

async function resolveSchoolIdForAttendance(ctx: any): Promise<string> {
  const schoolId = ctx.session?.user?.schoolId;
  if (schoolId) return schoolId;
  if (ctx.session?.user?.role === "SUPER_ADMIN") {
    const activeSchool = await db.query.schools.findFirst({
      where: eq(schools.isActive, true),
      columns: { id: true },
    });
    if (activeSchool?.id) return activeSchool.id;
  }
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: "No active school context found in session.",
  });
}

function getActor(ctx: any, schoolId: string) {
  return {
    schoolId,
    userId: ctx.session.user.id as string,
    role: ctx.session.user.role as string,
    email: (ctx.session.user.email as string) || "staff@schoolmitra.internal",
  };
}

export const attendanceRouter = createTRPCRouter({
  getAssignedSections: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolIdForAttendance(ctx);
    return await getAssignedSectionsForActor(getActor(ctx, schoolId));
  }),

  getSectionStudents: protectedProcedure
    .input(
      z.object({
        sectionId: z.string().uuid(),
        date: z.string(),
        periodId: z.string().uuid().nullable().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolIdForAttendance(ctx);
      return await getSectionStudentsForActor(
        getActor(ctx, schoolId),
        input.sectionId,
        input.date,
        input.periodId ?? null,
      );
    }),

  markSectionAttendance: protectedProcedure
    .input(
      z
        .object({
          sectionId: z.string().uuid(),
          date: z.string(),
          periodId: z.string().uuid().nullable().optional(),
          records: z.array(
            z.object({
              studentId: z.string().uuid(),
              status: z.enum([
                "PRESENT",
                "ABSENT",
                "LATE",
                "HALF_DAY",
                "LEAVE",
                "HOLIDAY",
              ]),
              remarks: z.string().optional(),
            }),
          ),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolIdForAttendance(ctx);
      return await markSectionAttendanceForActor(
        getActor(ctx, schoolId),
        input,
        ctx,
      );
    }),

  getMonitorPageData: protectedProcedure
    .input(
      z
        .object({
          tab: z.string().optional(),
          dateStr: z.string(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolIdForAttendance(ctx);
      const now = new Date();
      const todayStr =
        input?.dateStr ||
        `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
          now.getDate(),
        ).padStart(2, "0")}`;
      return await getAttendanceMonitorPageData(getActor(ctx, schoolId), {
        tab: input?.tab,
        dateStr: todayStr,
      });
    }),

  markStaffAttendance: protectedProcedure
    .input(
      z.object({
        dateStr: z.string(),
        records: z.array(
          z.object({
            staffId: z.string().uuid(),
            status: z.enum(["PRESENT", "ABSENT", "HALF_DAY", "ON_LEAVE"]),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolIdForAttendance(ctx);
      return await markStaffAttendanceForActor(
        getActor(ctx, schoolId),
        input,
        ctx,
      );
    }),

  getPolicy: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolIdForAttendance(ctx);
    return await withTenant(schoolId, async (tx) => {
      const school = await tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
        columns: { featureFlags: true },
      });
      const flags = (school?.featureFlags as Record<string, any>) || {};
      const parsed = attendancePolicySchema.safeParse(flags.attendancePolicy ?? { byWing: {} });
      return parsed.success
        ? parsed.data
        : {
            byWing: {
              NURSERY_UKG: "ONCE_DAILY" as const,
              CLASS_1_5: "ONCE_DAILY" as const,
              CLASS_6_8: "ONCE_DAILY" as const,
              CLASS_9_10: "EVERY_PERIOD" as const,
              CLASS_11_12: "EVERY_PERIOD" as const,
            },
          };
    });
  }),

  updatePolicy: protectedProcedure
    .input(attendancePolicySchema)
    .mutation(async ({ ctx, input }) => {
      const role = ctx.session!.user!.role;
      if (!["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(role)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only Admin or Principal may update attendance policy.",
        });
      }
      const schoolId = await resolveSchoolIdForAttendance(ctx);
      return await withTenant(schoolId, async (tx) => {
        const school = await tx.query.schools.findFirst({
          where: eq(schools.id, schoolId),
          columns: { featureFlags: true },
        });
        const nextFlags = {
          ...((school?.featureFlags as Record<string, any>) || {}),
          attendancePolicy: input,
        };
        await tx
          .update(schools)
          .set({ featureFlags: nextFlags, updatedAt: new Date() })
          .where(eq(schools.id, schoolId));
        return input;
      });
    }),

  getGeofenceConfig: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolIdForAttendance(ctx);
    return await getGeofenceConfigForSchool(schoolId);
  }),

  updateGeofenceConfig: protectedProcedure
    .input(staffGeofenceConfigSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolIdForAttendance(ctx);
      const user = ctx.session!.user!;
      return await updateGeofenceConfigForSchool(
        schoolId,
        { userId: user.id, email: user.email || "", role: user.role },
        input,
      );
    }),

  getMyPunchStatus: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolIdForAttendance(ctx);
    const user = ctx.session!.user!;
    return await getMyPunchStatus(schoolId, { userId: user.id, role: user.role });
  }),

  submitStaffGeoPunch: protectedProcedure
    .input(staffGeoPunchSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolIdForAttendance(ctx);
      const user = ctx.session!.user!;
      try {
        return await submitStaffGeoPunch(
          schoolId,
          { userId: user.id, email: user.email || "", role: user.role },
          input,
          { ipAddress: ctx.ip || "0.0.0.0", userAgent: ctx.userAgent || "StaffPunchPWA" },
        );
      } catch (e: any) {
        const msg = String(e?.message || "Failed to record punch.");
        throw new TRPCError({
          code: msg.startsWith("CONFLICT")
            ? "CONFLICT"
            : msg.startsWith("FORBIDDEN")
              ? "FORBIDDEN"
              : msg.startsWith("NOT_FOUND")
                ? "NOT_FOUND"
                : "BAD_REQUEST",
          message: msg,
        });
      }
    }),

  reviewPunchOverride: protectedProcedure
    .input(reviewPunchOverrideSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolIdForAttendance(ctx);
      const user = ctx.session!.user!;
      return await reviewOutsidePunchOverride(
        schoolId,
        { userId: user.id, email: user.email || "", role: user.role },
        input,
      );
    }),

  getPendingPunchOverrides: protectedProcedure.query(async ({ ctx }) => {
    const schoolId = await resolveSchoolIdForAttendance(ctx);
    const user = ctx.session!.user!;
    return await getPendingPunchOverridesForSchool(schoolId, { role: user.role });
  }),
});
