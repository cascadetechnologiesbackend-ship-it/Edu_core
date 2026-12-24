import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getRolePwaInstallUrl,
  HR_DEPARTMENT_PRESETS,
  isLoginEnabledStaffRole,
} from "@schoolmitra/validators/hrDepartmentPresets";

const mockSendSms = vi.fn();
const mockSendWhatsApp = vi.fn();

vi.mock("@/lib/sms", () => ({
  normalizeIndianMobile: (m: string) => `+91${m.replace(/\D/g, "").slice(-10)}`,
  sendSMSWithStatus: (...args: any[]) => mockSendSms(...args),
}));

vi.mock("@/lib/whatsapp", () => ({
  sendWhatsAppMessage: (...args: any[]) => mockSendWhatsApp(...args),
}));

import {
  dispatchRoleOnboardingCredentials,
  maskMobileNumber,
} from "../roleOnboardingDispatch";

describe("roleOnboardingDispatch & HR Department Presets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("builds exact role-specific PWA install URLs for all school roles", () => {
    const base = "https://school.example.com";
    expect(getRolePwaInstallUrl("PRINCIPAL", base)).toBe(
      `${base}/principal/dashboard?install=1`,
    );
    expect(getRolePwaInstallUrl("HR_MANAGER", base)).toBe(
      `${base}/hr/dashboard?install=1`,
    );
    expect(getRolePwaInstallUrl("TEACHER", base)).toBe(
      `${base}/teacher/dashboard?install=1`,
    );
    expect(getRolePwaInstallUrl("ACCOUNTANT", base)).toBe(
      `${base}/accountant/dashboard?install=1`,
    );
    expect(getRolePwaInstallUrl("LIBRARIAN", base)).toBe(
      `${base}/librarian/dashboard?install=1`,
    );
    expect(getRolePwaInstallUrl("TRANSPORT_MANAGER", base)).toBe(
      `${base}/transport/dashboard?install=1`,
    );
    expect(getRolePwaInstallUrl("DRIVER", base)).toBe(
      `${base}/driver/dashboard?install=1`,
    );
    expect(getRolePwaInstallUrl("SCHOOL_ADMIN", base)).toBe(
      `${base}/dashboard?install=1`,
    );
  });

  it("never includes privileged governance roles in HR_DEPARTMENT_PRESETS", () => {
    const forbidden = new Set([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "HR_MANAGER",
    ]);
    for (const pack of HR_DEPARTMENT_PRESETS) {
      for (const desig of pack.designations) {
        expect(forbidden.has(desig.mappedRole)).toBe(false);
      }
    }
  });

  it("skips SMS & WhatsApp dispatch completely for non-login STAFF roles", async () => {
    expect(isLoginEnabledStaffRole("STAFF")).toBe(false);
    const res = await dispatchRoleOnboardingCredentials({
      schoolName: "Demo Public School",
      recipientName: "Ramesh Guard",
      role: "STAFF",
      roleTitle: "Security Guard",
      loginId: "ramesh@demo.edu",
      tempPassword: "SecretPassword!1",
      mobile: "9876543210",
      baseUrl: "https://school.example.com",
    });

    expect(res.sms).toBe("skipped");
    expect(res.whatsapp).toBe("skipped");
    expect(mockSendSms).not.toHaveBeenCalled();
    expect(mockSendWhatsApp).not.toHaveBeenCalled();
  });

  it("dispatches WhatsApp template + SMS and masks mobile without logging tempPassword", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    mockSendSms.mockResolvedValueOnce({ delivered: true });
    mockSendWhatsApp.mockResolvedValueOnce({ delivered: true });

    const res = await dispatchRoleOnboardingCredentials({
      schoolName: "Demo Public School",
      recipientName: "Anita Sharma",
      role: "TEACHER",
      roleTitle: "Teacher",
      loginId: "anita@demo.edu",
      tempPassword: "VerySecretTempPass#99",
      mobile: "9876543210",
      baseUrl: "https://school.example.com",
    });

    expect(res.sms).toBe("sent");
    expect(res.whatsapp).toBe("sent");
    expect(res.installUrl).toBe(
      "https://school.example.com/teacher/dashboard?install=1",
    );
    expect(res.maskedMobile).toBe("******3210");
    expect(mockSendWhatsApp).toHaveBeenCalledWith(
      expect.objectContaining({
        templateName: expect.any(String),
        templateVariables: expect.arrayContaining([
          "Anita Sharma",
          "Demo Public School",
          "Teacher",
          "https://school.example.com/teacher/dashboard?install=1",
        ]),
      }),
    );

    // Ensure plaintext temp password NEVER appeared in logs
    const loggedText = infoSpy.mock.calls.flat().join(" ");
    expect(loggedText).not.toContain("VerySecretTempPass#99");
    expect(loggedText).toContain("******3210");
    infoSpy.mockRestore();
  });

  it("swallows provider errors gracefully (non-blocking) and reports failed status", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    mockSendSms.mockRejectedValueOnce(new Error("SMS gateway down"));
    mockSendWhatsApp.mockResolvedValueOnce({
      delivered: false,
      error: "Meta 131047",
    });

    const res = await dispatchRoleOnboardingCredentials({
      schoolName: "Demo Public School",
      recipientName: "Suresh Driver",
      role: "DRIVER",
      roleTitle: "Bus Driver",
      loginId: "suresh@demo.edu",
      tempPassword: "DriverPass#12",
      mobile: "9123456789",
      baseUrl: "https://school.example.com",
    });

    expect(res.sms).toBe("failed");
    expect(res.whatsapp).toBe("failed");
    expect(res.smsError).toContain("SMS gateway down");
    expect(res.whatsappError).toContain("Meta 131047");
    expect(maskMobileNumber("9123456789")).toBe("******6789");
  });
});
