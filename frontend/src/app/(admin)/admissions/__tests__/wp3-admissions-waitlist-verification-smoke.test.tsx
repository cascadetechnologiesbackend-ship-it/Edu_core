/**
 * @vitest-environment jsdom
 */
import * as React from "react";
// @ts-ignore
global.React = React;
// @ts-ignore
globalThis.React = React;

import "@testing-library/jest-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const mockRefresh = vi.fn();
const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, prefetch: _prefetch, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const mockSubmitAdmission = vi.fn();
const mockGetIntakeGradeSections = vi.fn();
const mockCheckDuplicatePen = vi.fn();
vi.mock("@/app/(admin)/admissions/new/actions", () => ({
  submitAdmissionApplication: (...args: any[]) => mockSubmitAdmission(...args),
  getIntakeGradeSectionsAction: (...args: any[]) =>
    mockGetIntakeGradeSections(...args),
  checkApplicantPenDuplicateAction: (...args: any[]) =>
    mockCheckDuplicatePen(...args),
}));

const mockConfirmParentNotification = vi.fn();
const mockAddToWaitlist = vi.fn();
const mockOfferWaitlistSeat = vi.fn();
const mockExpireWaitlistOffer = vi.fn();
vi.mock("@/app/(admin)/admissions/[id]/actions", () => ({
  confirmParentNotificationAction: (...args: any[]) =>
    mockConfirmParentNotification(...args),
  addToWaitlistAction: (...args: any[]) => mockAddToWaitlist(...args),
  offerWaitlistSeatAction: (...args: any[]) => mockOfferWaitlistSeat(...args),
  expireWaitlistOfferAction: (...args: any[]) =>
    mockExpireWaitlistOffer(...args),
  updateApplicationStatus: vi.fn(),
  enrollApplicant: vi.fn(),
  verifyAdmissionDocument: vi.fn(),
  rejectAdmissionDocument: vi.fn(),
}));

const mockRequireAuth = vi.fn();
const mockRequireSchool = vi.fn();
vi.mock("@/lib/serverAuth", () => ({
  requireAuth: (...args: any[]) => mockRequireAuth(...args),
  requireSchool: (...args: any[]) => mockRequireSchool(...args),
}));

vi.mock("@schoolmitra/backend/lib/studentLifecycleEngine", () => ({
  StudentLifecycleEngine: {
    getEnrollmentSummary: vi.fn(),
  },
}));

vi.mock("@schoolmitra/backend/lib/waitlistService", () => ({
  WaitlistService: {
    listWaitlistByGrade: vi.fn(),
  },
}));

vi.mock("@schoolmitra/backend/lib/admissionsScreeningService", () => ({
  AdmissionsScreeningService: {
    getIntakeGradeSectionsWithSeatCounts: vi.fn(),
  },
}));

vi.mock("@/components/forms/AddressAutofill", () => ({
  AddressAutofill: () => <div data-testid="mock-address-autofill" />,
  formatAddressForStorage: (v: any) => v?.line1 || "Address",
}));

vi.mock("@/components/forms/PersonalDemographicsPicker", () => ({
  PersonalDemographicsPicker: () => <div data-testid="mock-demographics" />,
}));

import { AdmissionsWizard } from "../new/AdmissionsWizard";
import { VerificationClient } from "../[id]/verification/VerificationClient";
import { WaitlistClient } from "../waitlist/WaitlistClient";
import AdmissionsWaitlistPage from "../waitlist/page";
import EnrollmentVerificationPage from "../[id]/verification/page";

describe("WP3 Frontend Smoke Tests: Wizard Preferences, Verification Console, Waitlist Console & RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("AdmissionsWizard Step 1 renders MoE Annexure-1 disclosure & Step 2 renders Preferred Class/Section with live seat counts and CWSN toggle", async () => {
    render(
      <AdmissionsWizard
        privacyNoticeVersion="1.0"
        consentPurposes={[]}
        availableGrades={[{ grade: "CLASS_2", displayName: "Class 2" }]}
        initialSeatSummary={{
          academicYearId: "ay-1",
          gradeLevel: "CLASS_2",
          classes: [
            {
              classId: "cls-2",
              className: "Class 2",
              sections: [
                {
                  sectionId: "sec-a",
                  sectionName: "A",
                  capacity: 40,
                  seatsUsed: 12,
                  seatsRemaining: 28,
                  rteSeatsRemaining: null,
                },
              ],
            },
          ],
        }}
      />,
    );

    expect(
      screen.getByText(/APAAR ID Parental Consent Disclosure/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    expect(
      await screen.findByText(/Preferred Class/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Section A — 12\/40 used \(28 open\)/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Child With Special Needs \(CWSN/i),
    ).toBeInTheDocument();
  });

  it("VerificationClient displays live DB identity/fees/subjects and confirms Notify parent -> Parent notified chip", async () => {
    mockConfirmParentNotification.mockResolvedValue({
      success: true,
      confirmedAt: "2026-06-15T09:30:00.000Z",
      notificationDelivery: {
        smsQueued: true,
        noticeCreated: true,
        telemetryLogged: true,
        cacheInvalidated: true,
      },
    });

    render(
      <VerificationClient
        summary={{
          application: {
            id: "app-1",
            applicationNumber: "APP/2026/1001",
            status: "ENROLLED",
            gradeAppliedFor: "CLASS_1",
            academicYearId: "ay-1",
            academicYearLabel: "2026-27",
            enrolledAt: "2026-06-15T09:00:00.000Z",
            isRteApplicant: true,
            isStaffWard: false,
            isTransferStudent: false,
            isCwsn: true,
            cwsnImpairmentCode: "LOCOMOTOR",
            initialApaarConsentChoice: "OPTION_B_REFUSED",
            preferredClassId: "cls-1",
            preferredSectionId: "sec-1",
          },
          student: {
            id: "stu-1",
            admissionNumber: "ADM-2026-0001",
            studentIdentifier: null,
            fullName: "Aarav Sharma",
            dateOfBirth: "2019-04-12",
            gender: "MALE",
            category: "GENERAL",
            motherTongue: "Hindi",
            isCwsn: true,
            cwsnImpairmentCode: "LOCOMOTOR",
            classId: "cls-1",
            className: "Class 1",
            sectionId: "sec-1",
            sectionName: "A",
            rollNumber: "1",
            rollNumberStatus: "PROVISIONAL",
            penNumber: null,
            penStatus: "MISSING",
            apaarId: null,
            apaarIdStatus: "CONSENT_REFUSED",
            apaarConsentStatus: "OPTED_OUT",
            aadhaarLast4: "4321",
          },
          medicalCwsnRecord: {
            exists: true,
            summary: "encrypted",
            lastUpdatedAt: "2026-06-15T09:00:00.000Z",
          },
          apaarConsentRecord: {
            id: "acr-1",
            consentChoice: "OPTION_B_REFUSED",
            signedAt: "2026-06-15",
            signedDocumentS3Key: null,
            consentingGuardianName: "Rajesh Sharma",
            recordedAt: "2026-06-15T09:00:00.000Z",
          },
          fees: {
            concessions: [
              {
                id: "con-1",
                concessionType: "RTE_FREE",
                concessionName: "RTE 25% Statutory Free Quota",
                discountPercentage: "100.00",
                discountAmount: null,
              },
            ],
            invoices: [
              {
                id: "inv-1",
                invoiceNumber: "INV-2026-01",
                term: "Term 1",
                grossAmount: "5000.00",
                discountAmount: "5000.00",
                netAmount: "0.00",
                paidAmount: "0.00",
                balanceAmount: "0.00",
                dueDate: "2026-07-01",
                status: "PAID",
              },
            ],
          },
          academics: {
            subjects: [
              {
                enrollmentId: "sse-1",
                classSubjectId: "cs-1",
                subjectId: "sub-1",
                subjectCode: "ENG1",
                subjectName: "English",
                isElective: false,
                isElectiveTaken: false,
                enrollmentStatus: "ACTIVE",
              },
            ],
          },
          parentClaim: {
            parentUserId: "usr-p1",
            guardianName: "Rajesh Sharma",
            guardianMobile: "9876543210",
            guardianEmail: "rajesh@example.com",
            userEmail: "rajesh@example.com",
            claimStatus: "ISSUED",
            claimTokenExpiresAt: "2026-06-22T09:00:00.000Z",
            smsLogs: [
              {
                id: "sms-1",
                templateId: "PARENT_WELCOME_CLAIM",
                status: "QUEUED",
                failureReason: null,
                createdAt: "2026-06-15T09:00:00.000Z",
              },
            ],
            welcomeNoticeCreated: true,
            parentNotifiedConfirmedAt: null,
            parentNotifiedByEmail: null,
          },
        }}
      />,
    );

    expect(
      screen.getByRole("heading", { name: /Verify this enrollment/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/ADM-2026-0001/)).toBeInTheDocument();
    expect(screen.getByText(/RTE 25% Statutory Free Quota/i)).toBeInTheDocument();
    expect(screen.getByText(/English/)).toBeInTheDocument();

    const notifyBtn = screen.getByRole("button", { name: /^Notify parent$/i });
    fireEvent.click(notifyBtn);

    await waitFor(() => {
      expect(mockConfirmParentNotification).toHaveBeenCalledWith("app-1");
      expect(screen.getByTestId("parent-notified-chip")).toHaveTextContent(
        /Parent notified/i,
      );
    });
  });

  it("WaitlistClient displays H1, ranked rows, Offer Seat & Expire Offer actions", async () => {
    mockOfferWaitlistSeat.mockResolvedValue({
      success: true,
      offerExpiresAt: "2026-07-08T00:00:00.000Z",
      seatAvailabilityWarning: false,
    });
    mockExpireWaitlistOffer.mockResolvedValue({
      success: true,
      expired: true,
    });

    render(
      <WaitlistClient
        initialGrade="ALL"
        initialData={{
          academicYearId: "ay-1",
          waitlistOfferExpiryDays: 7,
          gradeSummaries: [
            {
              gradeLevel: "CLASS_1",
              totalCapacity: 40,
              activeEnrolledCount: 39,
              liveOffersCount: 0,
              waitingCount: 1,
              openSeats: 1,
            },
          ],
          entries: [
            {
              id: "wl-1",
              applicationId: "app-wl-1",
              applicationNumber: "APP/2026/2001",
              applicantName: "Meera Nair",
              parentMobile: "9876500001",
              gradeAppliedFor: "CLASS_1",
              rank: 1,
              category: "GENERAL",
              status: "WAITING",
              isActive: true,
              offeredAt: null,
              offerExpiresAt: null,
              acceptedAt: null,
              createdAt: "2026-06-01T10:00:00Z",
              applicationStatus: "WAITLISTED",
              entranceScore: null,
              interviewScore: null,
              preferredClassId: null,
              preferredSectionId: null,
            },
          ],
          eligibleApplications: [],
        }}
      />,
    );

    expect(
      screen.getByRole("heading", { name: /Manage the admission waitlist/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/APP\/2026\/2001/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Offer Seat/i }));
    await waitFor(() => {
      expect(mockOfferWaitlistSeat).toHaveBeenCalledWith("wl-1");
      expect(screen.getByText(/Seat offer issued/i)).toBeInTheDocument();
    });
  });

  it("WaitlistPage and VerificationPage enforce fail-closed RBAC against TEACHER", async () => {
    mockRequireAuth.mockResolvedValue({
      userId: "u-teacher",
      email: "teacher@sps.edu",
      role: "TEACHER",
      schoolId: "sch-1",
    });

    await expect(AdmissionsWaitlistPage({})).rejects.toThrow("NEXT_REDIRECT:");
    await expect(
      EnrollmentVerificationPage({ params: { id: "app-1" } }),
    ).rejects.toThrow("NEXT_REDIRECT:");
  });
});
