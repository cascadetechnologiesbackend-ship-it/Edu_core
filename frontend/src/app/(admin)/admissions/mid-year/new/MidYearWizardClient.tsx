"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  AlertTriangle,
  Upload,
  Loader2,
  ArrowRight,
  ArrowLeft,
  Calculator,
  Search,
  FileCheck2,
  ShieldCheck,
} from "lucide-react";
import {
  CATEGORIES,
  CWSN_IMPAIRMENT_CODES,
  GENDERS,
  INITIAL_APAAR_CONSENT_CHOICES,
  SDMS_DROPBOX_STATUSES,
  getPreviousGradeLevel,
  normalizeEffectiveDateOnly,
  type GradeLevel,
  type InitialApaarConsentChoiceValue,
  type SdmsDropboxStatusValue,
} from "@schoolmitra/validators";
import type {
  ApplicantPenDuplicateCheckResult,
  IntakeGradeSeatSummaryResult,
} from "@schoolmitra/backend/lib/admissionsScreeningService";
import type { MidYearFeeProrationPreviewResult } from "@/lib/feeAssignmentEngine";
import {
  checkApplicantPenDuplicateAction,
  getIntakeGradeSectionsAction,
} from "@/app/(admin)/admissions/new/actions";
import {
  previewMidYearFeeProrationAction,
  submitMidYearApplicationAction,
  type UploadedDocumentRef,
} from "../actions";

export interface MidYearWizardClientProps {
  school: {
    id: string;
    name: string;
    udiseCode: string | null;
  };
  academicYear: {
    id: string;
    label: string;
    startDate: string | Date;
    endDate: string | Date;
  } | null;
  availableGrades: Array<{ grade: string; displayName: string }>;
  initialSeatSummary: IntakeGradeSeatSummaryResult;
  privacyNoticeTitle: string;
  privacyNoticeContent: string;
  midYearRequiresTcVerification: boolean;
  viewerRole: string;
}

const STEPS = [
  { id: 1, label: "Previous School & PEN" },
  { id: 2, label: "Academics & Fee Proration" },
  { id: 3, label: "Student & Family Profile" },
  { id: 4, label: "TC Documents & Consent" },
  { id: 5, label: "Review & Create" },
] as const;

export function MidYearWizardClient({
  school,
  academicYear,
  availableGrades,
  initialSeatSummary,
  privacyNoticeTitle,
  privacyNoticeContent,
  midYearRequiresTcVerification,
}: MidYearWizardClientProps) {
  const yearStartIso = normalizeEffectiveDateOnly(academicYear?.startDate) || "";
  const yearEndIso = normalizeEffectiveDateOnly(academicYear?.endDate) || "";
  const todayIso = new Date().toISOString().slice(0, 10);
  const defaultJoiningIso =
    yearStartIso && todayIso < yearStartIso
      ? yearStartIso
      : yearEndIso && todayIso > yearEndIso
        ? yearEndIso
        : todayIso;

  const initialGrade = availableGrades[0]?.grade || "CLASS_2";
  const [step, setStep] = useState<number>(1);
  const [submitting, setSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Finished state (Four Laws: end in finished state with clear next actions)
  const [createdResult, setCreatedResult] = useState<{
    applicationId: string;
    applicationNumber: string;
    sdmsDropboxStatus: string;
    previousTcVerificationMethod: string;
    releaseNoticeId: string | null;
  } | null>(null);

  // Step 1: Transfer Identity & Placement
  const [joiningDate, setJoiningDate] = useState(defaultJoiningIso);
  const [gradeAppliedFor, setGradeAppliedFor] = useState<string>(initialGrade);
  const [lastClassCompleted, setLastClassCompleted] = useState<string>(
    getPreviousGradeLevel(initialGrade as GradeLevel) || "",
  );
  const [seatSummary, setSeatSummary] =
    useState<IntakeGradeSeatSummaryResult>(initialSeatSummary);
  const [preferredClassId, setPreferredClassId] = useState<string>(
    initialSeatSummary.classes[0]?.classId || "",
  );
  const [preferredSectionId, setPreferredSectionId] = useState<string>(
    initialSeatSummary.classes[0]?.sections[0]?.sectionId || "",
  );
  const [previousSchoolName, setPreviousSchoolName] = useState("");
  const [previousSchoolUdiseCode, setPreviousSchoolUdiseCode] = useState("");
  const [previousSchoolBoard, setPreviousSchoolBoard] = useState("CBSE");
  const [previousSchoolTcNumber, setPreviousSchoolTcNumber] = useState("");
  const [knownPenNumber, setKnownPenNumber] = useState("");
  const [knownApaarId, setKnownApaarId] = useState("");
  const [sdmsDropboxStatus, setSdmsDropboxStatus] =
    useState<SdmsDropboxStatusValue>("PENDING_PREVIOUS_SCHOOL_RELEASE");
  const [duplicateCheckLoading, setDuplicateCheckLoading] = useState(false);
  const [duplicateCheckResult, setDuplicateCheckResult] =
    useState<ApplicantPenDuplicateCheckResult | null>(null);

  // Step 2: Prior Attendance, Marks, RTE Sec 5 Dues & Proration Preview
  const [previousSchoolWorkingDays, setPreviousSchoolWorkingDays] =
    useState<string>("0");
  const [previousSchoolDaysPresent, setPreviousSchoolDaysPresent] =
    useState<string>("0");
  const [previousMarksPercentage, setPreviousMarksPercentage] =
    useState<string>("");
  const [pendingDuesAtPreviousSchool, setPendingDuesAtPreviousSchool] =
    useState<string>("");
  const [optInTransport, setOptInTransport] = useState(false);
  const [optInHostel, setOptInHostel] = useState(false);
  const [isRteApplicant, setIsRteApplicant] = useState(false);
  const [hasSiblingInSchool, setHasSiblingInSchool] = useState(false);
  const [feePreviewLoading, setFeePreviewLoading] = useState(false);
  const [feePreview, setFeePreview] =
    useState<MidYearFeeProrationPreviewResult | null>(null);

  // Step 3: Student, Family & CWSN Profile
  const [applicantName, setApplicantName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [gender, setGender] = useState<(typeof GENDERS)[number]>("MALE");
  const [category, setCategory] =
    useState<(typeof CATEGORIES)[number]>("GENERAL");
  const [motherTongue, setMotherTongue] = useState("Hindi");
  const [aadhaarNumber, setAadhaarNumber] = useState("");
  const [fatherName, setFatherName] = useState("");
  const [motherName, setMotherName] = useState("");
  const [primaryContactMobile, setPrimaryContactMobile] = useState("");
  const [primaryContactEmail, setPrimaryContactEmail] = useState("");
  const [address, setAddress] = useState("");
  const [pincode, setPincode] = useState("");
  const [isCwsn, setIsCwsn] = useState(false);
  const [cwsnImpairmentCode, setCwsnImpairmentCode] = useState<string>(
    CWSN_IMPAIRMENT_CODES[0],
  );

  // Step 4: Documents & Consent
  const [initialApaarConsentChoice, setInitialApaarConsentChoice] =
    useState<InitialApaarConsentChoiceValue>("UNDECIDED");
  const [dpdpConsentAccepted, setDpdpConsentAccepted] = useState(false);
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [docs, setDocs] = useState<Record<string, UploadedDocumentRef>>({});

  const selectedClassObj = useMemo(
    () => seatSummary.classes.find((c) => c.classId === preferredClassId) || null,
    [seatSummary, preferredClassId],
  );

  const priorAttendancePct = useMemo(() => {
    const working = Number(previousSchoolWorkingDays || 0);
    const present = Number(previousSchoolDaysPresent || 0);
    if (!Number.isFinite(working) || working <= 0) return null;
    if (!Number.isFinite(present) || present < 0) return null;
    return Math.round((present / working) * 10000) / 100;
  }, [previousSchoolWorkingDays, previousSchoolDaysPresent]);

  async function handleGradeChange(newGrade: string) {
    setGradeAppliedFor(newGrade);
    const inferredPrev = getPreviousGradeLevel(newGrade as GradeLevel);
    setLastClassCompleted(inferredPrev || "");
    const res = await getIntakeGradeSectionsAction(newGrade, academicYear?.id);
    if (res.success) {
      setSeatSummary(res.data);
      const firstCls = res.data.classes[0];
      setPreferredClassId(firstCls?.classId || "");
      setPreferredSectionId(firstCls?.sections[0]?.sectionId || "");
    }
  }

  async function handleRunDuplicateCheck() {
    if (!applicantName.trim() || !dateOfBirth.trim()) {
      setErrorBanner(
        "Enter Student Full Name and Date of Birth (Step 3 or fill below) before checking duplicate PEN.",
      );
      return;
    }
    setErrorBanner(null);
    setDuplicateCheckLoading(true);
    try {
      const res = await checkApplicantPenDuplicateAction({
        penNumber: knownPenNumber.trim() || undefined,
        applicantName: applicantName.trim(),
        dateOfBirth: dateOfBirth.trim(),
      });
      if (res.success) {
        setDuplicateCheckResult(res.data);
      } else {
        setErrorBanner(res.message);
      }
    } finally {
      setDuplicateCheckLoading(false);
    }
  }

  async function handlePreviewProratedFees() {
    if (!preferredClassId) {
      setErrorBanner("Select a Target Class in Step 1 before previewing fees.");
      return;
    }
    setErrorBanner(null);
    setFeePreviewLoading(true);
    try {
      const res = await previewMidYearFeeProrationAction({
        ...(academicYear?.id ? { academicYearId: academicYear.id } : {}),
        classId: preferredClassId,
        joiningDate,
        optInTransport,
        optInHostel,
        isRteApplicant,
        hasSiblingInSchool,
      });
      if (res.success) {
        setFeePreview(res.preview);
      } else {
        setErrorBanner(res.message);
      }
    } finally {
      setFeePreviewLoading(false);
    }
  }

  async function handleFileUpload(
    fieldKey: "previousTc" | "previousReportCard" | "apaarConsentForm",
    file: File | undefined,
  ) {
    if (!file) return;
    setUploadingField(fieldKey);
    setErrorBanner(null);
    try {
      const tokenRes = await fetch("/api/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          contentType: file.type || "application/octet-stream",
          size: file.size,
        }),
      });
      if (!tokenRes.ok) {
        setErrorBanner("Unable to initiate document upload.");
        return;
      }
      const tokenData = await tokenRes.json();
      const putRes = await fetch(tokenData.url, {
        method: "PUT",
        headers: {
          "Content-Type": file.type || "application/octet-stream",
        },
        body: file,
      });
      if (!putRes.ok) {
        setErrorBanner("Document upload failed. Please try again.");
        return;
      }
      setDocs((prev) => ({
        ...prev,
        [fieldKey]: {
          key: tokenData.key,
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          fileSizeBytes: file.size,
        },
      }));
    } catch {
      setErrorBanner("Network error while uploading document.");
    } finally {
      setUploadingField(null);
    }
  }

  function validateStep(current: number): string | null {
    if (current === 1) {
      if (!joiningDate) return "Joining date is required.";
      if (!previousSchoolName.trim()) return "Previous school name is required.";
      if (!previousSchoolTcNumber.trim()) return "Previous TC number is required.";
      if (
        previousSchoolUdiseCode.trim() &&
        !/^\d{11}$/.test(previousSchoolUdiseCode.trim())
      ) {
        return "Previous school UDISE+ code must be exactly 11 digits.";
      }
      if (knownPenNumber.trim() && !/^\d{11}$/.test(knownPenNumber.trim())) {
        return "Known UDISE+ PEN must be exactly 11 digits.";
      }
      if (knownApaarId.trim() && !/^\d{12}$/.test(knownApaarId.trim())) {
        return "Known APAAR ID must be exactly 12 digits.";
      }
    }
    if (current === 2) {
      const working = Number(previousSchoolWorkingDays || 0);
      const present = Number(previousSchoolDaysPresent || 0);
      if (present > working) {
        return "Days present cannot exceed total working days on TC.";
      }
    }
    if (current === 3) {
      if (applicantName.trim().length < 2) return "Applicant name is required.";
      if (!dateOfBirth) return "Date of birth is required.";
      if (fatherName.trim().length < 2) return "Father's name is required.";
      if (motherName.trim().length < 2) return "Mother's name is required.";
      if (!/^[6-9]\d{9}$/.test(primaryContactMobile.trim())) {
        return "Primary mobile must be a valid 10-digit Indian mobile number.";
      }
      if (!primaryContactEmail.trim()) return "Primary email is required.";
      if (address.trim().length < 10)
        return "Residential address must be at least 10 characters.";
      if (!/^\d{6}$/.test(pincode.trim()))
        return "Pincode must be exactly 6 digits.";
    }
    if (current === 4) {
      if (!dpdpConsentAccepted) {
        return "Acknowledge the DPDP Act 2023 processing notice before submitting.";
      }
    }
    return null;
  }

  function handleNextStep() {
    const err = validateStep(step);
    if (err) {
      setErrorBanner(err);
      return;
    }
    setErrorBanner(null);
    setStep((s) => Math.min(5, s + 1));
  }

  async function handleSubmit() {
    for (const s of [1, 2, 3, 4]) {
      const err = validateStep(s);
      if (err) {
        setStep(s);
        setErrorBanner(err);
        return;
      }
    }
    setErrorBanner(null);
    setSubmitting(true);
    try {
      const res = await submitMidYearApplicationAction(
        {
          academicYearId: academicYear?.id,
          joiningDate,
          gradeAppliedFor,
          lastClassCompleted: lastClassCompleted || null,
          preferredClassId: preferredClassId || undefined,
          preferredSectionId: preferredSectionId || undefined,
          previousSchoolName: previousSchoolName.trim(),
          previousSchoolUdiseCode: previousSchoolUdiseCode.trim() || null,
          previousSchoolBoard: previousSchoolBoard.trim() || undefined,
          previousSchoolTcNumber: previousSchoolTcNumber.trim(),
          knownPenNumber: knownPenNumber.trim() || undefined,
          knownApaarId: knownApaarId.trim() || undefined,
          sdmsDropboxStatus,
          previousSchoolWorkingDays: Number(previousSchoolWorkingDays || 0),
          previousSchoolDaysPresent: Number(previousSchoolDaysPresent || 0),
          previousMarksPercentage: previousMarksPercentage.trim()
            ? Number(previousMarksPercentage)
            : null,
          pendingDuesAtPreviousSchool: pendingDuesAtPreviousSchool.trim()
            ? Number(pendingDuesAtPreviousSchool)
            : null,
          optInTransport,
          optInHostel,
          isRteApplicant,
          hasSiblingInSchool,
          applicantName: applicantName.trim(),
          dateOfBirth,
          gender,
          category,
          motherTongue: motherTongue.trim() || undefined,
          aadhaarNumber: aadhaarNumber.trim() || undefined,
          fatherName: fatherName.trim(),
          motherName: motherName.trim(),
          primaryContactMobile: primaryContactMobile.trim(),
          primaryContactEmail: primaryContactEmail.trim(),
          address: address.trim(),
          pincode: pincode.trim(),
          isCwsn,
          cwsnImpairmentCode: isCwsn ? cwsnImpairmentCode : undefined,
          initialApaarConsentChoice,
        },
        {
          dpdpNoticeAccepted: dpdpConsentAccepted,
          apaarAnnexure1: initialApaarConsentChoice,
          recordedAt: new Date().toISOString(),
        },
        docs,
      );

      if (res.success) {
        setCreatedResult({
          applicationId: res.applicationId,
          applicationNumber: res.applicationNumber,
          sdmsDropboxStatus: res.sdmsDropboxStatus,
          previousTcVerificationMethod: res.previousTcVerificationMethod,
          releaseNoticeId: res.releaseNoticeId,
        });
      } else {
        setErrorBanner(res.message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (createdResult) {
    return (
      <div className="bg-card rounded-2xl border border-emerald-500/30 p-6 sm:p-8 shadow-sm space-y-5">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="w-8 h-8 text-emerald-600 flex-shrink-0 mt-0.5" />
          <div>
            <h1 className="text-2xl font-bold text-foreground">
              Application {createdResult.applicationNumber} created
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Mid-year transfer application saved with atomic sequence number,
              proration joining date ({joiningDate}), and audit log.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl border border-border/50 bg-muted/20 p-3">
            <span className="text-muted-foreground block">TC Verification</span>
            <span className="font-semibold text-foreground">
              {createdResult.previousTcVerificationMethod}
            </span>
          </div>
          <div className="rounded-xl border border-border/50 bg-muted/20 p-3">
            <span className="text-muted-foreground block">SDMS Dropbox</span>
            <span className="font-semibold text-foreground">
              {createdResult.sdmsDropboxStatus}
            </span>
          </div>
          <div className="rounded-xl border border-border/50 bg-muted/20 p-3">
            <span className="text-muted-foreground block">
              Release Request Notice
            </span>
            <span className="font-semibold text-foreground">
              {createdResult.releaseNoticeId
                ? "Staff Notice Dispatched"
                : "Not Required"}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            href={`/admissions/${createdResult.applicationId}/tc-verification`}
            prefetch={false}
            className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#007AFF] hover:bg-[#0068DB] text-white text-sm font-semibold shadow-sm"
          >
            <FileCheck2 className="w-4 h-4" />
            Verify Transfer Certificate →
          </Link>
          <Link
            href={`/admissions/${createdResult.applicationId}`}
            prefetch={false}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border bg-card hover:bg-muted/60 text-sm font-semibold text-foreground"
          >
            Open Application Detail
          </Link>
          <Link
            href="/admissions?filter=mid-year"
            prefetch={false}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border bg-card hover:bg-muted/60 text-sm font-medium text-muted-foreground"
          >
            Back to Mid-Year Queue
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Admit a student mid-year
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Inter-school transfer intake for {school.name}{" "}
            {academicYear ? `(${academicYear.label})` : ""}.{" "}
            {midYearRequiresTcVerification
              ? "Verified TC is required before enrollment."
              : "TC verification policy is advisory."}
          </p>
        </div>
        <Link
          href="/admissions"
          prefetch={false}
          className="text-xs font-semibold text-muted-foreground hover:text-foreground underline"
        >
          ← Back to Admissions
        </Link>
      </div>

      {/* Stepper */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {STEPS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => {
              if (s.id < step) setStep(s.id);
            }}
            className={`px-3 py-2.5 rounded-xl text-left text-xs font-semibold border transition-colors ${
              step === s.id
                ? "bg-[#007AFF] text-white border-[#007AFF]"
                : step > s.id
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 cursor-pointer"
                  : "bg-card text-muted-foreground border-border/50"
            }`}
          >
            <span className="block opacity-75">Step {s.id}</span>
            <span className="truncate block">{s.label}</span>
          </button>
        ))}
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-800 dark:text-rose-200 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      <div className="bg-card rounded-2xl border border-border/50 p-5 sm:p-6 shadow-sm space-y-5">
        {step === 1 && (
          <div className="space-y-5">
            <h2 className="text-lg font-semibold text-foreground">
              Previous School, Transfer Date & UDISE+ Identity
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Mid-Year Joining Date *
                </label>
                <input
                  type="date"
                  value={joiningDate}
                  min={yearStartIso || undefined}
                  max={yearEndIso || undefined}
                  onChange={(e) => setJoiningDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
                {yearStartIso && yearEndIso && (
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Session window: {yearStartIso} to {yearEndIso}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Grade Applied For *
                </label>
                <select
                  value={gradeAppliedFor}
                  onChange={(e) => handleGradeChange(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {availableGrades.map((g) => (
                    <option key={g.grade} value={g.grade}>
                      {g.grade.replace("_", " ")} ({g.displayName})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Last Class Completed
                </label>
                <input
                  type="text"
                  value={lastClassCompleted}
                  onChange={(e) => setLastClassCompleted(e.target.value)}
                  placeholder="Auto-inferred prior grade"
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Preferred Class (Live Seat Count)
                </label>
                <select
                  value={preferredClassId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    setPreferredClassId(cid);
                    const cls = seatSummary.classes.find((c) => c.classId === cid);
                    setPreferredSectionId(cls?.sections[0]?.sectionId || "");
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {seatSummary.classes.map((c) => (
                    <option key={c.classId} value={c.classId}>
                      {c.className} ({c.sections.length} sections)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Preferred Section
                </label>
                <select
                  value={preferredSectionId}
                  onChange={(e) => setPreferredSectionId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {(selectedClassObj?.sections || []).map((s) => (
                    <option key={s.sectionId} value={s.sectionId}>
                      Section {s.sectionName} ({s.seatsUsed}/{s.capacity} seats used)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Previous School Name *
                </label>
                <input
                  type="text"
                  value={previousSchoolName}
                  onChange={(e) => setPreviousSchoolName(e.target.value)}
                  placeholder="e.g., Kendriya Vidyalaya Sector 4"
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Previous School UDISE+ Code (11 digits)
                </label>
                <input
                  type="text"
                  maxLength={11}
                  value={previousSchoolUdiseCode}
                  onChange={(e) =>
                    setPreviousSchoolUdiseCode(e.target.value.replace(/\D/g, ""))
                  }
                  placeholder="11-digit school UDISE code"
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Previous School Board
                </label>
                <input
                  type="text"
                  value={previousSchoolBoard}
                  onChange={(e) => setPreviousSchoolBoard(e.target.value)}
                  placeholder="CBSE / ICSE / State Board"
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Previous School TC Number *
                </label>
                <input
                  type="text"
                  value={previousSchoolTcNumber}
                  onChange={(e) => setPreviousSchoolTcNumber(e.target.value)}
                  placeholder="e.g., TC/2026/0419"
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
              </div>
            </div>

            <div className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1">
                    Existing UDISE+ PEN (11 digits)
                  </label>
                  <input
                    type="text"
                    maxLength={11}
                    value={knownPenNumber}
                    onChange={(e) =>
                      setKnownPenNumber(e.target.value.replace(/\D/g, ""))
                    }
                    placeholder="11-digit PEN from previous school"
                    className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1">
                    Existing APAAR ID (12 digits)
                  </label>
                  <input
                    type="text"
                    maxLength={12}
                    value={knownApaarId}
                    onChange={(e) =>
                      setKnownApaarId(e.target.value.replace(/\D/g, ""))
                    }
                    placeholder="12-digit permanent APAAR ID"
                    className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1">
                    UDISE+ SDMS Dropbox Status
                  </label>
                  <select
                    value={sdmsDropboxStatus}
                    onChange={(e) =>
                      setSdmsDropboxStatus(
                        e.target.value as SdmsDropboxStatusValue,
                      )
                    }
                    className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                  >
                    {SDMS_DROPBOX_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st.replace(/_/g, " ")}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Search before create: if SDMS Dropbox release is pending, a
                  formal staff release notice will be queued automatically.
                </p>
                <button
                  type="button"
                  onClick={handleRunDuplicateCheck}
                  disabled={duplicateCheckLoading}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted/60 text-xs font-semibold cursor-pointer"
                >
                  {duplicateCheckLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  Check PEN Duplicate
                </button>
              </div>

              {duplicateCheckResult && (
                <div className="text-xs rounded-lg border border-border bg-background p-2.5">
                  {duplicateCheckResult.hasDuplicateRisk ? (
                    <span className="text-amber-700 dark:text-amber-300 font-medium">
                      Potential existing record found (
                      {duplicateCheckResult.penMatches.length} PEN match,{" "}
                      {duplicateCheckResult.applicationPenMatches.length} app PEN match,{" "}
                      {duplicateCheckResult.nameDobMatches.length} demographic
                      match). Verify transfer history before creating duplicate ID.
                    </span>
                  ) : (
                    <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                      No duplicate student PEN or demographic record found in this school.
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <h2 className="text-lg font-semibold text-foreground">
              Transfer Attendance, RTE Sec 5 Dues & Prorated Fee Preview
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Previous School Working Days
                </label>
                <input
                  type="number"
                  min={0}
                  max={366}
                  value={previousSchoolWorkingDays}
                  onChange={(e) => setPreviousSchoolWorkingDays(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Previous School Days Present
                </label>
                <input
                  type="number"
                  min={0}
                  max={366}
                  value={previousSchoolDaysPresent}
                  onChange={(e) => setPreviousSchoolDaysPresent(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
                {priorAttendancePct !== null && (
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Cumulative exam baseline: {priorAttendancePct}%
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Previous Marks % (Report Card)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={previousMarksPercentage}
                  onChange={(e) => setPreviousMarksPercentage(e.target.value)}
                  placeholder="e.g., 82.50"
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Pending Dues at Previous School (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={pendingDuesAtPreviousSchool}
                  onChange={(e) =>
                    setPendingDuesAtPreviousSchool(e.target.value)
                  }
                  placeholder="0.00"
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
              </div>
            </div>

            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-800 dark:text-sky-200">
              RTE Act 2009 Section 5 compliance: Previous school fee dues are
              recorded strictly for institutional transparency and never block TC
              verification or student enrollment.
            </div>

            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={optInTransport}
                  onChange={(e) => setOptInTransport(e.target.checked)}
                />
                Opt-in Transport
              </label>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={optInHostel}
                  onChange={(e) => setOptInHostel(e.target.checked)}
                />
                Opt-in Hostel
              </label>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={isRteApplicant}
                  onChange={(e) => setIsRteApplicant(e.target.checked)}
                />
                RTE 25% Quota Applicant
              </label>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasSiblingInSchool}
                  onChange={(e) => setHasSiblingInSchool(e.target.checked)}
                />
                Sibling in School
              </label>
            </div>

            <div className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Prorated Fee Preview for Joining {joiningDate}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Integer-paise proration across MONTHLY, TERMWISE, FULL_YEAR,
                    and NONE fee heads.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handlePreviewProratedFees}
                  disabled={feePreviewLoading}
                  className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#007AFF] hover:bg-[#0068DB] text-white text-xs font-semibold cursor-pointer"
                >
                  {feePreviewLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Calculator className="w-3.5 h-3.5" />
                  )}
                  Preview Prorated Fees
                </button>
              </div>

              {feePreview && (
                <div className="space-y-2 text-xs">
                  <div className="flex flex-wrap gap-4 font-mono bg-background p-2.5 rounded-lg border border-border/40">
                    <span>Full Year: ₹{feePreview.totalOriginalAmount}</span>
                    <span className="font-bold text-foreground">
                      Prorated Payable: ₹{feePreview.totalProratedNetAmount}
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-300">
                      Joining: {feePreview.joiningDate}
                    </span>
                  </div>
                  {feePreview.lines.map((line) => (
                    <div
                      key={line.feeStructureId}
                      className="flex items-center justify-between bg-background px-3 py-2 rounded-lg border border-border/30"
                    >
                      <div>
                        <span className="font-semibold text-foreground">
                          {line.feeHeadName} ({line.term})
                        </span>
                        <span className="text-muted-foreground block text-[11px]">
                          {line.prorationMode} &bull; {line.prorationMeta.basis}
                          {line.prorationMeta.remainingMonths != null &&
                          line.prorationMeta.totalMonths != null
                            ? ` (${line.prorationMeta.remainingMonths}/${line.prorationMeta.totalMonths} mo)`
                            : ""}
                          {!line.included && line.excludedReason
                            ? ` • ${line.excludedReason}`
                            : ""}
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-foreground">
                        {line.included ? `₹${line.netAmount}` : "Skipped (₹0.00)"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-foreground">
              Student, Parent Contact & CWSN Profile
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Student Full Name *
                </label>
                <input
                  type="text"
                  value={applicantName}
                  onChange={(e) => setApplicantName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Date of Birth *
                </label>
                <input
                  type="date"
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Gender *
                </label>
                <select
                  value={gender}
                  onChange={(e) =>
                    setGender(e.target.value as (typeof GENDERS)[number])
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {GENDERS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Social Category *
                </label>
                <select
                  value={category}
                  onChange={(e) =>
                    setCategory(e.target.value as (typeof CATEGORIES)[number])
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Mother Tongue
                </label>
                <input
                  type="text"
                  value={motherTongue}
                  onChange={(e) => setMotherTongue(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Aadhaar Number (Optional, encrypted)
                </label>
                <input
                  type="text"
                  maxLength={12}
                  value={aadhaarNumber}
                  onChange={(e) =>
                    setAadhaarNumber(e.target.value.replace(/\D/g, ""))
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Father's Name *
                </label>
                <input
                  type="text"
                  value={fatherName}
                  onChange={(e) => setFatherName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Mother's Name *
                </label>
                <input
                  type="text"
                  value={motherName}
                  onChange={(e) => setMotherName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Primary Contact Mobile *
                </label>
                <input
                  type="tel"
                  maxLength={10}
                  value={primaryContactMobile}
                  onChange={(e) =>
                    setPrimaryContactMobile(e.target.value.replace(/\D/g, ""))
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Primary Email *
                </label>
                <input
                  type="email"
                  value={primaryContactEmail}
                  onChange={(e) => setPrimaryContactEmail(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Pincode *
                </label>
                <input
                  type="text"
                  maxLength={6}
                  value={pincode}
                  onChange={(e) =>
                    setPincode(e.target.value.replace(/\D/g, ""))
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 font-mono text-sm"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-foreground mb-1">
                  Residential Address *
                </label>
                <textarea
                  rows={2}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background p-3 text-sm"
                />
              </div>
            </div>

            <div className="rounded-xl border border-border/60 bg-muted/20 p-3 flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={isCwsn}
                  onChange={(e) => setIsCwsn(e.target.checked)}
                />
                Child With Special Needs (CWSN — exam accommodations encrypted in medical vault)
              </label>
              {isCwsn && (
                <select
                  value={cwsnImpairmentCode}
                  onChange={(e) => setCwsnImpairmentCode(e.target.value)}
                  className="min-h-[38px] rounded-xl border border-border bg-background px-3 text-xs"
                >
                  {CWSN_IMPAIRMENT_CODES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-5">
            <h2 className="text-lg font-semibold text-foreground">
              Upload Previous TC, Report Card & Bilingual Consent
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {(
                [
                  {
                    key: "previousTc",
                    label: "Previous Transfer Certificate (TC)",
                  },
                  {
                    key: "previousReportCard",
                    label: "Previous Progress / Report Card",
                  },
                  {
                    key: "apaarConsentForm",
                    label: "Signed APAAR Annexure-1 Form",
                  },
                ] as const
              ).map((item) => (
                <div
                  key={item.key}
                  className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-2"
                >
                  <p className="text-xs font-semibold text-foreground">
                    {item.label}
                  </p>
                  <label className="min-h-[40px] inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-border bg-card hover:bg-muted/50 text-xs font-semibold cursor-pointer">
                    {uploadingField === item.key ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    {docs[item.key] ? "Replace File" : "Upload PDF/Image"}
                    <input
                      type="file"
                      className="hidden"
                      accept=".pdf,image/*"
                      onChange={(e) =>
                        handleFileUpload(item.key, e.target.files?.[0])
                      }
                    />
                  </label>
                  {docs[item.key] && (
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate">
                      ✓ {docs[item.key]?.fileName}
                    </p>
                  )}
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <ShieldCheck className="w-4 h-4 text-[#007AFF]" />
                <span>{privacyNoticeTitle}</span>
              </div>
              <p className="text-xs text-muted-foreground whitespace-pre-wrap">
                {privacyNoticeContent}
              </p>

              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  APAAR ID Annexure-1 Parental Consent (Bilingual / द्विभाषी)
                </label>
                <select
                  value={initialApaarConsentChoice}
                  onChange={(e) =>
                    setInitialApaarConsentChoice(
                      e.target.value as InitialApaarConsentChoiceValue,
                    )
                  }
                  className="w-full min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {INITIAL_APAAR_CONSENT_CHOICES.map((c) => (
                    <option key={c} value={c}>
                      {c === "OPTION_A_CONSENT"
                        ? "OPTION A — Consent Granted (मैं APAAR लिंकेज हेतु सहमति देता/देती हूँ)"
                        : c === "OPTION_B_REFUSED"
                          ? "OPTION B — Consent Refused (अस्वीकार / Opt-Out)"
                          : "UNDECIDED — Collect Annexure-1 at Verification"}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-start gap-2.5 text-xs font-medium text-foreground cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={dpdpConsentAccepted}
                  onChange={(e) => setDpdpConsentAccepted(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm guardian disclosure under DPDP Act 2023 and
                  authorize transfer record creation for {school.name}.
                </span>
              </label>
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-foreground">
              Review Mid-Year Transfer Details
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="rounded-xl border border-border/50 bg-muted/20 p-4 space-y-1.5">
                <p>
                  <span className="text-muted-foreground">Student:</span>{" "}
                  <strong>{applicantName}</strong> ({gender}, DOB {dateOfBirth})
                </p>
                <p>
                  <span className="text-muted-foreground">Joining Date:</span>{" "}
                  <strong className="font-mono">{joiningDate}</strong>
                </p>
                <p>
                  <span className="text-muted-foreground">Grade Applied:</span>{" "}
                  <strong>{gradeAppliedFor}</strong> (Last completed:{" "}
                  {lastClassCompleted || "N/A"})
                </p>
                <p>
                  <span className="text-muted-foreground">PEN / APAAR:</span>{" "}
                  <span className="font-mono">
                    {knownPenNumber || "Pending"} / {knownApaarId || "Pending"}
                  </span>
                </p>
              </div>
              <div className="rounded-xl border border-border/50 bg-muted/20 p-4 space-y-1.5">
                <p>
                  <span className="text-muted-foreground">Previous School:</span>{" "}
                  <strong>{previousSchoolName}</strong>
                </p>
                <p>
                  <span className="text-muted-foreground">TC Number:</span>{" "}
                  <span className="font-mono">{previousSchoolTcNumber}</span>
                </p>
                <p>
                  <span className="text-muted-foreground">Prior Attendance:</span>{" "}
                  <span className="font-mono">
                    {previousSchoolDaysPresent}/{previousSchoolWorkingDays} days
                  </span>
                </p>
                <p>
                  <span className="text-muted-foreground">SDMS Dropbox:</span>{" "}
                  <strong>{sdmsDropboxStatus}</strong>
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-4 border-t border-border/40">
          <button
            type="button"
            disabled={step === 1 || submitting}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-border bg-card hover:bg-muted/60 text-sm font-semibold disabled:opacity-40 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Previous
          </button>

          {step < 5 ? (
            <button
              type="button"
              onClick={handleNextStep}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#007AFF] hover:bg-[#0068DB] text-white text-sm font-semibold cursor-pointer"
            >
              Continue
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="min-h-[44px] inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Submitting...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  Create Mid-Year Application
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
