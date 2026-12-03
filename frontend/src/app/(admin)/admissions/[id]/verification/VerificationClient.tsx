"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { confirmParentNotificationAction } from "../actions";

export interface EnrollmentSummaryProps {
  application: {
    id: string;
    applicationNumber: string;
    status: string;
    gradeAppliedFor: string;
    academicYearId: string;
    academicYearLabel: string | null;
    enrolledAt: string | null;
    isRteApplicant: boolean;
    isStaffWard: boolean;
    isTransferStudent: boolean;
    isCwsn: boolean;
    cwsnImpairmentCode: string | null;
    initialApaarConsentChoice: "UNDECIDED" | "OPTION_A_CONSENT" | "OPTION_B_REFUSED";
    preferredClassId: string | null;
    preferredSectionId: string | null;
  };
  student: {
    id: string;
    admissionNumber: string;
    studentIdentifier: string | null;
    fullName: string;
    dateOfBirth: string;
    gender: string;
    category: string;
    motherTongue: string | null;
    isCwsn: boolean;
    cwsnImpairmentCode: string | null;
    classId: string | null;
    className: string | null;
    sectionId: string | null;
    sectionName: string | null;
    rollNumber: string | null;
    rollNumberStatus: string;
    penNumber: string | null;
    penStatus: string;
    apaarId: string | null;
    apaarIdStatus: string;
    apaarConsentStatus: string;
    aadhaarLast4: string | null;
  } | null;
  medicalCwsnRecord: {
    exists: boolean;
    summary: string | null;
    lastUpdatedAt: string | null;
  };
  apaarConsentRecord: {
    id: string;
    consentChoice: string;
    signedAt: string;
    signedDocumentS3Key: string | null;
    consentingGuardianName: string;
    recordedAt: string;
  } | null;
  fees: {
    concessions: Array<{
      id: string;
      concessionType: string;
      concessionName: string;
      discountPercentage: string | null;
      discountAmount: string | null;
    }>;
    invoices: Array<{
      id: string;
      invoiceNumber: string;
      term: string | null;
      grossAmount: string;
      discountAmount: string;
      netAmount: string;
      paidAmount: string;
      balanceAmount: string;
      dueDate: string;
      status: string;
    }>;
  };
  academics: {
    subjects: Array<{
      enrollmentId: string;
      classSubjectId: string;
      subjectId: string;
      subjectCode: string;
      subjectName: string;
      isElective: boolean;
      isElectiveTaken: boolean;
      enrollmentStatus: string;
    }>;
  };
  parentClaim: {
    parentUserId: string | null;
    guardianName: string | null;
    guardianMobile: string | null;
    guardianEmail: string | null;
    userEmail: string | null;
    claimStatus: "CLAIMED" | "ISSUED" | "EXPIRED" | "UNPROVISIONED";
    claimTokenExpiresAt: string | null;
    smsLogs: Array<{
      id: string;
      templateId: string | null;
      status: string;
      failureReason: string | null;
      createdAt: string;
    }>;
    welcomeNoticeCreated: boolean;
    parentNotifiedConfirmedAt: string | null;
    parentNotifiedByEmail: string | null;
  };
}

export function VerificationClient({
  summary,
}: {
  summary: EnrollmentSummaryProps;
}) {
  const router = useRouter();
  const [isHindi, setIsHindi] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedAt, setConfirmedAt] = useState<string | null>(
    summary.parentClaim.parentNotifiedConfirmedAt,
  );
  const [deliveryFeedback, setDeliveryFeedback] = useState<{
    smsQueued: boolean;
    noticeCreated: boolean;
  } | null>(null);

  const handleConfirmNotify = async () => {
    setSending(true);
    setError(null);
    try {
      const res = await confirmParentNotificationAction(summary.application.id);
      if (res.success) {
        setConfirmedAt(res.confirmedAt ?? new Date().toISOString());
        if (res.notificationDelivery) {
          setDeliveryFeedback({
            smsQueued: res.notificationDelivery.smsQueued,
            noticeCreated: res.notificationDelivery.noticeCreated,
          });
        }
        router.refresh();
      } else {
        setError(res.message || "Failed to notify parent.");
      }
    } finally {
      setSending(false);
    }
  };

  const stu = summary.student;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border/40 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <Link
              href="/admissions"
              prefetch={false}
              className="hover:text-foreground transition-colors"
            >
              Admissions
            </Link>
            <span>/</span>
            <Link
              href={`/admissions/${summary.application.id}`}
              prefetch={false}
              className="hover:text-foreground transition-colors"
            >
              {summary.application.applicationNumber}
            </Link>
            <span>/</span>
            <span>Verification</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Verify this enrollment
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            {isHindi
              ? "छात्र पहचान, शुल्क, विषय और अभिभावक सूचना की पुष्टि करें।"
              : "Confirm statutory identity readiness, fee invoices, mandatory subjects, and parent claim status."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsHindi((v) => !v)}
            style={{ touchAction: "manipulation" }}
            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-border bg-card text-xs font-semibold text-foreground hover:bg-muted/50 cursor-pointer"
          >
            {isHindi ? "English" : "हिन्दी"}
          </button>
          {stu && (
            <Link
              href={`/students/${stu.id}`}
              prefetch={false}
              className="min-h-[40px] inline-flex items-center px-3.5 py-2 rounded-xl border border-border bg-card hover:bg-muted/50 text-xs font-semibold text-foreground"
            >
              Open Student 360 →
            </Link>
          )}
          <Link
            href={`/admissions/${summary.application.id}`}
            prefetch={false}
            className="min-h-[40px] inline-flex items-center px-3.5 py-2 rounded-xl border border-border bg-card hover:bg-muted/50 text-xs font-semibold text-foreground"
          >
            Back to Application
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/30 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {!stu ? (
        <div className="rounded-2xl border border-border/50 bg-card p-6 space-y-3">
          <p className="text-sm font-medium text-foreground">
            Application {summary.application.applicationNumber} has status{" "}
            <span className="font-mono">{summary.application.status}</span> and has not been enrolled yet.
          </p>
          <p className="text-xs text-muted-foreground">
            Complete seat allocation and enrollment on the application page to inspect generated student identity, fee invoices, and subject enrollments.
          </p>
          <Link
            href={`/admissions/${summary.application.id}`}
            prefetch={false}
            className="inline-flex items-center px-4 py-2 rounded-xl bg-[#007AFF] text-white text-sm font-semibold"
          >
            Go to Application &amp; Enroll →
          </Link>
        </div>
      ) : (
        <>
          {/* Summary Banner */}
          <div className="rounded-2xl border border-border/40 bg-card p-5 grid grid-cols-2 sm:grid-cols-4 gap-4 shadow-xs">
            <div>
              <span className="text-xs text-muted-foreground block">
                {isHindi ? "छात्र नाम" : "Student Name"}
              </span>
              <span className="text-base font-bold text-foreground">
                {stu.fullName}
              </span>
            </div>
            <div>
              <span className="text-xs text-muted-foreground block">
                {isHindi ? "प्रवेश संख्या" : "Admission No."}
              </span>
              <span className="text-base font-bold font-mono text-foreground">
                {stu.admissionNumber}
              </span>
            </div>
            <div>
              <span className="text-xs text-muted-foreground block">
                {isHindi ? "कक्षा व अनुभाग" : "Class & Section"}
              </span>
              <span className="text-base font-semibold text-foreground">
                {stu.className || summary.application.gradeAppliedFor}
                {stu.sectionName ? ` — Sec ${stu.sectionName}` : ""}
              </span>
            </div>
            <div>
              <span className="text-xs text-muted-foreground block">
                {isHindi ? "रोल नंबर" : "Roll Number"}
              </span>
              <span className="text-base font-mono font-semibold text-foreground">
                {stu.rollNumber || "-"}{" "}
                <span className="text-[11px] font-sans text-muted-foreground">
                  ({stu.rollNumberStatus})
                </span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* 1. Identity & UDISE+ Readiness */}
            <section className="rounded-2xl border border-border/40 bg-card p-5 space-y-4">
              <h2 className="text-base font-bold text-foreground border-b border-border/40 pb-2">
                {isHindi ? "पहचान एवं UDISE+ तैयारी" : "Identity & UDISE+ Readiness"}
              </h2>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">Date of Birth</dt>
                  <dd className="font-mono text-foreground">{stu.dateOfBirth}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Academic Year</dt>
                  <dd className="text-foreground">
                    {summary.application.academicYearLabel || summary.application.academicYearId}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">UDISE+ PEN</dt>
                  <dd className="font-mono text-foreground">
                    {stu.penNumber || "Not Assigned"}{" "}
                    <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-sans bg-muted text-foreground">
                      {stu.penStatus}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">APAAR ID / Consent</dt>
                  <dd className="font-mono text-foreground">
                    {stu.apaarId || "Not Assigned"}{" "}
                    <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-sans bg-muted text-foreground">
                      {stu.apaarIdStatus} / {stu.apaarConsentStatus}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Student Identifier</dt>
                  <dd className="font-mono text-foreground">
                    {stu.studentIdentifier || "Pending Batch"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">CWSN Support</dt>
                  <dd className="text-foreground">
                    {stu.isCwsn
                      ? `${stu.cwsnImpairmentCode || "Declared"} (${summary.medicalCwsnRecord.exists ? "Medical record encrypted" : "No medical row"})`
                      : "No"}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-xs text-muted-foreground">Latest APAAR Annexure-1 Ledger</dt>
                  <dd className="text-xs text-foreground">
                    {summary.apaarConsentRecord
                      ? `${summary.apaarConsentRecord.consentChoice} • Guardian: ${summary.apaarConsentRecord.consentingGuardianName} • Signed ${summary.apaarConsentRecord.signedAt}`
                      : "No Annexure-1 ledger entry recorded yet (parent may grant or refuse in Portal)."}
                  </dd>
                </div>
              </dl>
            </section>

            {/* 2. Parent Claim & Notification */}
            <section className="rounded-2xl border border-border/40 bg-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 pb-2">
                <h2 className="text-base font-bold text-foreground">
                  {isHindi ? "अभिभावक दावा और सूचना" : "Parent Claim & Notification"}
                </h2>
                {confirmedAt ? (
                  <span
                    data-testid="parent-notified-chip"
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                  >
                    ✓ Parent notified
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/15 text-amber-700 dark:text-amber-300">
                    Notification Confirmation Pending
                  </span>
                )}
              </div>

              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">Guardian</dt>
                  <dd className="text-foreground font-medium">
                    {summary.parentClaim.guardianName || "-"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Portal Claim Status</dt>
                  <dd className="font-mono text-foreground">
                    {summary.parentClaim.claimStatus}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Mobile / Login Email</dt>
                  <dd className="font-mono text-xs text-foreground">
                    {summary.parentClaim.guardianMobile ? (
                      <a
                        href={`tel:${summary.parentClaim.guardianMobile.replace(/[^+\d]/g, "")}`}
                        className="hover:text-primary hover:underline"
                      >
                        {summary.parentClaim.guardianMobile}
                      </a>
                    ) : (
                      "-"
                    )}{" "}
                    &bull;{" "}
                    {summary.parentClaim.userEmail || summary.parentClaim.guardianEmail ? (
                      <a
                        href={`mailto:${summary.parentClaim.userEmail || summary.parentClaim.guardianEmail}`}
                        className="hover:text-primary hover:underline"
                      >
                        {summary.parentClaim.userEmail || summary.parentClaim.guardianEmail}
                      </a>
                    ) : (
                      "-"
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">In-App Welcome Notice</dt>
                  <dd className="text-foreground">
                    {summary.parentClaim.welcomeNoticeCreated || deliveryFeedback?.noticeCreated
                      ? "Published"
                      : "Pending"}
                  </dd>
                </div>
              </dl>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-muted-foreground">
                  SMS Dispatch Log
                </p>
                {summary.parentClaim.smsLogs.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No SMS logs recorded for this parent yet.
                  </p>
                ) : (
                  <ul className="space-y-1 text-xs">
                    {summary.parentClaim.smsLogs.map((log) => (
                      <li
                        key={log.id}
                        className="flex items-center justify-between rounded-lg bg-muted/30 px-3 py-1.5"
                      >
                        <span className="font-mono">{log.templateId || "NOTICE"}</span>
                        <span className="font-mono">{log.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-border/40">
                <div className="text-xs text-muted-foreground">
                  {confirmedAt
                    ? `Confirmed ${new Date(confirmedAt).toLocaleString()}`
                    : "Dispatch welcome credentials SMS/notice and mark confirmation done."}
                </div>
                <button
                  type="button"
                  onClick={() => void handleConfirmNotify()}
                  disabled={sending}
                  style={{ touchAction: "manipulation" }}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-[#007AFF] hover:bg-[#0068DB] text-white text-sm font-semibold shadow-sm transition-transform active:scale-95 disabled:opacity-50 cursor-pointer"
                >
                  {sending
                    ? "Sending..."
                    : confirmedAt
                      ? "Resend notification"
                      : "Notify parent"}
                </button>
              </div>
            </section>

            {/* 3. Fees & Concessions */}
            <section className="rounded-2xl border border-border/40 bg-card p-5 space-y-4">
              <h2 className="text-base font-bold text-foreground border-b border-border/40 pb-2">
                {isHindi ? "शुल्क एवं रियायतें" : "Fees & Concessions"}
              </h2>

              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-2">
                  Active Concessions ({summary.fees.concessions.length})
                </p>
                {summary.fees.concessions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No concessions applied.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {summary.fees.concessions.map((c) => (
                      <span
                        key={c.id}
                        className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      >
                        {c.concessionName} (
                        {c.discountPercentage ? `${c.discountPercentage}%` : c.discountAmount})
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-2">
                  Generated Fee Invoices ({summary.fees.invoices.length})
                </p>
                {summary.fees.invoices.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No invoices generated yet (configure fee structure for this class/year if billing applies).
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/40 text-left text-muted-foreground">
                          <th className="py-1.5 pr-3">Invoice</th>
                          <th className="py-1.5 pr-3">Term</th>
                          <th className="py-1.5 pr-3">Net</th>
                          <th className="py-1.5 pr-3">Balance</th>
                          <th className="py-1.5">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.fees.invoices.map((inv) => (
                          <tr key={inv.id} className="border-b border-border/20">
                            <td className="py-1.5 pr-3 font-mono">{inv.invoiceNumber}</td>
                            <td className="py-1.5 pr-3">{inv.term || "Standard"}</td>
                            <td className="py-1.5 pr-3 font-mono tabular-nums">₹{inv.netAmount}</td>
                            <td className="py-1.5 pr-3 font-mono tabular-nums">₹{inv.balanceAmount}</td>
                            <td className="py-1.5 font-mono">{inv.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>

            {/* 4. Academics & Subjects */}
            <section className="rounded-2xl border border-border/40 bg-card p-5 space-y-4">
              <h2 className="text-base font-bold text-foreground border-b border-border/40 pb-2">
                {isHindi
                  ? `पंजीकृत विषय (${summary.academics.subjects.length})`
                  : `Mandatory & Enrolled Subjects (${summary.academics.subjects.length})`}
              </h2>

              {summary.academics.subjects.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No subject mappings exist on this class yet. Configure Class Subjects in Academics.
                </p>
              ) : (
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {summary.academics.subjects.map((sub) => (
                    <li
                      key={sub.enrollmentId}
                      className="flex items-center justify-between rounded-xl border border-border/40 bg-muted/20 px-3 py-2"
                    >
                      <div>
                        <span className="font-semibold text-foreground block">
                          {sub.subjectName}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {sub.subjectCode}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-card border border-border/60 text-[11px]">
                        {sub.isElective ? "Elective" : "Mandatory"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
