"use server";

import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export interface WardApaarConsentStatus {
  studentId: string;
  studentName: string;
  admissionNumber: string;
  dateOfBirth: string;
  gender: string;
  classLabel: string;
  schoolName: string;
  schoolUdiseCode: string | null;
  penStatus: string;
  apaarIdStatus: string;
  apaarConsentStatus: string;
  apaarIdMasked: string | null;
  hasMismatchFlag: boolean;
  hasSignedReceipt: boolean;
  latestConsentAt: string | null;
  latestConsentChoice: string | null;
  latestConsentChannel: "PARENT_PWA_OTP" | "PAPER" | null;
  latestRefId: string | null;
}

export async function getWardApaarConsentStatusAction(
  studentId: string,
): Promise<
  | { success: true; data: WardApaarConsentStatus }
  | { success: false; error: string }
> {
  try {
    const data = await trpcQuery<WardApaarConsentStatus>(
      "parent.getWardApaarConsentStatus",
      { studentId },
    );
    return { success: true, data };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to load APAAR consent details.",
    };
  }
}

export async function requestApaarConsentOtpAction(input: {
  studentId: string;
  intent: "GRANT" | "OPT_OUT" | "WITHDRAW";
}): Promise<
  | {
      success: true;
      channel: "SMS" | "EMAIL";
      maskedTarget: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
    }
  | { success: false; error: string }
> {
  try {
    const res = await trpcMutation<{
      success: true;
      channel: "SMS" | "EMAIL";
      maskedTarget: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
    }>("parent.requestApaarConsentOtp", input);
    return res;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to send verification code.",
    };
  }
}

export async function submitDigitalApaarConsentAction(input: {
  studentId: string;
  choice: "GRANTED" | "OPTED_OUT" | "WITHDRAWN";
  otp: string;
  detailsMatchConfirmed: boolean;
  mismatchNote?: string;
  locale?: "en" | "kn";
}): Promise<
  | {
      success: true;
      refId: string;
      choice: "GRANTED" | "OPTED_OUT" | "WITHDRAWN";
      apaarConsentStatus: string;
      apaarIdStatus: string;
      timestampIst: string;
      receiptDownloadUrl: string;
    }
  | { success: false; error: string }
> {
  try {
    const res = await trpcMutation<{
      success: true;
      refId: string;
      choice: "GRANTED" | "OPTED_OUT" | "WITHDRAWN";
      apaarConsentStatus: string;
      apaarIdStatus: string;
      timestampIst: string;
      receiptDownloadUrl: string;
    }>("parent.submitDigitalApaarConsent", input);
    return res;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to submit APAAR consent.",
    };
  }
}
