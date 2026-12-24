import { trpcMutation } from "@/lib/apiClient";

export type VerifyTcResult =
  | {
      success: true;
      applicationId: string;
      previousTcVerificationMethod: string;
      sdmsDropboxStatus: string;
      tcVerifiedAt: string | null;
    }
  | { success: false; errorCode: string; error: string };

export async function verifyTransferCertificateAction(input: {
  applicationId: string;
  action: "VERIFY" | "REQUEST_CORRECTION" | "UPDATE_DROPBOX";
  previousTcVerificationMethod?:
    | "UNVERIFIED"
    | "SCHOOL_WEBSITE_PORTAL"
    | "QR_VERIFIED"
    | "BOARD_COUNTERSIGNED"
    | "MANUAL_OVERRIDE"
    | undefined;
  previousTcPortalUrl?: string | null | undefined;
  sdmsDropboxStatus?:
    | "NOT_REQUIRED"
    | "PENDING_PREVIOUS_SCHOOL_RELEASE"
    | "READY_TO_IMPORT"
    | "IMPORTED"
    | "BLOCK_MIS_ESCALATED"
    | undefined;
  reason?: string | undefined;
  allowPrincipalOverride?: boolean | undefined;
}): Promise<
  VerifyTcResult | { success: false; errorCode: "INTERNAL_ERROR"; error: string }
> {
  try {
    return await trpcMutation<VerifyTcResult>(
      "admissions.verifyTransferCertificate",
      input,
    );
  } catch (err: any) {
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error:
        err?.message || "Unable to update TC verification right now.",
    };
  }
}
