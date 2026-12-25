import { afterEach, describe, expect, it } from "vitest";
import {
  __resetEphemeralStoreForTest,
  ephemeralDelete,
  ephemeralGet,
  ephemeralIncr,
  ephemeralSet,
} from "../ephemeralStore";
import { signImpersonationToken } from "../../impersonation";
import { getRedisClient } from "../../redisConnection";
import { sendSMSWithStatus } from "../../sms";
import { sendEmail } from "../../email";
import { getPresignedUploadUrl, deleteStorageObject } from "../../storage";
import { requestMobileResetOtp } from "../../auth/mobilePasswordResetService";
import { submitDigitalApaarConsentForParent } from "../../students/parentDigitalConsentService";

describe("Production Fail-Closed Hardening (P0 + P1)", () => {
  const origEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...origEnv };
    __resetEphemeralStoreForTest();
  });

  it("ephemeralStore works with bounded in-memory fallback in test mode", async () => {
    delete process.env.REDIS_URL;
    delete process.env.VALKEY_URL;
    await ephemeralSet("k1", "v1", 60);
    expect(await ephemeralGet("k1")).toBe("v1");
    expect(await ephemeralIncr("c1", 60)).toBe(1);
    expect(await ephemeralIncr("c1", 60)).toBe(2);
    await ephemeralDelete("k1");
    expect(await ephemeralGet("k1")).toBeNull();
  });

  it("ephemeralStore fails closed in production when Redis URL is absent", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.NEXT_PHASE;
    delete process.env.REDIS_URL;
    delete process.env.VALKEY_URL;
    delete process.env.REDIS_HOST;
    delete process.env.VALKEY_HOST;
    await expect(ephemeralSet("k", "v", 60)).rejects.toThrow(/REDIS_URL|VALKEY_URL/);
    await expect(ephemeralGet("k")).rejects.toThrow(/REDIS_URL|VALKEY_URL/);
  });

  it("redisConnection fails closed in production when Redis URL/host is missing", () => {
    process.env.NODE_ENV = "production";
    delete process.env.NEXT_PHASE;
    delete process.env.REDIS_URL;
    delete process.env.VALKEY_URL;
    delete process.env.REDIS_HOST;
    delete process.env.VALKEY_HOST;
    expect(() => getRedisClient()).toThrow(/REDIS_URL|VALKEY_URL/);
  });

  it("impersonation refuses fallback signing secret in production even when CI=true", () => {
    process.env.NODE_ENV = "production";
    process.env.CI = "true";
    delete process.env.NEXT_PHASE;
    delete process.env.IMPERSONATION_SECRET;
    delete process.env.AUTH_SECRET;
    delete process.env.NEXTAUTH_SECRET;
    expect(() =>
      signImpersonationToken({
        superAdminId: "sa-1",
        superAdminEmail: "sa@test.local",
        schoolId: "sch-1",
        schoolName: "Test",
        role: "SCHOOL_ADMIN",
      }),
    ).toThrow(/IMPERSONATION_SECRET/);
  });

  it("sms and email do not short-circuit demo prefixes in production", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.SMS_API_KEY;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    const smsRes = await sendSMSWithStatus("+919811000001", "Test OTP");
    expect(smsRes.delivered).toBe(false);
    expect(smsRes.messageId ?? "").not.toMatch(/demo-mock/);

    const emailRes = await sendEmail({
      to: "demo-office@school.edu.in",
      subject: "Test",
      text: "Test",
    });
    expect(emailRes.delivered).toBe(false);
    expect(emailRes.messageId ?? "").not.toMatch(/demo-mock/);
  });

  it("storage upload/delete helpers fail closed in production without S3 credentials", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.ALLOW_LOCAL_STORAGE_FALLBACK;
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.S3_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;
    delete process.env.S3_SECRET_ACCESS_KEY;

    await expect(
      getPresignedUploadUrl("school/doc.pdf", "application/pdf"),
    ).rejects.toThrow(/S3 storage credentials/);
    await expect(deleteStorageObject("school/doc.pdf")).rejects.toThrow(
      /S3 storage credentials/,
    );
  });

  it("mobilePasswordResetService and parentDigitalConsentService fail closed via ephemeralStore in production without Redis", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.NEXT_PHASE;
    delete process.env.REDIS_URL;
    delete process.env.VALKEY_URL;
    delete process.env.REDIS_HOST;
    delete process.env.VALKEY_HOST;

    await expect(
      requestMobileResetOtp({ mobile: "9876543210" }),
    ).rejects.toThrow(/REDIS_URL|VALKEY_URL/);

    await expect(
      submitDigitalApaarConsentForParent(
        "00000000-0000-0000-0000-000000000001",
        {
          userId: "00000000-0000-0000-0000-000000000002",
          email: "parent@example.com",
          role: "PARENT",
        },
        {
          studentId: "00000000-0000-0000-0000-000000000003",
          choice: "GRANTED",
          otp: "123456",
          detailsMatchConfirmed: true,
          locale: "en",
        },
      ),
    ).rejects.toThrow(/REDIS_URL|VALKEY_URL/);
  });
});
