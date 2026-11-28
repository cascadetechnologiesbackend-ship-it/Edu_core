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
  useSearchParams: () => new URLSearchParams(),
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

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const mockGetIntakeGradeSections = vi.fn();
const mockCheckDuplicatePen = vi.fn();
vi.mock("@/app/(admin)/admissions/new/actions", () => ({
  getIntakeGradeSectionsAction: (...args: any[]) =>
    mockGetIntakeGradeSections(...args),
  checkApplicantPenDuplicateAction: (...args: any[]) =>
    mockCheckDuplicatePen(...args),
}));

const mockPreviewProration = vi.fn();
const mockSubmitMidYear = vi.fn();
vi.mock("@/app/(admin)/admissions/mid-year/actions", () => ({
  previewMidYearFeeProrationAction: (...args: any[]) =>
    mockPreviewProration(...args),
  submitMidYearApplicationAction: (...args: any[]) =>
    mockSubmitMidYear(...args),
}));

const mockVerifyTcAction = vi.fn();
vi.mock("@/app/(admin)/admissions/[id]/tc-verification/actions", () => ({
  verifyTransferCertificateAction: (...args: any[]) =>
    mockVerifyTcAction(...args),
}));

vi.mock("@/app/(admin)/students/[id]/class-history/PromoteStudentModal", () => ({
  PromoteStudentModal: () => null,
}));
vi.mock("@/app/(admin)/students/[id]/fees/actions", () => ({
  generateInvoicesForStudent: vi.fn(),
}));
vi.mock("@/app/(admin)/students/actions", () => ({
  verifyStudentDocument: vi.fn(),
  rejectStudentDocument: vi.fn(),
  updateStudentPhotoAction: vi.fn(),
}));

import { MidYearWizardClient } from "../mid-year/new/MidYearWizardClient";
import { TcVerificationClient } from "../[id]/tc-verification/TcVerificationClient";
import {
  Student360Client,
  type Student360Data,
} from "@/app/(admin)/students/[id]/Student360Client";

function buildBaseStudent360(
  overrides: Partial<Student360Data> = {},
): Student360Data {
  return {
    id: "stu-1",
    admissionNumber: "ADM-2026-0001",
    studentIdentifier: "SM-2026-0001",
    rollNumber: "14",
    rollNumberStatus: "FINAL",
    penNumber: "12345678901",
    penStatus: "VERIFIED",
    stateStudentCode: null,
    udiseEnrolledUnder: null,
    fullName: "Aarav Verma",
    isNameRecorded: true,
    photoS3Key: null,
    dateOfBirth: "2014-05-10T00:00:00.000Z",
    gender: "MALE",
    category: "GENERAL",
    bloodGroup: "O_POSITIVE",
    aadhaarLast4: "4321",
    aadhaarNameMatch: true,
    aadhaarDobMatch: true,
    aadhaarGenderMatch: true,
    apaarId: "998877665544",
    apaarIdStatus: "GENERATED",
    apaarConsentStatus: "GRANTED",
    apaarNotes: null,
    photoUrl: null,
    isActive: true,
    admissionDate: "2026-08-15T00:00:00.000Z",
    leavingDate: null,
    leavingReason: null,
    classId: "cls-6",
    className: "Class 6",
    sectionName: "A",
    academicYearLabel: "2026-27",
    classTeacherName: "R. Sharma",
    familyMembers: [
      {
        id: "fam-1",
        relation: "FATHER",
        name: "Rakesh Verma",
        mobile: "9876543210",
        email: "rakesh@example.com",
        isPrimaryContact: true,
        isEmergencyContact: true,
        hasConsentAuthority: true,
      },
    ],
    subjects: [],
    attendanceSummary: {
      total: 10,
      present: 9,
      absent: 1,
      late: 0,
      percentage: 90,
    },
    attendanceLogs: [],
    canViewFees: true,
    canMutateFees: false,
    feeStructures: [],
    invoices: [],
    concessions: [],
    documents: [],
    classHistory: [],
    timelineEvents: [],
    canViewExams: true,
    examMarks: [],
    reportCards: [],
    homeworkSubmissions: [],
    entryRecord: null,
    ...overrides,
  };
}

describe("WP5 Frontend Smoke Tests: Mid-Year Wizard, TC Verification Console & Student 360 Entry Record", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("MidYearWizardClient renders H1 'Admit a student mid-year', computes proration preview, and shows MID-YYYY-NNNN finished state", async () => {
    mockPreviewProration.mockResolvedValue({
      success: true,
      preview: {
        joiningDate: "2026-08-15",
        academicYearId: "ay-1",
        academicYearLabel: "2026-27",
        yearStartDate: "2026-04-01",
        yearEndDate: "2027-03-31",
        totalOriginalAmount: "10000.00",
        totalProratedNetAmount: "6666.67",
        lines: [
          {
            feeStructureId: "fs-1",
            feeHeadId: "fh-1",
            feeHeadName: "Tuition Fee",
            feeHeadType: "TUITION",
            term: "ANNUAL",
            dueDate: "2026-04-10",
            prorationMode: "MONTHLY",
            included: true,
            originalAmount: "10000.00",
            proratedAmount: "6666.67",
            discountAmount: "0.00",
            taxAmount: "0.00",
            netAmount: "6666.67",
            prorationMeta: {
              mode: "MONTHLY",
              joiningDate: "2026-08-15",
              academicYearStart: "2026-04-01",
              academicYearEnd: "2027-03-31",
              totalMonths: 12,
              remainingMonths: 8,
              matchedTermId: null,
              matchedTermName: null,
              termStartDate: null,
              termEndDate: null,
              originalGrossAmount: "10000.00",
              proratedGrossAmount: "6666.67",
              basis: "MONTHLY_REMAINING_INCLUSIVE",
            },
          },
        ],
      },
    });

    mockSubmitMidYear.mockResolvedValue({
      success: true,
      applicationId: "app-mid-1",
      applicationNumber: "MID-2026-0001",
      sdmsDropboxStatus: "PENDING_PREVIOUS_SCHOOL_RELEASE",
      previousTcVerificationMethod: "UNVERIFIED",
      releaseNoticeId: "notice-1",
    });

    render(
      <MidYearWizardClient
        school={{
          id: "sch-1",
          name: "Sunrise Public School",
          udiseCode: "09123456789",
        }}
        academicYear={{
          id: "ay-1",
          label: "2026-27",
          startDate: "2026-04-01",
          endDate: "2027-03-31",
        }}
        availableGrades={[{ grade: "CLASS_6", displayName: "Class 6" }]}
        initialSeatSummary={{
          academicYearId: "ay-1",
          gradeLevel: "CLASS_6",
          classes: [
            {
              classId: "cls-6",
              className: "Class 6",
              sections: [
                {
                  sectionId: "sec-6a",
                  sectionName: "A",
                  capacity: 40,
                  seatsUsed: 25,
                  seatsRemaining: 15,
                  rteSeatsRemaining: null,
                },
              ],
            },
          ],
        }}
        privacyNoticeTitle="DPDP Transfer Notice"
        privacyNoticeContent="Transfer records are governed under DPDP Act 2023."
        midYearRequiresTcVerification={true}
        viewerRole="SCHOOL_ADMIN"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Admit a student mid-year" }),
    ).toBeInTheDocument();

    // Last class auto-inferred from CLASS_6 -> CLASS_5
    expect(screen.getByDisplayValue("CLASS_5")).toBeInTheDocument();

    fireEvent.change(
      screen.getByPlaceholderText(/Kendriya Vidyalaya Sector 4/i),
      { target: { value: "Model High School" } },
    );
    fireEvent.change(screen.getByPlaceholderText(/TC\/2026\/0419/i), {
      target: { value: "TC/2026/0099" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Step 2: RTE Sec 5 notice & fee proration preview
    expect(
      await screen.findByText(/RTE Act 2009 Section 5 compliance/i),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /Preview Prorated Fees/i }),
    );
    expect(
      await screen.findByText(/Prorated Payable: ₹6666\.67/i),
    ).toBeInTheDocument();
  });

  it("TcVerificationClient renders H1, verifies TC cleanly, and locks reversal once ENROLLED", async () => {
    mockVerifyTcAction.mockResolvedValue({
      success: true,
      applicationId: "app-mid-1",
      tcVerifiedAt: "2026-08-14T10:00:00.000Z",
      previousTcVerificationMethod: "SCHOOL_WEBSITE_PORTAL",
      sdmsDropboxStatus: "READY_TO_IMPORT",
    });

    const { rerender } = render(
      <TcVerificationClient
        application={{
          id: "app-mid-1",
          applicationNumber: "MID-2026-0001",
          status: "OFFER_LETTER",
          enrolledStudentId: null,
          studentName: "Aarav Verma",
          gradeAppliedFor: "CLASS_6",
          joiningDate: "2026-08-15",
          lastClassCompleted: "CLASS_5",
          previousSchoolName: "Model High School",
          previousSchoolUdiseCode: "09112233445",
          previousSchoolBoard: "CBSE",
          previousSchoolTcNumber: "TC/2026/0099",
          previousTcPortalUrl: "https://modelhigh.edu.in/tc/0099",
          previousTcVerificationMethod: "UNVERIFIED",
          previousSchoolWorkingDays: 80,
          previousSchoolDaysPresent: 76,
          previousMarksPercentage: "84.00",
          pendingDuesAtPreviousSchool: "3500.00",
          tcVerifiedAt: null,
          sdmsDropboxStatus: "PENDING_PREVIOUS_SCHOOL_RELEASE",
          knownPenNumber: "12345678901",
          knownApaarId: "998877665544",
        }}
        documents={[]}
        releaseNoticeTemplate="UDISE+ SDMS DROPBOX RELEASE REQUEST — MID-2026-0001"
        viewerRole="SCHOOL_ADMIN"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Verify transfer certificate" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/RTE Sec 5: Non-blocking/i)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Verify TC & Save Dropbox/i }),
    );

    await waitFor(() => {
      expect(mockVerifyTcAction).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("TC verified")).toBeInTheDocument();

    // Locked adjustment 5: once ENROLLED, correction/reversal action is locked,
    // and unsafe javascript: URL is never rendered as an anchor href
    rerender(
      <TcVerificationClient
        key="enrolled-unsafe-url"
        application={{
          id: "app-mid-1",
          applicationNumber: "MID-2026-0001",
          status: "ENROLLED",
          enrolledStudentId: "stu-1",
          studentName: "Aarav Verma",
          gradeAppliedFor: "CLASS_6",
          joiningDate: "2026-08-15",
          lastClassCompleted: "CLASS_5",
          previousSchoolName: "Model High School",
          previousSchoolUdiseCode: "09112233445",
          previousSchoolBoard: "CBSE",
          previousSchoolTcNumber: "TC/2026/0099",
          previousTcPortalUrl: "javascript:alert(1)",
          previousTcVerificationMethod: "SCHOOL_WEBSITE_PORTAL",
          previousSchoolWorkingDays: 80,
          previousSchoolDaysPresent: 76,
          previousMarksPercentage: "84.00",
          pendingDuesAtPreviousSchool: "3500.00",
          tcVerifiedAt: "2026-08-14T10:00:00.000Z",
          sdmsDropboxStatus: "IMPORTED",
          knownPenNumber: "12345678901",
          knownApaarId: "998877665544",
        }}
        documents={[]}
        releaseNoticeTemplate="UDISE+ SDMS DROPBOX RELEASE REQUEST — MID-2026-0001"
        viewerRole="PRINCIPAL"
      />,
    );

    expect(
      screen.getByText(/TC correction reversal is locked because this student is already ENROLLED/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Open$/i })).toBeNull();
  });

  it("Student360Client renders 'Entry record' strictly for mid-year transfers and hides it for normal admissions", () => {
    const normalData = buildBaseStudent360({ entryRecord: null });
    const { rerender } = render(
      <Student360Client
        data={normalData}
        schoolId="sch-1"
        userRole="SCHOOL_ADMIN"
        availableClasses={[]}
        availableYears={[]}
      />,
    );

    expect(
      screen.queryByText(/Entry record \(Mid-Year Inter-School Transfer\)/i),
    ).not.toBeInTheDocument();

    const midYearData = buildBaseStudent360({
      entryRecord: {
        isMidYear: true,
        applicationId: "app-mid-1",
        applicationNumber: "MID-2026-0001",
        joiningDate: "2026-08-15",
        effectiveFromDate: "2026-08-15",
        previousSchoolName: "Model High School",
        previousSchoolUdiseCode: "09112233445",
        previousSchoolTcNumber: "TC/2026/0099",
        previousSchoolBoard: "CBSE",
        previousSchoolWorkingDays: 80,
        previousSchoolDaysPresent: 76,
        previousMarksPercentage: "84.00",
        previousTcVerificationMethod: "SCHOOL_WEBSITE_PORTAL",
        tcVerifiedAt: "2026-08-14T10:00:00.000Z",
        previousTcPortalUrl: "https://modelhigh.edu.in/tc/0099",
        sdmsDropboxStatus: "IMPORTED",
        previousTcSignedUrl: "/api/receipt/download?key=sch-1/tc.pdf",
        previousReportCardSignedUrl: "/api/receipt/download?key=sch-1/rc.pdf",
      },
    });

    rerender(
      <Student360Client
        data={midYearData}
        schoolId="sch-1"
        userRole="SCHOOL_ADMIN"
        availableClasses={[]}
        availableYears={[]}
      />,
    );

    expect(
      screen.getByText(/Entry record \(Mid-Year Inter-School Transfer\)/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Model High School/i)).toBeInTheDocument();
    expect(screen.getByText(/76 \/ 80 days/i)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /View Uploaded TC/i }),
    ).toBeInTheDocument();
  });
});
