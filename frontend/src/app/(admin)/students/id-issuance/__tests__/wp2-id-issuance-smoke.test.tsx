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

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const mockRefreshWorkspaceAction = vi.fn();
const mockPreviewBatchAction = vi.fn();
const mockApproveBatchAction = vi.fn();
const mockCommitBatchAction = vi.fn();
const mockGenerateMissingIdsAction = vi.fn();
const mockRecordPenAction = vi.fn();
const mockOverridePenAction = vi.fn();
const mockRecordConsentAction = vi.fn();
const mockWithdrawConsentAction = vi.fn();
const mockUpdateDemographicMatchAction = vi.fn();
const mockRecordApaarAction = vi.fn();
const mockOverrideApaarAction = vi.fn();
const mockExportWorkbookAction = vi.fn();
const mockExportCsvAction = vi.fn();
const mockImportSdmsAction = vi.fn();
const mockExportIdCardsAction = vi.fn();
const mockUpdateSettingsAction = vi.fn();

vi.mock("@/app/(admin)/students/id-issuance/actions", () => ({
  refreshIdIssuanceWorkspaceAction: (...args: any[]) =>
    mockRefreshWorkspaceAction(...args),
  loadSectionIdentityRosterAction: vi.fn(),
  previewRollBatchAction: (...args: any[]) => mockPreviewBatchAction(...args),
  approveRollBatchAction: (...args: any[]) => mockApproveBatchAction(...args),
  commitRollBatchAction: (...args: any[]) => mockCommitBatchAction(...args),
  generateStudentIdAction: vi.fn(),
  generateMissingStudentIdsAction: (...args: any[]) =>
    mockGenerateMissingIdsAction(...args),
  recordPenAction: (...args: any[]) => mockRecordPenAction(...args),
  overridePenAction: (...args: any[]) => mockOverridePenAction(...args),
  recordApaarConsentAction: (...args: any[]) => mockRecordConsentAction(...args),
  withdrawApaarConsentAction: (...args: any[]) =>
    mockWithdrawConsentAction(...args),
  getAnnexure1HtmlAction: vi.fn(),
  updateDemographicMatchAction: (...args: any[]) =>
    mockUpdateDemographicMatchAction(...args),
  getCorrectionSlipHtmlAction: vi.fn(),
  requestApaarAction: vi.fn(),
  recordApaarAction: (...args: any[]) => mockRecordApaarAction(...args),
  overrideApaarAction: (...args: any[]) => mockOverrideApaarAction(...args),
  exportSdmsWorkbookAction: (...args: any[]) =>
    mockExportWorkbookAction(...args),
  exportSdmsCsvAction: (...args: any[]) => mockExportCsvAction(...args),
  importSdmsReconciliationAction: (...args: any[]) =>
    mockImportSdmsAction(...args),
  exportIdCardsPdfAction: (...args: any[]) =>
    mockExportIdCardsAction(...args),
  updateSchoolIdentitySettingsAction: (...args: any[]) =>
    mockUpdateSettingsAction(...args),
}));

const mockRequireAuth = vi.fn();
vi.mock("@/lib/serverAuth", () => ({
  requireAuth: (...args: any[]) => mockRequireAuth(...args),
  requireSchool: vi.fn(),
}));

const mockLoadWorkspace = vi.fn();
vi.mock("@/app/(admin)/students/id-issuance/workspaceLoader", () => ({
  loadIdIssuanceWorkspace: (...args: any[]) => mockLoadWorkspace(...args),
}));

vi.mock("@/db", () => ({
  db: {
    query: {
      schools: { findFirst: vi.fn() },
    },
  },
}));

vi.mock("@/db/schema", () => ({
  schools: { isActive: "is_active", id: "id" },
}));

import StudentIdIssuancePage from "../page";
import PrincipalIdIssuancePage from "@/app/(principal)/principal/id-issuance/page";
import { IdIssuanceConsoleClient } from "@/components/students/IdIssuanceConsoleClient";
import type { IdIssuanceWorkspaceData } from "@/app/(admin)/students/id-issuance/workspaceLoader";

function buildWorkspace(batchStatus: "DRAFT" | "APPROVED" | null): IdIssuanceWorkspaceData {
  return {
    schoolId: "sch-1",
    schoolName: "Sunrise Public School",
    schoolUdiseCode: "07010100101",
    hasAcademicYear: true,
    academicYear: { id: "ay-1", label: "2026-27" },
    settings: {
      lateAdmissionRollPolicy: "RENUMBER",
      studentIdPattern: "STU-{YEAR}-{SEQ}",
      apaarMode: "MANUAL_SDMS",
      apaarPrefixRegex: null,
      dpoContactEmail: "dpo@sunrise.edu.in",
      waitlistOfferExpiryDays: 7,
      midYearRequiresTcVerification: true,
      tcDuesPolicy: "STATUTORY_NON_BLOCKING",
    },
    policy: "RENUMBER",
    sections: [
      {
        sectionId: "sec-1",
        classId: "cls-1",
        className: "Class 1",
        gradeLevel: "CLASS_1",
        sectionName: "A",
        studentCount: 2,
        provisionalCount: 1,
        missingRollCount: 0,
        missingStudentIdCount: 1,
        missingPenCount: 1,
        consentPendingCount: 1,
        demographicMismatchCount: 0,
        pendingUdiseCount: 1,
        apaarPendingCount: 1,
        isStale: true,
        staleReason: "1 provisional / unassigned student(s) require alphabetical renumber",
        activeBatch: batchStatus
          ? {
              id: "batch-1",
              status: batchStatus,
              policy: "ALPHABETICAL_RENUMBER",
              cutoffDate: "2026-07-01",
              previewHash: "abc123def4567890",
              totalCount: 2,
              changedCount: 1,
            }
          : null,
      },
    ],
    missingIdQueue: [
      {
        studentId: "stu-1",
        admissionNumber: "ADM-101",
        studentName: "Aarav Gupta",
        classId: "cls-1",
        sectionId: "sec-1",
        className: "Class 1",
        sectionName: "A",
        admissionDate: "2026-04-01",
      },
    ],
    penVerificationQueue: [
      {
        studentId: "stu-1",
        admissionNumber: "ADM-101",
        studentName: "Aarav Gupta",
        className: "Class 1",
        sectionName: "A",
        gradeLevel: "CLASS_2",
        penNumber: null,
        penStatus: "PENDING_SDMS_IMPORT",
        stateStudentCode: null,
        udiseEnrolledUnder: null,
      },
    ],
    consentAndParityQueue: [
      {
        studentId: "stu-1",
        admissionNumber: "ADM-101",
        studentName: "Aarav Gupta",
        className: "Class 1",
        sectionName: "A",
        dateOfBirth: "2015-05-01",
        aadhaarLast4: "4321",
        aadhaarNameMatch: true,
        aadhaarDobMatch: true,
        aadhaarGenderMatch: true,
        apaarConsentStatus: "GRANTED",
        apaarConsentChoice: "OPTION_A_CONSENT",
        apaarIdStatus: "PENDING_UDISE",
        apaarNotes: null,
      },
    ],
    apaarPendingQueue: [
      {
        studentId: "stu-1",
        admissionNumber: "ADM-101",
        studentIdentifier: null,
        studentName: "Aarav Gupta",
        classId: "cls-1",
        sectionId: "sec-1",
        className: "Class 1",
        sectionName: "A",
        aadhaarLast4: "4321",
        penNumber: "21045678901",
        penStatus: "VERIFIED",
        aadhaarNameMatch: true,
        aadhaarDobMatch: true,
        aadhaarGenderMatch: true,
        apaarId: null,
        apaarIdStatus: "PENDING_UDISE",
        apaarConsentStatus: "GRANTED",
        apaarNotes: null,
        sdmsReadinessPercent: 100,
      },
    ],
    optedOutCount: 1,
    withdrawnCount: 0,
    selectedSectionId: "sec-1",
    selectedRoster: {
      section: {
        id: "sec-1",
        name: "A",
        classId: "cls-1",
        className: "Class 1",
        gradeLevel: "CLASS_1",
      },
      activeBatch: batchStatus
        ? {
            id: "batch-1",
            status: batchStatus,
            policy: "ALPHABETICAL_RENUMBER",
            cutoffDate: "2026-07-01",
            previewHash: "abc123def4567890",
            assignments: [
              { studentId: "stu-1", oldRollNumber: "2", newRollNumber: "1" },
            ],
          }
        : null,
      students: [
        {
          id: "stu-1",
          admissionNumber: "ADM-101",
          studentIdentifier: null,
          studentName: "Aarav Gupta",
          firstName: "Aarav",
          lastName: "Gupta",
          dateOfBirth: "2015-05-01",
          gender: "MALE",
          aadhaarLast4: "4321",
          aadhaarNameMatch: true,
          aadhaarDobMatch: true,
          aadhaarGenderMatch: true,
          penNumber: "21045678901",
          penStatus: "VERIFIED",
          stateStudentCode: null,
          udiseEnrolledUnder: "GENERAL",
          sdmsProfileSyncAt: null,
          rollNumber: "2",
          rollNumberStatus: "PROVISIONAL",
          apaarId: null,
          apaarIdStatus: "PENDING_UDISE",
          apaarConsentStatus: "GRANTED",
          apaarConsentChoice: "OPTION_A_CONSENT",
          apaarConsentDate: "2026-04-01",
          thirdPartyServicesOptIn: false,
          isSelfConsent: false,
          consentingGuardianName: "Vikram Gupta",
          guardianIdType: "AADHAAR_MASKED",
          withdrawnAt: null,
          dpoNotifiedAt: null,
          apaarNotes: null,
          sdmsReadiness: {
            scorePercent: 100,
            completedSections: 3,
            totalApplicableSections: 3,
            sections: [],
          },
          proposedRollNumber: batchStatus ? "1" : null,
          rollChanged: Boolean(batchStatus),
        },
        {
          id: "stu-2",
          admissionNumber: "ADM-102",
          studentIdentifier: "STU-2026-0001",
          studentName: "Riya Patel",
          firstName: "Riya",
          lastName: "Patel",
          dateOfBirth: "2015-06-01",
          gender: "FEMALE",
          aadhaarLast4: "8899",
          aadhaarNameMatch: null,
          aadhaarDobMatch: null,
          aadhaarGenderMatch: null,
          penNumber: "21045678902",
          penStatus: "VERIFIED",
          stateStudentCode: null,
          udiseEnrolledUnder: "GENERAL",
          sdmsProfileSyncAt: null,
          rollNumber: "1",
          rollNumberStatus: "FINAL",
          apaarId: null,
          apaarIdStatus: "CONSENT_REFUSED",
          apaarConsentStatus: "OPTED_OUT",
          apaarConsentChoice: "OPTION_B_REFUSED",
          apaarConsentDate: "2026-04-02",
          thirdPartyServicesOptIn: false,
          isSelfConsent: false,
          consentingGuardianName: "Suresh Patel",
          guardianIdType: "VOTER_ID",
          withdrawnAt: null,
          dpoNotifiedAt: null,
          apaarNotes: null,
          sdmsReadiness: {
            scorePercent: 100,
            completedSections: 3,
            totalApplicableSections: 3,
            sections: [],
          },
          proposedRollNumber: null,
          rollChanged: false,
        },
      ],
    },
  };
}

describe("WP2 Track B: 5-Queue ID Issuance Console UI Smoke & Guardrails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders H1 'Issue student identities', all 5 stacked queues, Option B Refused summary, and gates Principal-only buttons", () => {
    render(
      <IdIssuanceConsoleClient
        initialWorkspace={buildWorkspace("DRAFT")}
        viewerRole="SCHOOL_ADMIN"
      />,
    );

    expect(
      screen.getByRole("heading", { name: /Issue student identities/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/1\. Roll Finalization Queue/i)).toBeInTheDocument();
    expect(screen.getByText(/2\. Missing Student IDs/i)).toBeInTheDocument();
    expect(screen.getByText(/3\. PEN Verification Queue/i)).toBeInTheDocument();
    expect(screen.getByText(/4\. Annexure-1 Consent & Aadhaar Parity Queue/i)).toBeInTheDocument();
    expect(screen.getByText(/5\. APAAR & SDMS Sync Queue/i)).toBeInTheDocument();
    expect(screen.getByText(/Option B Refused: 1 \(zero penalty\)/i)).toBeInTheDocument();

    // Commit button not rendered while batch is DRAFT
    expect(screen.queryByRole("button", { name: /Commit Rolls/i })).toBeNull();
    // SCHOOL_ADMIN cannot see Principal-only Override / Withdraw buttons
    expect(screen.queryByRole("button", { name: /^Override$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Withdraw$/i })).toBeNull();
  });

  it("enables Commit when APPROVED, renders finished-state banner after commit, and exposes Principal Override & Withdraw", async () => {
    const approvedWs = buildWorkspace("APPROVED");
    mockCommitBatchAction.mockResolvedValue({
      success: true,
      committedCount: 2,
      changedCount: 1,
      classSectionLabel: "Class 1A",
    });
    mockRefreshWorkspaceAction.mockResolvedValue({
      success: true,
      workspace: buildWorkspace(null),
    });

    render(
      <IdIssuanceConsoleClient
        initialWorkspace={approvedWs}
        viewerRole="PRINCIPAL"
      />,
    );

    expect(screen.getAllByRole("button", { name: /Override/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /Withdraw/i }).length).toBeGreaterThan(0);

    const commitBtn = screen.getByRole("button", {
      name: /Commit Rolls \(Finalize\)/i,
    });
    expect(commitBtn).toBeEnabled();

    fireEvent.click(commitBtn);

    await waitFor(() => {
      expect(mockCommitBatchAction).toHaveBeenCalledWith("batch-1");
    });

    await waitFor(() => {
      expect(
        screen.getByText(/Roll numbers FINALIZED for Class 1A/i),
      ).toBeInTheDocument();
      expect(
        screen.getAllByRole("button", { name: /Print CBSE ID Cards/i }).length,
      ).toBeGreaterThan(0);
    });
  });

  it("opens SDMS Import modal, Annexure-1 Consent modal, Parity modal, and Policy modal with ReDoS/DPO settings", () => {
    render(
      <IdIssuanceConsoleClient
        initialWorkspace={buildWorkspace(null)}
        viewerRole="PRINCIPAL"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Import SDMS/i }));
    expect(screen.getByText(/Run SDMS Reconciliation/i)).toBeInTheDocument();
    const closeBtns = screen.getAllByRole("button", { name: /^Close$/i });
    fireEvent.click(closeBtns[closeBtns.length - 1]!);

    fireEvent.click(screen.getAllByRole("button", { name: /^Consent$/i })[0]!);
    expect(screen.getByText(/Save Annexure-1 Ledger/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));

    fireEvent.click(screen.getAllByRole("button", { name: /^Parity$/i })[0]!);
    expect(screen.getByText(/Save Parity Check/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));

    fireEvent.click(screen.getByRole("button", { name: /^Policy$/i }));
    expect(screen.getByText(/Optional APAAR Prefix Regex/i)).toBeInTheDocument();
    expect(screen.getByText(/DPO Contact Email/i)).toBeInTheDocument();
  });

  it("page-render smoke test: renders StudentIdIssuancePage & PrincipalIdIssuancePage and redirects unauthorized roles", async () => {
    const ws = buildWorkspace("DRAFT");
    mockLoadWorkspace.mockResolvedValue(ws);

    mockRequireAuth.mockResolvedValue({
      userId: "usr-admin",
      email: "admin@school.in",
      role: "SCHOOL_ADMIN",
      schoolId: "sch-1",
    });
    const adminTree = await StudentIdIssuancePage();
    const { unmount } = render(adminTree);
    expect(
      screen.getByRole("heading", { name: /Issue student identities/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Override$/i })).toBeNull();
    unmount();

    mockRequireAuth.mockResolvedValue({
      userId: "usr-prin",
      email: "principal@school.in",
      role: "PRINCIPAL",
      schoolId: "sch-1",
    });
    const principalTree = await PrincipalIdIssuancePage();
    render(principalTree);
    expect(
      screen.getByRole("heading", { name: /Issue student identities/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Override/i }).length).toBeGreaterThan(0);

    mockRequireAuth.mockResolvedValue({
      userId: "usr-teach",
      email: "teacher@school.in",
      role: "TEACHER",
      schoolId: "sch-1",
    });
    await expect(StudentIdIssuancePage()).rejects.toThrow(/NEXT_REDIRECT:/);

    mockRequireAuth.mockResolvedValue({
      userId: "usr-admin",
      email: "admin@school.in",
      role: "SCHOOL_ADMIN",
      schoolId: "sch-1",
    });
    await expect(PrincipalIdIssuancePage()).rejects.toThrow(/NEXT_REDIRECT:/);
  });
});
