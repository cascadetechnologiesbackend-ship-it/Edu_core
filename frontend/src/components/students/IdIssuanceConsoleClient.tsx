"use client";

import React, { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Printer,
  Download,
  Upload,
  Settings,
  Users,
  BadgeCheck,
  ShieldCheck,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Loader2,
  XCircle,
  FileCheck2,
  CreditCard,
  AlertTriangle,
  HelpCircle,
  MoreHorizontal,
  ChevronDown,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { AppModal } from "@/components/ui/AppModal";
import { NextBestAction } from "@/components/ui/NextBestAction";
import { InfoFlashCard } from "@/components/onboarding/InfoFlashCard";
import {
  refreshIdIssuanceWorkspaceAction,
  loadSectionIdentityRosterAction,
  previewRollBatchAction,
  approveRollBatchAction,
  commitRollBatchAction,
  generateStudentIdAction,
  generateMissingStudentIdsAction,
  recordPenAction,
  overridePenAction,
  recordApaarConsentAction,
  withdrawApaarConsentAction,
  getAnnexure1HtmlAction,
  updateDemographicMatchAction,
  syncAadhaarParityAction,
  getCorrectionSlipHtmlAction,
  requestApaarAction,
  recordApaarAction,
  overrideApaarAction,
  exportSdmsWorkbookAction,
  exportSdmsCsvAction,
  importSdmsReconciliationAction,
  exportIdCardsPdfAction,
  updateSchoolIdentitySettingsAction,
  type IdIssuanceWorkspaceData,
  type ActiveBatchClientSummary,
  type SectionStudentIdentityRow,
} from "@/app/(admin)/students/id-issuance/actions";
import {
  APAAR_FAILURE_REASONS,
  GUARDIAN_ID_TYPES,
  GUARDIAN_RELATIONSHIPS,
  UDISE_ENROLLED_UNDER_OPTIONS,
  type ApaarFailureReason,
  type GuardianIdTypeValue,
  type GuardianRelationshipValue,
  type LateAdmissionRollPolicy,
  type RollBatchPolicy,
  type ApaarMode,
} from "@schoolmitra/validators/studentIdentity";

export interface IdIssuanceConsoleClientProps {
  initialWorkspace: IdIssuanceWorkspaceData;
  viewerRole: string;
}

const FAILURE_REASON_LABELS: Record<
  ApaarFailureReason,
  { en: string; hi: string }
> = {
  NAME_MISMATCH: {
    en: "Name mismatch with Aadhaar",
    hi: "आधार से नाम मेल नहीं",
  },
  DOB_MISMATCH: { en: "Date of birth mismatch", hi: "जन्मतिथि मेल नहीं" },
  GENDER_MISMATCH: { en: "Gender mismatch", hi: "लिंग मेल नहीं" },
  PEN_MISSING: { en: "UDISE+ PEN missing", hi: "UDISE+ PEN अनुपलब्ध" },
  AADHAAR_MISMATCH: {
    en: "Aadhaar verification error",
    hi: "आधार सत्यापन त्रुटि",
  },
  NOGEN_AADHAAR_PENDING: {
    en: "NOGEN (Aadhaar update pending)",
    hi: "NOGEN (आधार अपडेट लंबित)",
  },
  OTHER: { en: "Other discrepancy", hi: "अन्य विवरण त्रुटि" },
};

function openPrintableHtmlWindow(html: string, fallbackTitle: string): void {
  const popup = window.open("", "_blank", "noopener,noreferrer");
  if (!popup) {
    toast.error(`Allow popups to print ${fallbackTitle}`);
    return;
  }
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
}

function downloadBase64File(
  base64: string,
  mime: string,
  filename: string,
): void {
  const byteChars = atob(base64);
  const bytes = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) {
    bytes[i] = byteChars.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function IdIssuanceConsoleClient({
  initialWorkspace,
  viewerRole,
}: IdIssuanceConsoleClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [workspace, setWorkspace] =
    useState<IdIssuanceWorkspaceData>(initialWorkspace);

  // Roll Batch controls
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [cutoffDate, setCutoffDate] = useState(todayIso);
  const [batchPolicy, setBatchPolicy] = useState<RollBatchPolicy>(
    "ALPHABETICAL_RENUMBER",
  );
  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    initialWorkspace.selectedSectionId || "",
  );
  const [roster, setRoster] = useState<{
    section: {
      id: string;
      name: string;
      classId: string;
      className: string;
      gradeLevel: string;
    } | null;
    activeBatch: ActiveBatchClientSummary | null;
    students: SectionStudentIdentityRow[];
  } | null>(initialWorkspace.selectedRoster);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [finishedState, setFinishedState] = useState<{
    outcome: string;
    nextActionLabel?: string;
    onNextAction?: () => void;
  } | null>(null);

  // Settings / Policy modal
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsForm, setSettingsForm] = useState({
    lateAdmissionRollPolicy: initialWorkspace.settings
      .lateAdmissionRollPolicy as LateAdmissionRollPolicy,
    studentIdPattern: initialWorkspace.settings.studentIdPattern,
    apaarMode: initialWorkspace.settings.apaarMode as ApaarMode,
    apaarPrefixRegex: initialWorkspace.settings.apaarPrefixRegex || "",
    dpoContactEmail: initialWorkspace.settings.dpoContactEmail || "",
    midYearRequiresTcVerification:
      initialWorkspace.settings.midYearRequiresTcVerification ?? true,
  });

  // PEN verification / override modal
  const [penModal, setPenModal] = useState<{
    studentId: string;
    studentName: string;
    penNumber: string;
    stateStudentCode: string;
    udiseEnrolledUnder: string;
    udiseTransferStatus?:
      | "NOT_APPLICABLE"
      | "WAITING_PREVIOUS_SCHOOL_DROPBOX"
      | "READY_FOR_IMPORT"
      | "IMPORTED_IN_UDISE";
    isVerifiedOverride: boolean;
    reason: string;
  } | null>(null);

  // Annexure-1 Consent Modal
  const [consentModal, setConsentModal] = useState<{
    studentId: string;
    studentName: string;
    consentChoice: "OPTION_A_CONSENT" | "OPTION_B_REFUSED";
    thirdPartyServicesOptIn: boolean;
    isSelfConsent: boolean;
    consentingGuardianName: string;
    guardianRelationship: GuardianRelationshipValue;
    guardianIdType: GuardianIdTypeValue;
    guardianIdLast4: string;
    bilingualLanguageCode: "hi" | "en";
    signedAt: string;
    signedPlace: string;
  } | null>(null);

  // Withdraw Consent Modal (PRINCIPAL ONLY)
  const [withdrawModal, setWithdrawModal] = useState<{
    studentId: string;
    studentName: string;
    withdrawalReason: string;
  } | null>(null);

  // Aadhaar Demographic Parity Modal
  const [parityModal, setParityModal] = useState<{
    studentId: string;
    studentName: string;
    aadhaarNameMatch: boolean;
    aadhaarDobMatch: boolean;
    aadhaarGenderMatch: boolean;
    aadhaarLast4: string;
    udiseEnrolledUnder: string;
    stateStudentCode: string;
    nameAsPerAadhaar?: string;
    dobAsPerAadhaar?: string;
    genderAsPerAadhaar?: "MALE" | "FEMALE" | "OTHER";
    syncSchoolRecord?: boolean;
    confirmedFirstName?: string;
    confirmedLastName?: string;
  } | null>(null);

  // Record APAAR / NOGEN / Mismatch Modal
  const [recordApaarModal, setRecordApaarModal] = useState<{
    studentId: string;
    studentName: string;
    outcome: "GENERATED" | "NOGEN" | "FAILED";
    apaarId: string;
    penNumber: string;
    mismatchReason: ApaarFailureReason;
    notes: string;
  } | null>(null);

  // Principal APAAR Override Modal
  const [overrideApaarModal, setOverrideApaarModal] = useState<{
    studentId: string;
    studentName: string;
    apaarId: string;
    notes: string;
  } | null>(null);

  // SDMS XLSX / CSV Import Modal
  const [sdmsImportModalOpen, setSdmsImportModalOpen] = useState(false);
  const [importFileType, setImportFileType] = useState<"XLSX" | "CSV">("XLSX");
  const [importBase64, setImportBase64] = useState("");
  const [csvImportText, setCsvImportText] = useState("");
  const [allowOverrideImport, setAllowOverrideImport] = useState(false);
  const [importReport, setImportReport] = useState<{
    totalRows: number;
    updatedCount: number;
    skippedCount: number;
    errors: Array<{ rowNumber: number; identifier: string; error: string }>;
  } | null>(null);

  const isPrincipal = viewerRole === "PRINCIPAL";
  const isSuperAdmin = viewerRole === "SUPER_ADMIN";

  // Apple HIG UI navigation state
  const [activeTab, setActiveTab] = useState<"govt" | "rolls">("govt");
  const [govtFilter, setGovtFilter] = useState<
    "ALL" | "NEEDS_PEN" | "NEEDS_CONSENT_MATCH" | "READY_APAAR" | "COMPLETED"
  >("ALL");
  const [syncMenuOpen, setSyncMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);

  type GovtRowFilterKey =
    | "NEEDS_PEN"
    | "NEEDS_CONSENT_MATCH"
    | "READY_APAAR"
    | "COMPLETED";

  const deriveGovtStatus = (stu: SectionStudentIdentityRow): {
    bucket: GovtRowFilterKey;
    penDone: boolean;
    penActive: boolean;
    consentMatchDone: boolean;
    consentMatchActive: boolean;
    consentExempt: boolean;
    apaarDone: boolean;
    apaarActive: boolean;
    apaarExempt: boolean;
    plainStatus: string;
    primaryLabel: string;
    primaryKind: "pen" | "consent" | "parity" | "apaar" | "view";
  } => {
    const penDone = stu.penStatus === "VERIFIED";
    const isWithdrawn = stu.apaarConsentChoice === "WITHDRAWN";
    const isOptedOut = stu.apaarConsentStatus === "OPTED_OUT" && !isWithdrawn;
    const isApaarDone =
      stu.apaarIdStatus === "GENERATED" ||
      stu.apaarIdStatus === "MANUAL_OVERRIDE";
    const hasConsent =
      stu.apaarConsentStatus === "GRANTED" ||
      stu.apaarConsentChoice === "OPTION_A_CONSENT";
    const parityMatched =
      stu.aadhaarNameMatch === true &&
      stu.aadhaarDobMatch === true &&
      stu.aadhaarGenderMatch === true;
    const parityMismatch =
      stu.apaarIdStatus === "DEMOGRAPHIC_MISMATCH" ||
      stu.aadhaarNameMatch === false ||
      stu.aadhaarDobMatch === false ||
      stu.aadhaarGenderMatch === false;

    if (isWithdrawn) {
      return {
        bucket: "COMPLETED",
        penDone,
        penActive: false,
        consentMatchDone: false,
        consentMatchActive: false,
        consentExempt: true,
        apaarDone: isApaarDone,
        apaarActive: false,
        apaarExempt: !isApaarDone,
        plainStatus: isApaarDone
          ? "Consent withdrawn — UDISE+ follow-up needed"
          : "Consent withdrawn by parent",
        primaryLabel: "View Record",
        primaryKind: "view",
      };
    }

    if (isOptedOut && penDone) {
      return {
        bucket: "COMPLETED",
        penDone: true,
        penActive: false,
        consentMatchDone: false,
        consentMatchActive: false,
        consentExempt: true,
        apaarDone: false,
        apaarActive: false,
        apaarExempt: true,
        plainStatus: "Opted out by parent (no penalty)",
        primaryLabel: "View Record",
        primaryKind: "view",
      };
    }

    if (penDone && isApaarDone) {
      return {
        bucket: "COMPLETED",
        penDone: true,
        penActive: false,
        consentMatchDone: true,
        consentMatchActive: false,
        consentExempt: false,
        apaarDone: true,
        apaarActive: false,
        apaarExempt: false,
        plainStatus: stu.apaarId ? `APAAR verified · ${stu.apaarId}` : "APAAR verified",
        primaryLabel: "View Record",
        primaryKind: "view",
      };
    }

    if (!penDone) {
      const statusMsg =
        stu.penStatus === "PENDING_SDMS_IMPORT"
          ? "Waiting on previous school Dropbox"
          : stu.penStatus === "DUPLICATE_FLAGGED"
            ? "Duplicate PEN needs review"
            : "Step 1 of 3 · Needs 11-digit PEN";
      return {
        bucket: "NEEDS_PEN",
        penDone: false,
        penActive: true,
        consentMatchDone: false,
        consentMatchActive: false,
        consentExempt: isOptedOut,
        apaarDone: false,
        apaarActive: false,
        apaarExempt: isOptedOut,
        plainStatus: statusMsg,
        primaryLabel: "Verify PEN",
        primaryKind: "pen",
      };
    }

    if (!hasConsent) {
      return {
        bucket: "NEEDS_CONSENT_MATCH",
        penDone: true,
        penActive: false,
        consentMatchDone: false,
        consentMatchActive: true,
        consentExempt: false,
        apaarDone: false,
        apaarActive: false,
        apaarExempt: false,
        plainStatus: "Step 2 of 3 · Parent consent pending",
        primaryLabel: "Record Consent",
        primaryKind: "consent",
      };
    }

    if (!parityMatched) {
      return {
        bucket: "NEEDS_CONSENT_MATCH",
        penDone: true,
        penActive: false,
        consentMatchDone: false,
        consentMatchActive: true,
        consentExempt: false,
        apaarDone: false,
        apaarActive: false,
        apaarExempt: false,
        plainStatus: parityMismatch
          ? "Step 2 of 3 · Aadhaar details do not match"
          : "Step 2 of 3 · Check Name, DOB & Gender match",
        primaryLabel: "Verify Aadhaar Match",
        primaryKind: "parity",
      };
    }

    return {
      bucket: "READY_APAAR",
      penDone: true,
      penActive: false,
      consentMatchDone: true,
      consentMatchActive: false,
      consentExempt: false,
      apaarDone: false,
      apaarActive: true,
      apaarExempt: false,
      plainStatus:
        stu.apaarIdStatus === "PENDING_UDISE"
          ? "Step 3 of 3 · Submitted on UDISE+ portal"
          : "Step 3 of 3 · Ready to generate on UDISE+",
      primaryLabel: "Record APAAR",
      primaryKind: "apaar",
    };
  };

  const govtRows = useMemo(() => {
    const base = roster?.students ?? [];
    return base.map((stu) => ({ stu, status: deriveGovtStatus(stu) }));
  }, [roster?.students]);

  const govtCounts = useMemo(() => {
    let needsPen = 0;
    let needsConsentMatch = 0;
    let readyApaar = 0;
    let completed = 0;
    for (const r of govtRows) {
      if (r.status.bucket === "NEEDS_PEN") needsPen++;
      else if (r.status.bucket === "NEEDS_CONSENT_MATCH") needsConsentMatch++;
      else if (r.status.bucket === "READY_APAAR") readyApaar++;
      else completed++;
    }
    return {
      all: govtRows.length,
      needsPen,
      needsConsentMatch,
      readyApaar,
      completed,
    };
  }, [govtRows]);

  const filteredGovtRows = useMemo(() => {
    if (govtFilter === "ALL") return govtRows;
    return govtRows.filter((r) => r.status.bucket === govtFilter);
  }, [govtRows, govtFilter]);

  const staleSections = useMemo(
    () =>
      workspace.sections.filter(
        (s) => s.isStale || Boolean(s.activeBatch) || s.missingRollCount > 0,
      ),
    [workspace.sections],
  );

  const refreshWorkspace = async (sectionOverride?: string) => {
    const res = await refreshIdIssuanceWorkspaceAction({
      ...(workspace.academicYear?.id
        ? { academicYearId: workspace.academicYear.id }
        : {}),
      ...(sectionOverride || selectedSectionId
        ? { sectionId: sectionOverride || selectedSectionId }
        : {}),
    });
    if (res.success) {
      setWorkspace(res.workspace);
      if (res.workspace.selectedSectionId) {
        setSelectedSectionId(res.workspace.selectedSectionId);
      }
      setRoster(res.workspace.selectedRoster);
    }
  };

  const handleSelectSection = (sectionId: string) => {
    setSelectedSectionId(sectionId);
    setBannerError(null);
    if (!workspace.academicYear) return;
    startTransition(async () => {
      const res = await loadSectionIdentityRosterAction(
        workspace.academicYear!.id,
        sectionId,
      );
      if (res.success) {
        setRoster({
          section: res.section,
          activeBatch: res.activeBatch,
          students: res.students,
        });
      } else {
        setBannerError(res.error);
      }
    });
  };

  const handlePreviewBatch = () => {
    if (!workspace.academicYear || !roster?.section) return;
    setBannerError(null);
    startTransition(async () => {
      const res = await previewRollBatchAction({
        academicYearId: workspace.academicYear!.id,
        classId: roster.section!.classId,
        sectionId: roster.section!.id,
        cutoffDate,
        policy: batchPolicy,
      });
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(
        `Preview generated (${res.assignments.length} students). Ready for Principal approval.`,
      );
      setFinishedState({
        outcome: `Roll preview generated for ${roster.section?.className} - ${roster.section?.name} (DRAFT).`,
      });
      await refreshWorkspace(roster.section?.id);
    });
  };

  const handleApproveBatch = () => {
    const batchId = roster?.activeBatch?.id;
    if (!batchId) return;
    setBannerError(null);
    startTransition(async () => {
      const res = await approveRollBatchAction(batchId);
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success("Batch approved! Click Commit Rolls to finalize.");
      setFinishedState({
        outcome: "Roll batch approved and ready for atomic commit.",
      });
      await refreshWorkspace(selectedSectionId);
    });
  };

  const handleCommitBatch = () => {
    const batchId = roster?.activeBatch?.id;
    if (!batchId) return;
    setBannerError(null);
    startTransition(async () => {
      const res = await commitRollBatchAction(batchId);
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(
        `Rolls finalized for ${res.classSectionLabel} (${res.committedCount} students).`,
      );
      setFinishedState({
        outcome: `Roll numbers FINALIZED for ${res.classSectionLabel} (${res.changedCount} updated, all active students locked to FINAL).`,
        nextActionLabel: "Print CBSE ID Cards",
        onNextAction: handleExportIdCardsPdf,
      });
      await refreshWorkspace(selectedSectionId);
      router.refresh();
    });
  };

  const handleGenerateMissingIds = () => {
    const ids = workspace.missingIdQueue.map((m) => m.studentId);
    if (ids.length === 0) return;
    setBannerError(null);
    startTransition(async () => {
      const res = await generateMissingStudentIdsAction(ids);
      if (!res.success) {
        setBannerError(res.error || "Failed to generate student IDs.");
        return;
      }
      toast.success(`Issued ${res.generatedCount} permanent Student ID(s).`);
      setFinishedState({
        outcome: `${res.generatedCount} permanent Student ID(s) issued (${res.skippedCount} skipped).`,
      });
      await refreshWorkspace(selectedSectionId);
    });
  };

  const handleGenerateSingleId = (
    studentId: string,
    forceRegenerate = false,
  ) => {
    setBannerError(null);
    startTransition(async () => {
      const res = await generateStudentIdAction(studentId, forceRegenerate);
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(`Student ID issued: ${res.studentIdentifier}`);
      await refreshWorkspace(selectedSectionId);
    });
  };

  const handleSavePen = (e: React.FormEvent) => {
    e.preventDefault();
    if (!penModal) return;
    setBannerError(null);
    startTransition(async () => {
      const res = penModal.isVerifiedOverride
        ? await overridePenAction({
            studentId: penModal.studentId,
            penNumber: penModal.penNumber,
            reason: penModal.reason,
          })
        : await recordPenAction({
            studentId: penModal.studentId,
            penNumber: penModal.penNumber,
            ...(penModal.stateStudentCode
              ? { stateStudentCode: penModal.stateStudentCode }
              : {}),
            ...(penModal.udiseEnrolledUnder
              ? { udiseEnrolledUnder: penModal.udiseEnrolledUnder }
              : {}),
            ...(penModal.udiseTransferStatus
              ? { udiseTransferStatus: penModal.udiseTransferStatus }
              : {}),
          });

      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(`Verified PEN saved: ${res.penNumber}`);
      setPenModal(null);
      await refreshWorkspace(selectedSectionId);
    });
  };

  const handleSaveConsent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!consentModal) return;
    setBannerError(null);
    startTransition(async () => {
      const res = await recordApaarConsentAction({
        studentId: consentModal.studentId,
        consentChoice: consentModal.consentChoice,
        thirdPartyServicesOptIn: consentModal.thirdPartyServicesOptIn,
        isSelfConsent: consentModal.isSelfConsent,
        consentingGuardianName: consentModal.consentingGuardianName,
        guardianRelationship: consentModal.isSelfConsent
          ? "SELF"
          : consentModal.guardianRelationship,
        guardianIdType: consentModal.guardianIdType,
        ...(consentModal.guardianIdLast4
          ? { guardianIdLast4: consentModal.guardianIdLast4 }
          : {}),
        bilingualLanguageCode: consentModal.bilingualLanguageCode,
        signedAt: consentModal.signedAt,
        ...(consentModal.signedPlace
          ? { signedPlace: consentModal.signedPlace }
          : {}),
      });
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(
        consentModal.consentChoice === "OPTION_A_CONSENT"
          ? "MoE Annexure-1 Option A consent recorded."
          : "Option B recorded. Student remains fully eligible with zero penalty.",
      );
      setConsentModal(null);
      await refreshWorkspace(selectedSectionId);
    });
  };

  const handlePrintAnnexure1 = (studentId: string) => {
    if (typeof window !== "undefined") {
      const popup = window.open(
        `/api/students/${encodeURIComponent(studentId)}/annexure-1-pdf`,
        "_blank",
        "noopener,noreferrer",
      );
      if (popup) return;
    }
    startTransition(async () => {
      const res = await getAnnexure1HtmlAction(studentId, "both");
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      openPrintableHtmlWindow(res.html, "Annexure-1 Consent Form");
    });
  };

  const handleWithdrawConsentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!withdrawModal) return;
    setBannerError(null);
    startTransition(async () => {
      const res = await withdrawApaarConsentAction({
        studentId: withdrawModal.studentId,
        withdrawalReason: withdrawModal.withdrawalReason,
      });
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(
        res.dpoEmailUnconfigured
          ? "Consent withdrawn (Principal signed off; configure DPO email in Policy to notify)."
          : "Consent withdrawn, DPO notified, and SDMS/API sync halted.",
      );
      setWithdrawModal(null);
      await refreshWorkspace(selectedSectionId);
    });
  };

  const handleSaveParity = (e: React.FormEvent) => {
    e.preventDefault();
    if (!parityModal) return;
    setBannerError(null);
    startTransition(async () => {
      if (
        parityModal.nameAsPerAadhaar?.trim() &&
        parityModal.dobAsPerAadhaar &&
        parityModal.genderAsPerAadhaar
      ) {
        const syncRes = await syncAadhaarParityAction({
          studentId: parityModal.studentId,
          nameAsPerAadhaar: parityModal.nameAsPerAadhaar.trim(),
          dobAsPerAadhaar: parityModal.dobAsPerAadhaar,
          genderAsPerAadhaar: parityModal.genderAsPerAadhaar,
          syncSchoolRecord: Boolean(parityModal.syncSchoolRecord),
          ...(parityModal.syncSchoolRecord
            ? {
                confirmedFirstName: parityModal.confirmedFirstName?.trim() || "",
                confirmedLastName: parityModal.confirmedLastName?.trim() || "",
              }
            : {}),
        });
        if (!syncRes.success) {
          setBannerError(syncRes.error);
          toast.error(syncRes.error);
          return;
        }
        toast.success(
          parityModal.syncSchoolRecord
            ? "School record synced to match Aadhaar (encrypted & audit-logged)."
            : `Aadhaar parity saved (${syncRes.demographicParityStatus}).`,
        );
        setParityModal(null);
        await refreshWorkspace(selectedSectionId);
        return;
      }
      const res = await updateDemographicMatchAction({
        studentId: parityModal.studentId,
        aadhaarNameMatch: parityModal.aadhaarNameMatch,
        aadhaarDobMatch: parityModal.aadhaarDobMatch,
        aadhaarGenderMatch: parityModal.aadhaarGenderMatch,
        ...(parityModal.aadhaarLast4
          ? { aadhaarLast4: parityModal.aadhaarLast4 }
          : {}),
        ...(parityModal.udiseEnrolledUnder
          ? { udiseEnrolledUnder: parityModal.udiseEnrolledUnder }
          : {}),
        ...(parityModal.stateStudentCode
          ? { stateStudentCode: parityModal.stateStudentCode }
          : {}),
      });
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(
        res.allMatched
          ? "Aadhaar parity verified (Name, DOB, Gender)."
          : "Demographic mismatch flagged; parent correction slip available.",
      );
      setParityModal(null);
      await refreshWorkspace(selectedSectionId);
    });
  };

  const handlePrintCorrectionSlip = (studentId: string) => {
    startTransition(async () => {
      const res = await getCorrectionSlipHtmlAction(studentId);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      openPrintableHtmlWindow(res.html, "Parent Demographic Correction Slip");
    });
  };

  const handleRequestApaar = (studentId: string) => {
    setBannerError(null);
    startTransition(async () => {
      const res = await requestApaarAction(studentId);
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success("Student queued in UDISE+ SDMS (PENDING_UDISE).");
      await refreshWorkspace(selectedSectionId);
    });
  };

  const handleSubmitRecordApaar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!recordApaarModal) return;
    setBannerError(null);
    startTransition(async () => {
      const payload =
        recordApaarModal.outcome === "GENERATED"
          ? {
              studentId: recordApaarModal.studentId,
              outcome: "GENERATED" as const,
              apaarId: recordApaarModal.apaarId,
              ...(recordApaarModal.penNumber
                ? { penNumber: recordApaarModal.penNumber }
                : {}),
              ...(recordApaarModal.notes
                ? { notes: recordApaarModal.notes }
                : {}),
            }
          : recordApaarModal.outcome === "NOGEN"
            ? {
                studentId: recordApaarModal.studentId,
                outcome: "NOGEN" as const,
                ...(recordApaarModal.notes
                  ? { notes: recordApaarModal.notes }
                  : {}),
              }
            : {
                studentId: recordApaarModal.studentId,
                outcome: "FAILED" as const,
                mismatchReason: recordApaarModal.mismatchReason,
                ...(recordApaarModal.notes
                  ? { notes: recordApaarModal.notes }
                  : {}),
              };
      const res = await recordApaarAction(payload);
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(`APAAR outcome saved (${res.apaarIdStatus}).`);
      setRecordApaarModal(null);
      await refreshWorkspace(selectedSectionId);
    });
  };

  const handleSubmitOverrideApaar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideApaarModal) return;
    setBannerError(null);
    startTransition(async () => {
      const res = await overrideApaarAction({
        studentId: overrideApaarModal.studentId,
        apaarId: overrideApaarModal.apaarId,
        notes: overrideApaarModal.notes,
      });
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(`Principal Override applied: ${res.apaarId}`);
      setOverrideApaarModal(null);
      await refreshWorkspace(selectedSectionId);
    });
  };

  const handleExportWorkbook = () => {
    setBannerError(null);
    startTransition(async () => {
      const res = await exportSdmsWorkbookAction({
        ...(workspace.academicYear?.id
          ? { academicYearId: workspace.academicYear.id }
          : {}),
      });
      if (!res.success) {
        setBannerError(res.error);
        return;
      }
      downloadBase64File(
        res.xlsxBase64,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        res.filename,
      );
      toast.success(`Exported 4-sheet SDMS workbook (${res.filename})`);
    });
  };

  const handleExportCsv = () => {
    setBannerError(null);
    startTransition(async () => {
      const res = await exportSdmsCsvAction({
        ...(workspace.academicYear?.id
          ? { academicYearId: workspace.academicYear.id }
          : {}),
      });
      if (!res.success) {
        setBannerError(res.error);
        return;
      }
      const blob = new Blob([res.csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = res.filename;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported UDISE+ / APAAR CSV (${res.filename})`);
    });
  };

  const handleExportIdCardsPdf = () => {
    setBannerError(null);
    startTransition(async () => {
      const res = await exportIdCardsPdfAction({
        ...(workspace.academicYear?.id
          ? { academicYearId: workspace.academicYear.id }
          : {}),
        ...(selectedSectionId ? { sectionId: selectedSectionId } : {}),
      });
      if (!res.success) {
        setBannerError(res.error);
        return;
      }
      if (!res.pdfBase64) {
        toast.info("No active students found in selected scope for ID cards.");
        return;
      }
      downloadBase64File(res.pdfBase64, "application/pdf", res.filename);
      toast.success(
        `Generated CBSE-compliant ID card batch (${res.totalCards} card(s)).`,
      );
    });
  };

  const handleImportSdmsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    startTransition(async () => {
      const res = await importSdmsReconciliationAction({
        fileType: importFileType,
        ...(importFileType === "XLSX"
          ? { fileContentBase64: importBase64 }
          : { csvText: csvImportText }),
        allowOverrideGenerated: isPrincipal && allowOverrideImport,
      });
      setImportReport({
        totalRows: res.totalRows,
        updatedCount: res.updatedCount,
        skippedCount: res.skippedCount,
        errors: res.errors,
      });
      if (res.updatedCount > 0) {
        toast.success(
          `Imported ${res.updatedCount} student row(s) (${res.skippedCount} skipped).`,
        );
        await refreshWorkspace(selectedSectionId);
      } else if (res.error) {
        setBannerError(res.error);
      }
    });
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    startTransition(async () => {
      const res = await updateSchoolIdentitySettingsAction({
        lateAdmissionRollPolicy: settingsForm.lateAdmissionRollPolicy,
        studentIdPattern: settingsForm.studentIdPattern,
        apaarMode: settingsForm.apaarMode,
        apaarPrefixRegex: settingsForm.apaarPrefixRegex.trim() || null,
        dpoContactEmail: settingsForm.dpoContactEmail.trim() || null,
        midYearRequiresTcVerification:
          settingsForm.midYearRequiresTcVerification,
      });
      if (!res.success) {
        setBannerError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success("School identity policy updated.");
      setSettingsModalOpen(false);
      await refreshWorkspace(selectedSectionId);
    });
  };

  if (!workspace.hasAcademicYear) {
    return (
      <div className="p-6 max-w-6xl mx-auto space-y-6">
        <header>
          <h1 className="text-2xl sm:text-3xl font-bold text-foreground">
            Student Identities
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {workspace.schoolName} &bull; Roll numbers, Student IDs, PEN &amp; APAAR
          </p>
        </header>

      {(!workspace.schoolUdiseCode || !/^\d{11}$/.test(workspace.schoolUdiseCode)) && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 print:hidden"
        >
          <div className="flex items-start gap-2.5 text-sm text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>
              <strong>School UDISE+ Code missing or invalid:</strong> Set your exact 11-digit UDISE+ school code before generating Annexure-1 consent forms or bulk SDMS exports.
            </span>
          </div>
          <Link
            href="/settings/school-setup"
            className="shrink-0 inline-flex items-center justify-center rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-2 text-xs font-semibold transition"
          >
            Configure in School Setup
          </Link>
        </div>
      )}
        <div className="rounded-2xl border border-border/50 bg-card p-8 text-center space-y-3">
          <p className="text-base font-semibold text-foreground">
            No active Academic Year found
          </p>
          <p className="text-sm text-muted-foreground">
            Configure an active academic year before previewing roll numbers or issuing student IDs.
          </p>
          <Link
            href="/academics"
            prefetch={false}
            className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold"
          >
            Open Academics Setup
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      <InfoFlashCard
        cardId="students-id-issuance-guide"
        title="How Student IDs, PEN & APAAR Work Together"
        what="Student ID and Roll Numbers belong to your school. PEN (11 digits) and APAAR (12 digits) are national IDs generated on the official UDISE+ SDMS portal — never generated inside this ERP."
        why="Parents can complete optional Annexure-1 APAAR consent digitally in the Parent PWA in under 1 minute, saving paper chasing."
        tip="Verify Name & DOB match Aadhaar before exporting CSV to UDISE+ so approvals don't bounce."
      />

      {/* Clean Apple HIG Header & Consolidated Toolbar (Max 2 Controls) */}
      <header className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pt-1 print:hidden">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
              Student Identities
            </h1>
            <button
              type="button"
              onClick={() => setGuideOpen((v) => !v)}
              aria-label="How UDISE+ PEN and APAAR Work"
              title="How UDISE+ PEN & APAAR Work"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border/60 bg-card text-muted-foreground hover:text-foreground hover:bg-muted/60 transition"
            >
              <HelpCircle className="w-4 h-4" />
            </button>
          </div>
          <p className="text-sm text-muted-foreground truncate">
            {workspace.schoolName}
            {workspace.academicYear?.label ? ` · ${workspace.academicYear.label}` : ""}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Control 1: Sync with UDISE+ Dropdown */}
          <div className="relative">
            <button
              type="button"
              data-tour-id="cta-sync-udise"
              onClick={() => {
                setSyncMenuOpen((v) => !v);
                setMoreMenuOpen(false);
              }}
              disabled={isPending}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-border/60 bg-card hover:bg-muted/50 text-sm font-semibold text-foreground inline-flex items-center gap-2 transition active:scale-[0.98]"
            >
              <RefreshCw className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Sync with UDISE+</span>
              <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
            </button>
            {syncMenuOpen && (
              <div
                className="fixed inset-0 z-20"
                onClick={() => setSyncMenuOpen(false)}
              />
            )}
            {syncMenuOpen && (
              <div className="absolute right-0 mt-2 w-60 rounded-2xl border border-border/60 bg-card shadow-lg p-1.5 z-30 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSyncMenuOpen(false);
                    handleExportWorkbook();
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium text-foreground hover:bg-muted/60 flex items-center gap-2.5"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Export for UDISE+ (Excel)</span>
                </button>
                <a
                  href="/api/compliance/udise-export"
                  onClick={() => setSyncMenuOpen(false)}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium text-foreground hover:bg-muted/60 flex items-center gap-2.5"
                >
                  <Download className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Export UDISE+ CSV</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setSyncMenuOpen(false);
                    handleExportCsv();
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium text-foreground hover:bg-muted/60 flex items-center gap-2.5"
                >
                  <Download className="w-4 h-4 text-muted-foreground" />
                  <span>Export APAAR Roster CSV</span>
                </button>
                <div className="my-1 border-t border-border/40" />
                <button
                  type="button"
                  onClick={() => {
                    setSyncMenuOpen(false);
                    setImportReport(null);
                    setSdmsImportModalOpen(true);
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 flex items-center gap-2.5"
                >
                  <Upload className="w-4 h-4" />
                  <span>Import UDISE+ Results</span>
                </button>
              </div>
            )}
          </div>

          {/* Control 2: Overflow Menu */}
          <div className="relative">
            <button
              type="button"
              data-tour-id="cta-sync-udise"
              onClick={() => {
                setMoreMenuOpen((v) => !v);
                setSyncMenuOpen(false);
              }}
              aria-label="More identity actions"
              className="min-h-[40px] w-[40px] rounded-xl border border-border/60 bg-card hover:bg-muted/50 text-foreground inline-flex items-center justify-center transition active:scale-[0.98]"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
            {moreMenuOpen && (
              <div
                className="fixed inset-0 z-20"
                onClick={() => setMoreMenuOpen(false)}
              />
            )}
            {moreMenuOpen && (
              <div className="absolute right-0 mt-2 w-52 rounded-2xl border border-border/60 bg-card shadow-lg p-1.5 z-30 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    handleExportIdCardsPdf();
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium text-foreground hover:bg-muted/60 flex items-center gap-2.5"
                >
                  <CreditCard className="w-4 h-4 text-muted-foreground" />
                  <span>Print ID Cards</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    window.print();
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium text-foreground hover:bg-muted/60 flex items-center gap-2.5"
                >
                  <Printer className="w-4 h-4 text-muted-foreground" />
                  <span>Print Roll List</span>
                </button>
                <div className="my-1 border-t border-border/40" />
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setSettingsForm({
                      lateAdmissionRollPolicy:
                        workspace.settings.lateAdmissionRollPolicy,
                      studentIdPattern: workspace.settings.studentIdPattern,
                      apaarMode: workspace.settings.apaarMode,
                      apaarPrefixRegex: workspace.settings.apaarPrefixRegex || "",
                      dpoContactEmail: workspace.settings.dpoContactEmail || "",
                      midYearRequiresTcVerification:
                        workspace.settings.midYearRequiresTcVerification ?? true,
                    });
                    setSettingsModalOpen(true);
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium text-foreground hover:bg-muted/60 flex items-center gap-2.5"
                >
                  <Settings className="w-4 h-4 text-muted-foreground" />
                  <span>ID &amp; Roll Policy</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Collapsible 3-Step Guide Popover */}
      {guideOpen && (
        <div className="rounded-2xl border border-blue-500/25 bg-blue-500/5 p-4 text-sm space-y-3 print:hidden">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-semibold text-foreground">
                How UDISE+ PEN &amp; APAAR Work (3 Steps)
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                PEN and APAAR IDs are issued on the official government portal (sdms.udiseplus.gov.in). Use Export &amp; Import to stay synced without manual retyping.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="text-xs font-semibold text-muted-foreground hover:text-foreground px-2 py-1"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-border/50 bg-card p-3 space-y-1">
              <p className="font-semibold text-foreground">1. 11-Digit PEN</p>
              <p className="text-muted-foreground">
                Fresh admissions get a new PEN via UDISE+ upload. Transfer students keep their existing PEN after the old school releases them in the Dropbox.
              </p>
            </div>
            <div className="rounded-xl border border-border/50 bg-card p-3 space-y-1">
              <p className="font-semibold text-foreground">2. Consent &amp; Aadhaar Match</p>
              <p className="text-muted-foreground">
                Print Annexure-1 consent (optional, zero penalty for opting out) and verify Name, DOB, and Gender match Aadhaar exactly.
              </p>
            </div>
            <div className="rounded-xl border border-border/50 bg-card p-3 space-y-1">
              <p className="font-semibold text-foreground">3. 12-Digit APAAR ID</p>
              <p className="text-muted-foreground">
                Once steps 1 &amp; 2 are green, generate APAAR inside UDISE+ and import the results sheet back here.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Missing 11-Digit School UDISE Code Warning */}
      {(!workspace.schoolUdiseCode || !/^\d{11}$/.test(workspace.schoolUdiseCode)) && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 print:hidden"
        >
          <div className="flex items-start gap-2.5 text-sm text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>
              <strong>School UDISE+ Code missing:</strong> Add your 11-digit UDISE+ school code before generating Annexure-1 consent forms or UDISE+ exports.
            </span>
          </div>
          <Link
            href="/settings/school-setup"
            className="shrink-0 inline-flex items-center justify-center rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-2 text-xs font-semibold transition"
          >
            Configure in School Setup
          </Link>
        </div>
      )}

      {finishedState && (
        <div className="print:hidden">
          <NextBestAction
            isCelebration
            outcome={finishedState.outcome}
            {...(finishedState.nextActionLabel && finishedState.onNextAction
              ? {
                  suggestion: {
                    label: finishedState.nextActionLabel,
                    onClick: finishedState.onNextAction,
                    primary: true,
                  },
                }
              : {})}
            onDismiss={() => setFinishedState(null)}
          />
        </div>
      )}

      {bannerError && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300 flex items-center justify-between gap-3 print:hidden"
        >
          <div className="flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{bannerError}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="text-xs font-semibold underline min-h-[36px] px-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Two Clean Segmented Tabs (Separating Unrelated Workflows) */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 print:hidden">
        <div
          role="tablist"
          aria-label="Student identity workspace tabs"
          className="inline-flex w-full sm:w-auto rounded-2xl border border-border/60 bg-muted/50 p-1 gap-1"
        >
          <button
            role="tab"
            type="button"
            aria-selected={activeTab === "govt"}
            onClick={() => setActiveTab("govt")}
            className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-sm font-semibold transition ${
              activeTab === "govt"
                ? "bg-card text-foreground shadow-sm border border-border/50"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Govt IDs (PEN &amp; APAAR)
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={activeTab === "rolls"}
            onClick={() => setActiveTab("rolls")}
            className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-sm font-semibold transition ${
              activeTab === "rolls"
                ? "bg-card text-foreground shadow-sm border border-border/50"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Roll Numbers &amp; School IDs
          </button>
        </div>

        {/* Shared Section Picker */}
        <div className="flex items-center gap-2">
          <label
            htmlFor="identity-section-select"
            className="text-xs font-semibold text-muted-foreground whitespace-nowrap"
          >
            Section
          </label>
          <select
            id="identity-section-select"
            value={selectedSectionId}
            onChange={(e) => handleSelectSection(e.target.value)}
            className="min-h-[40px] rounded-xl border border-border/60 bg-card px-3 py-1.5 text-sm font-medium text-foreground"
          >
            {workspace.sections.map((sec) => (
              <option key={sec.sectionId} value={sec.sectionId}>
                {sec.className} — {sec.sectionName} ({sec.studentCount})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* ─── TAB 1: GOVT IDs (PEN & APAAR) ──────────────────────────────────── */}
      {activeTab === "govt" && (
        <section className="space-y-4">
          {/* Data-Intention Status Strip (Replaces Duplicate Queues 3, 4 & 5) */}
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {(
              [
                { key: "ALL", label: `All (${govtCounts.all})` },
                {
                  key: "NEEDS_PEN",
                  label: `1 · Needs PEN (${govtCounts.needsPen})`,
                },
                {
                  key: "NEEDS_CONSENT_MATCH",
                  label: `2 · Consent & Match (${govtCounts.needsConsentMatch})`,
                },
                {
                  key: "READY_APAAR",
                  label: `3 · Ready for APAAR (${govtCounts.readyApaar})`,
                },
                {
                  key: "COMPLETED",
                  label: `Completed / Opted Out (${govtCounts.completed})`,
                },
              ] as const
            ).map((pill) => {
              const active = govtFilter === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setGovtFilter(pill.key)}
                  className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold border transition ${
                    active
                      ? "bg-blue-600 text-white border-blue-600 shadow-sm"
                      : "bg-card text-muted-foreground border-border/60 hover:bg-muted/60 hover:text-foreground"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          {/* Single Unified Student Compliance Table (Responsive Cards < md) */}
          <div className="rounded-2xl border border-border/60 bg-card overflow-visible shadow-sm">
            {filteredGovtRows.length === 0 ? (
              <div className="py-12 px-6 text-center space-y-1.5">
                <CheckCircle2 className="w-6 h-6 mx-auto text-emerald-500" />
                <p className="text-sm font-semibold text-foreground">
                  No students in this stage
                </p>
                <p className="text-xs text-muted-foreground">
                  {govtFilter === "ALL"
                    ? "Select another section or enroll students to manage PEN and APAAR IDs."
                    : "Choose another filter above to view remaining students."}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border/40">
                {/* Desktop Column Headers */}
                <div className="hidden md:grid md:grid-cols-12 gap-4 px-5 py-3 bg-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground rounded-t-2xl">
                  <div className="col-span-3">Student</div>
                  <div className="col-span-3">3-Step Progress</div>
                  <div className="col-span-3">Status</div>
                  <div className="col-span-3 text-right">Next Action</div>
                </div>

                {filteredGovtRows.map(({ stu, status }) => {
                  const triggerPrimary = () => {
                    if (status.primaryKind === "pen") {
                      setPenModal({
                        studentId: stu.id,
                        studentName: stu.studentName,
                        penNumber: stu.penNumber || "",
                        stateStudentCode: stu.stateStudentCode || "",
                        udiseEnrolledUnder: stu.udiseEnrolledUnder || "GENERAL",
                        isVerifiedOverride: stu.penStatus === "VERIFIED",
                        reason: "",
                      });
                    } else if (status.primaryKind === "consent") {
                      setConsentModal({
                        studentId: stu.id,
                        studentName: stu.studentName,
                        consentChoice: "OPTION_A_CONSENT",
                        thirdPartyServicesOptIn: stu.thirdPartyServicesOptIn,
                        isSelfConsent: stu.isSelfConsent,
                        consentingGuardianName: stu.consentingGuardianName || "",
                        guardianRelationship: "FATHER",
                        guardianIdType:
                          (stu.guardianIdType as GuardianIdTypeValue) ||
                          "AADHAAR_MASKED",
                        guardianIdLast4: stu.aadhaarLast4 || "",
                        bilingualLanguageCode: "hi",
                        signedAt: todayIso,
                        signedPlace: "",
                      });
                    } else if (status.primaryKind === "parity") {
                      setParityModal({
                        studentId: stu.id,
                        studentName: stu.studentName,
                        aadhaarNameMatch: stu.aadhaarNameMatch ?? true,
                        aadhaarDobMatch: stu.aadhaarDobMatch ?? true,
                        aadhaarGenderMatch: stu.aadhaarGenderMatch ?? true,
                        aadhaarLast4: stu.aadhaarLast4 || "",
                        udiseEnrolledUnder: stu.udiseEnrolledUnder || "GENERAL",
                        stateStudentCode: stu.stateStudentCode || "",
                      });
                    } else if (status.primaryKind === "apaar") {
                      setRecordApaarModal({
                        studentId: stu.id,
                        studentName: stu.studentName,
                        outcome: "GENERATED",
                        apaarId: stu.apaarId || "",
                        penNumber: stu.penNumber || "",
                        mismatchReason: "NAME_MISMATCH",
                        notes: "",
                      });
                    } else {
                      router.push(`/students/${stu.id}`);
                    }
                  };

                  const rowMenuOpen = openRowMenuId === stu.id;
                  const sectionLabel = roster?.section
                    ? `${roster.section.className}–${roster.section.name}`
                    : "";

                  return (
                    <div
                      key={stu.id}
                      className="grid grid-cols-1 md:grid-cols-12 gap-3 md:gap-4 px-4 sm:px-5 py-4 items-start md:items-center hover:bg-muted/20 transition"
                    >
                      {/* Col 1: Student */}
                      <div className="md:col-span-3 min-w-0">
                        <Link
                          href={`/students/${stu.id}`}
                          prefetch={false}
                          className="text-sm font-semibold text-foreground hover:text-blue-600 dark:hover:text-blue-400 truncate block"
                        >
                          {stu.studentName}
                        </Link>
                        <p className="text-xs text-muted-foreground mt-0.5 truncate">
                          {stu.studentIdentifier || stu.admissionNumber}
                          {sectionLabel ? ` · ${sectionLabel}` : ""}
                        </p>
                      </div>

                      {/* Col 2: 3-Step Visual Stepper */}
                      <div className="md:col-span-3 flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                            status.penDone
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : status.penActive
                                ? "border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300"
                                : "border-border/50 text-muted-foreground"
                          }`}
                        >
                          <span>{status.penDone ? "✓" : status.penActive ? "●" : "○"}</span>
                          <span>PEN</span>
                        </span>
                        <span className="text-muted-foreground/50">→</span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                            status.consentExempt
                              ? "border-border/50 bg-muted/40 text-muted-foreground"
                              : status.consentMatchDone
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : status.consentMatchActive
                                  ? "border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300"
                                  : "border-border/50 text-muted-foreground"
                          }`}
                        >
                          <span>
                            {status.consentExempt
                              ? "—"
                              : status.consentMatchDone
                                ? "✓"
                                : status.consentMatchActive
                                  ? "●"
                                  : "○"}
                          </span>
                          <span>{status.consentExempt ? "Opted out" : "Consent"}</span>
                        </span>
                        <span className="text-muted-foreground/50">→</span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                            status.apaarExempt
                              ? "border-border/50 bg-muted/40 text-muted-foreground"
                              : status.apaarDone
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : status.apaarActive
                                  ? "border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300"
                                  : "border-border/50 text-muted-foreground"
                          }`}
                        >
                          <span>
                            {status.apaarExempt
                              ? "—"
                              : status.apaarDone
                                ? "✓"
                                : status.apaarActive
                                  ? "●"
                                  : "○"}
                          </span>
                          <span>{status.apaarExempt ? "Exempt" : "APAAR"}</span>
                        </span>
                      </div>

                      {/* Col 3: Plain-English Status */}
                      <div className="md:col-span-3 text-xs text-muted-foreground leading-relaxed">
                        <span className="font-medium text-foreground">
                          {status.plainStatus}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          {stu.latestConsentChannel === "PARENT_PWA_OTP" && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                              Digital · OTP Verified
                            </span>
                          )}
                          {stu.hasParentMismatchFlag && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200">
                              Parent Flagged Mismatch
                            </span>
                          )}
                        </div>
                        {stu.penNumber && (
                          <span className="block text-[11px] text-muted-foreground font-mono mt-0.5">
                            PEN: {stu.penNumber}
                          </span>
                        )}
                      </div>

                      {/* Col 4: Single Smart Primary Action + Overflow */}
                      <div className="md:col-span-3 flex items-center md:justify-end gap-2 w-full">
                        <button
                          type="button"
                          onClick={triggerPrimary}
                          disabled={isPending}
                          className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold transition active:scale-[0.98] ${
                            status.primaryKind === "view"
                              ? "border border-border/60 bg-background text-foreground hover:bg-muted/50"
                              : "bg-blue-600 hover:bg-blue-700 text-white shadow-sm"
                          }`}
                        >
                          {status.primaryLabel}
                        </button>

                        <div className="relative">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenRowMenuId(rowMenuOpen ? null : stu.id)
                            }
                            aria-label={`More options for ${stu.studentName}`}
                            className="min-h-[38px] w-[38px] rounded-xl border border-border/60 bg-background hover:bg-muted/50 text-muted-foreground hover:text-foreground inline-flex items-center justify-center"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>
                          {rowMenuOpen && (
                            <div
                              className="fixed inset-0 z-20"
                              onClick={() => setOpenRowMenuId(null)}
                            />
                          )}
                          {rowMenuOpen && (
                            <div className="absolute right-0 mt-1.5 w-52 rounded-2xl border border-border/60 bg-card shadow-lg p-1.5 z-30 space-y-0.5 text-xs">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenRowMenuId(null);
                                  handlePrintAnnexure1(stu.id);
                                }}
                                className="w-full text-left px-3 py-2 rounded-lg font-medium text-foreground hover:bg-muted/60"
                              >
                                Print Annexure-1 Form
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenRowMenuId(null);
                                  setPenModal({
                                    studentId: stu.id,
                                    studentName: stu.studentName,
                                    penNumber: stu.penNumber || "",
                                    stateStudentCode: stu.stateStudentCode || "",
                                    udiseEnrolledUnder:
                                      stu.udiseEnrolledUnder || "GENERAL",
                                    isVerifiedOverride:
                                      stu.penStatus === "VERIFIED",
                                    reason: "",
                                  });
                                }}
                                disabled={
                                  stu.penStatus === "VERIFIED" && !isPrincipal
                                }
                                className="w-full text-left px-3 py-2 rounded-lg font-medium text-foreground hover:bg-muted/60 disabled:opacity-40"
                              >
                                {stu.penStatus === "VERIFIED"
                                  ? "Override PEN (Principal)"
                                  : "Edit / Verify PEN"}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenRowMenuId(null);
                                  setParityModal({
                                    studentId: stu.id,
                                    studentName: stu.studentName,
                                    aadhaarNameMatch:
                                      stu.aadhaarNameMatch ?? true,
                                    aadhaarDobMatch:
                                      stu.aadhaarDobMatch ?? true,
                                    aadhaarGenderMatch:
                                      stu.aadhaarGenderMatch ?? true,
                                    aadhaarLast4: stu.aadhaarLast4 || "",
                                    udiseEnrolledUnder:
                                      stu.udiseEnrolledUnder || "GENERAL",
                                    stateStudentCode:
                                      stu.stateStudentCode || "",
                                  });
                                }}
                                className="w-full text-left px-3 py-2 rounded-lg font-medium text-foreground hover:bg-muted/60"
                              >
                                Check Aadhaar Match
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenRowMenuId(null);
                                  setConsentModal({
                                    studentId: stu.id,
                                    studentName: stu.studentName,
                                    consentChoice: "OPTION_A_CONSENT",
                                    thirdPartyServicesOptIn:
                                      stu.thirdPartyServicesOptIn,
                                    isSelfConsent: stu.isSelfConsent,
                                    consentingGuardianName:
                                      stu.consentingGuardianName || "",
                                    guardianRelationship: "FATHER",
                                    guardianIdType:
                                      (stu.guardianIdType as GuardianIdTypeValue) ||
                                      "AADHAAR_MASKED",
                                    guardianIdLast4: stu.aadhaarLast4 || "",
                                    bilingualLanguageCode: "hi",
                                    signedAt: todayIso,
                                    signedPlace: "",
                                  });
                                }}
                                className="w-full text-left px-3 py-2 rounded-lg font-medium text-foreground hover:bg-muted/60"
                              >
                                Update Consent
                              </button>
                              {status.penDone &&
                                status.consentMatchDone &&
                                !status.apaarExempt && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      handleRequestApaar(stu.id);
                                    }}
                                    className="w-full text-left px-3 py-2 rounded-lg font-medium text-foreground hover:bg-muted/60"
                                  >
                                    Mark Submitted on UDISE+
                                  </button>
                                )}
                              {isPrincipal &&
                                stu.apaarConsentChoice === "OPTION_A_CONSENT" && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      setWithdrawModal({
                                        studentId: stu.id,
                                        studentName: stu.studentName,
                                        withdrawalReason: "",
                                      });
                                    }}
                                    className="w-full text-left px-3 py-2 rounded-lg font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10"
                                  >
                                    Withdraw Consent
                                  </button>
                                )}
                              {isPrincipal && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenRowMenuId(null);
                                    setOverrideApaarModal({
                                      studentId: stu.id,
                                      studentName: stu.studentName,
                                      apaarId: stu.apaarId || "",
                                      notes: "",
                                    });
                                  }}
                                  className="w-full text-left px-3 py-2 rounded-lg font-medium text-purple-600 dark:text-purple-400 hover:bg-purple-500/10"
                                >
                                  Principal APAAR Override
                                </button>
                              )}
                              <div className="my-1 border-t border-border/40" />
                              <Link
                                href={`/students/${stu.id}`}
                                prefetch={false}
                                onClick={() => setOpenRowMenuId(null)}
                                className="block w-full text-left px-3 py-2 rounded-lg font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60"
                              >
                                Open Student 360
                              </Link>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ─── TAB 2: ROLL NUMBERS & SCHOOL IDs ───────────────────────────────── */}
      {activeTab === "rolls" && (
        <section className="space-y-4">
          {/* Missing School IDs Banner (shown only when > 0) */}
          {workspace.missingIdQueue.length > 0 && (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-2.5 text-sm text-emerald-900 dark:text-emerald-200">
                <BadgeCheck className="w-4 h-4 mt-0.5 shrink-0" />
                <span>
                  <strong>
                    {workspace.missingIdQueue.length} student(s)
                  </strong>{" "}
                  need a permanent School ID ({workspace.settings.studentIdPattern}).
                </span>
              </div>
              <button
                type="button"
                onClick={handleGenerateMissingIds}
                disabled={isPending}
                className="shrink-0 min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
              >
                Issue Missing School IDs
              </button>
            </div>
          )}

          {/* Roll Finalization Controls */}
          <div className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label
                  htmlFor="cutoff-date"
                  className="block text-xs font-semibold text-muted-foreground mb-1"
                >
                  Cutoff Date
                </label>
                <input
                  id="cutoff-date"
                  type="date"
                  value={cutoffDate}
                  onChange={(e) => setCutoffDate(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-border/60 bg-background px-3 py-1.5 text-sm text-foreground"
                />
              </div>

              <div>
                <label
                  htmlFor="batch-policy"
                  className="block text-xs font-semibold text-muted-foreground mb-1"
                >
                  Numbering Mode
                </label>
                <select
                  id="batch-policy"
                  value={batchPolicy}
                  onChange={(e) =>
                    setBatchPolicy(e.target.value as RollBatchPolicy)
                  }
                  className="min-h-[40px] rounded-xl border border-border/60 bg-background px-3 py-1.5 text-sm font-medium text-foreground"
                >
                  <option value="ALPHABETICAL_RENUMBER">
                    Alphabetical Full Renumber
                  </option>
                  <option value="ALPHABETICAL_APPEND">
                    Append Provisional Only
                  </option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handlePreviewBatch}
                disabled={isPending || !roster?.section}
                className="min-h-[40px] px-4 rounded-xl border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 text-sm font-semibold inline-flex items-center gap-2 transition"
              >
                {isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Preview Alphabetical Order</span>
              </button>

              {roster?.activeBatch?.status === "DRAFT" && isPrincipal && (
                <button
                  type="button"
                  onClick={handleApproveBatch}
                  disabled={isPending}
                  className="min-h-[40px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Approve Batch</span>
                </button>
              )}

              {roster?.activeBatch?.status === "DRAFT" && !isPrincipal && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20">
                  <Lock className="w-3.5 h-3.5" /> Awaiting Principal approval
                </span>
              )}

              {roster?.activeBatch?.status === "APPROVED" && (
                <button
                  type="button"
                  onClick={handleCommitBatch}
                  disabled={isPending}
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Finalize Roll Numbers</span>
                </button>
              )}
            </div>
          </div>

          {/* Pending Roll Sections Hint */}
          {staleSections.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground print:hidden">
              <span className="font-semibold text-foreground">
                Sections pending review:
              </span>
              {staleSections.map((sec) => (
                <button
                  key={sec.sectionId}
                  type="button"
                  onClick={() => handleSelectSection(sec.sectionId)}
                  className={`px-2.5 py-1 rounded-full border font-medium transition ${
                    sec.sectionId === selectedSectionId
                      ? "border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300"
                      : "border-border/60 bg-card hover:bg-muted/50 text-foreground"
                  }`}
                >
                  {sec.className}–{sec.sectionName}
                </button>
              ))}
            </div>
          )}

          {/* Clean Roll & School ID Roster */}
          <div className="rounded-2xl border border-border/60 bg-card overflow-hidden shadow-sm">
            {!roster || roster.students.length === 0 ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                No active students enrolled in this section yet.
              </div>
            ) : (
              <div className="divide-y divide-border/40">
                <div className="hidden md:grid md:grid-cols-12 gap-4 px-5 py-3 bg-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <div className="col-span-5">Student</div>
                  <div className="col-span-3">School ID</div>
                  <div className="col-span-2">Roll Number</div>
                  <div className="col-span-2 text-right">Status</div>
                </div>
                {roster.students.map((stu) => (
                  <div
                    key={stu.id}
                    className="grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-4 px-4 sm:px-5 py-3.5 items-start md:items-center hover:bg-muted/20"
                  >
                    <div className="md:col-span-5 min-w-0">
                      <Link
                        href={`/students/${stu.id}`}
                        prefetch={false}
                        className="text-sm font-semibold text-foreground hover:text-blue-600 dark:hover:text-blue-400"
                      >
                        {stu.studentName}
                      </Link>
                      <p className="text-xs text-muted-foreground font-mono">
                        {stu.admissionNumber}
                        {stu.dateOfBirth ? ` · DOB ${stu.dateOfBirth}` : ""}
                      </p>
                    </div>

                    <div className="md:col-span-3 font-mono text-xs">
                      {stu.studentIdentifier ? (
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-foreground">
                            {stu.studentIdentifier}
                          </span>
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => handleGenerateSingleId(stu.id, true)}
                              className="text-[11px] text-amber-600 hover:underline"
                            >
                              Regenerate
                            </button>
                          )}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleGenerateSingleId(stu.id, false)}
                          className="text-xs font-semibold text-blue-600 hover:underline"
                        >
                          + Issue School ID
                        </button>
                      )}
                    </div>

                    <div className="md:col-span-2 flex items-center gap-1.5 font-mono text-xs">
                      <span className="font-bold text-foreground">
                        {stu.rollNumber || "—"}
                      </span>
                      {stu.rollChanged && stu.proposedRollNumber && (
                        <span className="text-blue-600 dark:text-blue-400 font-bold">
                          → {stu.proposedRollNumber}
                        </span>
                      )}
                    </div>

                    <div className="md:col-span-2 md:text-right">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          stu.rollNumberStatus === "FINAL"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        {stu.rollNumberStatus === "FINAL" ? "Locked" : "Provisional"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Modal 1: Policy Settings */}
      <AppModal
        open={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        title="School Identity & Statutory Policy"
        description="Configure roll numbering, Student ID pattern, APAAR prefix regex, and DPO notification email."
        size="md"
      >
        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">
              Late Admission Roll Policy
            </label>
            <select
              value={settingsForm.lateAdmissionRollPolicy}
              onChange={(e) =>
                setSettingsForm({
                  ...settingsForm,
                  lateAdmissionRollPolicy: e.target
                    .value as LateAdmissionRollPolicy,
                })
              }
              className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
            >
              <option value="APPEND">APPEND</option>
              <option value="RENUMBER">RENUMBER</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              Student ID Pattern
            </label>
            <input
              type="text"
              value={settingsForm.studentIdPattern}
              onChange={(e) =>
                setSettingsForm({
                  ...settingsForm,
                  studentIdPattern: e.target.value,
                })
              }
              className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm font-mono"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              APAAR Integration Mode
            </label>
            <select
              value={settingsForm.apaarMode}
              onChange={(e) =>
                setSettingsForm({
                  ...settingsForm,
                  apaarMode: e.target.value as ApaarMode,
                })
              }
              className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
            >
              <option value="MANUAL_SDMS">MANUAL_SDMS (UDISE+ Export/Import)</option>
              <option value="API">API Gateway</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              Optional APAAR Prefix Regex (max 64 chars, ReDoS-safe)
            </label>
            <input
              type="text"
              value={settingsForm.apaarPrefixRegex}
              onChange={(e) =>
                setSettingsForm({
                  ...settingsForm,
                  apaarPrefixRegex: e.target.value,
                })
              }
              placeholder="Optional e.g. ^[1-9]\d{11}$"
              className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              DPO Contact Email (DPDP Withdrawal Notifications)
            </label>
            <input
              type="email"
              value={settingsForm.dpoContactEmail}
              onChange={(e) =>
                setSettingsForm({
                  ...settingsForm,
                  dpoContactEmail: e.target.value,
                })
              }
              placeholder="dpo@yourschool.edu.in"
              className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
            />
          </div>
          <label className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/20 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={settingsForm.midYearRequiresTcVerification}
              onChange={(e) =>
                setSettingsForm({
                  ...settingsForm,
                  midYearRequiresTcVerification: e.target.checked,
                })
              }
              className="mt-0.5 h-4 w-4 rounded border-border"
            />
            <span className="text-xs text-foreground">
              <span className="font-semibold block">
                Require verified TC before mid-year enrollment
              </span>
              <span className="text-muted-foreground">
                Blocks enrollment for mid-year transfers until TC verification is completed or overridden by the Principal.
              </span>
            </span>
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setSettingsModalOpen(false)}
              className="min-h-[44px] px-4 rounded-xl border border-border text-sm font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="min-h-[44px] px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold"
            >
              Save Settings
            </button>
          </div>
        </form>
      </AppModal>

      {/* Modal 2: Verify or Override UDISE+ PEN */}
      <AppModal
        open={Boolean(penModal)}
        onClose={() => setPenModal(null)}
        title={
          penModal?.isVerifiedOverride
            ? `Principal PEN Override — ${penModal?.studentName || ""}`
            : `Verify UDISE+ PEN — ${penModal?.studentName || ""}`
        }
        description="11-digit numeric PEN checked across active and archived students in this school."
        size="md"
      >
        {penModal && (
          <form onSubmit={handleSavePen} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold mb-1">
                11-Digit UDISE+ PEN
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={11}
                value={penModal.penNumber}
                onChange={(e) =>
                  setPenModal({ ...penModal, penNumber: e.target.value })
                }
                placeholder="21045678901"
                className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                required
              />
            </div>
            {!penModal.isVerifiedOverride ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    State Student Code (Optional)
                  </label>
                  <input
                    type="text"
                    value={penModal.stateStudentCode}
                    onChange={(e) =>
                      setPenModal({
                        ...penModal,
                        stateStudentCode: e.target.value,
                      })
                    }
                    className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    UDISE Enrolled Under
                  </label>
                  <select
                    value={penModal.udiseEnrolledUnder}
                    onChange={(e) =>
                      setPenModal({
                        ...penModal,
                        udiseEnrolledUnder: e.target.value,
                      })
                    }
                    className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                  >
                    {UDISE_ENROLLED_UNDER_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">
                    UDISE+ Transfer Dropbox Status (For Transfer Students)
                  </label>
                  <select
                    value={penModal.udiseTransferStatus || "NOT_APPLICABLE"}
                    onChange={(e) =>
                      setPenModal({
                        ...penModal,
                        udiseTransferStatus: e.target.value as any,
                      })
                    }
                    className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                  >
                    <option value="NOT_APPLICABLE">Not Applicable (Fresh Admission)</option>
                    <option value="WAITING_PREVIOUS_SCHOOL_DROPBOX">
                      Waiting Previous School Dropbox
                    </option>
                    <option value="READY_FOR_IMPORT">Ready for UDISE+ Import</option>
                    <option value="IMPORTED_IN_UDISE">Imported in UDISE+ (Verify PEN)</option>
                  </select>
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Principal Audit Reason (Required)
                </label>
                <textarea
                  rows={2}
                  value={penModal.reason}
                  onChange={(e) =>
                    setPenModal({ ...penModal, reason: e.target.value })
                  }
                  placeholder="Specify SDMS verification correction reason"
                  className="w-full rounded-xl border border-border bg-background p-3 text-sm"
                  required
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPenModal(null)}
                className="min-h-[44px] px-4 rounded-xl border border-border text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="min-h-[44px] px-5 rounded-xl bg-indigo-600 text-white text-sm font-semibold"
              >
                {penModal.isVerifiedOverride ? "Apply Override" : "Verify PEN"}
              </button>
            </div>
          </form>
        )}
      </AppModal>

      {/* Modal 3: MoE Annexure-1 Consent */}
      <AppModal
        open={Boolean(consentModal)}
        onClose={() => setConsentModal(null)}
        title={`MoE Annexure-1 Consent — ${consentModal?.studentName || ""}`}
        description="Option B Refusal never affects admission, attendance, exam eligibility, or concessions."
        size="lg"
      >
        {consentModal && (
          <form onSubmit={handleSaveConsent} className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  setConsentModal({
                    ...consentModal,
                    consentChoice: "OPTION_A_CONSENT",
                  })
                }
                className={`min-h-[44px] rounded-xl border text-xs font-semibold px-3 ${
                  consentModal.consentChoice === "OPTION_A_CONSENT"
                    ? "border-emerald-500 bg-emerald-500/10 text-emerald-700"
                    : "border-border"
                }`}
              >
                Option A — Consent Granted (सहमति)
              </button>
              <button
                type="button"
                onClick={() =>
                  setConsentModal({
                    ...consentModal,
                    consentChoice: "OPTION_B_REFUSED",
                    thirdPartyServicesOptIn: false,
                  })
                }
                className={`min-h-[44px] rounded-xl border text-xs font-semibold px-3 ${
                  consentModal.consentChoice === "OPTION_B_REFUSED"
                    ? "border-amber-500 bg-amber-500/10 text-amber-700"
                    : "border-border"
                }`}
              >
                Option B — Refused (Zero Harm)
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Consenting Guardian / 18+ Student Name
                </label>
                <input
                  type="text"
                  value={consentModal.consentingGuardianName}
                  onChange={(e) =>
                    setConsentModal({
                      ...consentModal,
                      consentingGuardianName: e.target.value,
                    })
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Relationship
                </label>
                <select
                  value={
                    consentModal.isSelfConsent
                      ? "SELF"
                      : consentModal.guardianRelationship
                  }
                  onChange={(e) => {
                    const val = e.target.value as GuardianRelationshipValue;
                    setConsentModal({
                      ...consentModal,
                      guardianRelationship: val,
                      isSelfConsent: val === "SELF",
                    });
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {GUARDIAN_RELATIONSHIPS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Guardian Govt ID Type
                </label>
                <select
                  value={consentModal.guardianIdType}
                  onChange={(e) =>
                    setConsentModal({
                      ...consentModal,
                      guardianIdType: e.target.value as GuardianIdTypeValue,
                    })
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {GUARDIAN_ID_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  ID Last 4 Digits (Masked)
                </label>
                <input
                  type="text"
                  maxLength={4}
                  value={consentModal.guardianIdLast4}
                  onChange={(e) =>
                    setConsentModal({
                      ...consentModal,
                      guardianIdLast4: e.target.value,
                    })
                  }
                  placeholder="4321"
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Signed Date
                </label>
                <input
                  type="date"
                  value={consentModal.signedAt}
                  onChange={(e) =>
                    setConsentModal({
                      ...consentModal,
                      signedAt: e.target.value,
                    })
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Signed Place (Optional)
                </label>
                <input
                  type="text"
                  value={consentModal.signedPlace}
                  onChange={(e) =>
                    setConsentModal({
                      ...consentModal,
                      signedPlace: e.target.value,
                    })
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
              </div>
            </div>

            {consentModal.consentChoice === "OPTION_A_CONSENT" && (
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={consentModal.thirdPartyServicesOptIn}
                  onChange={(e) =>
                    setConsentModal({
                      ...consentModal,
                      thirdPartyServicesOptIn: e.target.checked,
                    })
                  }
                />
                <span>
                  Optional: Parent opted in to third-party DigiLocker / ABC ecosystem services
                </span>
              </label>
            )}

            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => handlePrintAnnexure1(consentModal.studentId)}
                className="min-h-[44px] px-4 rounded-xl border border-border text-xs font-semibold"
              >
                Print Bilingual Form
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConsentModal(null)}
                  className="min-h-[44px] px-4 rounded-xl border border-border text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="min-h-[44px] px-5 rounded-xl bg-purple-600 text-white text-sm font-semibold"
                >
                  Save Annexure-1 Ledger
                </button>
              </div>
            </div>
          </form>
        )}
      </AppModal>

      {/* Modal 4: Principal Consent Withdrawal */}
      <AppModal
        open={Boolean(withdrawModal)}
        onClose={() => setWithdrawModal(null)}
        title={`Principal Consent Withdrawal — ${withdrawModal?.studentName || ""}`}
        description="Halts automated API/SDMS APAAR sync immediately and notifies the configured DPO email."
        size="md"
      >
        {withdrawModal && (
          <form onSubmit={handleWithdrawConsentSubmit} className="space-y-4">
            <textarea
              rows={3}
              value={withdrawModal.withdrawalReason}
              onChange={(e) =>
                setWithdrawModal({
                  ...withdrawModal,
                  withdrawalReason: e.target.value,
                })
              }
              placeholder="Record guardian request reference and withdrawal reason..."
              className="w-full rounded-xl border border-border bg-background p-3 text-sm"
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWithdrawModal(null)}
                className="min-h-[44px] px-4 rounded-xl border border-border text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="min-h-[44px] px-5 rounded-xl bg-red-600 text-white text-sm font-semibold"
              >
                Withdraw &amp; Notify DPO
              </button>
            </div>
          </form>
        )}
      </AppModal>

      {/* Modal 5: Aadhaar Demographic Parity */}
      <AppModal
        open={Boolean(parityModal)}
        onClose={() => setParityModal(null)}
        title={`Aadhaar Parity Check — ${parityModal?.studentName || ""}`}
        description="Verify that school register Name, DOB, and Gender match UIDAI Aadhaar exactly."
        size="md"
      >
        {parityModal && (
          <form onSubmit={handleSaveParity} className="space-y-4">
            <div className="space-y-2 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={parityModal.aadhaarNameMatch}
                  onChange={(e) =>
                    setParityModal({
                      ...parityModal,
                      aadhaarNameMatch: e.target.checked,
                    })
                  }
                />
                <span>Student Name matches Aadhaar exactly</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={parityModal.aadhaarDobMatch}
                  onChange={(e) =>
                    setParityModal({
                      ...parityModal,
                      aadhaarDobMatch: e.target.checked,
                    })
                  }
                />
                <span>Date of Birth matches Aadhaar exactly</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={parityModal.aadhaarGenderMatch}
                  onChange={(e) =>
                    setParityModal({
                      ...parityModal,
                      aadhaarGenderMatch: e.target.checked,
                    })
                  }
                />
                <span>Gender matches Aadhaar exactly</span>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Aadhaar Last 4 Digits
                </label>
                <input
                  type="text"
                  maxLength={4}
                  inputMode="numeric"
                  value={parityModal.aadhaarLast4}
                  onChange={(e) =>
                    setParityModal({
                      ...parityModal,
                      aadhaarLast4: e.target.value,
                    })
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Enrolled Under
                </label>
                <select
                  value={parityModal.udiseEnrolledUnder}
                  onChange={(e) =>
                    setParityModal({
                      ...parityModal,
                      udiseEnrolledUnder: e.target.value,
                    })
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {UDISE_ENROLLED_UNDER_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {/* Side-by-Side Encrypted Aadhaar Parity Entry & 1-Click School Record Sync */}
            <div className="rounded-xl border border-purple-500/25 bg-purple-500/5 p-3 space-y-3">
              <p className="text-xs font-bold text-foreground">
                Aadhaar Reference Values (AES-256-GCM Encrypted at Rest)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">
                    Name as per Aadhaar
                  </label>
                  <input
                    type="text"
                    value={parityModal.nameAsPerAadhaar || ""}
                    onChange={(e) =>
                      setParityModal({
                        ...parityModal,
                        nameAsPerAadhaar: e.target.value,
                      })
                    }
                    placeholder="B. G. Vaibhava"
                    className="w-full min-h-[38px] rounded-lg border border-border bg-background px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">
                    DOB as per Aadhaar
                  </label>
                  <input
                    type="date"
                    value={parityModal.dobAsPerAadhaar || ""}
                    onChange={(e) =>
                      setParityModal({
                        ...parityModal,
                        dobAsPerAadhaar: e.target.value,
                      })
                    }
                    className="w-full min-h-[38px] rounded-lg border border-border bg-background px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">
                    Gender as per Aadhaar
                  </label>
                  <select
                    value={parityModal.genderAsPerAadhaar || "MALE"}
                    onChange={(e) =>
                      setParityModal({
                        ...parityModal,
                        genderAsPerAadhaar: e.target.value as "MALE" | "FEMALE" | "OTHER",
                      })
                    }
                    className="w-full min-h-[38px] rounded-lg border border-border bg-background px-2.5 text-xs"
                  >
                    <option value="MALE">Male</option>
                    <option value="FEMALE">Female</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
              </div>
              {parityModal.nameAsPerAadhaar?.trim() && (
                <div className="space-y-2 pt-1 border-t border-purple-500/20">
                  <label className="flex items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={Boolean(parityModal.syncSchoolRecord)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const parts = (parityModal.nameAsPerAadhaar || "").trim().split(/\s+/);
                        setParityModal({
                          ...parityModal,
                          syncSchoolRecord: checked,
                          confirmedFirstName:
                            parityModal.confirmedFirstName || parts[0] || "",
                          confirmedLastName:
                            parityModal.confirmedLastName ||
                            (parts.length > 1 ? parts.slice(1).join(" ") : parts[0] || ""),
                        });
                      }}
                    />
                    <span>1-Click Sync School Record to Match Aadhaar</span>
                  </label>
                  {parityModal.syncSchoolRecord && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold mb-1">
                          Confirmed First Name
                        </label>
                        <input
                          type="text"
                          value={parityModal.confirmedFirstName || ""}
                          onChange={(e) =>
                            setParityModal({
                              ...parityModal,
                              confirmedFirstName: e.target.value,
                            })
                          }
                          className="w-full min-h-[36px] rounded-lg border border-border bg-background px-2.5 text-xs"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1">
                          Confirmed Last Name
                        </label>
                        <input
                          type="text"
                          value={parityModal.confirmedLastName || ""}
                          onChange={(e) =>
                            setParityModal({
                              ...parityModal,
                              confirmedLastName: e.target.value,
                            })
                          }
                          className="w-full min-h-[36px] rounded-lg border border-border bg-background px-2.5 text-xs"
                          required
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-between gap-2 pt-2">
              {(!parityModal.aadhaarNameMatch ||
                !parityModal.aadhaarDobMatch ||
                !parityModal.aadhaarGenderMatch) && (
                <button
                  type="button"
                  onClick={() =>
                    handlePrintCorrectionSlip(parityModal.studentId)
                  }
                  className="min-h-[44px] px-4 rounded-xl border border-red-400 text-red-600 text-xs font-semibold"
                >
                  Print Correction Slip
                </button>
              )}
              <div className="flex gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setParityModal(null)}
                  className="min-h-[44px] px-4 rounded-xl border border-border text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="min-h-[44px] px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold"
                >
                  Save Parity Check
                </button>
              </div>
            </div>
          </form>
        )}
      </AppModal>

      {/* Modal 6: Record APAAR Outcome / NOGEN / Failed */}
      <AppModal
        open={Boolean(recordApaarModal)}
        onClose={() => setRecordApaarModal(null)}
        title={`Record APAAR Outcome — ${recordApaarModal?.studentName || ""}`}
        size="md"
      >
        {recordApaarModal && (
          <form onSubmit={handleSubmitRecordApaar} className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {(["GENERATED", "NOGEN", "FAILED"] as const).map((out) => (
                <button
                  key={out}
                  type="button"
                  onClick={() =>
                    setRecordApaarModal({ ...recordApaarModal, outcome: out })
                  }
                  className={`min-h-[44px] rounded-xl border text-xs font-semibold ${
                    recordApaarModal.outcome === out
                      ? "border-blue-500 bg-blue-500/10 text-blue-700"
                      : "border-border"
                  }`}
                >
                  {out}
                </button>
              ))}
            </div>
            {recordApaarModal.outcome === "GENERATED" ? (
              <>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    12-Digit APAAR ID
                  </label>
                  <input
                    type="text"
                    maxLength={12}
                    inputMode="numeric"
                    value={recordApaarModal.apaarId}
                    onChange={(e) =>
                      setRecordApaarModal({
                        ...recordApaarModal,
                        apaarId: e.target.value,
                      })
                    }
                    className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    UDISE+ PEN (11 digits)
                  </label>
                  <input
                    type="text"
                    maxLength={11}
                    inputMode="numeric"
                    value={recordApaarModal.penNumber}
                    onChange={(e) =>
                      setRecordApaarModal({
                        ...recordApaarModal,
                        penNumber: e.target.value,
                      })
                    }
                    className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                  />
                </div>
              </>
            ) : recordApaarModal.outcome === "FAILED" ? (
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Failure / Mismatch Reason
                </label>
                <select
                  value={recordApaarModal.mismatchReason}
                  onChange={(e) =>
                    setRecordApaarModal({
                      ...recordApaarModal,
                      mismatchReason: e.target.value as ApaarFailureReason,
                    })
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {APAAR_FAILURE_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {FAILURE_REASON_LABELS[r].en}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <div>
              <label className="block text-xs font-semibold mb-1">
                Notes (Optional)
              </label>
              <textarea
                rows={2}
                value={recordApaarModal.notes}
                onChange={(e) =>
                  setRecordApaarModal({
                    ...recordApaarModal,
                    notes: e.target.value,
                  })
                }
                className="w-full rounded-xl border border-border bg-background p-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRecordApaarModal(null)}
                className="min-h-[44px] px-4 rounded-xl border border-border text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="min-h-[44px] px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold"
              >
                Save Outcome
              </button>
            </div>
          </form>
        )}
      </AppModal>

      {/* Modal 7: Principal Manual APAAR Override */}
      <AppModal
        open={Boolean(overrideApaarModal)}
        onClose={() => setOverrideApaarModal(null)}
        title={`Principal Override — ${overrideApaarModal?.studentName || ""}`}
        description="Principal-only audit action to replace or force-record an APAAR ID."
        size="md"
      >
        {overrideApaarModal && (
          <form onSubmit={handleSubmitOverrideApaar} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold mb-1">
                Verified 12-Digit APAAR ID
              </label>
              <input
                type="text"
                maxLength={12}
                inputMode="numeric"
                value={overrideApaarModal.apaarId}
                onChange={(e) =>
                  setOverrideApaarModal({
                    ...overrideApaarModal,
                    apaarId: e.target.value,
                  })
                }
                className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">
                Mandatory Audit Reason
              </label>
              <textarea
                rows={3}
                value={overrideApaarModal.notes}
                onChange={(e) =>
                  setOverrideApaarModal({
                    ...overrideApaarModal,
                    notes: e.target.value,
                  })
                }
                placeholder="e.g. Verified physical DigiLocker APAAR card against Aadhaar gazette notification."
                className="w-full rounded-xl border border-border bg-background p-3 text-sm"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOverrideApaarModal(null)}
                className="min-h-[44px] px-4 rounded-xl border border-border text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="min-h-[44px] px-5 rounded-xl bg-purple-600 text-white text-sm font-semibold"
              >
                Apply Principal Override
              </button>
            </div>
          </form>
        )}
      </AppModal>

      {/* Modal 8: Import SDMS XLSX / CSV */}
      <AppModal
        open={sdmsImportModalOpen}
        onClose={() => setSdmsImportModalOpen(false)}
        title="Import UDISE+ SDMS Workbook (.xlsx or .csv)"
        description="Upload exported SDMS workbook or paste CSV rows. Header casing and spacing are normalized automatically."
        size="lg"
      >
        <form onSubmit={handleImportSdmsSubmit} className="space-y-4">
          <div className="flex gap-2">
            {(["XLSX", "CSV"] as const).map((ft) => (
              <button
                key={ft}
                type="button"
                onClick={() => setImportFileType(ft)}
                className={`min-h-[40px] px-4 rounded-xl border text-xs font-semibold ${
                  importFileType === ft
                    ? "border-blue-500 bg-blue-500/10 text-blue-700"
                    : "border-border"
                }`}
              >
                {ft} Import
              </button>
            ))}
          </div>

          {importFileType === "XLSX" ? (
            <input
              type="file"
              accept=".xlsx"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const buf = await file.arrayBuffer();
                let binary = "";
                const bytes = new Uint8Array(buf);
                for (let i = 0; i < bytes.length; i++) {
                  binary += String.fromCharCode(bytes[i]!);
                }
                setImportBase64(btoa(binary));
              }}
              className="block w-full text-xs text-muted-foreground"
            />
          ) : (
            <>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setCsvImportText(await file.text());
                  }
                }}
                className="block w-full text-xs text-muted-foreground"
              />
              <textarea
                rows={6}
                value={csvImportText}
                onChange={(e) => setCsvImportText(e.target.value)}
                placeholder="admissionNumber,dateOfBirth,penNumber,apaarId"
                className="w-full rounded-xl border border-border bg-background p-3 text-xs font-mono"
                required
              />
            </>
          )}

          {isPrincipal && (
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={allowOverrideImport}
                onChange={(e) => setAllowOverrideImport(e.target.checked)}
              />
              <span>Principal Override: allow updating already GENERATED APAAR IDs</span>
            </label>
          )}

          {importReport && (
            <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs space-y-2">
              <p className="font-bold">
                Processed {importReport.totalRows} row(s):{" "}
                {importReport.updatedCount} updated,{" "}
                {importReport.skippedCount} skipped
              </p>
              {importReport.errors.length > 0 && (
                <ul className="space-y-1 text-red-600 dark:text-red-400 max-h-32 overflow-y-auto">
                  {importReport.errors.map((err, i) => (
                    <li key={i}>
                      Row {err.rowNumber} ({err.identifier}): {err.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setSdmsImportModalOpen(false)}
              className="min-h-[44px] px-4 rounded-xl border border-border text-sm font-semibold"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="min-h-[44px] px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold inline-flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Run SDMS Reconciliation</span>
            </button>
          </div>
        </form>
      </AppModal>
    </div>
  );
}
