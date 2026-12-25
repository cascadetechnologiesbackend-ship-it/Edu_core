import {
  getRolePwaInstallUrl,
  isLoginEnabledStaffRole,
} from "@schoolmitra/validators";
import { normalizeIndianMobile, sendSMSWithStatus } from "@/lib/sms";
import { sendWhatsAppMessage } from "@/lib/whatsapp";

export type ChannelDeliveryState = "sent" | "failed" | "skipped";

export interface RoleOnboardingDispatchInput {
  schoolName: string;
  recipientName: string;
  role: string;
  roleTitle: string;
  loginId: string;
  tempPassword: string;
  mobile?: string | null | undefined;
  baseUrl?: string | undefined;
}

export interface RoleOnboardingDispatchResult {
  sms: ChannelDeliveryState;
  whatsapp: ChannelDeliveryState;
  installUrl: string;
  maskedMobile: string | null;
  smsError?: string | undefined;
  whatsappError?: string | undefined;
}

export function maskMobileNumber(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 4) return "****";
  return `******${digits.slice(-4)}`;
}

function resolveAppBaseUrl(override?: string): string {
  const base =
    override ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    process.env.NEXT_PUBLIC_PWA_URL ||
    (process.env.NODE_ENV === "production" ? "" : "http://localhost:3002");
  if (!base) {
    throw new Error("FATAL: NEXT_PUBLIC_APP_URL (or APP_URL) must be configured in production.");
  }
  return base.replace(/\/+$/, "");
}

/**
 * Non-blocking post-commit onboarding dispatch for login-enabled roles.
 *
 * Security Invariants:
 * 1. Never logs plaintext temporary passwords in console output or errors.
 * 2. Skips non-login support roles (`mappedRole: "STAFF"`).
 * 3. Uses Meta-approved WhatsApp template payloads to avoid #131047 outside 24h CSW.
 * 4. Catches all provider exceptions so SMS/WhatsApp downtime never rolls back DB writes.
 */
export async function dispatchRoleOnboardingCredentials(
  input: RoleOnboardingDispatchInput,
): Promise<RoleOnboardingDispatchResult> {
  const baseUrl = resolveAppBaseUrl(input.baseUrl);
  const installUrl = getRolePwaInstallUrl(input.role, baseUrl);
  const maskedMobile = maskMobileNumber(input.mobile);

  // Skip non-login support roles
  if (!isLoginEnabledStaffRole(input.role)) {
    return {
      sms: "skipped",
      whatsapp: "skipped",
      installUrl,
      maskedMobile,
    };
  }

  const digits = (input.mobile || "").replace(/\D/g, "");
  if (digits.length < 10) {
    return {
      sms: "skipped",
      whatsapp: "skipped",
      installUrl,
      maskedMobile: null,
      smsError: "No valid mobile number provided.",
      whatsappError: "No valid mobile number provided.",
    };
  }

  const formattedMobile = normalizeIndianMobile(input.mobile || "");
  const messageBody =
    `Welcome to ${input.schoolName}!\n` +
    `Role: ${input.roleTitle}\n` +
    `Login: ${input.loginId}\n` +
    `Temp Password: ${input.tempPassword}\n` +
    `Install & Open App: ${installUrl}\n` +
    `Please change your password on first login.`;

  const templateName =
    process.env.WHATSAPP_ONBOARDING_TEMPLATE || "staff_onboarding_credentials";

  let smsState: ChannelDeliveryState = "skipped";
  let whatsappState: ChannelDeliveryState = "skipped";
  let smsError: string | undefined;
  let whatsappError: string | undefined;

  // Dispatch SMS + WhatsApp in parallel; swallow provider failures cleanly
  const [smsOutcome, waOutcome] = await Promise.allSettled([
    sendSMSWithStatus(formattedMobile, messageBody),
    sendWhatsAppMessage({
      to: formattedMobile,
      text: messageBody,
      templateName,
      templateVariables: [
        input.recipientName,
        input.schoolName,
        input.roleTitle,
        input.loginId,
        input.tempPassword,
        installUrl,
      ],
    }),
  ]);

  if (smsOutcome.status === "fulfilled") {
    if (smsOutcome.value.delivered) {
      smsState = "sent";
    } else if (smsOutcome.value.unconfigured) {
      smsState = "skipped";
      smsError = smsOutcome.value.error || "SMS gateway not configured.";
    } else {
      smsState = "failed";
      smsError = smsOutcome.value.error || "SMS delivery failed.";
    }
  } else {
    smsState = "failed";
    smsError = smsOutcome.reason?.message || "SMS dispatch error.";
  }

  if (waOutcome.status === "fulfilled") {
    if (waOutcome.value.delivered) {
      whatsappState = "sent";
    } else if (waOutcome.value.unconfigured) {
      whatsappState = "skipped";
      whatsappError = waOutcome.value.error || "WhatsApp API not configured.";
    } else {
      whatsappState = "failed";
      whatsappError = waOutcome.value.error || "WhatsApp delivery failed.";
    }
  } else {
    whatsappState = "failed";
    whatsappError = waOutcome.reason?.message || "WhatsApp dispatch error.";
  }

  // Safe redacted audit/telemetry log — NEVER prints tempPassword or full mobile
  console.info(
    `[roleOnboardingDispatch] role=${input.role} mobile=${maskedMobile} sms=${smsState} whatsapp=${whatsappState}`,
  );

  return {
    sms: smsState,
    whatsapp: whatsappState,
    installUrl,
    maskedMobile,
    smsError,
    whatsappError,
  };
}
