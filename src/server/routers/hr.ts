import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  createTRPCRouter,
  protectedProcedure,
  adminProcedure,
  principalProcedure,
  hrProcedure,
  withRole,
} from "../trpc";
import {
  CreateStaffSchema,
  revealStaffPii,
  getHrDashboardData,
  getPayrollRunPageData,
  getStaff360PageData,
  getDepartments,
  seedDepartmentRolePresets,
  createDepartment,
  updateDepartment,
  archiveDepartment,
  deleteDepartment,
  getDesignations,
  createDesignation,
  updateDesignation,
  archiveDesignation,
  deleteDesignation,
  createStaff,
  updateStaff,
  updateStaffPhotoAction,
  confirmStaffProbation,
  offboardStaff,
  reactivateStaff,
  toggleStaffLegalHold,
  getStaff360,
  createLeaveRequest,
  approveLeaveRequest,
  createSalaryTemplate,
  associateSalaryTemplate,
  createStaffLoan,
  uploadStaffDocument,
  runPayrollForMonth,
  approveAndLockPayroll,
  getTeachingStaffDiagnostics,
  revealStaffEmail,
  getStaffAllocationOverview,
  hrAssignClassTeacher,
  hrAssignSubjectTeacher,
  getEmployeeCodeConfigAction,
  updateEmployeeCodeConfigAction,
  previewEmployeeCodeAction,
  exportStaffIdCardPdfAction,
  downloadPayslipPdfAction,
  getStaffDocumentPreviewUrl,
} from "@/lib/hr/hrService";

const hrAdminProcedure = protectedProcedure.use(
  withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "HR_MANAGER"]),
);

const hrDashboardProcedure = protectedProcedure.use(
  withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "HR_MANAGER", "PRINCIPAL", "ACCOUNTANT"]),
);

const hrLeaveProcedure = protectedProcedure.use(
  withRole([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "HR_MANAGER",
    "TEACHER",
  ]),
);

const hrLoanProcedure = protectedProcedure.use(
  withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "HR_MANAGER", "ACCOUNTANT"]),
);

const hrDocumentUploadProcedure = protectedProcedure.use(
  withRole([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "HR_MANAGER",
    "PRINCIPAL",
    "TEACHER",
  ]),
);

const employeeCodePreviewProcedure = protectedProcedure.use(
  withRole([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "HR_MANAGER",
    "PRINCIPAL",
    "TRANSPORT_MANAGER",
  ]),
);

export const hrRouter = createTRPCRouter({
  getDashboardData: hrDashboardProcedure.query(async () => {
    return await getHrDashboardData();
  }),

  getPayrollRunPageData: hrProcedure.query(async () => {
    return await getPayrollRunPageData();
  }),

  getStaff360PageData: hrProcedure
    .input(z.object({ staffId: z.string().uuid() }))
    .query(async ({ input }) => {
      return await getStaff360PageData(input.staffId);
    }),

  revealStaffPii: hrProcedure
    .input(
      z.object({
        staffId: z.string().uuid(),
        field: z.string().default("all"),
      }),
    )
    .mutation(async ({ input }) => {
      return await revealStaffPii(input.staffId, input.field);
    }),

  revealStaffEmail: hrAdminProcedure
    .input(z.object({ staffId: z.string().uuid() }))
    .mutation(async ({ input }) => {
      return await revealStaffEmail(input.staffId);
    }),

  departments: createTRPCRouter({
    list: hrProcedure.query(async () => {
      return await getDepartments();
    }),

    create: principalProcedure
      .input(
        z.union([
          z.string(),
          z.object({
            name: z.string(),
            hodUserId: z.string().optional(),
          }),
        ]),
      )
      .mutation(async ({ input }) => {
        return await createDepartment(input);
      }),

    update: principalProcedure
      .input(
        z.object({
          departmentId: z.string().uuid(),
          input: z.union([
            z.string(),
            z.object({
              name: z.string().optional(),
              hodUserId: z.string().nullable().optional(),
              isActive: z.boolean().optional(),
            }),
          ]),
        }),
      )
      .mutation(async ({ input }) => {
        return await updateDepartment(input.departmentId, input.input);
      }),

    archive: principalProcedure
      .input(
        z.object({
          departmentId: z.string().uuid(),
          isActive: z.boolean().optional(),
        }),
      )
      .mutation(async ({ input }) => {
        return await archiveDepartment(input.departmentId, input.isActive);
      }),

    delete: principalProcedure
      .input(z.object({ departmentId: z.string().uuid() }))
      .mutation(async ({ input }) => {
        return await deleteDepartment(input.departmentId);
      }),
  }),

  designations: createTRPCRouter({
    list: hrProcedure
      .input(z.object({ departmentId: z.string().uuid().optional() }).optional())
      .query(async ({ input }) => {
        return await getDesignations(input?.departmentId);
      }),

    create: principalProcedure
      .input(
        z.object({
          name: z.string(),
          departmentId: z.string().optional(),
          isTeaching: z.boolean().optional(),
          mappedRole: z.string().optional(),
        }),
      )
      .mutation(async ({ input }) => {
        return await createDesignation(input);
      }),

    update: principalProcedure
      .input(
        z.object({
          designationId: z.string().uuid(),
          input: z.object({
            name: z.string().optional(),
            departmentId: z.string().optional(),
            isTeaching: z.boolean().optional(),
            mappedRole: z.string().optional(),
            isActive: z.boolean().optional(),
          }),
        }),
      )
      .mutation(async ({ input }) => {
        return await updateDesignation(input.designationId, input.input);
      }),

    archive: principalProcedure
      .input(
        z.object({
          designationId: z.string().uuid(),
          isActive: z.boolean().optional(),
        }),
      )
      .mutation(async ({ input }) => {
        return await archiveDesignation(input.designationId, input.isActive);
      }),

    delete: principalProcedure
      .input(z.object({ designationId: z.string().uuid() }))
      .mutation(async ({ input }) => {
        return await deleteDesignation(input.designationId);
      }),
  }),

  staff: createTRPCRouter({
    create: hrAdminProcedure
      .input(CreateStaffSchema)
      .mutation(async ({ input }) => {
        const res = await createStaff(input);
        if (!res.success && res.message?.includes("Privilege Guard")) {
          throw new TRPCError({ code: "FORBIDDEN", message: res.message });
        }
        return res;
      }),

    update: hrAdminProcedure
      .input(
        z.object({
          staffId: z.string().uuid(),
          input: z.object({
            firstName: z.string().optional(),
            lastName: z.string().optional(),
            mobile: z.string().optional(),
            email: z.string().optional(),
            address: z.string().optional(),
            state: z.string().optional(),
            district: z.string().optional(),
            pincode: z.string().optional(),
            emergencyContact: z.string().optional(),
            departmentId: z.string().optional(),
            designationId: z.string().optional(),
            contractType: z.any().optional(),
            joiningDate: z.string().optional(),
            qualification: z.string().optional(),
            experience: z.string().optional(),
            bankName: z.string().optional(),
            bankAccount: z.string().optional(),
            bankIfsc: z.string().optional(),
            pan: z.string().optional(),
            photoS3Key: z.string().nullable().optional(),
          }),
        }),
      )
      .mutation(async ({ input }) => {
        return await updateStaff(input.staffId, input.input);
      }),

    updatePhoto: hrAdminProcedure
      .input(
        z.object({
          staffId: z.string().uuid(),
          photoS3Key: z.string().nullable(),
        }),
      )
      .mutation(async ({ input }) => {
        return await updateStaffPhotoAction(input.staffId, input.photoS3Key);
      }),

    confirmProbation: hrProcedure
      .input(z.object({ staffId: z.string().uuid() }))
      .mutation(async ({ input }) => {
        return await confirmStaffProbation(input.staffId);
      }),

    offboard: hrProcedure
      .input(
        z.object({
          staffId: z.string().uuid(),
          input: z.object({
            separationType: z.enum([
              "RESIGNATION",
              "TERMINATION",
              "RETIREMENT",
              "OTHER",
            ]),
            relievingDate: z.string().optional(),
            separationReason: z.string().optional(),
            forceReassign: z.boolean().optional(),
          }),
        }),
      )
      .mutation(async ({ input }) => {
        const res = await offboardStaff(input.staffId, input.input);
        if (!res.success && res.message?.includes("Privilege Guard")) {
          throw new TRPCError({ code: "FORBIDDEN", message: res.message });
        }
        return res;
      }),

    reactivate: hrAdminProcedure
      .input(z.object({ staffId: z.string().uuid() }))
      .mutation(async ({ input }) => {
        return await reactivateStaff(input.staffId);
      }),

    toggleLegalHold: adminProcedure
      .input(
        z.object({
          staffId: z.string().uuid(),
          legalHold: z.boolean(),
        }),
      )
      .mutation(async ({ input }) => {
        return await toggleStaffLegalHold(input.staffId, input.legalHold);
      }),

    get360: hrProcedure
      .input(z.object({ staffId: z.string().uuid() }))
      .query(async ({ input }) => {
        return await getStaff360(input.staffId);
      }),

    uploadDocument: hrDocumentUploadProcedure
      .input(
        z.object({
          staffId: z.string().uuid(),
          documentType: z.string(),
          fileName: z.string(),
          fileS3Key: z.string(),
        }),
      )
      .mutation(async ({ input }) => {
        return await uploadStaffDocument(input);
      }),

    getDocumentPreviewUrl: hrAdminProcedure
      .input(
        z.object({
          staffId: z.string().uuid(),
          docId: z.string().uuid(),
        }),
      )
      .query(async ({ input }) => {
        return await getStaffDocumentPreviewUrl(input.staffId, input.docId);
      }),

    exportIdCardPdf: hrProcedure
      .input(z.object({ staffId: z.string().uuid() }))
      .mutation(async ({ input }) => {
        return await exportStaffIdCardPdfAction(input.staffId);
      }),
  }),

  leaves: createTRPCRouter({
    create: hrLeaveProcedure
      .input(
        z.object({
          staffId: z.string().uuid(),
          leaveTypeId: z.string().uuid(),
          startDate: z.string(),
          endDate: z.string(),
          totalDays: z.number(),
          reason: z.string(),
        }),
      )
      .mutation(async ({ input }) => {
        return await createLeaveRequest(input);
      }),

    approve: hrLeaveProcedure
      .input(
        z.object({
          id: z.string().uuid(),
          step: z.enum(["HOD", "HR", "PRINCIPAL"]),
          approve: z.boolean(),
          rejectionReason: z.string().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const role = ctx.session?.user?.role || "";
        if (
          input.step !== "HOD" &&
          !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "HR_MANAGER"].includes(
            role,
          )
        ) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Forbidden: insufficient role for HR/Principal leave approval.",
          });
        }
        return await approveLeaveRequest(
          input.id,
          input.step,
          input.approve,
          input.rejectionReason,
        );
      }),
  }),

  payroll: createTRPCRouter({
    createSalaryTemplate: hrAdminProcedure
      .input(
        z.object({
          name: z.string(),
          basicPercent: z.number(),
          daPercent: z.number(),
          hraPercent: z.number(),
          pfEmployeePercent: z.number(),
          pfEmployerPercent: z.number(),
          esiApplicable: z.boolean(),
          professionalTaxState: z.string(),
          otherAllowances: z.array(
            z.object({ name: z.string(), amount: z.number() }),
          ),
        }),
      )
      .mutation(async ({ input }) => {
        return await createSalaryTemplate(input);
      }),

    associateSalaryTemplate: hrAdminProcedure
      .input(
        z.object({
          staffId: z.string().uuid(),
          templateId: z.string().uuid(),
          baseGrossSalary: z.number(),
          monthlyTds: z.number().optional(),
        }),
      )
      .mutation(async ({ input }) => {
        return await associateSalaryTemplate(
          input.staffId,
          input.templateId,
          input.baseGrossSalary,
          input.monthlyTds ?? 0,
        );
      }),

    createStaffLoan: hrLoanProcedure
      .input(
        z.object({
          staffId: z.string().uuid(),
          principalAmount: z.number(),
          emiAmount: z.number(),
        }),
      )
      .mutation(async ({ input }) => {
        return await createStaffLoan(input);
      }),

    runForMonth: hrAdminProcedure
      .input(z.object({ month: z.string() }))
      .mutation(async ({ input }) => {
        return await runPayrollForMonth(input.month);
      }),

    approveAndLock: principalProcedure
      .input(z.object({ runId: z.string().uuid() }))
      .mutation(async ({ input }) => {
        return await approveAndLockPayroll(input.runId);
      }),

    downloadPayslipPdf: protectedProcedure
      .input(z.object({ payslipId: z.string().uuid() }))
      .mutation(async ({ input }) => {
        return await downloadPayslipPdfAction(input.payslipId);
      }),
  }),

  allocations: createTRPCRouter({
    getDiagnostics: hrProcedure
      .input(z.object({ schoolId: z.string().optional() }).optional())
      .query(async ({ input }) => {
        return await getTeachingStaffDiagnostics(input?.schoolId);
      }),

    getOverview: hrProcedure.query(async () => {
      return await getStaffAllocationOverview();
    }),

    assignClassTeacher: hrProcedure
      .input(
        z.object({
          sectionId: z.string().uuid(),
          teacherId: z.string().uuid().nullable(),
          role: z.enum(["PRIMARY", "DEPUTY"]).optional(),
          effectiveFrom: z.string().optional(),
          forceTransfer: z.boolean().optional(),
          notes: z.string().optional(),
        }),
      )
      .mutation(async ({ input }) => {
        return await hrAssignClassTeacher(input);
      }),

    assignSubjectTeacher: hrProcedure
      .input(
        z.object({
          classSubjectId: z.string().uuid(),
          teacherId: z.string().uuid().nullable(),
        }),
      )
      .mutation(async ({ input }) => {
        return await hrAssignSubjectTeacher(input);
      }),
  }),

  employeeCode: createTRPCRouter({
    getConfig: hrProcedure.query(async () => {
      return await getEmployeeCodeConfigAction();
    }),

    updateConfig: hrAdminProcedure
      .input(z.record(z.any()))
      .mutation(async ({ input }) => {
        return await updateEmployeeCodeConfigAction(input as any);
      }),

    preview: employeeCodePreviewProcedure
      .input(z.object({ role: z.string() }))
      .mutation(async ({ input }) => {
        return await previewEmployeeCodeAction(input.role);
      }),
  }),

  seedDepartmentRolePresets: hrAdminProcedure
    .input(z.object({ packKeys: z.array(z.string().min(1).max(64)).min(1) }))
    .mutation(async ({ input }) => {
      return await seedDepartmentRolePresets(input.packKeys);
    }),
});
