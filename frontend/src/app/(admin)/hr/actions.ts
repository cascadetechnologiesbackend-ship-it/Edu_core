import { trpcQuery, trpcMutation } from "@/lib/apiClient";

export interface EmployeeCodeConfig {
  formatTemplate: "PREFIX_YEAR_SEQ" | "PREFIX_SEQ" | "SCHOOL_PREFIX_SEQ";
  schoolCodePrefix: string;
  sequencePadding: number;
  yearlyReset: boolean;
  rolePrefixes: Record<string, string>;
  allowManualOverride: boolean;
}

export interface TeachingStaffDiagnostics {
  activeStaffCount: number;
  isTeachingCount: number;
  teacherRoleCount: number;
  conflictCount: number;
  conflicts: Array<{
    staffId: string;
    userId: string;
    employeeCode: string;
    designationId: string;
    designationName: string;
  }>;
}

export async function revealStaffPii(
  staffId: string,
  field: "pan" | "bank" | "all" | string,
): Promise<{ success: boolean; decrypted?: string; data?: any; message?: string }> {
  try {
    return await trpcMutation("hr.revealStaffPii", { staffId, field });
  } catch (err: any) {
    return { success: false, message: err?.message || "Failed to reveal PII." };
  }
}

export async function revealStaffEmail(
  staffId: string,
): Promise<{ success: boolean; email?: string; message?: string }> {
  try {
    return await trpcMutation("hr.revealStaffEmail", { staffId });
  } catch (err: any) {
    return { success: false, message: err?.message || "Failed to reveal email." };
  }
}

export async function getDepartments(): Promise<{
  success: boolean;
  departments: any[];
  message?: string;
}> {
  try {
    return await trpcQuery("hr.departments.list");
  } catch (err: any) {
    return {
      success: false,
      departments: [],
      message: err?.message || "Failed to fetch departments.",
    };
  }
}

export async function seedDepartmentRolePresets(packKeys: string[]): Promise<{
  success: boolean;
  message?: string;
  createdDepartments: number;
  createdDesignations: number;
  skippedDepartments: number;
  skippedDesignations: number;
}> {
  try {
    return await trpcMutation("hr.seedDepartmentRolePresets", { packKeys });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to add department packs.",
      createdDepartments: 0,
      createdDesignations: 0,
      skippedDepartments: 0,
      skippedDesignations: 0,
    };
  }
}

export async function createDepartment(
  input: { name: string; hodUserId?: string } | string,
): Promise<{ success: boolean; department?: any; message?: string }> {
  try {
    return await trpcMutation("hr.departments.create", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to create department.",
    };
  }
}

export async function updateDepartment(
  departmentId: string,
  input: { name?: string; hodUserId?: string | null; isActive?: boolean } | string,
): Promise<{ success: boolean; department?: any; message?: string }> {
  try {
    return await trpcMutation("hr.departments.update", { departmentId, input });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to update department.",
    };
  }
}

export async function archiveDepartment(
  departmentId: string,
  isActive?: boolean,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.departments.archive", {
      departmentId,
      isActive,
    });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to archive department.",
    };
  }
}

export async function deleteDepartment(
  departmentId: string,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.departments.delete", { departmentId });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to delete department.",
    };
  }
}

export async function getDesignations(departmentId?: string): Promise<{
  success: boolean;
  designations: any[];
  message?: string;
}> {
  try {
    return await trpcQuery(
      "hr.designations.list",
      departmentId ? { departmentId } : undefined,
    );
  } catch (err: any) {
    return {
      success: false,
      designations: [],
      message: err?.message || "Failed to fetch designations.",
    };
  }
}

export async function createDesignation(
  input:
    | {
        name: string;
        departmentId?: string | undefined;
        isTeaching?: boolean | undefined;
        mappedRole?: string | undefined;
      }
    | string,
  departmentId?: string | undefined,
  isTeaching?: boolean | undefined,
  mappedRole?: string | undefined,
): Promise<{ success: boolean; designation?: any; message?: string }> {
  try {
    const payload =
      typeof input === "string"
        ? {
            name: input,
            departmentId,
            isTeaching: Boolean(isTeaching),
            mappedRole,
          }
        : input;
    return await trpcMutation("hr.designations.create", payload);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to create designation.",
    };
  }
}

export async function updateDesignation(
  designationId: string,
  input: {
    name?: string | undefined;
    departmentId?: string | undefined;
    isTeaching?: boolean | undefined;
    mappedRole?: string | undefined;
    isActive?: boolean | undefined;
  },
): Promise<{ success: boolean; designation?: any; message?: string }> {
  try {
    return await trpcMutation("hr.designations.update", {
      designationId,
      input,
    });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to update designation.",
    };
  }
}

export async function archiveDesignation(
  designationId: string,
  isActive?: boolean,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.designations.archive", {
      designationId,
      isActive,
    });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to archive designation.",
    };
  }
}

export async function deleteDesignation(
  designationId: string,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.designations.delete", { designationId });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to delete designation.",
    };
  }
}

export async function createStaff(input: Record<string, any>): Promise<any> {
  try {
    return await trpcMutation("hr.staff.create", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to create staff member.",
    };
  }
}

export async function updateStaff(
  staffId: string,
  input: Record<string, any>,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.staff.update", { staffId, input });
  } catch (err: any) {
    return { success: false, message: err?.message || "Failed to update staff." };
  }
}

export async function updateStaffPhotoAction(
  staffId: string,
  photoS3Key: string | null,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.staff.updatePhoto", { staffId, photoS3Key });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to update staff photo.",
    };
  }
}

export async function confirmStaffProbation(
  staffId: string,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.staff.confirmProbation", { staffId });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to confirm probation.",
    };
  }
}

export async function offboardStaff(
  staffId: string,
  input: {
    separationType: "RESIGNATION" | "TERMINATION" | "RETIREMENT" | "OTHER";
    relievingDate?: string | undefined;
    separationReason?: string | undefined;
    forceReassign?: boolean | undefined;
  },
): Promise<any> {
  try {
    return await trpcMutation("hr.staff.offboard", { staffId, input });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to offboard staff.",
    };
  }
}

export async function reactivateStaff(
  staffId: string,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.staff.reactivate", { staffId });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to reactivate staff.",
    };
  }
}

export async function toggleStaffLegalHold(
  staffId: string,
  legalHold: boolean,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.staff.toggleLegalHold", {
      staffId,
      legalHold,
    });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to toggle legal hold.",
    };
  }
}

export async function getStaff360(staffId: string): Promise<any> {
  try {
    return await trpcQuery("hr.staff.get360", { staffId });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to load staff profile.",
    };
  }
}

export async function createLeaveRequest(input: {
  staffId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.leaves.create", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to create leave request.",
    };
  }
}

export async function approveLeaveRequest(
  id: string,
  step: "HOD" | "HR" | "PRINCIPAL",
  approve: boolean,
  rejectionReason?: string,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.leaves.approve", {
      id,
      step,
      approve,
      rejectionReason,
    });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to update leave request.",
    };
  }
}

export async function createSalaryTemplate(input: {
  name: string;
  basicPercent: number;
  daPercent: number;
  hraPercent: number;
  pfEmployeePercent: number;
  pfEmployerPercent: number;
  esiApplicable: boolean;
  professionalTaxState: string;
  otherAllowances: Array<{ name: string; amount: number }>;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.payroll.createSalaryTemplate", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to create salary template.",
    };
  }
}

export async function associateSalaryTemplate(
  staffId: string,
  templateId: string,
  baseGrossSalary: number,
  monthlyTds = 0,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.payroll.associateSalaryTemplate", {
      staffId,
      templateId,
      baseGrossSalary,
      monthlyTds,
    });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to associate salary template.",
    };
  }
}

export async function createStaffLoan(input: {
  staffId: string;
  principalAmount: number;
  emiAmount: number;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.payroll.createStaffLoan", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to create staff loan.",
    };
  }
}

export async function uploadStaffDocument(input: {
  staffId: string;
  documentType: string;
  fileName: string;
  fileS3Key: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.staff.uploadDocument", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to upload document.",
    };
  }
}

export async function runPayrollForMonth(
  month: string,
): Promise<{ success: boolean; runId?: string; message?: string }> {
  try {
    return await trpcMutation("hr.payroll.runForMonth", { month });
  } catch (err: any) {
    return { success: false, message: err?.message || "Failed to run payroll." };
  }
}

export async function approveAndLockPayroll(
  runId: string,
): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("hr.payroll.approveAndLock", { runId });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to approve payroll.",
    };
  }
}

export async function getTeachingStaffDiagnostics(schoolId?: string): Promise<{
  success: boolean;
  diagnostics?: TeachingStaffDiagnostics;
  message?: string;
}> {
  try {
    return await trpcQuery(
      "hr.allocations.getDiagnostics",
      schoolId ? { schoolId } : undefined,
    );
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to load diagnostics.",
    };
  }
}

export async function getStaffAllocationOverview(): Promise<any> {
  try {
    return await trpcQuery("hr.allocations.getOverview");
  } catch (err: any) {
    return {
      success: false,
      message: err?.message,
      ctaRows: [],
      sstRows: [],
      sectionList: [],
    };
  }
}

export async function hrAssignClassTeacher(params: {
  sectionId: string;
  teacherId: string | null;
  role?: "PRIMARY" | "DEPUTY";
  effectiveFrom?: string;
  forceTransfer?: boolean;
  notes?: string;
}): Promise<any> {
  try {
    return await trpcMutation("hr.allocations.assignClassTeacher", params);
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to assign class teacher." };
  }
}

export async function hrAssignSubjectTeacher(data: {
  classSubjectId: string;
  teacherId: string | null;
}): Promise<any> {
  try {
    return await trpcMutation("hr.allocations.assignSubjectTeacher", data);
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to assign subject teacher." };
  }
}

export async function getEmployeeCodeConfigAction(): Promise<{
  success: boolean;
  config?: EmployeeCodeConfig;
  message?: string;
}> {
  try {
    return await trpcQuery("hr.employeeCode.getConfig");
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to fetch employee code config.",
    };
  }
}

export async function updateEmployeeCodeConfigAction(
  input: Partial<EmployeeCodeConfig>,
): Promise<{
  success: boolean;
  config?: EmployeeCodeConfig;
  message?: string;
}> {
  try {
    return await trpcMutation("hr.employeeCode.updateConfig", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to save employee code config.",
    };
  }
}

export async function previewEmployeeCodeAction(role: string): Promise<any> {
  try {
    return await trpcMutation("hr.employeeCode.preview", { role });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to preview employee code.",
    };
  }
}

export async function exportStaffIdCardPdfAction(staffId: string): Promise<{
  success: boolean;
  pdfBase64?: string;
  filename?: string;
  message?: string;
}> {
  try {
    return await trpcMutation("hr.staff.exportIdCardPdf", { staffId });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to export ID card PDF.",
    };
  }
}

export async function downloadPayslipPdfAction(payslipId: string): Promise<{
  success: boolean;
  pdfBase64?: string;
  filename?: string;
  message?: string;
}> {
  try {
    return await trpcMutation("hr.payroll.downloadPayslipPdf", { payslipId });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to export payslip PDF.",
    };
  }
}

export async function getStaffDocumentPreviewUrl(
  staffId: string,
  docId: string,
): Promise<{
  success: boolean;
  url?: string;
  fileName?: string;
  error?: string;
}> {
  try {
    return await trpcQuery("hr.staff.getDocumentPreviewUrl", {
      staffId,
      docId,
    });
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to get document preview URL.",
    };
  }
}
