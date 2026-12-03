import { sendSMS, sendSMSWithStatus } from "./sms";
import { sendWhatsAppMessage } from "./whatsapp";

export interface ParentWelcomePayload {
  parentEmail: string;
  parentMobile: string;
  parentName?: string;
  studentName: string;
  admissionNumber: string;
  portalUrl: string;
  defaultPassword: string;
}

export interface ParentWelcomeDeliveryResult {
  whatsapp: { delivered: boolean; unconfigured?: boolean; error?: string };
  sms: { delivered: boolean; unconfigured?: boolean; error?: string };
}

/**
 * Dispatches Parent Portal welcome credentials via WhatsApp and/or SMS
 * based on PARENT_WELCOME_CHANNEL (WHATSAPP | SMS | BOTH).
 */
export async function sendParentWelcomeNotification(
  payload: ParentWelcomePayload
): Promise<ParentWelcomeDeliveryResult> {
  const channel = (process.env.PARENT_WELCOME_CHANNEL || "BOTH").toUpperCase();
  const greeting = payload.parentName ? `Dear ${payload.parentName},` : "Dear Parent,";
  const message =
    `${greeting}\n` +
    `Welcome to SchoolMitra! ${payload.studentName} has been enrolled (Admission No: ${payload.admissionNumber}).\n` +
    `Parent Portal: ${payload.portalUrl}\n` +
    `Email / Username: ${payload.parentEmail}\n` +
    `Mobile: ${payload.parentMobile}\n` +
    `Default Password: ${payload.defaultPassword}\n` +
    `Please change your password after logging in.`;

  const result: ParentWelcomeDeliveryResult = {
    whatsapp: { delivered: false, unconfigured: true },
    sms: { delivered: false, unconfigured: true },
  };

  if (channel === "WHATSAPP" || channel === "BOTH") {
    const wa = await sendWhatsAppMessage({
      to: payload.parentMobile,
      text: message,
    });
    result.whatsapp = {
      delivered: wa.delivered,
      ...(wa.unconfigured !== undefined ? { unconfigured: wa.unconfigured } : {}),
      ...(wa.error ? { error: wa.error } : {}),
    };
  }

  if (channel === "SMS" || channel === "BOTH") {
    const delivered = await sendSMS(payload.parentMobile, message);
    result.sms = {
      delivered,
    };
  }

  return result;
}

export interface StaffWelcomePayload {
  staffName: string;
  staffEmail: string;
  staffMobile?: string;
  schoolName: string;
  roleDisplayName: string;
  portalUrl: string;
  tempPassword: string;
}

export interface StaffWelcomeDeliveryResult {
  whatsapp: { delivered: boolean; unconfigured?: boolean; error?: string };
  sms: { delivered: boolean; unconfigured?: boolean; error?: string };
}

/**
 * Dispatches Institutional Steward / Staff welcome credentials via WhatsApp & DLT SMS.
 * Never blocks appointment if an external messaging channel is unconfigured.
 */
export async function sendStaffWelcomeNotification(
  payload: StaffWelcomePayload,
): Promise<StaffWelcomeDeliveryResult> {
  const channel = (process.env.STAFF_WELCOME_CHANNEL || process.env.PARENT_WELCOME_CHANNEL || "BOTH").toUpperCase();
  const message =
    `Dear ${payload.staffName},\n` +
    `You have been appointed as ${payload.roleDisplayName} at ${payload.schoolName}.\n` +
    `Portal: ${payload.portalUrl}\n` +
    `Email / Username: ${payload.staffEmail}\n` +
    `Temporary Password: ${payload.tempPassword}\n` +
    `You will be prompted to set a personal password and Authenticator 2FA on first sign-in.`;

  const result: StaffWelcomeDeliveryResult = {
    whatsapp: { delivered: false, unconfigured: true },
    sms: { delivered: false, unconfigured: true },
  };

  if (!payload.staffMobile) {
    return result;
  }

  if (channel === "WHATSAPP" || channel === "BOTH") {
    const wa = await sendWhatsAppMessage({
      to: payload.staffMobile,
      text: message,
    });
    result.whatsapp = {
      delivered: wa.delivered,
      ...(wa.unconfigured !== undefined ? { unconfigured: wa.unconfigured } : {}),
      ...(wa.error ? { error: wa.error } : {}),
    };
  }

  if (channel === "SMS" || channel === "BOTH") {
    const smsRes = await sendSMSWithStatus(
      payload.staffMobile,
      message,
      process.env.SMS_DLT_STAFF_WELCOME_TEMPLATE_ID
        ? { templateId: process.env.SMS_DLT_STAFF_WELCOME_TEMPLATE_ID }
        : undefined,
    );
    result.sms = {
      delivered: smsRes.delivered,
      ...(smsRes.unconfigured !== undefined ? { unconfigured: smsRes.unconfigured } : {}),
      ...(smsRes.error ? { error: smsRes.error } : {}),
    };
  }

  return result;
}
