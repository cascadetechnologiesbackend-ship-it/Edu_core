"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Download,
  ArrowLeft,
  ChevronRight,
  Lock,
} from "lucide-react";
import {
  requestApaarConsentOtpAction,
  submitDigitalApaarConsentAction,
  type WardApaarConsentStatus,
} from "./actions";

const COPY = {
  en: {
    back: "Back to Dashboard",
    title: "APAAR ID Consent",
    subtitle: "Ministry of Education · DPDP Act 2023",
    whatTitle: "What is APAAR?",
    bullet1: "A lifelong DigiLocker academic locker for report cards, transfer certificates, and board marks.",
    bullet2: "Shared strictly with the Ministry of Education (UDISE+) to verify student identity.",
    bullet3: "Completely optional — you may decline or withdraw consent anytime with zero penalty.",
    wardDetails: "Ward Details (Verify against Aadhaar)",
    mismatchToggle: "Spelling or Date of Birth does not match Aadhaar",
    mismatchPlaceholder: "Briefly describe what needs fixing (do NOT enter Aadhaar or phone numbers)",
    continue: "Continue",
    chooseTitle: "Choose Your Preference",
    chooseSub: "Both options carry equal standing. No academic or fee penalty applies if you decline.",
    optionATitle: "Option A — Grant Consent",
    optionADesc: "Allow the school to generate an APAAR ID for my child via UDISE+.",
    optionBTitle: "Option B — Decline (Opt Out)",
    optionBDesc: "Do not generate an APAAR ID. Zero penalty — admission, attendance, and exams are unaffected.",
    otpTitle: "Verify with One-Time Code",
    sendOtp: "Send Verification Code",
    resendOtp: "Resend Code",
    otpSentTo: "We sent a 6-digit code to",
    otpPlaceholder: "Enter 6-digit code",
    confirmBox: "I confirm I am the parent or legal guardian of this student and understand this choice is voluntary.",
    submitBtn: "Confirm & Save Response",
    receiptTitle: "Response Recorded",
    downloadReceipt: "Download Signed Annexure-1 Receipt",
    withdrawLink: "Withdraw or Update Consent Anytime",
    withdrawTitle: "Withdraw APAAR Consent",
    withdrawNote: "Withdrawing stops any pending APAAR generation immediately. If an APAAR ID was already created, the school will follow up for UDISE+ delinking.",
    alreadyGranted: "Consent Granted",
    alreadyOptedOut: "Opted Out (No Penalty)",
    alreadyWithdrawn: "Consent Withdrawn",
    optOutNoPenalty: "Zero penalty applies. Your child's admission, attendance, and exams remain completely unaffected.",
  },
  kn: {
    back: "ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ಗೆ ಹಿಂತಿರುಗಿ",
    title: "APAAR ಐಡಿ ಸಮ್ಮತಿ",
    subtitle: "ಶಿಕ್ಷಣ ಸಚಿವಾಲಯ · DPDP ಕಾಯಿದೆ 2023",
    whatTitle: "APAAR ಎಂದರೇನು?",
    bullet1: "ವರದಿ ಕಾರ್ಡ್‌ಗಳು, ಟಿಸಿ ಮತ್ತು ಅಂಕಪಟ್ಟಿಗಳನ್ನು ಸಂಗ್ರಹಿಸುವ ಜೀವನಪರ್ಯಂತ ಡಿಜಿಲಾಕರ್ ಶೈಕ್ಷಣಿಕ ಐಡಿ.",
    bullet2: "ವಿದ್ಯಾರ್ಥಿ ಗುರುತು ಪರಿಶೀಲನೆಗಾಗಿ ಶಿಕ್ಷಣ ಸಚಿವಾಲಯದೊಂದಿಗೆ (UDISE+) ಮಾತ್ರ ಹಂಚಿಕೊಳ್ಳಲಾಗುತ್ತದೆ.",
    bullet3: "ಸಂಪೂರ್ಣವಾಗಿ ಐಚ್ಛಿಕ — ಯಾವುದೇ ದಂಡವಿಲ್ಲದೆ ನೀವು ನಿರಾಕರಿಸಬಹುದು ಅಥವಾ ಹಿಂಪಡೆಯಬಹುದು.",
    wardDetails: "ವಿದ್ಯಾರ್ಥಿ ವಿವರಗಳು (ಆಧಾರ್ ಜೊತೆ ಪರಿಶೀಲಿಸಿ)",
    mismatchToggle: "ಹೆಸರಿನ ಕಾಗುಣಿತ ಅಥವಾ ಜನ್ಮ ದಿನಾಂಕ ಆಧಾರ್‌ಗೆ ಹೊಂದಿಕೆಯಾಗುವುದಿಲ್ಲ",
    mismatchPlaceholder: "ಸರಿಪಡಿಸಬೇಕಾದ ವಿವರ ಬರೆಯಿರಿ (ಆಧಾರ್ ಅಥವಾ ಫೋನ್ ಸಂಖ್ಯೆ ಬರೆಯಬೇಡಿ)",
    continue: "ಮುಂದುವರಿಯಿರಿ",
    chooseTitle: "ನಿಮ್ಮ ಆಯ್ಕೆಯನ್ನು ಆರಿಸಿ",
    chooseSub: "ಎರಡೂ ಆಯ್ಕೆಗಳಿಗೆ ಸಮಾನ ಮಾನ್ಯತೆ ಇದೆ. ನಿರಾಕರಿಸಿದರೆ ಯಾವುದೇ ಶೈಕ್ಷಣಿಕ ತೊಂದರೆಯಾಗುವುದಿಲ್ಲ.",
    optionATitle: "ಆಯ್ಕೆ A — ಸಮ್ಮತಿ ನೀಡಿ",
    optionADesc: "UDISE+ ಮೂಲಕ ನನ್ನ ಮಗುವಿಗೆ APAAR ಐಡಿ ರಚಿಸಲು ಶಾಲೆಗೆ ಅನುಮತಿ ನೀಡುತ್ತೇನೆ.",
    optionBTitle: "ಆಯ್ಕೆ B — ನಿರಾಕರಿಸಿ (ಆಪ್ಟ್-ಔಟ್)",
    optionBDesc: "APAAR ಐಡಿ ರಚಿಸಬೇಡಿ. ಯಾವುದೇ ದಂಡವಿಲ್ಲ — ಪ್ರವೇಶ, ಹಾಜರಾತಿ ಮತ್ತು ಪರೀಕ್ಷೆಗಳಿಗೆ ತೊಂದರೆಯಿಲ್ಲ.",
    otpTitle: "ಒಂದು-ಬಾರಿ ಕೋಡ್ ಮೂಲಕ ಪರಿಶೀಲಿಸಿ",
    sendOtp: "ಪರಿಶೀಲನಾ ಕೋಡ್ ಕಳುಹಿಸಿ",
    resendOtp: "ಕೋಡ್ ಮತ್ತೆ ಕಳುಹಿಸಿ",
    otpSentTo: "6-ಅಂಕಿಯ ಕೋಡ್ ಕಳುಹಿಸಲಾಗಿದೆ:",
    otpPlaceholder: "6-ಅಂಕಿಯ ಕೋಡ್ ನಮೂದಿಸಿ",
    confirmBox: "ನಾನು ಈ ವಿದ್ಯಾರ್ಥಿಯ ಪೋಷಕ / ಕಾನೂನುಬದ್ಧ ರಕ್ಷಕ ಎಂದು ದೃಢಪಡಿಸುತ್ತೇನೆ.",
    submitBtn: "ದೃಢಪಡಿಸಿ ಮತ್ತು ಉಳಿಸಿ",
    receiptTitle: "ಪ್ರತಿಕ್ರಿಯೆ ದಾಖಲಾಗಿದೆ",
    downloadReceipt: "ಸಹಿ ಮಾಡಿದ ಅನೆಕ್ಸರ್-1 ರಸೀದಿ ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ",
    withdrawLink: "ಯಾವುದೇ ಸಮಯದಲ್ಲಿ ಸಮ್ಮತಿ ಹಿಂಪಡೆಯಿರಿ ಅಥವಾ ಬದಲಾಯಿಸಿ",
    withdrawTitle: "APAAR ಸಮ್ಮತಿಯನ್ನು ಹಿಂಪಡೆಯಿರಿ",
    withdrawNote: "ಸಮ್ಮತಿ ಹಿಂಪಡೆದ ತಕ್ಷಣ ಬಾಕಿಯಿರುವ APAAR ಪ್ರಕ್ರಿಯೆ ನಿಲ್ಲುತ್ತದೆ.",
    alreadyGranted: "ಸಮ್ಮತಿ ನೀಡಲಾಗಿದೆ",
    alreadyOptedOut: "ಆಪ್ಟ್-ಔಟ್ (ದಂಡವಿಲ್ಲ)",
    alreadyWithdrawn: "ಸಮ್ಮತಿ ಹಿಂಪಡೆಯಲಾಗಿದೆ",
    optOutNoPenalty: "ಯಾವುದೇ ದಂಡವಿಲ್ಲ. ಪ್ರವೇಶ, ಹಾಜರಾತಿ ಮತ್ತು ಪರೀಕ್ಷೆಗಳು ಸಾಮಾನ್ಯವಾಗಿರುತ್ತವೆ.",
  },
  hi: {
    back: "डैशबोर्ड पर वापस जाएं",
    title: "APAAR आईडी सहमति",
    subtitle: "शिक्षा मंत्रालय · DPDP अधिनियम 2023",
    whatTitle: "APAAR क्या है?",
    bullet1: "रिपोर्ट कार्ड, टीसी और अंकपत्र रखने के लिए आजीवन डिजिलॉकर शैक्षणिक आईडी।",
    bullet2: "छात्र की पहचान सत्यापित करने हेतु केवल शिक्षा मंत्रालय (UDISE+) के साथ साझा किया जाता है।",
    bullet3: "पूरी तरह वैकल्पिक — बिना किसी दंड के आप मना कर सकते हैं या सहमति वापस ले सकते हैं।",
    wardDetails: "छात्र विवरण (आधार से मिलान करें)",
    mismatchToggle: "नाम की वर्तनी या जन्मतिथि आधार से मेल नहीं खाती",
    mismatchPlaceholder: "संक्षेप में लिखें कि क्या सुधार करना है (आधार या फोन नंबर न लिखें)",
    continue: "आगे बढ़ें",
    chooseTitle: "अपना विकल्प चुनें",
    chooseSub: "दोनों विकल्पों का समान महत्व है। मना करने पर कोई शैक्षणिक या शुल्क दंड नहीं है।",
    optionATitle: "विकल्प A — सहमति दें",
    optionADesc: "UDISE+ के माध्यम से मेरे बच्चे का APAAR आईडी बनाने की अनुमति दें।",
    optionBTitle: "विकल्प B — मना करें (ऑप्ट-आउट)",
    optionBDesc: "APAAR आईडी न बनाएं। कोई दंड नहीं — प्रवेश, उपस्थिति और परीक्षा अप्रभावित रहेंगी।",
    otpTitle: "वन-टाइम कोड से सत्यापित करें",
    sendOtp: "सत्यापन कोड भेजें",
    resendOtp: "कोड पुनः भेजें",
    otpSentTo: "6-अंकीय कोड भेजा गया:",
    otpPlaceholder: "6-अंकीय कोड दर्ज करें",
    confirmBox: "मैं पुष्टि करता/करती हूं कि मैं इस छात्र का माता-पिता / कानूनी अभिभावक हूं और यह निर्णय स्वैच्छिक है।",
    submitBtn: "पुष्टि करें और सहेजें",
    receiptTitle: "प्रतिक्रिया दर्ज की गई",
    downloadReceipt: "हस्ताक्षरित अनुबंध-1 रसीद डाउनलोड करें",
    withdrawLink: "किसी भी समय सहमति वापस लें या बदलें",
    withdrawTitle: "APAAR सहमति वापस लें",
    withdrawNote: "सहमति वापस लेते ही लंबित APAAR प्रक्रिया तुरंत रोक दी जाएगी।",
    alreadyGranted: "सहमति प्रदान की गई",
    alreadyOptedOut: "ऑप्ट-आउट (कोई दंड नहीं)",
    alreadyWithdrawn: "सहमति वापस ली गई",
    optOutNoPenalty: "कोई दंड लागू नहीं होता। आपके बच्चे का प्रवेश, उपस्थिति और परीक्षाएं पूरी तरह अप्रभावित रहेंगी।",
  },
} as const;

export function ParentApaarConsentClient({
  initialStatus,
  locale = "en",
}: {
  initialStatus: WardApaarConsentStatus;
  locale?: "en" | "kn" | "hi";
}) {
  const t = COPY[locale === "kn" ? "kn" : locale === "hi" ? "hi" : "en"];
  const [status, setStatus] = useState<WardApaarConsentStatus>(initialStatus);
  const [isPending, startTransition] = useTransition();

  const hasExisting =
    status.apaarConsentStatus === "GRANTED" ||
    status.apaarConsentStatus === "OPTED_OUT" ||
    status.apaarConsentStatus === "WITHDRAWN";

  const [step, setStep] = useState<1 | 2 | 3 | 4>(hasExisting ? 4 : 1);
  const [mismatchFlag, setMismatchFlag] = useState(status.hasMismatchFlag);
  const [mismatchNote, setMismatchNote] = useState("");
  const [choice, setChoice] = useState<"GRANTED" | "OPTED_OUT" | "WITHDRAWN">(
    "GRANTED",
  );
  const [otpSentInfo, setOtpSentInfo] = useState<{
    channel: "SMS" | "EMAIL";
    maskedTarget: string;
  } | null>(null);
  const [otp, setOtp] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    refId: string;
    choice: "GRANTED" | "OPTED_OUT" | "WITHDRAWN";
    timestampIst: string;
    receiptDownloadUrl: string;
  } | null>(
    hasExisting
      ? {
          refId: status.latestRefId || "ON-FILE",
          choice:
            status.apaarConsentStatus === "GRANTED"
              ? "GRANTED"
              : status.apaarConsentStatus === "OPTED_OUT"
                ? "OPTED_OUT"
                : "WITHDRAWN",
          timestampIst: status.latestConsentAt
            ? new Date(status.latestConsentAt).toLocaleString("en-IN")
            : "",
          receiptDownloadUrl: `/api/students/${encodeURIComponent(status.studentId)}/annexure-1-pdf`,
        }
      : null,
  );

  const intentForChoice = (c: "GRANTED" | "OPTED_OUT" | "WITHDRAWN") =>
    c === "GRANTED" ? "GRANT" : c === "OPTED_OUT" ? "OPT_OUT" : "WITHDRAW";

  const handleSendOtp = () => {
    setError(null);
    startTransition(async () => {
      const res = await requestApaarConsentOtpAction({
        studentId: status.studentId,
        intent: intentForChoice(choice),
      });
      if (!res.success) {
        setError(res.error);
        return;
      }
      setOtpSentInfo({ channel: res.channel, maskedTarget: res.maskedTarget });
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await submitDigitalApaarConsentAction({
        studentId: status.studentId,
        choice,
        otp: otp.trim(),
        detailsMatchConfirmed: !mismatchFlag,
        ...(mismatchFlag && mismatchNote.trim()
          ? { mismatchNote: mismatchNote.trim() }
          : {}),
        locale: locale === "kn" ? "kn" : "en",
      });
      if (!res.success) {
        setError(res.error);
        return;
      }
      setStatus((prev) => ({
        ...prev,
        apaarConsentStatus: res.apaarConsentStatus,
        apaarIdStatus: res.apaarIdStatus,
        hasSignedReceipt: true,
        hasMismatchFlag: choice === "GRANTED" && mismatchFlag,
      }));
      setReceipt({
        refId: res.refId,
        choice: res.choice,
        timestampIst: res.timestampIst,
        receiptDownloadUrl: res.receiptDownloadUrl,
      });
      setOtp("");
      setConfirmed(false);
      setStep(4);
    });
  };

  return (
    <div className="max-w-lg mx-auto py-4 px-1 space-y-4">
      <Link
        href={`/parent/dashboard?studentId=${encodeURIComponent(status.studentId)}&locale=${locale}`}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>{t.back}</span>
      </Link>

      <header className="space-y-1">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-blue-600 dark:text-blue-400" />
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            {t.title}
          </h1>
        </div>
        <p className="text-xs text-muted-foreground">
          {status.schoolName} · {t.subtitle}
        </p>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-red-500/30 bg-red-500/10 p-3.5 text-xs text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {/* STEP 1: Plain-Language Explainer & Ward Details */}
      {step === 1 && (
        <div className="rounded-2xl border border-border/60 bg-card p-5 space-y-4 shadow-sm">
          <div className="space-y-2">
            <h2 className="text-sm font-bold text-foreground">{t.whatTitle}</h2>
            <ul className="space-y-1.5 text-xs text-muted-foreground list-disc pl-4">
              <li>{t.bullet1}</li>
              <li>{t.bullet2}</li>
              <li>{t.bullet3}</li>
            </ul>
          </div>

          <div className="rounded-xl border border-border/50 bg-muted/30 p-3.5 space-y-1.5 text-xs">
            <p className="font-semibold text-foreground">{t.wardDetails}</p>
            <div className="grid grid-cols-2 gap-y-1 text-muted-foreground">
              <span>Name</span>
              <span className="font-medium text-foreground">{status.studentName}</span>
              <span>DOB / Gender</span>
              <span className="font-medium text-foreground">
                {status.dateOfBirth} · {status.gender}
              </span>
              <span>Class</span>
              <span className="font-medium text-foreground">{status.classLabel}</span>
              <span>School UDISE</span>
              <span className="font-mono font-medium text-foreground">
                {status.schoolUdiseCode || "—"}
              </span>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={mismatchFlag}
                onChange={(e) => setMismatchFlag(e.target.checked)}
                className="mt-0.5"
              />
              <span className="font-medium text-foreground">{t.mismatchToggle}</span>
            </label>
            {mismatchFlag && (
              <textarea
                rows={2}
                maxLength={300}
                value={mismatchNote}
                onChange={(e) => setMismatchNote(e.target.value)}
                placeholder={t.mismatchPlaceholder}
                className="w-full rounded-xl border border-amber-500/40 bg-background p-3 text-xs text-foreground"
              />
            )}
          </div>

          <button
            type="button"
            onClick={() => setStep(2)}
            className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <span>{t.continue}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* STEP 2: Equal-Weight DPDP Choice (Zero Dark Patterns) */}
      {step === 2 && (
        <div className="rounded-2xl border border-border/60 bg-card p-5 space-y-4 shadow-sm">
          <div>
            <h2 className="text-sm font-bold text-foreground">{t.chooseTitle}</h2>
            <p className="text-xs text-muted-foreground mt-0.5">{t.chooseSub}</p>
          </div>

          <div className="grid grid-cols-1 gap-3">
            <button
              type="button"
              onClick={() => {
                setChoice("GRANTED");
                setOtpSentInfo(null);
                setStep(3);
              }}
              className="w-full min-h-[96px] text-left rounded-2xl border-2 border-border/60 hover:border-blue-500 bg-background p-4 space-y-1 transition"
            >
              <p className="text-sm font-bold text-foreground">{t.optionATitle}</p>
              <p className="text-xs text-muted-foreground">{t.optionADesc}</p>
            </button>

            <button
              type="button"
              onClick={() => {
                setChoice("OPTED_OUT");
                setOtpSentInfo(null);
                setStep(3);
              }}
              className="w-full min-h-[96px] text-left rounded-2xl border-2 border-border/60 hover:border-blue-500 bg-background p-4 space-y-1 transition"
            >
              <p className="text-sm font-bold text-foreground">{t.optionBTitle}</p>
              <p className="text-xs text-muted-foreground">{t.optionBDesc}</p>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setStep(1)}
            className="text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            ← Back
          </button>
        </div>
      )}

      {/* STEP 3: Verifiable Parental Consent (6-digit OTP) */}
      {step === 3 && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-border/60 bg-card p-5 space-y-4 shadow-sm"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-bold text-foreground">
                {choice === "WITHDRAWN" ? t.withdrawTitle : t.otpTitle}
              </h2>
            </div>
            <p className="text-xs text-muted-foreground">
              {choice === "WITHDRAWN"
                ? t.withdrawNote
                : choice === "OPTED_OUT"
                  ? t.optOutNoPenalty
                  : "Verify your guardian identity to record digital consent."}
            </p>
          </div>

          <button
            type="button"
            onClick={handleSendOtp}
            disabled={isPending}
            className="w-full min-h-[44px] rounded-xl border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 text-sm font-semibold disabled:opacity-50"
          >
            {otpSentInfo ? t.resendOtp : t.sendOtp}
          </button>

          {otpSentInfo && (
            <p className="text-xs text-emerald-700 dark:text-emerald-300">
              {t.otpSentTo} <strong>{otpSentInfo.maskedTarget}</strong> ({otpSentInfo.channel})
            </p>
          )}

          <div>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
              placeholder={t.otpPlaceholder}
              className="w-full min-h-[44px] rounded-xl border border-border/60 bg-background px-4 text-center font-mono text-lg tracking-widest text-foreground"
              required
            />
          </div>

          <label className="flex items-start gap-2.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5"
              required
            />
            <span className="text-muted-foreground">{t.confirmBox}</span>
          </label>

          <button
            type="submit"
            disabled={isPending || otp.length !== 6 || !confirmed}
            className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50"
          >
            {t.submitBtn}
          </button>

          <button
            type="button"
            onClick={() => setStep(hasExisting ? 4 : 2)}
            className="text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            ← Back
          </button>
        </form>
      )}

      {/* STEP 4: Instant Confirmation & Receipt */}
      {step === 4 && receipt && (
        <div className="rounded-2xl border border-border/60 bg-card p-5 space-y-4 shadow-sm">
          <div className="flex items-start gap-3">
            {receipt.choice === "GRANTED" ? (
              <CheckCircle2 className="w-6 h-6 text-emerald-500 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-6 h-6 text-amber-500 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <h2 className="text-sm font-bold text-foreground">{t.receiptTitle}</h2>
              <p className="text-xs font-semibold text-foreground">
                {receipt.choice === "GRANTED"
                  ? t.alreadyGranted
                  : receipt.choice === "OPTED_OUT"
                    ? t.alreadyOptedOut
                    : t.alreadyWithdrawn}
              </p>
              <p className="text-[11px] text-muted-foreground font-mono">
                Ref: {receipt.refId}
                {receipt.timestampIst ? ` · ${receipt.timestampIst}` : ""}
              </p>
            </div>
          </div>

          {status.hasMismatchFlag && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
              Your spelling/DOB correction note has been shared with the school clerk for review before APAAR generation.
            </div>
          )}

          <a
            href={receipt.receiptDownloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>{t.downloadReceipt}</span>
          </a>

          <div className="flex flex-col gap-2 pt-2 border-t border-border/40">
            {receipt.choice === "GRANTED" && (
              <button
                type="button"
                onClick={() => {
                  setChoice("WITHDRAWN");
                  setOtpSentInfo(null);
                  setStep(3);
                }}
                className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline py-1"
              >
                {t.withdrawLink}
              </button>
            )}
            {receipt.choice !== "GRANTED" && (
              <button
                type="button"
                onClick={() => {
                  setChoice("GRANTED");
                  setStep(1);
                }}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline py-1"
              >
                {t.withdrawLink}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
