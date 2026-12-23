import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export interface IntakeSectionAvailability {
  sectionId: string;
  sectionName: string;
  capacity: number;
  seatsUsed: number;
  seatsRemaining: number;
  rteSeatsRemaining: number | null;
}

export interface IntakeClassSeatSummary {
  classId: string;
  className: string;
  sections: IntakeSectionAvailability[];
}

export interface IntakeGradeSeatSummaryResult {
  academicYearId: string | null;
  gradeLevel: string;
  classes: IntakeClassSeatSummary[];
}

export interface DuplicatePenMatchSummary {
  studentId: string;
  admissionNumber: string;
  penStatus: string;
  isActive: boolean;
}

export interface DuplicateApplicationPenSummary {
  applicationId: string;
  applicationNumber: string;
  status: string;
}

export interface DuplicateNameDobMatchSummary {
  studentId: string;
  admissionNumber: string;
  isActive: boolean;
  classId: string | null;
}

export interface ApplicantPenDuplicateCheckResult {
  hasDuplicateRisk: boolean;
  penMatches: DuplicatePenMatchSummary[];
  applicationPenMatches: DuplicateApplicationPenSummary[];
  nameDobMatches: DuplicateNameDobMatchSummary[];
  apaarMatches: DuplicatePenMatchSummary[];
  guardianMobileAppMatches: DuplicateApplicationPenSummary[];
}

export async function dispatchConsentOtp(mobile: string) {
  try {
    return await trpcMutation<{ success: boolean; message?: string }>(
      "admissions.dispatchConsentOtp",
      { mobile },
    );
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to dispatch consent OTP.",
    };
  }
}

export async function verifyConsentOtp(mobile: string, otp: string) {
  try {
    return await trpcMutation<{ success: boolean; message?: string }>(
      "admissions.verifyConsentOtp",
      { mobile, otp },
    );
  } catch (err: any) {
    return { success: false, message: err?.message || "Invalid OTP" };
  }
}

export async function getIntakeGradeSectionsAction(
  gradeLevel: string,
  academicYearId?: string,
): Promise<
  | { success: true; data: IntakeGradeSeatSummaryResult }
  | { success: false; message: string }
> {
  try {
    const data = await trpcQuery<IntakeGradeSeatSummaryResult>(
      "admissions.getIntakeGradeSections",
      {
        gradeLevel,
        ...(academicYearId ? { academicYearId } : {}),
      },
    );
    return { success: true, data };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Unable to load class seat availability.",
    };
  }
}

export async function checkApplicantPenDuplicateAction(input: {
  penNumber?: string | undefined;
  applicantName: string;
  dateOfBirth: string;
}): Promise<
  | { success: true; data: ApplicantPenDuplicateCheckResult }
  | { success: false; message: string }
> {
  try {
    const data = await trpcMutation<ApplicantPenDuplicateCheckResult>(
      "admissions.checkApplicantPenDuplicate",
      {
        penNumber: input.penNumber?.trim() || undefined,
        applicantName: input.applicantName,
        dateOfBirth: input.dateOfBirth,
      },
    );
    return { success: true, data };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Duplicate PEN screening failed.",
    };
  }
}

export async function submitAdmissionApplication(
  formData: any,
  consentData: any,
  documentKeys: Record<string, any> = {},
): Promise<
  | { success: true; applicationId?: string; applicationNumber?: string }
  | { success: false; message: string }
> {
  try {
    return await trpcMutation<
      | { success: true; applicationId?: string; applicationNumber?: string }
      | { success: false; message: string }
    >("admissions.submitWizardApplication", {
      formData,
      consentData,
      documentKeys,
    });
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to submit application.",
    };
  }
}
