import { createTRPCRouter, protectedProcedure } from "../trpc";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { db } from "@schoolmitra/database";
import { schools } from "@schoolmitra/database/schema";
import { eq } from "drizzle-orm";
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
      }),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = await resolveSchoolIdForAttendance(ctx);
      return await getSectionStudentsForActor(
        getActor(ctx, schoolId),
        input.sectionId,
        input.date,
      );
    }),

  markSectionAttendance: protectedProcedure
    .input(
      z
        .object({
          sectionId: z.string().uuid(),
          date: z.string(),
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
});
