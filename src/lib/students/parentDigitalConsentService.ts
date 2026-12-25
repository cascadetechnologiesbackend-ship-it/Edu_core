import crypto from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  academicYears,
  apaarConsentRecords,
  auditLogs,
  classes,
  schools,
  sections,
  studentFamilyMembers,
  students,
  users,
} from "@schoolmitra/database/schema";
import {
  parentRequestApaarOtpSchema,
  parentSubmitDigitalApaarConsentSchema,
  type ParentApaarConsentIntent,
  type ParentRequestApaarOtpInput,
  type ParentSubmitDigitalApaarConsentInput,
} from "@schoolmitra/validators";
import { withTenant, type TenantTransaction } from "../tenant";
import { decryptData } from "../encryption";
import { getJwtSecret } from "../auth/jwtSecret";
import { sendSMS } from "../sms";
import { sendEmail } from "../email";
import { uploadBufferToS3 } from "../storage";
import { scanContentForPII } from "../pii/scanEnforcement";
import { evaluateStudentComplianceState } from "./complianceStateMachine";

export const PARENT_MISMATCH_FLAG_PREFIX = "[PARENT_MISMATCH_FLAG]";
export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_RESEND_COOLDOWN_MS = 45 * 1000; // 45 seconds
export const OTP_MAX_PER_HOUR = 5;
export const OTP_MAX_ATTEMPTS = 5;
export const MAX_IN_MEMORY_OTP_ENTRIES = 5000;

export interface ParentActor {
  userId: string;
  email: string;
  role: string;
  name?: string | null;
}

export interface ParentAuditContext {
  ipAddress?: string | undefined;
  userAgent?: string | undefined;
}

interface OtpRecord {
  hmacHex: string;
  expiresAt: number;
  attempts: number;
}

interface RateRecord {
  lastSentAt: number;
  sentTimestamps: number[];
}

const gStore = globalThis as unknown as {
  __parentApaarOtpStore?: Map<string, OtpRecord>;
  __parentApaarRateStore?: Map<string, RateRecord>;
};

function getOtpMap(): Map<string, OtpRecord> {
  if (!gStore.__parentApaarOtpStore) {
    gStore.__parentApaarOtpStore = new Map();
  }
  if (gStore.__parentApaarOtpStore.size > MAX_IN_MEMORY_OTP_ENTRIES) {
    const now = Date.now();
    for (const [k, v] of gStore.__parentApaarOtpStore.entries()) {
      if (v.expiresAt <= now) gStore.__parentApaarOtpStore.delete(k);
    }
  }
  return gStore.__parentApaarOtpStore;
}

function getRateMap(): Map<string, RateRecord> {
  if (!gStore.__parentApaarRateStore) {
    gStore.__parentApaarRateStore = new Map();
  }
  return gStore.__parentApaarRateStore;
}

/** Testing helper to clear in-memory OTP/rate state cleanly between test cases. */
export function __resetParentApaarOtpStoresForTest(): void {
  gStore.__parentApaarOtpStore?.clear();
  gStore.__parentApaarRateStore?.clear();
}

export function escapeHtml(raw: string | null | undefined): string {
  if (!raw) return "";
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) ?? "";
  } catch {
    return "";
  }
}

function maskMobile(mobile: string): string {
  const digits = mobile.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  return `${"X".repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
}

function maskEmail(email: string): string {
  const trimmed = email.trim();
  const [local, domain] = trimmed.split("@");
  if (!local || !domain) return "***";
  const prefix = local.slice(0, 1);
  return `${prefix}***@${domain}`;
}

/**
 * Keyed, context-bound HMAC-SHA256 OTP hash preventing offline inversion
 * and cross-ward / cross-intent replay attacks.
 */
export function computeBoundApaarOtpHmac(params: {
  schoolId: string;
  userId: string;
  studentId: string;
  intent: ParentApaarConsentIntent;
  otp: string;
}): string {
  const msg = `apaar-otp:${params.schoolId}:${params.userId}:${params.studentId}:${params.intent}:${params.otp}`;
  return crypto
    .createHmac("sha256", getJwtSecret())
    .update(msg)
    .digest("hex");
}

function verifyBoundOtpHmac(expectedHex: string, candidateHex: string): boolean {
  const a = Buffer.from(expectedHex, "hex");
  const b = Buffer.from(candidateHex, "hex");
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export function stripParentMismatchFlag(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const cleaned = notes
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith(PARENT_MISMATCH_FLAG_PREFIX))
    .join("\n")
    .trim();
  return cleaned || null;
}

export function applyParentMismatchFlag(
  existingNotes: string | null | undefined,
  flagNote: string,
): string {
  const base = stripParentMismatchFlag(existingNotes);
  const line = `${PARENT_MISMATCH_FLAG_PREFIX} ${flagNote.trim()}`;
  return base ? `${base}\n${line}` : line;
}

export function hasParentMismatchFlagInNotes(notes: string | null | undefined): boolean {
  if (!notes) return false;
  return notes
    .split(/\r?\n/)
    .some((line) => line.trim().startsWith(PARENT_MISMATCH_FLAG_PREFIX));
}

function choiceToIntent(
  choice: "GRANTED" | "OPTED_OUT" | "WITHDRAWN",
): ParentApaarConsentIntent {
  if (choice === "GRANTED") return "GRANT";
  if (choice === "OPTED_OUT") return "OPT_OUT";
  return "WITHDRAW";
}

function formatIstTimestamp(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).format(date);
}

/**
 * Strictly asserts that the authenticated user is a linked parent/guardian
 * of the target student inside the current tenant transaction.
 */
export async function assertParentOwnsWard(
  tx: TenantTransaction,
  schoolId: string,
  userId: string,
  studentId: string,
): Promise<{ relationship: "FATHER" | "MOTHER" | "LEGAL_GUARDIAN"; guardianName: string }> {
  const student = await tx.query.students.findFirst({
    where: and(
      eq(students.id, studentId),
      eq(students.schoolId, schoolId),
      isNull(students.deletedAt),
    ),
    columns: { id: true, primaryParentUserId: true },
  });
  if (!student) {
    throw new Error("NOT_FOUND: Student not found.");
  }

  const familyLink = await tx.query.studentFamilyMembers.findFirst({
    where: and(
      eq(studentFamilyMembers.schoolId, schoolId),
      eq(studentFamilyMembers.studentId, studentId),
      eq(studentFamilyMembers.userId, userId),
    ),
    columns: { relation: true, nameEncrypted: true },
  });

  if (!familyLink && student.primaryParentUserId !== userId) {
    throw new Error("FORBIDDEN: You are not linked to this student record.");
  }

  const relRaw = String(familyLink?.relation || "").toUpperCase();
  const relationship: "FATHER" | "MOTHER" | "LEGAL_GUARDIAN" =
    relRaw === "FATHER"
      ? "FATHER"
      : relRaw === "MOTHER"
        ? "MOTHER"
        : "LEGAL_GUARDIAN";
  const guardianName = safeDecrypt(familyLink?.nameEncrypted).trim() || "Verified Guardian";

  return { relationship, guardianName };
}

function buildStampedAnnexure1ReceiptHtml(params: {
  refId: string;
  schoolName: string;
  schoolUdiseCode: string | null;
  studentName: string;
  admissionNumber: string;
  classLabel: string;
  dob: string;
  gender: string;
  guardianName: string;
  relationship: string;
  maskedChannel: string;
  choice: "GRANTED" | "OPTED_OUT" | "WITHDRAWN";
  detailsMatchConfirmed: boolean;
  mismatchNote: string | null;
  istTimestamp: string;
  pqcDigestHex: string | null;
}): string {
  const choiceLabelEn =
    params.choice === "GRANTED"
      ? "OPTION A — Consent Granted for APAAR ID Generation"
      : params.choice === "OPTED_OUT"
        ? "OPTION B — Declined / Opted Out (Zero Penalty)"
        : "WITHDRAWN — Prior Consent Withdrawn";
  const choiceLabelHi =
    params.choice === "GRANTED"
      ? "विकल्प A — APAAR आईडी निर्माण हेतु सहमति प्रदान की गई"
      : params.choice === "OPTED_OUT"
        ? "विकल्प B — असहमति / ऑप्ट-आउट (कोई दंड नहीं)"
        : "सहमति वापस ली गई";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>MoE Annexure-1 Digital Consent Receipt — ${escapeHtml(params.refId)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; max-width: 780px; margin: 24px auto; padding: 24px; line-height: 1.5; }
  .card { border: 1px solid #d1d5db; border-radius: 12px; padding: 24px; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .sub { font-size: 12px; color: #4b5563; margin: 0 0 18px; }
  .badge { display: inline-block; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0 18px; font-size: 13px; }
  td { padding: 8px 10px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  td.k { width: 38%; color: #4b5563; font-weight: 600; }
  .note { background: #fffbeb; border: 1px solid #fcd34d; padding: 10px 12px; border-radius: 8px; font-size: 12px; margin-top: 12px; }
  .foot { margin-top: 20px; font-size: 11px; color: #6b7280; border-top: 1px dashed #d1d5db; padding-top: 12px; word-break: break-all; }
</style>
</head>
<body>
  <div class="card">
    <h1>MoE Annexure-1 — Digital APAAR Consent Receipt</h1>
    <p class="sub">${escapeHtml(params.schoolName)}${params.schoolUdiseCode ? ` · UDISE+ ${escapeHtml(params.schoolUdiseCode)}` : ""} · DPDP Act 2023 Verifiable Parental Consent</p>
    <div class="badge">${escapeHtml(choiceLabelEn)}<br />${escapeHtml(choiceLabelHi)}</div>
    <table>
      <tr><td class="k">Reference ID</td><td>${escapeHtml(params.refId)}</td></tr>
      <tr><td class="k">Student Name</td><td>${escapeHtml(params.studentName)}</td></tr>
      <tr><td class="k">Admission Number</td><td>${escapeHtml(params.admissionNumber)}</td></tr>
      <tr><td class="k">Class / Section</td><td>${escapeHtml(params.classLabel)}</td></tr>
      <tr><td class="k">Date of Birth / Gender</td><td>${escapeHtml(params.dob)} · ${escapeHtml(params.gender)}</td></tr>
      <tr><td class="k">Guardian Name &amp; Relation</td><td>${escapeHtml(params.guardianName)} (${escapeHtml(params.relationship)})</td></tr>
      <tr><td class="k">Verification Method</td><td>Parent PWA 6-Digit OTP (${escapeHtml(params.maskedChannel)})</td></tr>
      <tr><td class="k">Timestamp (IST)</td><td>${escapeHtml(params.istTimestamp)}</td></tr>
      <tr><td class="k">Aadhaar Details Match</td><td>${params.detailsMatchConfirmed ? "Confirmed matching by guardian" : "Mismatch flagged for school clerk review"}</td></tr>
    </table>
    ${params.mismatchNote ? `<div class="note"><strong>Correction Note for School Clerk:</strong> ${escapeHtml(params.mismatchNote)}</div>` : ""}
    <div class="foot">
      This receipt records verifiable parental consent under Section 9 of the Digital Personal Data Protection Act, 2023. No Aadhaar number is stored in this receipt. Parents may withdraw consent at any time via the SchoolMitra Parent App.
      ${params.pqcDigestHex ? `<br /><strong>PQC Hybrid Signature SHA-512 Digest:</strong> ${escapeHtml(params.pqcDigestHex)}` : ""}
    </div>
  </div>
</body>
</html>`;
}

export async function getWardApaarConsentStatusForParent(
  schoolId: string,
  actor: ParentActor,
  studentId: string,
) {
  if (actor.role !== "PARENT") {
    throw new Error("FORBIDDEN: Only linked parent accounts may access APAAR consent.");
  }

  return await withTenant(schoolId, async (tx) => {
    await assertParentOwnsWard(tx, schoolId, actor.userId, studentId);

    const stu = await tx.query.students.findFirst({
      where: and(
        eq(students.id, studentId),
        eq(students.schoolId, schoolId),
        isNull(students.deletedAt),
      ),
    });
    if (!stu) throw new Error("NOT_FOUND: Student not found.");

    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { name: true, udiseCode: true },
    });
    const cls = stu.currentClassId
      ? await tx.query.classes.findFirst({
          where: eq(classes.id, stu.currentClassId),
          columns: { displayName: true },
        })
      : null;
    const sec = stu.currentSectionId
      ? await tx.query.sections.findFirst({
          where: eq(sections.id, stu.currentSectionId),
          columns: { name: true },
        })
      : null;

    const latestConsent = await tx.query.apaarConsentRecords.findFirst({
      where: and(
        eq(apaarConsentRecords.schoolId, schoolId),
        eq(apaarConsentRecords.studentId, studentId),
      ),
      orderBy: [desc(apaarConsentRecords.createdAt), desc(apaarConsentRecords.id)],
    });

    const fullName = [
      safeDecrypt(stu.firstNameEncrypted),
      safeDecrypt(stu.lastNameEncrypted),
    ]
      .filter(Boolean)
      .join(" ")
      .trim();

    return {
      studentId: stu.id,
      studentName: fullName || "Student",
      admissionNumber: stu.admissionNumber,
      dateOfBirth: stu.dateOfBirth ? stu.dateOfBirth.toISOString().slice(0, 10) : "",
      gender: stu.gender,
      classLabel: cls ? `${cls.displayName}${sec ? ` — ${sec.name}` : ""}` : "Not Assigned",
      schoolName: school?.name || "School",
      schoolUdiseCode: school?.udiseCode ?? null,
      penStatus: stu.penStatus,
      apaarIdStatus: stu.apaarIdStatus,
      apaarConsentStatus:
        latestConsent?.consentChoice === "WITHDRAWN"
          ? "WITHDRAWN"
          : stu.apaarConsentStatus,
      apaarIdMasked: stu.apaarId ? `XXXX-XXXX-${stu.apaarId.slice(-4)}` : null,
      hasMismatchFlag: hasParentMismatchFlagInNotes(stu.apaarNotes),
      hasSignedReceipt: Boolean(stu.apaarConsentFormUrl || latestConsent?.signedDocumentS3Key),
      latestConsentAt: latestConsent?.createdAt
        ? latestConsent.createdAt.toISOString()
        : null,
      latestConsentChoice: latestConsent?.consentChoice ?? null,
      latestConsentChannel: latestConsent?.signedPlace?.startsWith("PARENT_PWA_OTP:")
        ? ("PARENT_PWA_OTP" as const)
        : latestConsent
          ? ("PAPER" as const)
          : null,
      latestRefId: latestConsent?.signedPlace?.startsWith("PARENT_PWA_OTP:")
        ? latestConsent.signedPlace.replace("PARENT_PWA_OTP:", "")
        : null,
    };
  });
}

export async function requestApaarConsentOtpForParent(
  schoolId: string,
  actor: ParentActor,
  rawInput: ParentRequestApaarOtpInput,
) {
  if (actor.role !== "PARENT") {
    throw new Error("FORBIDDEN: Only linked parent accounts may request APAAR consent OTP.");
  }
  const input = parentRequestApaarOtpSchema.parse(rawInput);

  // Verify ward ownership & resolve verified guardian contact inside tenant tx
  const contact = await withTenant(schoolId, async (tx) => {
    await assertParentOwnsWard(tx, schoolId, actor.userId, input.studentId);
    const u = await tx.query.users.findFirst({
      where: eq(users.id, actor.userId),
      columns: { mobileEncrypted: true, email: true },
    });
    return {
      mobile: safeDecrypt(u?.mobileEncrypted).trim(),
      email: (u?.email || actor.email || "").trim(),
    };
  });

  if (!contact.mobile && !contact.email) {
    throw new Error(
      "BAD_REQUEST: No registered mobile or email found on your guardian account. Please update your contact details at the school office or use the paper Annexure-1 form.",
    );
  }

  // Enforce 45s resend cooldown + 5/hour cap per (userId, studentId)
  const now = Date.now();
  const rateKey = `${schoolId}:${actor.userId}:${input.studentId}`;
  const rateMap = getRateMap();
  const prev = rateMap.get(rateKey) || { lastSentAt: 0, sentTimestamps: [] };
  const recentWindow = prev.sentTimestamps.filter((ts) => now - ts < 60 * 60 * 1000);

  if (prev.lastSentAt > 0 && now - prev.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
    const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - prev.lastSentAt)) / 1000);
    throw new Error(
      `TOO_MANY_REQUESTS: Please wait ${waitSec} seconds before requesting another verification code.`,
    );
  }
  if (recentWindow.length >= OTP_MAX_PER_HOUR) {
    throw new Error(
      "TOO_MANY_REQUESTS: Hourly OTP limit reached (5 per hour). Please try again later.",
    );
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  const hmacHex = computeBoundApaarOtpHmac({
    schoolId,
    userId: actor.userId,
    studentId: input.studentId,
    intent: input.intent,
    otp,
  });

  const otpKey = `${schoolId}:${actor.userId}:${input.studentId}:${input.intent}`;
  getOtpMap().set(otpKey, {
    hmacHex,
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
  });

  recentWindow.push(now);
  rateMap.set(rateKey, { lastSentAt: now, sentTimestamps: recentWindow });

  const intentLabel =
    input.intent === "GRANT"
      ? "APAAR consent"
      : input.intent === "OPT_OUT"
        ? "APAAR opt-out"
        : "APAAR consent withdrawal";

  let channel: "SMS" | "EMAIL" = "SMS";
  let maskedTarget = "";

  if (contact.mobile) {
    const sent = await sendSMS(
      contact.mobile.startsWith("+") ? contact.mobile : `+91${contact.mobile.replace(/\D/g, "")}`,
      `SchoolMitra verification code for ${intentLabel}: ${otp}. Valid for 5 minutes. Do not share.`,
    );
    if (sent) {
      channel = "SMS";
      maskedTarget = maskMobile(contact.mobile);
    } else if (contact.email) {
      await sendEmail({
        to: contact.email,
        subject: `Verification Code — ${intentLabel}`,
        text: `Your SchoolMitra verification code for ${intentLabel} is: ${otp}. It expires in 5 minutes.`,
      });
      channel = "EMAIL";
      maskedTarget = maskEmail(contact.email);
    } else {
      throw new Error("BAD_REQUEST: Unable to deliver verification code right now.");
    }
  } else {
    await sendEmail({
      to: contact.email,
      subject: `Verification Code — ${intentLabel}`,
      text: `Your SchoolMitra verification code for ${intentLabel} is: ${otp}. It expires in 5 minutes.`,
    });
    channel = "EMAIL";
    maskedTarget = maskEmail(contact.email);
  }

  return {
    success: true as const,
    channel,
    maskedTarget,
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    resendCooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
  };
}

export async function submitDigitalApaarConsentForParent(
  schoolId: string,
  actor: ParentActor,
  rawInput: ParentSubmitDigitalApaarConsentInput,
  auditCtx?: ParentAuditContext,
) {
  if (actor.role !== "PARENT") {
    throw new Error("FORBIDDEN: Only linked parent accounts may submit APAAR consent.");
  }
  const input = parentSubmitDigitalApaarConsentSchema.parse(rawInput);

  // 1. Validate keyed, context-bound OTP (blocks cross-ward & cross-intent replay)
  const intent = choiceToIntent(input.choice);
  const otpKey = `${schoolId}:${actor.userId}:${input.studentId}:${intent}`;
  const otpMap = getOtpMap();
  const stored = otpMap.get(otpKey);
  if (!stored || stored.expiresAt <= Date.now()) {
    otpMap.delete(otpKey);
    throw new Error("BAD_REQUEST: Verification code expired or not found. Please request a new code.");
  }
  if (stored.attempts >= OTP_MAX_ATTEMPTS) {
    otpMap.delete(otpKey);
    throw new Error("BAD_REQUEST: Too many incorrect attempts. Please request a new verification code.");
  }

  const candidateHex = computeBoundApaarOtpHmac({
    schoolId,
    userId: actor.userId,
    studentId: input.studentId,
    intent,
    otp: input.otp,
  });

  if (!verifyBoundOtpHmac(stored.hmacHex, candidateHex)) {
    stored.attempts += 1;
    if (stored.attempts >= OTP_MAX_ATTEMPTS) {
      otpMap.delete(otpKey);
      throw new Error("BAD_REQUEST: Too many incorrect attempts. Please request a new verification code.");
    }
    throw new Error("BAD_REQUEST: Invalid verification code.");
  }

  // Consume OTP immediately (single-use)
  otpMap.delete(otpKey);

  // 2. Fail-closed DPDP PII scan on mismatchNote (never accept Aadhaar/phone/email digits)
  const cleanNote = input.mismatchNote?.trim() || "";
  if (cleanNote) {
    const scan = await scanContentForPII({
      schoolId,
      actorUserId: actor.userId,
      surface: "parent_apaar_mismatch_note",
      sourceTable: "students",
      sourceId: input.studentId,
      text: cleanNote,
    });
    if (
      scan.hasPII ||
      scan.riskLevel === "HIGH" ||
      scan.riskLevel === "CRITICAL"
    ) {
      throw new Error(
        "BAD_REQUEST: Do not enter Aadhaar, phone, email, or bank numbers in the correction note. Briefly describe what needs fixing (e.g., 'Spelling of surname differs').",
      );
    }
  }

  // 3. Persist immutable ledger row, update student state, generate receipt
  const refId = `APR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const now = new Date();
  const istTimestamp = formatIstTimestamp(now);
  const todayIso = now.toISOString().slice(0, 10);

  const txResult = await withTenant(schoolId, async (tx) => {
    const { relationship, guardianName } = await assertParentOwnsWard(
      tx,
      schoolId,
      actor.userId,
      input.studentId,
    );

    const stu = await tx.query.students.findFirst({
      where: and(
        eq(students.id, input.studentId),
        eq(students.schoolId, schoolId),
        isNull(students.deletedAt),
      ),
    });
    if (!stu) throw new Error("NOT_FOUND: Student not found.");

    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { name: true, udiseCode: true },
    });
    const cls = stu.currentClassId
      ? await tx.query.classes.findFirst({
          where: eq(classes.id, stu.currentClassId),
          columns: { displayName: true },
        })
      : null;
    const sec = stu.currentSectionId
      ? await tx.query.sections.findFirst({
          where: eq(sections.id, stu.currentSectionId),
          columns: { name: true },
        })
      : null;
    const ay = stu.academicYearId
      ? await tx.query.academicYears.findFirst({
          where: eq(academicYears.id, stu.academicYearId),
          columns: { id: true },
        })
      : null;
    const u = await tx.query.users.findFirst({
      where: eq(users.id, actor.userId),
      columns: { mobileEncrypted: true, email: true },
    });

    const mobile = safeDecrypt(u?.mobileEncrypted).trim();
    const maskedChannel = mobile ? maskMobile(mobile) : maskEmail(u?.email || actor.email);

    const dbChoice: "OPTION_A_CONSENT" | "OPTION_B_REFUSED" | "WITHDRAWN" =
      input.choice === "GRANTED"
        ? "OPTION_A_CONSENT"
        : input.choice === "OPTED_OUT"
          ? "OPTION_B_REFUSED"
          : "WITHDRAWN";

    const nextApaarConsentStatus: "GRANTED" | "OPTED_OUT" =
      input.choice === "GRANTED" ? "GRANTED" : "OPTED_OUT";
    const displayConsentStatus: "GRANTED" | "OPTED_OUT" | "WITHDRAWN" =
      input.choice;

    // Post-generation withdrawal safety: NEVER erase historical apaarId
    let nextApaarIdStatus = stu.apaarIdStatus;
    if (input.choice === "WITHDRAWN") {
      if (stu.apaarIdStatus !== "GENERATED" && stu.apaarIdStatus !== "MANUAL_OVERRIDE") {
        nextApaarIdStatus = "WITHDRAWN";
      }
    } else if (input.choice === "OPTED_OUT") {
      if (stu.apaarIdStatus !== "GENERATED") {
        nextApaarIdStatus = "CONSENT_REFUSED";
      }
    } else if (!input.detailsMatchConfirmed) {
      // Keep student in "2 · Consent & Match" until clerk resolves parity
      if (stu.apaarIdStatus !== "GENERATED") {
        nextApaarIdStatus = "DEMOGRAPHIC_MISMATCH";
      }
    } else {
      const evaluated = evaluateStudentComplianceState({
        admissionType: stu.admissionType,
        fullName: [safeDecrypt(stu.firstNameEncrypted), safeDecrypt(stu.lastNameEncrypted)]
          .filter(Boolean)
          .join(" ")
          .trim(),
        dob: stu.dateOfBirth ? stu.dateOfBirth.toISOString().slice(0, 10) : null,
        gender: stu.gender,
        hasAadhaar: stu.hasAadhaar,
        nameAsPerAadhaar: safeDecrypt(stu.nameAsPerAadhaar) || null,
        dobAsPerAadhaar: safeDecrypt(stu.dobAsPerAadhaar) || null,
        genderAsPerAadhaar: stu.genderAsPerAadhaar,
        penNumber: stu.penNumber,
        udiseTransferStatus: stu.udiseTransferStatus,
        apaarConsentStatus: "GRANTED",
        apaarId: stu.apaarId,
        currentApaarIdStatus: stu.apaarIdStatus,
      });
      nextApaarIdStatus = evaluated.apaarIdStatus;
    }

    // Preserve existing notes; add/clear [PARENT_MISMATCH_FLAG] cleanly
    let nextNotes = stu.apaarNotes ?? null;
    if (input.choice === "GRANTED" && !input.detailsMatchConfirmed) {
      nextNotes = applyParentMismatchFlag(
        nextNotes,
        cleanNote || "Parent indicated Name/DOB/Gender does not match Aadhaar.",
      );
    } else if (input.detailsMatchConfirmed) {
      nextNotes = stripParentMismatchFlag(nextNotes);
    }

    const s3Key = `${schoolId}/students/${stu.id}/apaar/annexure1-${refId}.html`;
    const studentName = [
      safeDecrypt(stu.firstNameEncrypted),
      safeDecrypt(stu.lastNameEncrypted),
    ]
      .filter(Boolean)
      .join(" ")
      .trim();

    const receiptHtml = buildStampedAnnexure1ReceiptHtml({
      refId,
      schoolName: school?.name || "School",
      schoolUdiseCode: school?.udiseCode ?? null,
      studentName: studentName || "Student",
      admissionNumber: stu.admissionNumber,
      classLabel: cls ? `${cls.displayName}${sec ? ` — ${sec.name}` : ""}` : "Not Assigned",
      dob: stu.dateOfBirth ? stu.dateOfBirth.toISOString().slice(0, 10) : "",
      gender: stu.gender,
      guardianName,
      relationship,
      maskedChannel,
      choice: input.choice,
      detailsMatchConfirmed: input.detailsMatchConfirmed,
      mismatchNote: input.detailsMatchConfirmed ? null : cleanNote || "Details flagged for review.",
      istTimestamp,
      pqcDigestHex: null,
    });

    await tx.insert(apaarConsentRecords).values({
      schoolId,
      studentId: stu.id,
      academicYearId: ay?.id || stu.academicYearId,
      consentChoice: dbChoice,
      thirdPartyServicesOptIn: false,
      isSelfConsent: false,
      consentingGuardianName: guardianName,
      guardianRelationship: relationship,
      guardianIdType: "OTHER",
      guardianIdLast4: null,
      bilingualLanguageCode: input.locale || "en",
      signedAt: todayIso,
      signedPlace: `PARENT_PWA_OTP:${refId}`,
      signedDocumentS3Key: s3Key,
      recordedByUserId: actor.userId,
      withdrawnAt: input.choice === "WITHDRAWN" ? now : null,
      withdrawalReason:
        input.choice === "WITHDRAWN"
          ? cleanNote || "Withdrawn digitally by guardian via Parent PWA"
          : null,
    });

    await tx
      .update(students)
      .set({
        apaarConsentStatus: nextApaarConsentStatus,
        apaarConsentDate: now,
        apaarConsentFormUrl: s3Key,
        apaarIdStatus: nextApaarIdStatus,
        apaarNotes: nextNotes,
        updatedAt: now,
      })
      .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

    // Redacted audit log — zero plaintext PII
    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "apaar_consent_records",
      recordId: stu.id,
      purposeId: "apaar_consent",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "ParentPWA",
      metadata: {
        event: `PARENT_DIGITAL_APAAR_${input.choice}`,
        channel: "PARENT_PWA_OTP",
        refId,
        detailsMatchConfirmed: input.detailsMatchConfirmed,
        hasMismatchNote: Boolean(cleanNote),
        preservedExistingApaarId: Boolean(
          input.choice === "WITHDRAWN" && stu.apaarId,
        ),
      },
    });

    return {
      s3Key,
      receiptHtml,
      apaarConsentStatus: displayConsentStatus,
      apaarIdStatus: nextApaarIdStatus,
    };
  });

  // Upload receipt outside the DB transaction (automatically PQC-encrypted if flag enabled)
  await uploadBufferToS3(
    txResult.s3Key,
    Buffer.from(txResult.receiptHtml, "utf8"),
    "text/html; charset=utf-8",
  );

  return {
    success: true as const,
    refId,
    choice: input.choice,
    apaarConsentStatus: txResult.apaarConsentStatus,
    apaarIdStatus: txResult.apaarIdStatus,
    timestampIst: istTimestamp,
    receiptDownloadUrl: `/api/students/${encodeURIComponent(input.studentId)}/annexure-1-pdf`,
  };
}
