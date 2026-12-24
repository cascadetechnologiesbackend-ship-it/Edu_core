import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export interface FeeProrationMetadata {
  mode: string;
  joiningDate: string;
  academicYearStart: string;
  academicYearEnd: string;
  totalMonths: number | null;
  remainingMonths: number | null;
  matchedTermId: string | null;
  matchedTermName: string | null;
  termStartDate: string | null;
  termEndDate: string | null;
  originalGrossAmount: string;
  proratedGrossAmount: string;
  basis: string;
}

export interface FeeProrationLinePreview {
  feeStructureId: string;
  feeHeadId: string;
  feeHeadName: string;
  feeHeadType: string;
  term: string;
  dueDate: string;
  prorationMode: string;
  included: boolean;
  excludedReason?: string | undefined;
  originalAmount: string;
  proratedAmount: string;
  discountAmount: string;
  taxAmount: string;
  netAmount: string;
  prorationMeta: FeeProrationMetadata;
}

export interface MidYearFeeProrationPreviewResult {
  joiningDate: string;
  academicYearId: string;
  academicYearLabel: string;
  yearStartDate: string;
  yearEndDate: string;
  totalOriginalAmount: string;
  totalProratedNetAmount: string;
  lines: FeeProrationLinePreview[];
}

export interface PreviewMidYearFeeProrationInput {
  academicYearId?: string | undefined;
  classId: string;
  joiningDate: string;
  optInTransport?: boolean | undefined;
  optInHostel?: boolean | undefined;
  isRteApplicant?: boolean | undefined;
  hasSiblingInSchool?: boolean | undefined;
}

export interface UploadedDocumentRef {
  key: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes?: number;
}

export async function previewMidYearFeeProrationAction(
  input: PreviewMidYearFeeProrationInput,
): Promise<
  | { success: true; preview: MidYearFeeProrationPreviewResult }
  | { success: false; message: string }
> {
  try {
    if (!input.classId || !input.joiningDate) {
      return {
        success: false,
        message:
          "Select target class and valid joining date to preview prorated fees.",
      };
    }
    const preview = await trpcQuery<MidYearFeeProrationPreviewResult | null>(
      "admissions.previewMidYearFeeProration",
      input,
    );
    if (!preview) {
      return {
        success: false,
        message: "No active academic year found to compute proration preview.",
      };
    }
    return { success: true, preview };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Unable to preview mid-year fee proration.",
    };
  }
}

export async function submitMidYearApplicationAction(
  formData: Record<string, unknown>,
  consentData: Record<string, unknown> = {},
  documentKeys: Record<string, UploadedDocumentRef | string | null | undefined> = {},
): Promise<
  | {
      success: true;
      applicationId: string;
      applicationNumber: string;
      sdmsDropboxStatus: string;
      previousTcVerificationMethod: string;
      releaseNoticeId: string | null;
    }
  | { success: false; message: string }
> {
  try {
    return await trpcMutation<any>(
      "admissions.submitMidYearWizardApplication",
      {
        formData,
        consentData,
        documentKeys,
      },
    );
  } catch (err: any) {
    return {
      success: false,
      message:
        err?.message || "Unable to submit mid-year transfer application.",
    };
  }
}
