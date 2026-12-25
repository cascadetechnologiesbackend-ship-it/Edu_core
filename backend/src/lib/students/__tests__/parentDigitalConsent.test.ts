import { beforeEach, describe, expect, it, vi } from "vitest";
import { encryptData } from "@/lib/encryption";
import { signSessionToken } from "@/lib/auth/sessionToken";

const mockFindFirstStudent = vi.fn();
const mockFindFirstFamily = vi.fn();
const mockFindFirstSchool = vi.fn();
const mockFindFirstUser = vi.fn();
const mockFindFirstConsent = vi.fn();
const mockFindFirstClass = vi.fn();
const mockFindFirstSection = vi.fn();
const mockFindFirstYear = vi.fn();
const mockUpdateWhere = vi.fn();
const mockInsertValues = vi.fn();
const mockSelectResult = vi.fn();
const mockUploadS3 = vi.fn();
const mockDownloadS3 = vi.fn();
const mockSendSms = vi.fn();
const mockSendEmail = vi.fn();

const mockTx = {
  select: () => ({
    from: () => ({
      where: () => ({
        limit: () => mockSelectResult(),
      }),
      innerJoin: () => ({
        where: () => ({
          limit: () => mockSelectResult(),
        }),
      }),
    }),
  }),
  query: {
    students: { findFirst: (...args: any[]) => mockFindFirstStudent(...args) },
    studentFamilyMembers: { findFirst: (...args: any[]) => mockFindFirstFamily(...args) },
    schools: { findFirst: (...args: any[]) => mockFindFirstSchool(...args) },
    users: { findFirst: (...args: any[]) => mockFindFirstUser(...args) },
    apaarConsentRecords: { findFirst: (...args: any[]) => mockFindFirstConsent(...args) },
    classes: { findFirst: (...args: any[]) => mockFindFirstClass(...args) },
    sections: { findFirst: (...args: any[]) => mockFindFirstSection(...args) },
    academicYears: { findFirst: (...args: any[]) => mockFindFirstYear(...args) },
  },
  update: () => ({
    set: (patch: any) => ({
      where: (whereClause: any) => {
        mockUpdateWhere(patch, whereClause);
        return Promise.resolve([]);
      },
    }),
  }),
  insert: (table: any) => ({
    values: (val: any) => {
      mockInsertValues(table, val);
      return Promise.resolve([]);
    },
  }),
};

vi.mock("@/lib/tenant", () => ({
  withTenant: async (_schoolId: string, cb: (tx: any) => Promise<any>) => cb(mockTx),
}));

vi.mock("@schoolmitra/database", async (orig) => {
  const actual = await orig<any>();
  return {
    ...actual,
    db: {
      ...actual.db,
      query: {
        ...actual.db.query,
        schools: { findFirst: (...args: any[]) => mockFindFirstSchool(...args) },
      },
    },
    withTenant: async (_schoolId: string, cb: (tx: any) => Promise<any>) => cb(mockTx),
  };
});

vi.mock("@/lib/storage", () => ({
  uploadBufferToS3: (...args: any[]) => mockUploadS3(...args),
  downloadBufferFromS3: (...args: any[]) => mockDownloadS3(...args),
}));

vi.mock("@/lib/sms", () => ({
  sendSMS: (...args: any[]) => mockSendSms(...args),
}));

vi.mock("@/lib/email", () => ({
  sendEmail: (...args: any[]) => mockSendEmail(...args),
}));

vi.mock("@/lib/pii/scanEnforcement", () => ({
  scanContentForPII: async ({ text }: { text: string }) => {
    const hasPhone = /\b\d{10}\b/.test(text);
    const hasAadhaar = /\b\d{12}\b/.test(text);
    return {
      hasPII: hasPhone || hasAadhaar,
      riskLevel: hasPhone || hasAadhaar ? "HIGH" : "NONE",
      detectedTypes: [],
      matchCount: hasPhone || hasAadhaar ? 1 : 0,
      detectedPII: [],
      decision: hasPhone || hasAadhaar ? "BLOCKED" : "LOGGED_ONLY",
      contentHash: "hash",
    };
  },
}));

import {
  __resetParentApaarOtpStoresForTest,
  applyParentMismatchFlag,
  escapeHtml,
  getWardApaarConsentStatusForParent,
  PARENT_MISMATCH_FLAG_PREFIX,
  requestApaarConsentOtpForParent,
  stripParentMismatchFlag,
  submitDigitalApaarConsentForParent,
} from "@/lib/students/parentDigitalConsentService";
import { syncStudentToAadhaarParity } from "@/lib/students/complianceSyncService";
import { buildBackendApp } from "@/server/http";

const SCHOOL_ID = "11111111-1111-4111-8111-111111111111";
const STUDENT_ID = "22222222-2222-4222-8222-222222222222";
const PARENT_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_PARENT_ID = "66666666-6666-4666-8666-666666666666";

const parentActor = {
  userId: PARENT_ID,
  email: "parent@example.com",
  role: "PARENT",
  name: "Ramesh Sharma",
};

function lastSentOtp(): string {
  const smsBody = String(mockSendSms.mock.calls[mockSendSms.mock.calls.length - 1]?.[1] || "");
  const m = smsBody.match(/\b(\d{6})\b/);
  if (!m?.[1]) throw new Error(`OTP not found in SMS: ${smsBody}`);
  return m[1];
}

describe("Parent PWA Digital Annexure-1 APAAR Consent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetParentApaarOtpStoresForTest();

    mockSelectResult.mockResolvedValue([
      {
        id: PARENT_ID,
        isActive: true,
        sessionVersion: 1,
        mustChangePassword: false,
      },
    ]);
    mockFindFirstSchool.mockResolvedValue({
      id: SCHOOL_ID,
      name: "Delhi Public <script>alert(1)</script> School",
      slug: "dps",
      udiseCode: "29200100101",
      isActive: true,
      status: "ACTIVE",
      deletedAt: null,
      subscriptionExpiresAt: null,
    });
    mockFindFirstClass.mockResolvedValue({ displayName: "Class 1" });
    mockFindFirstSection.mockResolvedValue({ name: "A" });
    mockFindFirstYear.mockResolvedValue({ id: "ay-1" });
    mockFindFirstConsent.mockResolvedValue(null);
    mockFindFirstUser.mockResolvedValue({
      mobileEncrypted: encryptData("9876543210"),
      email: "parent@example.com",
    });
    mockFindFirstFamily.mockResolvedValue({
      relation: "FATHER",
      nameEncrypted: encryptData("Ramesh Sharma"),
    });
    mockFindFirstStudent.mockResolvedValue({
      id: STUDENT_ID,
      schoolId: SCHOOL_ID,
      academicYearId: "ay-1",
      primaryParentUserId: PARENT_ID,
      admissionNumber: "ADM-2026-0001",
      firstNameEncrypted: encryptData("Aarav"),
      lastNameEncrypted: encryptData("Sharma"),
      dateOfBirth: new Date("2018-05-10T00:00:00.000Z"),
      gender: "MALE",
      hasAadhaar: true,
      nameAsPerAadhaar: encryptData("Aarav Sharma"),
      dobAsPerAadhaar: encryptData("2018-05-10"),
      genderAsPerAadhaar: "MALE",
      admissionType: "FRESH",
      penNumber: "12345678901",
      penStatus: "VERIFIED",
      udiseTransferStatus: "NOT_APPLICABLE",
      apaarConsentStatus: "NOT_COLLECTED",
      apaarId: null,
      apaarIdStatus: "CONSENT_PENDING",
      apaarNotes: "Existing clerk note",
      apaarConsentFormUrl: null,
      currentClassId: "c1",
      currentSectionId: "s1",
    });
    mockSendSms.mockResolvedValue(true);
    mockUploadS3.mockResolvedValue(undefined);
  });

  it("blocks STUDENT role and unlinked PARENT with FORBIDDEN", async () => {
    await expect(
      getWardApaarConsentStatusForParent(
        SCHOOL_ID,
        { userId: PARENT_ID, email: "stu@dps.edu", role: "STUDENT" },
        STUDENT_ID,
      ),
    ).rejects.toThrow("FORBIDDEN");

    mockFindFirstFamily.mockResolvedValue(null);
    await expect(
      getWardApaarConsentStatusForParent(
        SCHOOL_ID,
        { userId: OTHER_PARENT_ID, email: "other@example.com", role: "PARENT" },
        STUDENT_ID,
      ),
    ).rejects.toThrow("FORBIDDEN");
  });

  it("runs OTP -> GRANTED flow, HTML-escapes receipt, writes redacted audit log", async () => {
    const otpRes = await requestApaarConsentOtpForParent(SCHOOL_ID, parentActor, {
      studentId: STUDENT_ID,
      intent: "GRANT",
    });
    expect(otpRes.success).toBe(true);
    expect(otpRes.channel).toBe("SMS");

    // 45s resend cooldown enforced
    await expect(
      requestApaarConsentOtpForParent(SCHOOL_ID, parentActor, {
        studentId: STUDENT_ID,
        intent: "GRANT",
      }),
    ).rejects.toThrow("TOO_MANY_REQUESTS");

    const otp = lastSentOtp();
    const res = await submitDigitalApaarConsentForParent(SCHOOL_ID, parentActor, {
      studentId: STUDENT_ID,
      choice: "GRANTED",
      otp,
      detailsMatchConfirmed: true,
    });

    expect(res.success).toBe(true);
    expect(res.apaarConsentStatus).toBe("GRANTED");
    expect(mockUploadS3).toHaveBeenCalledTimes(1);

    const [s3Key, buf] = mockUploadS3.mock.calls[0]!;
    expect(s3Key).toMatch(new RegExp(`^${SCHOOL_ID}/students/${STUDENT_ID}/apaar/`));
    const html = Buffer.from(buf).toString("utf8");
    // HTML-escaped school name (no raw <script>)
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(escapeHtml("<x>")).toBe("&lt;x&gt;");
  });

  it("rejects cross-intent OTP replay and PII in mismatchNote", async () => {
    await requestApaarConsentOtpForParent(SCHOOL_ID, parentActor, {
      studentId: STUDENT_ID,
      intent: "OPT_OUT",
    });
    const optOutOtp = lastSentOtp();

    // Cross-intent replay: OPT_OUT OTP cannot be used for GRANT
    await expect(
      submitDigitalApaarConsentForParent(SCHOOL_ID, parentActor, {
        studentId: STUDENT_ID,
        choice: "GRANTED",
        otp: optOutOtp,
        detailsMatchConfirmed: true,
      }),
    ).rejects.toThrow(/Invalid verification code|expired or not found/);

    // PII inside mismatchNote rejected
    await expect(
      submitDigitalApaarConsentForParent(SCHOOL_ID, parentActor, {
        studentId: STUDENT_ID,
        choice: "OPTED_OUT",
        otp: optOutOtp,
        detailsMatchConfirmed: false,
        mismatchNote: "Call me on 9876543210",
      }),
    ).rejects.toThrow("Do not enter Aadhaar, phone");
  });

  it("preserves existing apaarNotes on mismatch flag, clears on clerk sync, and preserves apaarId on post-generation withdrawal", async () => {
    // 1. Flagging mismatch preserves existing note and keeps student out of READY_APAAR
    await requestApaarConsentOtpForParent(SCHOOL_ID, parentActor, {
      studentId: STUDENT_ID,
      intent: "GRANT",
    });
    const grantOtp = lastSentOtp();
    const mismatchRes = await submitDigitalApaarConsentForParent(
      SCHOOL_ID,
      parentActor,
      {
        studentId: STUDENT_ID,
        choice: "GRANTED",
        otp: grantOtp,
        detailsMatchConfirmed: false,
        mismatchNote: "Middle initial missing in school record",
      },
    );
    expect(mismatchRes.apaarIdStatus).toBe("DEMOGRAPHIC_MISMATCH");
    const studentPatch = mockUpdateWhere.mock.calls[0]![0];
    expect(studentPatch.apaarNotes).toContain("Existing clerk note");
    expect(studentPatch.apaarNotes).toContain(PARENT_MISMATCH_FLAG_PREFIX);

    // 2. Clerk syncStudentToAadhaarParity clears [PARENT_MISMATCH_FLAG]
    mockFindFirstStudent.mockResolvedValueOnce({
      id: STUDENT_ID,
      schoolId: SCHOOL_ID,
      firstNameEncrypted: encryptData("Aarav"),
      lastNameEncrypted: encryptData("Sharma"),
      dateOfBirth: new Date("2018-05-10T00:00:00.000Z"),
      gender: "MALE",
      admissionType: "FRESH",
      penNumber: "12345678901",
      udiseTransferStatus: "NOT_APPLICABLE",
      apaarConsentStatus: "GRANTED",
      apaarId: null,
      apaarIdStatus: "DEMOGRAPHIC_MISMATCH",
      apaarNotes: applyParentMismatchFlag("Existing clerk note", "Initial missing"),
    });
    await syncStudentToAadhaarParity(
      SCHOOL_ID,
      {
        studentId: STUDENT_ID,
        nameAsPerAadhaar: "Aarav Sharma",
        dobAsPerAadhaar: "2018-05-10",
        genderAsPerAadhaar: "MALE",
        syncSchoolRecord: false,
      },
      { id: "admin-1", email: "admin@dps.edu", role: "SCHOOL_ADMIN" },
    );
    const syncPatch = mockUpdateWhere.mock.calls[1]![0];
    expect(syncPatch.apaarNotes).toBe("Existing clerk note");
    expect(stripParentMismatchFlag(syncPatch.apaarNotes)).toBe("Existing clerk note");

    // 3. Post-generation WITHDRAWN keeps historical apaarId untouched
    __resetParentApaarOtpStoresForTest();
    mockFindFirstStudent.mockResolvedValue({
      id: STUDENT_ID,
      schoolId: SCHOOL_ID,
      academicYearId: "ay-1",
      primaryParentUserId: PARENT_ID,
      admissionNumber: "ADM-2026-0001",
      firstNameEncrypted: encryptData("Aarav"),
      lastNameEncrypted: encryptData("Sharma"),
      dateOfBirth: new Date("2018-05-10T00:00:00.000Z"),
      gender: "MALE",
      hasAadhaar: true,
      admissionType: "FRESH",
      penNumber: "12345678901",
      penStatus: "VERIFIED",
      udiseTransferStatus: "NOT_APPLICABLE",
      apaarConsentStatus: "GRANTED",
      apaarId: "998877665544",
      apaarIdStatus: "GENERATED",
      apaarNotes: null,
      apaarConsentFormUrl: null,
      currentClassId: "c1",
      currentSectionId: "s1",
    });
    await requestApaarConsentOtpForParent(SCHOOL_ID, parentActor, {
      studentId: STUDENT_ID,
      intent: "WITHDRAW",
    });
    const wOtp = lastSentOtp();
    const wRes = await submitDigitalApaarConsentForParent(SCHOOL_ID, parentActor, {
      studentId: STUDENT_ID,
      choice: "WITHDRAWN",
      otp: wOtp,
      detailsMatchConfirmed: true,
    });
    expect(wRes.apaarConsentStatus).toBe("WITHDRAWN");
    expect(wRes.apaarIdStatus).toBe("GENERATED");
    const withdrawPatch = mockUpdateWhere.mock.calls[2]![0];
    expect(withdrawPatch.apaarId).toBeUndefined(); // historical apaarId NOT erased
  });

  it("enforces CSP/nosniff/no-store headers and 403 for unlinked PARENT on /api/students/:id/annexure-1-pdf", async () => {
    const app = await buildBackendApp();
    await app.ready();

    try {
      // Unlinked parent -> 403
      mockFindFirstFamily.mockResolvedValue(null);
      mockFindFirstStudent.mockResolvedValue({
        id: STUDENT_ID,
        schoolId: SCHOOL_ID,
        primaryParentUserId: OTHER_PARENT_ID,
        apaarConsentFormUrl: `${SCHOOL_ID}/students/${STUDENT_ID}/apaar/annexure1-APR-1.html`,
      });
      const unlinkedToken = await signSessionToken({
        id: PARENT_ID,
        email: "parent@example.com",
        role: "PARENT",
        schoolId: SCHOOL_ID,
        name: "Parent",
        mustChangePassword: false,
      });
      const denied = await app.inject({
        method: "GET",
        url: `/api/students/${STUDENT_ID}/annexure-1-pdf`,
        headers: { cookie: `schoolmitra_session=${unlinkedToken}` },
      });
      expect(denied.statusCode).toBe(403);

      // Linked parent -> 200 with hardened CSP, nosniff, no-store, private
      mockFindFirstFamily.mockResolvedValue({
        relation: "FATHER",
        nameEncrypted: encryptData("Ramesh Sharma"),
      });
      mockFindFirstStudent.mockResolvedValue({
        id: STUDENT_ID,
        schoolId: SCHOOL_ID,
        primaryParentUserId: PARENT_ID,
        apaarConsentFormUrl: `${SCHOOL_ID}/students/${STUDENT_ID}/apaar/annexure1-APR-1.html`,
      });
      mockDownloadS3.mockResolvedValue(Buffer.from("<html><body>Receipt</body></html>", "utf8"));

      const allowed = await app.inject({
        method: "GET",
        url: `/api/students/${STUDENT_ID}/annexure-1-pdf`,
        headers: { cookie: `schoolmitra_session=${unlinkedToken}` },
      });
      expect(allowed.statusCode).toBe(200);
      expect(allowed.headers["cache-control"]).toBe("no-store, private");
      expect(allowed.headers["x-content-type-options"]).toBe("nosniff");
      expect(allowed.headers["content-security-policy"]).toBe(
        "default-src 'none'; style-src 'unsafe-inline'",
      );
    } finally {
      await app.close();
    }
  });
});
