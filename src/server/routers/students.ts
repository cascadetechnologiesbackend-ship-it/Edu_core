import {
  adminProcedure,
  createTRPCRouter,
  principalProcedure,
  protectedProcedure,
  withRole,
} from "../trpc";
import { z } from "zod";
import {
  aadhaarParitySyncSchema,
  updateStudentProfileSchema,
} from "@schoolmitra/validators";
import { syncStudentToAadhaarParity } from "@/lib/students/complianceSyncService";
import { students, studentFamilyMembers } from "@schoolmitra/database/schema";
import { getSignedDownloadUrl } from "@/lib/s3";
import { eq, and } from "drizzle-orm";
import { decryptData } from "@/lib/encryption";
import { logAuditEvent } from "@/lib/auditLogger";
import { assertConsent } from "../middleware/consent";
import { TRPCError } from "@trpc/server";
import { withTenant } from "@/lib/tenant";
import {
  deleteStudentCompletelyService,
  exportStudentsService,
  generateInvoicesForStudentService,
  getStudent360PageData,
  getStudentClassHistoryData,
  getStudentFeeLedgerData,
  getStudentsDirectoryData,
  inviteAndLinkParentService,
  promoteStudentService,
  rejectStudentDocumentService,
  searchStudentsService,
  updateStudentPhotoService,
  updateStudentProfileService,
  verifyStudentDocumentService,
} from "@/lib/students/studentsService";
import {
  findParentCandidates,
  getUnlinkedStudents,
  linkStudentToParentUser,
  resendParentClaim,
} from "@/lib/parentLinkage";
import {
  getClaimTrackingQueue,
  getClassClaimSheetData,
  queueSmsRemindersForPendingClaims,
} from "@/lib/claimDistribution";
import {
  disableStudentAccess,
  enableStudentAccess,
  getStudentAccessQueue,
  resendStudentClaim,
} from "@/lib/studentAccess";

const directoryAccessProcedure = protectedProcedure.use(
  withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"]),
);

const student360AccessProcedure = protectedProcedure.use(
  withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER", "ACCOUNTANT"]),
);

const studentFeeWriteProcedure = protectedProcedure.use(
  withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"]),
);

function resolveTenantSchoolId(ctx: {
  session?: { user?: { schoolId?: string | null; role: string } } | null;
}): string {
  const schoolId = ctx.session?.user?.schoolId;
  if (!schoolId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "School context could not be derived from authenticated session.",
    });
  }
  return schoolId;
}

export const studentsRouter = createTRPCRouter({
  getDirectoryData: directoryAccessProcedure.query(async ({ ctx }) => {
    const schoolId = resolveTenantSchoolId(ctx);
    const user = ctx.session!.user!;
    return await getStudentsDirectoryData(schoolId, {
      userId: user.id,
      email: user.email || "admin@schoolmitra.internal",
      role: user.role,
    });
  }),

  search: directoryAccessProcedure
    .input(
      z
        .object({
          search: z.string().optional(),
          classId: z.string().optional(),
          status: z.string().optional(),
          cursor: z.string().optional(),
          limit: z.number().int().positive().max(50).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await searchStudentsService(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input ?? {},
      );
    }),

  exportRows: directoryAccessProcedure
    .input(
      z
        .object({
          search: z.string().optional(),
          academicYearId: z.string().optional(),
          classId: z.string().optional(),
          sectionId: z.string().optional(),
          status: z.string().optional(),
          gender: z.string().optional(),
          category: z.string().optional(),
          dateFrom: z.string().optional(),
          dateTo: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await exportStudentsService(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input ?? {},
      );
    }),

  deleteCompletely: adminProcedure
    .input(z.object({ studentId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await deleteStudentCompletelyService(schoolId, input.studentId);
    }),

  get360: student360AccessProcedure
    .input(z.object({ studentId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await getStudent360PageData(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input.studentId,
      );
    }),

  verifyDocument: principalProcedure
    .input(z.object({ documentId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await verifyStudentDocumentService(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input.documentId,
      );
    }),

  rejectDocument: principalProcedure
    .input(
      z.object({
        documentId: z.string().uuid(),
        rejectionReason: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await rejectStudentDocumentService(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input.documentId,
        input.rejectionReason,
      );
    }),

  updatePhoto: adminProcedure
    .input(
      z.object({
        studentId: z.string().uuid(),
        photoS3Key: z.string().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await updateStudentPhotoService(
        schoolId,
        input.studentId,
        input.photoS3Key,
      );
    }),

  updateProfile: principalProcedure
    .input(updateStudentProfileSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await updateStudentProfileService(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input,
      );
    }),

  classHistory: createTRPCRouter({
    get: principalProcedure
      .input(z.object({ studentId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const res = await getStudentClassHistoryData(schoolId, input.studentId);
        if (!res) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Student not found.",
          });
        }
        return res;
      }),

    promote: principalProcedure
      .input(
        z.object({
          studentId: z.string().uuid(),
          academicYearId: z.string().uuid(),
          classId: z.string().uuid(),
          sectionId: z.string().uuid(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const user = ctx.session!.user!;
        return await promoteStudentService(
          schoolId,
          {
            userId: user.id,
            email: user.email || "admin@schoolmitra.internal",
            role: user.role,
          },
          input,
        );
      }),
  }),

  fees: createTRPCRouter({
    getLedger: student360AccessProcedure
      .input(z.object({ studentId: z.string().min(1) }))
      .query(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const res = await getStudentFeeLedgerData(schoolId, input.studentId);
        if (!res) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Student not found.",
          });
        }
        return res;
      }),

    generateInvoices: studentFeeWriteProcedure
      .input(z.object({ studentId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        return await generateInvoicesForStudentService(schoolId, input.studentId);
      }),
  }),

  linkage: createTRPCRouter({
    getUnlinked: principalProcedure.query(async ({ ctx }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const unlinked = await getUnlinkedStudents(schoolId);
      return { success: true as const, students: unlinked };
    }),

    findParentCandidates: principalProcedure
      .input(z.object({ studentId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const candidates = await findParentCandidates(schoolId, input.studentId);
        return { success: true as const, candidates };
      }),

    linkParent: principalProcedure
      .input(
        z.object({
          studentId: z.string().uuid(),
          parentUserId: z.string().uuid(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const user = ctx.session!.user!;
        await linkStudentToParentUser({
          schoolId,
          studentId: input.studentId,
          parentUserId: input.parentUserId,
          performedByUserId: user.id,
          clientIp: ctx.ip || "0.0.0.0",
        });
        return { success: true as const };
      }),

    inviteAndLink: principalProcedure
      .input(z.object({ studentId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const user = ctx.session!.user!;
        return await inviteAndLinkParentService(
          schoolId,
          {
            userId: user.id,
            email: user.email || "admin@schoolmitra.internal",
            role: user.role,
          },
          input.studentId,
        );
      }),

    getClaimTrackingQueue: principalProcedure
      .input(
        z
          .object({
            classId: z.string().optional(),
            status: z
              .enum(["CLAIMED", "ISSUED", "EXPIRED", "UNPROVISIONED", "ALL"])
              .optional(),
            search: z.string().optional(),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const data = await getClaimTrackingQueue(schoolId, {
          ...(input?.classId ? { classId: input.classId } : {}),
          ...(input?.status ? { status: input.status } : {}),
          ...(input?.search ? { search: input.search } : {}),
        });
        return { success: true as const, data };
      }),

    resendParentClaim: principalProcedure
      .input(z.object({ studentId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const user = ctx.session!.user!;
        return await resendParentClaim({
          schoolId,
          studentId: input.studentId,
          performedByUserId: user.id,
          ipAddress: ctx.ip,
          userAgent: ctx.userAgent,
        });
      }),

    queueSmsClaimReminders: principalProcedure
      .input(z.object({ classId: z.string().optional() }).optional())
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const user = ctx.session!.user!;
        return await queueSmsRemindersForPendingClaims({
          schoolId,
          performedByUserId: user.id,
          ...(input?.classId ? { classId: input.classId } : {}),
          ipAddress: ctx.ip,
          userAgent: ctx.userAgent,
        });
      }),

    getClassClaimSheet: principalProcedure
      .input(z.object({ classId: z.string().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const rows = await getClassClaimSheetData(schoolId, input?.classId);
        return { success: true as const, rows };
      }),
  }),

  access: createTRPCRouter({
    getQueue: principalProcedure
      .input(
        z
          .object({
            search: z.string().optional(),
            status: z
              .enum(["UNPROVISIONED", "ACTIVE", "DISABLED", "ALL"])
              .optional(),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const items = await getStudentAccessQueue(schoolId, {
          ...(input?.search ? { search: input.search } : {}),
          ...(input?.status ? { status: input.status } : {}),
        });
        return { success: true as const, items };
      }),

    enable: principalProcedure
      .input(z.object({ studentId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        return await enableStudentAccess(
          schoolId,
          input.studentId,
          ctx.session!.user!.id,
        );
      }),

    disable: principalProcedure
      .input(z.object({ studentId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        return await disableStudentAccess(
          schoolId,
          input.studentId,
          ctx.session!.user!.id,
        );
      }),

    resendClaim: principalProcedure
      .input(z.object({ studentId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        return await resendStudentClaim(
          schoolId,
          input.studentId,
          ctx.session!.user!.id,
        );
      }),
  }),

  syncAadhaarParity: principalProcedure
    .input(aadhaarParitySyncSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await syncStudentToAadhaarParity(schoolId, input, {
        id: ctx.session!.user!.id,
        email: ctx.session!.user!.email || "system@schoolmitra.internal",
        role: ctx.session!.user!.role,
      });
    }),

  getStudentProfile: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const userRole = ctx.session.user.role;
      const userSchoolId = (ctx.session.user as any).schoolId;
      const userId = ctx.session.user.id;

      const student = userSchoolId
        ? await withTenant(userSchoolId, (tx) =>
            tx.query.students.findFirst({
              where: eq(students.id, input.id),
            }),
          )
        : await ctx.db.query.students.findFirst({
            where: eq(students.id, input.id),
          });

      if (!student) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Student profile not found",
        });
      }

      // 1. Cross-tenant isolation check
      if (userRole !== "SUPER_ADMIN" && student.schoolId !== userSchoolId) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Access denied to cross-tenant student records",
        });
      }

      // 2. Student role self-profile boundary check
      if (userRole === "STUDENT" && student.userId !== userId) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Students are strictly permitted to view only their own profile",
        });
      }

      // 3. Parent role ward-link boundary check
      if (userRole === "PARENT") {
        const isWardLinked = await withTenant(student.schoolId, (tx) =>
          tx.query.studentFamilyMembers.findFirst({
            where: and(
              eq(studentFamilyMembers.studentId, student.id),
              eq(studentFamilyMembers.userId, userId),
            ),
          }),
        );
        if (!isWardLinked) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Access denied: You are not authorized to view this student profile",
          });
        }
      }

      await assertConsent(student.id, "academic_records");

      await logAuditEvent(ctx, {
        action: "READ",
        tableName: "students",
        recordId: student.id,
        purposeId: "academic_records",
        schoolId: student.schoolId,
      });

      const familyMembers = await withTenant(student.schoolId, (tx) =>
        tx.query.studentFamilyMembers.findMany({
          where: eq(studentFamilyMembers.studentId, input.id),
        }),
      );

      let photoUrl = null;
      if (student.photoS3Key) {
        photoUrl = await getSignedDownloadUrl(
          student.photoS3Key,
          process.env.S3_BUCKET || "schoolmitra-docs",
          900,
          student.schoolId,
        );
      }

      return {
        ...student,
        firstName: decryptData(student.firstNameEncrypted),
        middleName: decryptData(student.middleNameEncrypted),
        lastName: decryptData(student.lastNameEncrypted),
        aadhaarLast4: student.aadhaarLast4
          ? `XXXX-XXXX-${student.aadhaarLast4}`
          : null,
        photoUrl,
        family: familyMembers.map((fm: any) => ({
          ...fm,
          name: decryptData(fm.nameEncrypted),
          mobile: decryptData(fm.mobileEncrypted),
          email: decryptData(fm.emailEncrypted),
          occupation: decryptData(fm.occupationEncrypted),
        })),
      };
    }),
});
