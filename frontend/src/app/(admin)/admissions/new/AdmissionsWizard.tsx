"use client";

import { useState, useEffect } from "react";
import { toast } from "sonner";
import dynamic from "next/dynamic";
import { AppleSelect } from "./components/AppleSelect";
import { AppleDobPicker } from "./components/AppleDobPicker";
import {
  submitAdmissionApplication,
  getIntakeGradeSectionsAction,
  checkApplicantPenDuplicateAction,
  type ApplicantPenDuplicateCheckResult,
  type IntakeGradeSeatSummaryResult,
} from "./actions";
import { CWSN_IMPAIRMENT_CODES, INITIAL_APAAR_CONSENT_CHOICES } from "@schoolmitra/validators";
import type { AddressValue } from "@/components/forms/AddressAutofill";
import type { DemographicsValue } from "@/components/forms/PersonalDemographicsPicker";

const AddressAutofill = dynamic(() =>
  import("@/components/forms/AddressAutofill").then((m) => m.AddressAutofill),
);
const PersonalDemographicsPicker = dynamic(() =>
  import("@/components/forms/PersonalDemographicsPicker").then(
    (m) => m.PersonalDemographicsPicker,
  ),
);

function formatAddressForStorage(val: AddressValue): string {
  return [val.line1, val.line2, val.city].filter(Boolean).join(", ");
}

function isClass2OrHigherGradeClient(grade: string): boolean {
  const match = grade.trim().toUpperCase().match(/^CLASS_(\d+)$/);
  return Boolean(match?.[1] && Number.parseInt(match[1], 10) >= 2);
}

export function AdmissionsWizard({
  privacyNoticeVersion,
  consentPurposes,
  availableGrades = [],
  academicYearId,
  initialSeatSummary,
  schoolName,
  schoolUdiseCode,
}: {
  privacyNoticeVersion: string;
  consentPurposes: any[];
  availableGrades?: Array<{ grade: string; displayName: string }>;
  academicYearId?: string | undefined;
  initialSeatSummary?: IntakeGradeSeatSummaryResult | undefined;
  schoolName?: string | undefined;
  schoolUdiseCode?: string | null | undefined;
}) {
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Wizard Data State
  const [consentState, setConsentState] = useState<Record<string, boolean>>({});
  const [isHindi, setIsHindi] = useState(false);
  const [seatSummary, setSeatSummary] = useState<IntakeGradeSeatSummaryResult | null>(
    initialSeatSummary ?? null,
  );
  const [loadingSeats, setLoadingSeats] = useState(false);
  const [duplicateCheck, setDuplicateCheck] =
    useState<ApplicantPenDuplicateCheckResult | null>(null);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);
  const [showAnnexurePreview, setShowAnnexurePreview] = useState(false);

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.language) {
      setIsHindi(navigator.language.toLowerCase().startsWith("hi"));
    }
  }, []);

  const [basicInfo, setBasicInfo] = useState({
    applicantName: "",
    dateOfBirth: "",
    gender: "MALE",
    bloodGroup: "",
    category: "GENERAL",
    gradeAppliedFor: availableGrades?.[0]?.grade || "CLASS_1",
    preferredClassId: initialSeatSummary?.classes?.[0]?.classId || "",
    preferredSectionId:
      initialSeatSummary?.classes?.[0]?.sections?.[0]?.sectionId || "",
    entranceScore: "",
    interviewScore: "",
    previousSchool: "",
    isTransferStudent: false,
    knownPenNumber: "",
    knownApaarId: "",
    initialApaarConsentChoice: "UNDECIDED" as (typeof INITIAL_APAAR_CONSENT_CHOICES)[number],
    udiseSocialCategory: "GENERAL",
    isCwsn: false,
    cwsnImpairmentCode: "",
    aadhaarNumber: "",
    isRteApplicant: false,
    optInTransport: false,
    optInHostel: false,
    hasSiblingInSchool: false,
  });

  const [demographics, setDemographics] = useState<DemographicsValue>({
    religion: "Hinduism",
    category: "GENERAL",
    subCaste: "",
    motherTongue: "Hindi",
  });

  const [familyDetails, setFamilyDetails] = useState({
    fatherName: "",
    motherName: "",
    guardianName: "",
    primaryContactMobile: "",
    primaryContactEmail: "",
    address: "",
    pincode: "",
  });

  const [addressValue, setAddressValue] = useState<AddressValue>({
    pincode: "",
    state: "",
    district: "",
    city: "",
    line1: "",
    line2: "",
  });

  const [documents, setDocuments] = useState<{
    birthCertificate: File | null;
    aadhaar: File | null;
    photo: File | null;
    transferCertificate: File | null;
    apaarConsentForm: File | null;
  }>({
    birthCertificate: null,
    aadhaar: null,
    photo: null,
    transferCertificate: null,
    apaarConsentForm: null,
  });

  const handleGradeChange = async (grade: string) => {
    setBasicInfo((prev) => ({
      ...prev,
      gradeAppliedFor: grade,
      preferredClassId: "",
      preferredSectionId: "",
    }));
    setDuplicateCheck(null);
    setLoadingSeats(true);
    try {
      const res = await getIntakeGradeSectionsAction(grade, academicYearId);
      if (res.success) {
        setSeatSummary(res.data);
        const firstClass = res.data.classes[0];
        const firstSection = firstClass?.sections[0];
        setBasicInfo((prev) => ({
          ...prev,
          gradeAppliedFor: grade,
          preferredClassId: firstClass?.classId || "",
          preferredSectionId: firstSection?.sectionId || "",
        }));
      }
    } finally {
      setLoadingSeats(false);
    }
  };

  const runDuplicateScreening = async () => {
    if (!basicInfo.applicantName.trim() || !basicInfo.dateOfBirth) {
      return;
    }
    setCheckingDuplicate(true);
    try {
      const res = await checkApplicantPenDuplicateAction({
        penNumber: basicInfo.knownPenNumber.trim() || undefined,
        applicantName: basicInfo.applicantName.trim(),
        dateOfBirth: basicInfo.dateOfBirth,
      });
      if (res.success) {
        setDuplicateCheck(res.data);
      }
    } finally {
      setCheckingDuplicate(false);
    }
  };

  const handleNext = async () => {
    setError("");
    if (step === 1) {
      // Step 1: DPDP Notice + Early APAAR Annexure-1 disclosure
      setStep(2);
      return;
    }

    if (step === 2) {
      if (!basicInfo.applicantName.trim()) {
        setError("Please enter the applicant's full name");
        return;
      }
      if (!basicInfo.dateOfBirth) {
        setError("Please enter the date of birth");
        return;
      }
      if (basicInfo.knownPenNumber.trim() && !/^\d{11}$/.test(basicInfo.knownPenNumber.trim())) {
        setError("UDISE+ PEN must be exactly 11 numeric digits");
        return;
      }
      if (basicInfo.knownApaarId.trim() && !/^\d{12}$/.test(basicInfo.knownApaarId.trim())) {
        setError("APAAR ID must be exactly 12 numeric digits");
        return;
      }
      setStep(3);
      return;
    }

    if (step === 3) {
      if (!familyDetails.fatherName.trim() && !familyDetails.motherName.trim() && !familyDetails.guardianName.trim()) {
        setError("Please enter at least one parent or guardian name");
        return;
      }
      if (!/^[6-9]\d{9}$/.test(familyDetails.primaryContactMobile)) {
        setError("Please enter a valid 10-digit Indian mobile number for primary contact");
        return;
      }
      if (!familyDetails.primaryContactEmail.trim() || !familyDetails.primaryContactEmail.includes("@")) {
        setError("Please enter a valid email address");
        return;
      }
      if (!/^\d{6}$/.test(addressValue.pincode)) {
        setError("Please enter a valid 6-digit PIN code for residential address");
        return;
      }
      if (!addressValue.state.trim() || !addressValue.district.trim() || !addressValue.line1.trim()) {
        setError("Please enter complete address details (State, District, and Street Line)");
        return;
      }
      setStep(4);
      return;
    }

    if (step === 4) {
      // Step 4: Documents are optional during admission (can be uploaded later by parent)
      setStep(5);
      return;
    }

    setStep(step + 1);
  };

  const handleBack = () => setStep(step - 1);

  const handleSubmit = async () => {
    setLoading(true);
    setError("");
    const formattedAddress = formatAddressForStorage(addressValue);
    const parsedEntrance =
      basicInfo.entranceScore.trim() !== ""
        ? Number(basicInfo.entranceScore)
        : undefined;
    const parsedInterview =
      basicInfo.interviewScore.trim() !== ""
        ? Number(basicInfo.interviewScore)
        : undefined;
    const formData = {
      ...basicInfo,
      category: demographics.category,
      udiseSocialCategory: basicInfo.udiseSocialCategory || demographics.category,
      religion: demographics.religion,
      motherTongue: demographics.motherTongue,
      subCaste: demographics.subCaste || undefined,
      bloodGroup: basicInfo.bloodGroup ? basicInfo.bloodGroup : undefined,
      preferredClassId: basicInfo.preferredClassId || undefined,
      preferredSectionId: basicInfo.preferredSectionId || undefined,
      entranceScore:
        parsedEntrance != null && !Number.isNaN(parsedEntrance)
          ? parsedEntrance
          : undefined,
      interviewScore:
        parsedInterview != null && !Number.isNaN(parsedInterview)
          ? parsedInterview
          : undefined,
      isTransferStudent: basicInfo.isTransferStudent,
      knownPenNumber: basicInfo.knownPenNumber.trim()
        ? basicInfo.knownPenNumber.trim()
        : undefined,
      knownApaarId: basicInfo.knownApaarId.trim()
        ? basicInfo.knownApaarId.trim()
        : undefined,
      initialApaarConsentChoice: basicInfo.initialApaarConsentChoice,
      isCwsn: basicInfo.isCwsn,
      cwsnImpairmentCode:
        basicInfo.isCwsn && basicInfo.cwsnImpairmentCode.trim()
          ? basicInfo.cwsnImpairmentCode.trim()
          : undefined,
      ...familyDetails,
      address: formattedAddress,
      pincode: addressValue.pincode,
      state: addressValue.state,
      district: addressValue.district,
      primaryContactMobile: familyDetails.primaryContactMobile,
    };
    
    // Upload documents
    const documentKeys: Record<string, any> = {};
    for (const [key, file] of Object.entries(documents)) {
      if (file) {
        let assignedKey = `admissions/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9.\-_]/g, "_")}`;
        try {
          const res = await fetch("/api/upload", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              filename: file.name,
              contentType: file.type || "application/octet-stream",
              prefix: "admissions",
            }),
          });
          const data = await res.json();
          if (data.url && data.key) {
            assignedKey = data.key;
            await fetch(data.url, {
              method: "PUT",
              headers: { "Content-Type": file.type || "application/octet-stream" },
              body: file,
            });
          }
        } catch (e) {
          console.error(`Failed to upload ${key}`, e);
        }
        documentKeys[key] = {
          key: assignedKey,
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          fileSize: file.size || 0,
        };
      }
    }

    const res = await submitAdmissionApplication(formData, consentState, documentKeys);
    setLoading(false);

    if (res.success) {
      toast.success(
        `Application submitted! Application No: ${res.applicationNumber}`,
        { duration: 6000 },
      );
      window.location.href = "/admissions";
    } else {
      setError(res.message || "Submission failed");
    }
  };

  return (
    <div className="bg-card shadow-sm rounded-2xl overflow-hidden border border-border/40">
      {/* Stepper Header */}
      <div className="bg-muted/40 p-4 border-b border-border/40 flex justify-between">
        {[1, 2, 3, 4, 5].map((s) => (
          <div
            key={s}
            className={`flex items-center space-x-2 ${s === step ? "text-[#007AFF] dark:text-[#0A84FF] font-bold" : s < step ? "text-[#34C759] dark:text-[#30D158]" : "text-muted-foreground"}`}
          >
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center border-2 transition-all font-mono text-xs ${s === step ? "border-[#007AFF] dark:border-[#0A84FF] bg-[#007AFF]/15 text-[#007AFF] dark:text-[#0A84FF]" : s < step ? "border-[#34C759] dark:border-[#30D158] bg-[#34C759]/15 text-[#34C759] dark:text-[#30D158]" : "border-border text-muted-foreground"}`}
            >
              {s < step ? "✓" : s}
            </div>
            <span className="hidden md:inline text-sm">
              {s === 1 && "DPDP Notice"}
              {s === 2 && "Basic Info"}
              {s === 3 && "Family"}
              {s === 4 && "Documents"}
              {s === 5 && "Confirm"}
            </span>
          </div>
        ))}
      </div>

      <div className="p-8">
        {error && (
          <div className="mb-6 p-4 bg-red-50 text-red-700 rounded-lg border border-red-200">
            {error}
          </div>
        )}

        {/* STEP 1: DPDP Consent Notice */}
        {step === 1 && (
          <div className="space-y-6">
            <div className="mb-4 bg-[#007AFF]/10 dark:bg-[#0A84FF]/12 p-5 rounded-2xl border border-[#007AFF]/25 dark:border-[#0A84FF]/30">
              <div className="flex items-start gap-3">
                <span className="text-2xl mt-0.5">🛡️</span>
                <div>
                  <h2 className="font-bold text-base text-[#007AFF] dark:text-[#0A84FF]">
                    Data Privacy &amp; Processing Notice (DPDP Act 2023)
                  </h2>
                  <p className="text-sm text-muted-foreground mt-1">
                    {isHindi
                      ? `डिजिटल व्यक्तिगत डेटा संरक्षण अधिनियम 2023 के तहत स्कूल डेटा प्रसंस्करण सूचना (v${privacyNoticeVersion})।`
                      : `School Data Processing & Privacy Notice under DPDP Act 2023 (Notice v${privacyNoticeVersion}).`}
                  </p>
                  <div className="mt-3 bg-card/90 p-3.5 rounded-xl border border-border/60 text-xs text-foreground space-y-1">
                    <p className="font-semibold flex items-center gap-1.5 text-foreground">
                      <span>📲</span> Parent App Digital Consent Workflow
                    </p>
                    <p className="text-muted-foreground">
                      In compliance with DPDP regulations, verifiable parental opt-in is collected directly from the parent/guardian when they first log into the <strong>Parent Companion App</strong>. You may review the processing purposes below and click <strong>Continue</strong> to fill the admission details.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {consentPurposes.map((p: any) => (
                <div
                  key={p.id}
                  className="flex items-start space-x-3 p-4 border border-border/60 rounded-xl bg-card"
                >
                  <div className="mt-0.5 text-[#007AFF] dark:text-[#0A84FF] font-bold">✓</div>
                  <div className="flex-1">
                    <div className="font-medium text-foreground flex items-center justify-between gap-2">
                      <span>{isHindi ? p.labelHindi || p.labelHi || p.label : p.label}</span>
                      {p.mandatory ? (
                        <span className="px-2 py-0.5 text-xs bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/25 rounded-full font-medium whitespace-nowrap">
                          {isHindi ? "अनिवार्य" : "Core Educational"}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 text-xs bg-muted text-muted-foreground rounded-full whitespace-nowrap">
                          {isHindi ? "वैकल्पिक" : "Optional"}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground mt-1">
                      {isHindi
                        ? p.descriptionHindi || p.descriptionHi || p.description
                        : p.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-4 rounded-2xl border border-border/60 bg-card space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-foreground">
                    APAAR ID Parental Consent Disclosure (MoE Annexure-1 / अनुलग्नक-1)
                  </h3>
                  <p className="text-xs text-muted-foreground mt-1">
                    {isHindi
                      ? "अपार आईडी सहमति पूर्णतः स्वैच्छिक है। असहमति (विकल्प B) से प्रवेश, शुल्क छूट (RTE/भाई-बहन) या अनिवार्य विषयों में कोई बाधा नहीं आती।"
                      : "APAAR consent is strictly optional. Choosing Option B (No Consent) never blocks seat allocation, fee concessions (RTE/Sibling/Staff Ward), or mandatory subjects."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAnnexurePreview((v) => !v)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-border bg-muted/40 hover:bg-muted text-foreground cursor-pointer"
                >
                  {showAnnexurePreview ? "Hide Annexure-1 Form" : "Print Bilingual Annexure-1 Form"}
                </button>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                {(
                  [
                    {
                      val: "UNDECIDED",
                      labelEn: "Decide After Admission",
                      labelHi: "प्रवेश के बाद निर्णय",
                    },
                    {
                      val: "OPTION_A_CONSENT",
                      labelEn: "Option A: Grant APAAR Consent",
                      labelHi: "विकल्प A: सहमति प्रदान करें",
                    },
                    {
                      val: "OPTION_B_REFUSED",
                      labelEn: "Option B: Decline APAAR (No Discrimination)",
                      labelHi: "विकल्प B: असहमति (कोई भेदभाव नहीं)",
                    },
                  ] as const
                ).map((opt) => (
                  <label
                    key={opt.val}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition ${
                      basicInfo.initialApaarConsentChoice === opt.val
                        ? "border-[#007AFF] bg-[#007AFF]/10 text-foreground"
                        : "border-border/60 bg-muted/20 text-muted-foreground hover:bg-muted/40"
                    }`}
                  >
                    <input
                      type="radio"
                      name="initialApaarConsentChoice"
                      value={opt.val}
                      checked={basicInfo.initialApaarConsentChoice === opt.val}
                      onChange={() =>
                        setBasicInfo((prev) => ({
                          ...prev,
                          initialApaarConsentChoice: opt.val,
                        }))
                      }
                      className="mt-0.5"
                    />
                    <span>
                      <span className="font-semibold text-foreground block">{opt.labelEn}</span>
                      <span className="text-[11px] text-muted-foreground block mt-0.5">{opt.labelHi}</span>
                    </span>
                  </label>
                ))}
              </div>

              {showAnnexurePreview && (
                <div className="p-4 rounded-xl border border-dashed border-border bg-background text-xs space-y-2 print:border-solid">
                  <div className="flex items-center justify-between border-b border-border/50 pb-2">
                    <div>
                      <p className="font-bold text-foreground">
                        MoE Annexure-1: Parent / Guardian APAAR Consent Kit
                      </p>
                      <p className="text-muted-foreground">
                        {schoolName || "School"} {schoolUdiseCode ? `• UDISE+ ${schoolUdiseCode}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => typeof window !== "undefined" && window.print()}
                      className="px-3 py-1 rounded-lg bg-[#007AFF] text-white font-semibold print:hidden cursor-pointer"
                    >
                      Print
                    </button>
                  </div>
                  <p className="text-muted-foreground">
                    Option A — I give voluntary consent for generating and linking an APAAR ID under the National Education Policy 2020 &amp; DPDP Act 2023.
                  </p>
                  <p className="text-muted-foreground">
                    Option B — I do NOT wish to generate an APAAR ID at this time. My ward retains full entitlement to admission, RTE/fee concessions, and exams.
                  </p>
                </div>
              )}
            </div>

            <div className="p-4 rounded-xl border border-blue-500/25 bg-blue-500/5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-foreground">
                    Admission Type (UDISE+ / SDMS)
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Transfer students carry over their existing 11-digit PEN — never generate a fresh UDISE+ entry.
                  </p>
                </div>
                <div className="inline-flex rounded-xl border border-border/60 bg-background p-1 gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setBasicInfo((prev) => ({
                        ...prev,
                        isTransferStudent: false,
                      }))
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                      !basicInfo.isTransferStudent
                        ? "bg-blue-600 text-white"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Fresh Admission
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setBasicInfo((prev) => ({
                        ...prev,
                        isTransferStudent: true,
                      }))
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                      basicInfo.isTransferStudent
                        ? "bg-blue-600 text-white"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Transfer (Existing PEN)
                  </button>
                </div>
              </div>
              {basicInfo.isTransferStudent && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  For mid-year transfers with a previous school TC &amp; UDISE+ Dropbox tracking, you can also use the{" "}
                  <a href="/admissions/mid-year/new" className="underline font-semibold">
                    Mid-Year Transfer Wizard
                  </a>
                  .
                </p>
              )}
            </div>

            <div className="p-4 bg-[#34C759]/10 dark:bg-[#30D158]/12 border border-[#34C759]/25 dark:border-[#30D158]/30 rounded-xl text-xs text-[#1B6A2E] dark:text-[#30D158] flex items-center gap-2">
              <span className="text-base font-bold">✓</span>
              <span>Parent login credentials will be dispatched to the primary mobile entered in Family Details upon enrollment.</span>
            </div>
          </div>
        )}

        {/* STEP 2: Basic Info */}
        {step === 2 && (
          <div className="space-y-6 max-w-2xl mx-auto">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
              Student Basic Information
            </h2>
            <div className="p-3 rounded-xl border border-amber-500/25 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200">
              UDISE+ / APAAR Parity Tip: Enter Student Name, Date of Birth, and Gender <strong>exactly as printed on the Aadhaar card</strong> to avoid demographic mismatch errors during APAAR ID generation.
            </div>

            <div className="grid gap-6 md:grid-cols-2">
              <div className="col-span-2">
                <label className="block text-sm font-medium mb-1">
                  Applicant Full Name
                </label>
                <input
                  type="text"
                  value={basicInfo.applicantName}
                  onChange={(e) =>
                    setBasicInfo({
                      ...basicInfo,
                      applicantName: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-border bg-muted/20 dark:bg-muted/30 text-foreground px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30 dark:focus:ring-[#0A84FF]/30 focus:border-[#007AFF] dark:focus:border-[#0A84FF] min-h-[44px]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Date of Birth
                </label>
                <AppleDobPicker
                  value={basicInfo.dateOfBirth}
                  onChange={(val) =>
                    setBasicInfo({ ...basicInfo, dateOfBirth: val })
                  }
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">Gender</label>
                <AppleSelect
                  value={basicInfo.gender}
                  onChange={(val) =>
                    setBasicInfo({ ...basicInfo, gender: val })
                  }
                  options={[
                    { value: "MALE", label: "Male" },
                    { value: "FEMALE", label: "Female" },
                    { value: "OTHER", label: "Other" },
                  ]}
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Blood Group
                </label>
                <AppleSelect
                  value={basicInfo.bloodGroup}
                  onChange={(val) =>
                    setBasicInfo({ ...basicInfo, bloodGroup: val })
                  }
                  placeholder="Select Blood Group"
                  options={[
                    { value: "", label: "Select Blood Group" },
                    { value: "A_POSITIVE", label: "A+ (A Positive)" },
                    { value: "A_NEGATIVE", label: "A- (A Negative)" },
                    { value: "B_POSITIVE", label: "B+ (B Positive)" },
                    { value: "B_NEGATIVE", label: "B- (B Negative)" },
                    { value: "AB_POSITIVE", label: "AB+ (AB Positive)" },
                    { value: "AB_NEGATIVE", label: "AB- (AB Negative)" },
                    { value: "O_POSITIVE", label: "O+ (O Positive)" },
                    { value: "O_NEGATIVE", label: "O- (O Negative)" },
                  ]}
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Grade Applied For
                </label>
                <AppleSelect
                  value={basicInfo.gradeAppliedFor}
                  onChange={(val) => {
                    void handleGradeChange(val);
                  }}
                  options={
                    availableGrades.length > 0
                      ? availableGrades.map((g) => ({
                          value: g.grade,
                          label: g.displayName,
                        }))
                      : [
                          { value: "NURSERY", label: "Nursery" },
                          { value: "LKG", label: "LKG" },
                          { value: "UKG", label: "UKG" },
                          { value: "CLASS_1", label: "Class 1" },
                          { value: "CLASS_2", label: "Class 2" },
                          { value: "CLASS_3", label: "Class 3" },
                          { value: "CLASS_4", label: "Class 4" },
                          { value: "CLASS_5", label: "Class 5" },
                          { value: "CLASS_6", label: "Class 6" },
                          { value: "CLASS_7", label: "Class 7" },
                          { value: "CLASS_8", label: "Class 8" },
                          { value: "CLASS_9", label: "Class 9" },
                          { value: "CLASS_10", label: "Class 10" },
                        ]
                  }
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Aadhaar Number
                </label>
                <input
                  type="text"
                  placeholder="12-digit Aadhaar"
                  value={basicInfo.aadhaarNumber}
                  onChange={(e) =>
                    setBasicInfo({ ...basicInfo, aadhaarNumber: e.target.value })
                  }
                  maxLength={12}
                  className="w-full rounded-xl border border-border bg-muted/20 dark:bg-muted/30 text-foreground px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30 dark:focus:ring-[#0A84FF]/30 focus:border-[#007AFF] dark:focus:border-[#0A84FF] min-h-[44px]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Preferred Class <span className="text-xs text-muted-foreground">(Advisory)</span>
                </label>
                <AppleSelect
                  value={basicInfo.preferredClassId}
                  disabled={loadingSeats}
                  onChange={(clsId) => {
                    const clsObj = seatSummary?.classes.find((c) => c.classId === clsId);
                    setBasicInfo((prev) => ({
                      ...prev,
                      preferredClassId: clsId,
                      preferredSectionId: clsObj?.sections[0]?.sectionId || "",
                    }));
                  }}
                  options={[
                    { value: "", label: "Auto-assign from Grade" },
                    ...(seatSummary?.classes || []).map((c) => ({
                      value: c.classId,
                      label: c.className,
                    })),
                  ]}
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Preferred Section <span className="text-xs text-muted-foreground">(Live Seat Availability)</span>
                </label>
                <AppleSelect
                  value={basicInfo.preferredSectionId}
                  disabled={loadingSeats || !basicInfo.preferredClassId}
                  onChange={(val) =>
                    setBasicInfo((prev) => ({
                      ...prev,
                      preferredSectionId: val,
                    }))
                  }
                  options={[
                    { value: "", label: "Auto-select open section" },
                    ...(
                      seatSummary?.classes.find(
                        (c) => c.classId === basicInfo.preferredClassId,
                      )?.sections || []
                    ).map((s) => ({
                      value: s.sectionId,
                      label: `Section ${s.sectionName} — ${s.seatsUsed}/${s.capacity} used (${s.seatsRemaining} open)`,
                    })),
                  ]}
                />
                {loadingSeats && (
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Loading live section seat counts...
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Entrance Score (Optional)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={1000}
                  placeholder="e.g. 88.5"
                  value={basicInfo.entranceScore}
                  onChange={(e) =>
                    setBasicInfo({ ...basicInfo, entranceScore: e.target.value })
                  }
                  className="w-full rounded-xl border border-border bg-muted/20 dark:bg-muted/30 text-foreground px-4 py-2.5 min-h-[44px]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Interview Score (Optional)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={1000}
                  placeholder="e.g. 90"
                  value={basicInfo.interviewScore}
                  onChange={(e) =>
                    setBasicInfo({ ...basicInfo, interviewScore: e.target.value })
                  }
                  className="w-full rounded-xl border border-border bg-muted/20 dark:bg-muted/30 text-foreground px-4 py-2.5 min-h-[44px]"
                />
              </div>

              <div className="col-span-2 pt-2 border-t border-border/40">
                <PersonalDemographicsPicker
                  value={demographics}
                  onChange={(val) => {
                    setDemographics(val);
                    setBasicInfo((prev) => ({
                      ...prev,
                      category: val.category,
                      udiseSocialCategory: val.category,
                    }));
                  }}
                  isHindi={isHindi}
                  required={false}
                />
              </div>

              <div className="col-span-2">
                <label className="block text-sm font-medium mb-1">
                  Previous School (Optional)
                </label>
                <input
                  type="text"
                  value={basicInfo.previousSchool}
                  onChange={(e) =>
                    setBasicInfo({
                      ...basicInfo,
                      previousSchool: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-border bg-muted/20 dark:bg-muted/30 text-foreground px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30 dark:focus:ring-[#0A84FF]/30 focus:border-[#007AFF] dark:focus:border-[#0A84FF] min-h-[44px]"
                />
              </div>

              <div className="col-span-2 rounded-xl border border-border/60 bg-muted/15 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2.5 text-sm font-medium text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={basicInfo.isTransferStudent}
                      onChange={(e) =>
                        setBasicInfo({
                          ...basicInfo,
                          isTransferStudent: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-border"
                    />
                    <span>Mid-year Transfer Student (Carry over UDISE+ PEN / APAAR ID)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => void runDuplicateScreening()}
                    disabled={checkingDuplicate || !basicInfo.applicantName.trim() || !basicInfo.dateOfBirth}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-border bg-card hover:bg-muted text-foreground disabled:opacity-50 cursor-pointer"
                  >
                    {checkingDuplicate ? "Screening..." : "Search Before Create (PEN / Name+DOB)"}
                  </button>
                </div>

                {(basicInfo.isTransferStudent ||
                  isClass2OrHigherGradeClient(basicInfo.gradeAppliedFor)) && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                    <div>
                      <label className="block text-xs font-medium text-muted-foreground mb-1">
                        Existing UDISE+ PEN (11 digits — recommended Class 2+)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={11}
                        placeholder="e.g. 21045678901"
                        value={basicInfo.knownPenNumber}
                        onChange={(e) =>
                          setBasicInfo({
                            ...basicInfo,
                            knownPenNumber: e.target.value,
                          })
                        }
                        onBlur={() => {
                          if (/^\d{11}$/.test(basicInfo.knownPenNumber.trim())) {
                            void runDuplicateScreening();
                          }
                        }}
                        className="w-full rounded-xl border border-border bg-background text-foreground px-4 py-2.5 font-mono text-sm min-h-[44px]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-muted-foreground mb-1">
                        Existing APAAR ID (Optional 12 digits)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={12}
                        placeholder="e.g. 987654321012"
                        value={basicInfo.knownApaarId}
                        onChange={(e) =>
                          setBasicInfo({
                            ...basicInfo,
                            knownApaarId: e.target.value,
                          })
                        }
                        className="w-full rounded-xl border border-border bg-background text-foreground px-4 py-2.5 font-mono text-sm min-h-[44px]"
                      />
                    </div>
                  </div>
                )}

                {duplicateCheck && (
                  <div
                    className={`rounded-xl p-3 text-xs border ${
                      duplicateCheck.hasDuplicateRisk
                        ? "bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200"
                        : "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                    }`}
                  >
                    {duplicateCheck.hasDuplicateRisk ? (
                      <div className="space-y-1">
                        <p className="font-semibold">
                          Duplicate PEN / Student Match Detected — Review Before Submitting
                        </p>
                        {duplicateCheck.penMatches.map((m) => (
                          <p key={m.studentId}>
                            Existing Student #{m.admissionNumber} ({m.isActive ? "Active" : "Archived"}, PEN {m.penStatus})
                          </p>
                        ))}
                        {duplicateCheck.applicationPenMatches.map((a) => (
                          <p key={a.applicationId}>
                            Existing Application {a.applicationNumber} (Status: {a.status})
                          </p>
                        ))}
                        {duplicateCheck.nameDobMatches.map((n) => (
                          <p key={n.studentId}>
                            Name + DOB Match: Student #{n.admissionNumber} ({n.isActive ? "Active" : "Archived"})
                          </p>
                        ))}
                      </div>
                    ) : (
                      <p className="font-medium">
                        ✓ No duplicate PEN or matching student record found in this school.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="col-span-2 rounded-xl border border-border/60 bg-muted/15 p-4 space-y-3">
                <label className="flex items-center gap-2.5 text-sm font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={basicInfo.isCwsn}
                    onChange={(e) =>
                      setBasicInfo({
                        ...basicInfo,
                        isCwsn: e.target.checked,
                        cwsnImpairmentCode: e.target.checked ? basicInfo.cwsnImpairmentCode : "",
                      })
                    }
                    className="h-4 w-4 rounded border-border"
                  />
                  <span>Child With Special Needs (CWSN — RPwD / UDISE+ Support Flag)</span>
                </label>

                {basicInfo.isCwsn && (
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1">
                      Impairment / Support Category
                    </label>
                    <AppleSelect
                      value={basicInfo.cwsnImpairmentCode}
                      onChange={(val) =>
                        setBasicInfo({
                          ...basicInfo,
                          cwsnImpairmentCode: val,
                        })
                      }
                      placeholder="Select Category (Optional)"
                      options={[
                        { value: "", label: "Select Category (Optional)" },
                        ...CWSN_IMPAIRMENT_CODES.map((code) => ({
                          value: code,
                          label: code.replace(/_/g, " "),
                        })),
                      ]}
                    />
                  </div>
                )}
              </div>

              <div className="col-span-2 pt-2 border-t border-border/40 space-y-3">
                <p className="text-sm font-semibold text-foreground">
                  Quota &amp; Facility Opt-Ins (Automated Fee Structure Assignments)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <label className="flex items-center space-x-3 p-3.5 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/40 cursor-pointer transition">
                    <input
                      type="checkbox"
                      checked={basicInfo.isRteApplicant}
                      onChange={(e) =>
                        setBasicInfo({ ...basicInfo, isRteApplicant: e.target.checked })
                      }
                      className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF] rounded border-border focus:ring-[#007AFF]"
                    />
                    <div>
                      <span className="text-sm font-medium text-foreground block">RTE 25% Free Quota</span>
                      <span className="text-xs text-muted-foreground block">100% Tuition Waiver</span>
                    </div>
                  </label>

                  <label className="flex items-center space-x-3 p-3.5 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/40 cursor-pointer transition">
                    <input
                      type="checkbox"
                      checked={basicInfo.optInTransport}
                      onChange={(e) =>
                        setBasicInfo({ ...basicInfo, optInTransport: e.target.checked })
                      }
                      className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF] rounded border-border focus:ring-[#007AFF]"
                    />
                    <div>
                      <span className="text-sm font-medium text-foreground block">Transport Facility</span>
                      <span className="text-xs text-muted-foreground block">Auto-assign Bus Fee</span>
                    </div>
                  </label>

                  <label className="flex items-center space-x-3 p-3.5 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/40 cursor-pointer transition">
                    <input
                      type="checkbox"
                      checked={basicInfo.optInHostel}
                      onChange={(e) =>
                        setBasicInfo({ ...basicInfo, optInHostel: e.target.checked })
                      }
                      className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF] rounded border-border focus:ring-[#007AFF]"
                    />
                    <div>
                      <span className="text-sm font-medium text-foreground block">Hostel / Boarding</span>
                      <span className="text-xs text-muted-foreground block">Auto-assign Hostel Fee</span>
                    </div>
                  </label>

                  <label className="flex items-center space-x-3 p-3.5 rounded-xl border border-[#007AFF]/25 dark:border-[#0A84FF]/30 bg-[#007AFF]/10 dark:bg-[#0A84FF]/12 cursor-pointer hover:bg-[#007AFF]/15 transition">
                    <input
                      type="checkbox"
                      checked={basicInfo.hasSiblingInSchool}
                      onChange={(e) =>
                        setBasicInfo({ ...basicInfo, hasSiblingInSchool: e.target.checked })
                      }
                      className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF] rounded border-border focus:ring-[#007AFF]"
                    />
                    <div>
                      <span className="text-sm font-medium text-gray-900 dark:text-white block">Sibling in School</span>
                      <span className="text-xs text-indigo-600 dark:text-indigo-400 block font-medium">10% Sibling Concession</span>
                    </div>
                  </label>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: Family Details */}
        {step === 3 && (
          <div className="space-y-6 max-w-2xl mx-auto">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
              Family Details
            </h2>

            <div className="grid gap-6 md:grid-cols-2">
              <div>
                <label className="block text-sm font-medium mb-1">
                  Father's Name
                </label>
                <input
                  type="text"
                  name="fatherName"
                  value={familyDetails.fatherName}
                  onChange={(e) =>
                    setFamilyDetails({
                      ...familyDetails,
                      fatherName: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-border bg-muted/20 dark:bg-muted/30 text-foreground px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30 dark:focus:ring-[#0A84FF]/30 focus:border-[#007AFF] dark:focus:border-[#0A84FF] min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">
                  Mother's Name
                </label>
                <input
                  type="text"
                  name="motherName"
                  value={familyDetails.motherName}
                  onChange={(e) =>
                    setFamilyDetails({
                      ...familyDetails,
                      motherName: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-border bg-muted/20 dark:bg-muted/30 text-foreground px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30 dark:focus:ring-[#0A84FF]/30 focus:border-[#007AFF] dark:focus:border-[#0A84FF] min-h-[44px]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Guardian's Name (Optional)
                </label>
                <input
                  type="text"
                  name="guardianName"
                  value={familyDetails.guardianName}
                  onChange={(e) =>
                    setFamilyDetails({
                      ...familyDetails,
                      guardianName: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-border bg-muted/20 dark:bg-muted/30 text-foreground px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30 dark:focus:ring-[#0A84FF]/30 focus:border-[#007AFF] dark:focus:border-[#0A84FF] min-h-[44px]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Primary Contact Mobile <span className="text-red-500">*</span>
                </label>
                <input
                  type="tel"
                  name="primaryContactMobile"
                  placeholder="10-digit mobile (e.g. 9876543210)"
                  value={familyDetails.primaryContactMobile}
                  onChange={(e) =>
                    setFamilyDetails({
                      ...familyDetails,
                      primaryContactMobile: e.target.value.replace(/\D/g, "").slice(0, 10),
                    })
                  }
                  maxLength={10}
                  className="w-full rounded-xl border border-border bg-muted/20 dark:bg-muted/30 text-foreground px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30 dark:focus:ring-[#0A84FF]/30 focus:border-[#007AFF] dark:focus:border-[#0A84FF] min-h-[44px]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Primary Email <span className="text-red-500">*</span>
                </label>
                <input
                  type="email"
                  name="primaryContactEmail"
                  value={familyDetails.primaryContactEmail}
                  onChange={(e) =>
                    setFamilyDetails({
                      ...familyDetails,
                      primaryContactEmail: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-border bg-muted/20 dark:bg-muted/30 text-foreground px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30 dark:focus:ring-[#0A84FF]/30 focus:border-[#007AFF] dark:focus:border-[#0A84FF] min-h-[44px]"
                />
              </div>

              <div className="col-span-2 pt-3 border-t border-border/40">
                <AddressAutofill
                  value={addressValue}
                  onChange={(val) => {
                    setAddressValue(val);
                    setFamilyDetails((prev) => ({
                      ...prev,
                      pincode: val.pincode,
                      address: formatAddressForStorage(val),
                    }));
                  }}
                  isHindi={isHindi}
                  required={true}
                  autoFocusPincode={true}
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 4: Documents (Optional during admission) */}
        {step === 4 && (
          <div className="space-y-6 max-w-2xl mx-auto">
            <div className="text-center">
              <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
                Document Upload
              </h2>
              <div className="mt-2 inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 text-xs font-semibold border border-emerald-200 dark:border-emerald-800/40">
                <span>✓</span> Documents are optional during initial admission
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                You can upload documents now or the parent can upload them later from the Parent Companion App.
              </p>
            </div>

            <div className="grid gap-4 text-left">
              <div className="p-4 border-2 border-dashed border-border/60 rounded-xl bg-muted/20">
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-medium text-foreground">Birth Certificate</label>
                  <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-md">Optional</span>
                </div>
                <input 
                  type="file" 
                  accept=".pdf,image/*"
                  onChange={(e) => setDocuments(prev => ({ ...prev, birthCertificate: e.target.files?.[0] || null }))}
                  className="block w-full text-sm text-muted-foreground file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-[#007AFF]/10 file:text-[#007AFF] dark:file:bg-[#0A84FF]/15 dark:file:text-[#0A84FF] hover:file:bg-[#007AFF]/20 cursor-pointer" 
                />
              </div>

              <div className="p-4 border-2 border-dashed border-border/60 rounded-xl bg-muted/20">
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-medium text-foreground">Aadhaar (Masked)</label>
                  <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-md">Optional</span>
                </div>
                <input 
                  type="file" 
                  accept=".pdf,image/*"
                  onChange={(e) => setDocuments(prev => ({ ...prev, aadhaar: e.target.files?.[0] || null }))}
                  className="block w-full text-sm text-muted-foreground file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-[#007AFF]/10 file:text-[#007AFF] dark:file:bg-[#0A84FF]/15 dark:file:text-[#0A84FF] hover:file:bg-[#007AFF]/20 cursor-pointer" 
                />
              </div>

              <div className="p-4 border-2 border-dashed border-border/60 rounded-xl bg-muted/20">
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-medium text-foreground">Student Photo</label>
                  <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-md">Optional</span>
                </div>
                <input 
                  type="file" 
                  accept="image/*"
                  onChange={(e) => setDocuments(prev => ({ ...prev, photo: e.target.files?.[0] || null }))}
                  className="block w-full text-sm text-muted-foreground file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-[#007AFF]/10 file:text-[#007AFF] dark:file:bg-[#0A84FF]/15 dark:file:text-[#0A84FF] hover:file:bg-[#007AFF]/20 cursor-pointer" 
                />
              </div>

              <div className="p-4 border-2 border-dashed border-border/60 rounded-xl bg-muted/20">
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-medium text-foreground">Transfer Certificate (TC)</label>
                  <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-md">Optional</span>
                </div>
                <input 
                  type="file" 
                  accept=".pdf,image/*"
                  onChange={(e) => setDocuments(prev => ({ ...prev, transferCertificate: e.target.files?.[0] || null }))}
                  className="block w-full text-sm text-muted-foreground file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-[#007AFF]/10 file:text-[#007AFF] dark:file:bg-[#0A84FF]/15 dark:file:text-[#0A84FF] hover:file:bg-[#007AFF]/20 cursor-pointer" 
                />
              </div>

              <div className="p-4 border-2 border-dashed border-border/60 rounded-xl bg-muted/20">
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-medium text-foreground">
                    Signed APAAR Consent Form (MoE Annexure-1)
                  </label>
                  <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-md">Optional</span>
                </div>
                <input
                  type="file"
                  accept=".pdf,image/*"
                  onChange={(e) =>
                    setDocuments((prev) => ({
                      ...prev,
                      apaarConsentForm: e.target.files?.[0] || null,
                    }))
                  }
                  className="block w-full text-sm text-muted-foreground file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-[#007AFF]/10 file:text-[#007AFF] dark:file:bg-[#0A84FF]/15 dark:file:text-[#0A84FF] hover:file:bg-[#007AFF]/20 cursor-pointer"
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 5: Confirmation */}
        {step === 5 && (
          <div className="space-y-8 max-w-4xl mx-auto">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
              Full Review & Confirm
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Basic Info */}
              <div className="bg-muted/20 rounded-2xl p-6 border border-border/40">
                <h3 className="text-lg font-semibold mb-4 border-b border-border/40 pb-2 text-foreground">Basic Information</h3>
                <dl className="grid grid-cols-2 gap-y-4 gap-x-4">
                  <div>
                    <dt className="text-sm text-muted-foreground">Applicant Name</dt>
                    <dd className="font-medium text-foreground">{basicInfo.applicantName || "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Date of Birth</dt>
                    <dd className="font-medium text-foreground font-mono">{basicInfo.dateOfBirth || "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Gender</dt>
                    <dd className="font-medium text-foreground">{basicInfo.gender}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Category</dt>
                    <dd className="font-medium text-foreground">{demographics.category}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Religion</dt>
                    <dd className="font-medium text-foreground">{demographics.religion || "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Mother Tongue</dt>
                    <dd className="font-medium text-foreground">{demographics.motherTongue || "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Blood Group</dt>
                    <dd className="font-medium text-foreground">
                      {basicInfo.bloodGroup
                        ? basicInfo.bloodGroup.replace("_", " ")
                        : "-"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Aadhaar</dt>
                    <dd className="font-medium text-foreground font-mono">{basicInfo.aadhaarNumber || "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Grade Applied</dt>
                    <dd className="font-medium text-foreground">{basicInfo.gradeAppliedFor.replace("_", " ")}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Preferred Class / Section</dt>
                    <dd className="font-medium text-foreground">
                      {seatSummary?.classes.find((c) => c.classId === basicInfo.preferredClassId)?.className || "Auto-assign"}
                      {basicInfo.preferredSectionId
                        ? ` · Sec ${
                            seatSummary?.classes
                              .find((c) => c.classId === basicInfo.preferredClassId)
                              ?.sections.find((s) => s.sectionId === basicInfo.preferredSectionId)
                              ?.sectionName || ""
                          }`
                        : ""}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Sub-Caste</dt>
                    <dd className="font-medium text-foreground">{demographics.subCaste || "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Entrance / Interview Score</dt>
                    <dd className="font-medium text-foreground font-mono">
                      {basicInfo.entranceScore || "-"} / {basicInfo.interviewScore || "-"}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-sm text-muted-foreground">Previous School</dt>
                    <dd className="font-medium text-foreground">{basicInfo.previousSchool || "-"}</dd>
                  </div>
                </dl>
              </div>

              {/* Family Details */}
              <div className="bg-muted/20 rounded-2xl p-6 border border-border/40">
                <h3 className="text-lg font-semibold mb-4 border-b border-border/40 pb-2 text-foreground">Family & Contact Details</h3>
                <dl className="grid grid-cols-2 gap-y-4 gap-x-4">
                  <div>
                    <dt className="text-sm text-muted-foreground">Father's Name</dt>
                    <dd className="font-medium text-foreground">{familyDetails.fatherName || "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Mother's Name</dt>
                    <dd className="font-medium text-foreground">{familyDetails.motherName || "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Guardian's Name</dt>
                    <dd className="font-medium text-foreground">{familyDetails.guardianName || "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Contact Number</dt>
                    <dd className="font-medium text-foreground font-mono">{familyDetails.primaryContactMobile || "-"}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-sm text-muted-foreground">Email Address</dt>
                    <dd className="font-medium text-foreground font-mono">{familyDetails.primaryContactEmail || "-"}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-sm text-muted-foreground">Residential Address</dt>
                    <dd className="font-medium text-foreground">{familyDetails.address || "-"} {familyDetails.pincode ? `(${familyDetails.pincode})` : ""}</dd>
                  </div>
                </dl>
              </div>
            </div>

            {/* Document Previews */}
            <div className="bg-muted/20 rounded-2xl p-6 border border-border/40">
              <h3 className="text-lg font-semibold mb-4 border-b border-border/40 pb-2 text-foreground">Document Previews</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                {(
                  [
                    { label: "Birth Certificate", file: documents.birthCertificate },
                    { label: "Aadhaar (Masked)", file: documents.aadhaar },
                    { label: "Student Photo", file: documents.photo },
                    { label: "Transfer Cert. (TC)", file: documents.transferCertificate },
                    { label: "APAAR Consent Form", file: documents.apaarConsentForm },
                  ] as const
                ).map(({ label, file }) => (
                  <div key={label}>
                    <dt className="text-sm font-medium text-muted-foreground mb-2">{label}</dt>
                    <dd>
                      {file ? (
                        <div className="p-2 border border-border/40 rounded-xl bg-card flex flex-col items-center shadow-xs">
                          {file.type.startsWith("image/") ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={URL.createObjectURL(file)}
                              alt={label}
                              className="h-24 w-full object-cover rounded-lg mb-1.5 shadow-sm border border-border/40"
                            />
                          ) : (
                            <div className="h-24 flex items-center justify-center text-4xl mb-1.5">📄</div>
                          )}
                          <span
                            className="text-xs text-center break-all w-full font-medium text-foreground line-clamp-1"
                            title={file.name}
                          >
                            {file.name}
                          </span>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-full bg-yellow-500/15 text-yellow-700 dark:text-yellow-400 border border-yellow-500/25">
                          Pending (Parent App)
                        </span>
                      )}
                    </dd>
                  </div>
                ))}
              </div>
              <div className="mt-4 pt-3 border-t border-border/40 flex flex-wrap gap-3 text-xs text-muted-foreground">
                <span>
                  APAAR Annexure-1 Choice:{" "}
                  <strong className="text-foreground">
                    {basicInfo.initialApaarConsentChoice}
                  </strong>
                </span>
                <span>•</span>
                <span>
                  CWSN:{" "}
                  <strong className="text-foreground">
                    {basicInfo.isCwsn
                      ? basicInfo.cwsnImpairmentCode || "Declared"
                      : "No"}
                  </strong>
                </span>
                <span>•</span>
                <span>
                  Known PEN:{" "}
                  <strong className="font-mono text-foreground">
                    {basicInfo.knownPenNumber || "None"}
                  </strong>
                </span>
              </div>
            </div>

            <div className="bg-[#007AFF]/10 dark:bg-[#0A84FF]/12 p-4 rounded-2xl border border-[#007AFF]/25 dark:border-[#0A84FF]/30 flex items-center gap-3">
              <span className="text-xl">🛡️</span>
              <div className="text-xs text-[#007AFF] dark:text-[#0A84FF] space-y-1">
                <p className="font-medium text-foreground">
                  DPDP digital parental consent prompt will be requested directly from the parent upon their first login to the Parent Companion App.
                </p>
                <p className="text-muted-foreground">
                  Fee structure and first invoice will be generated on enrollment.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer Navigation */}
      <div className="bg-muted/40 p-5 sm:p-6 border-t border-border/40 flex justify-between items-center">
        <button
          onClick={handleBack}
          disabled={step === 1 || loading}
          className="px-6 py-2.5 rounded-xl border border-border text-foreground hover:bg-muted/40 font-semibold min-h-[44px] transition active:scale-95 disabled:opacity-50 cursor-pointer"
        >
          Back
        </button>

        {step < 5 ? (
          <button
            onClick={handleNext}
            disabled={loading}
            className="px-6 py-2.5 bg-[#007AFF] dark:bg-[#0A84FF] hover:bg-[#0068DB] dark:hover:bg-[#0071E3] text-white font-semibold rounded-xl shadow-sm transition active:scale-95 disabled:opacity-50 min-h-[44px] cursor-pointer"
          >
            {loading ? "Processing..." : "Continue"}
          </button>
        ) : (
          <button
            data-tour-id="cta-submit-admission"
            onClick={handleSubmit}
            disabled={loading}
            className="px-8 py-2.5 bg-[#34C759] dark:bg-[#30D158] hover:bg-[#248A3D] text-white font-bold rounded-xl shadow-sm transition active:scale-95 disabled:opacity-50 min-h-[44px] cursor-pointer"
          >
            {loading ? "Submitting..." : "Submit Application"}
          </button>
        )}
      </div>
    </div>
  );
}
