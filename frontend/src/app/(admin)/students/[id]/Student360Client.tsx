"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  GraduationCap,
  Calendar,
  AlertTriangle,
  FileText,
  BookOpen,
  DollarSign,
  Award,
  ArrowRight,
  ExternalLink,
  ShieldCheck,
  CheckCircle2,
  Clock,
  Sparkles,
  Users,
  Search,
  XCircle,
  Loader2,
} from "lucide-react";
import dynamic from "next/dynamic";
import type {
  ClassOption,
  YearOption,
} from "./class-history/PromoteStudentModal";

const PromoteStudentModal = dynamic(
  () => import("./class-history/PromoteStudentModal").then((m) => m.PromoteStudentModal),
  { ssr: false }
);
import { generateInvoicesForStudent } from "./fees/actions";
import { verifyStudentDocument, rejectStudentDocument } from "../actions";
import { IdentityHeader } from "@/components/ui/IdentityHeader";
import { ActivityFeed, ActivityEvent } from "@/components/ui/ActivityFeed";
import { NeedsAttentionCard } from "@/components/ui/NeedsAttentionCard";
import { EmptyStateCTA } from "@/components/ui/EmptyStateCTA";
import { Avatar } from "@/components/ui/Avatar";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { MetricCard } from "@/components/ui/MetricCard";
import { updateStudentPhotoAction } from "../actions";

function formatDisplayDate(val: string | Date | null | undefined): string {
  if (!val) return "N/A";
  try {
    const d = new Date(val);
    if (isNaN(d.getTime())) return "N/A";
    const day = String(d.getUTCDate()).padStart(2, "0");
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const month = months[d.getUTCMonth()];
    const year = d.getUTCFullYear();
    return `${day} ${month} ${year}`;
  } catch {
    return "N/A";
  }
}

export interface ExamMarkItem {
  id: string;
  examName: string;
  subjectName: string;
  subjectCode: string;
  componentName: string | null;
  marksObtained: number | null;
  maxMarks: number;
  percentage: number | null;
  grade: string | null;
  isAbsent: boolean;
  isMedicalExempt: boolean;
  remarks: string | null;
  enteredAt: string;
}

export interface ReportCardItem {
  id: string;
  setupName: string;
  version: number;
  frozenAt: string;
  publishedAt: string | null;
  rank: number | string | null;
  percentage: number | string | null;
  totalMarks: number | string | null;
  maxMarks: number | string | null;
  grade: string | null;
}

export interface HomeworkItem {
  id: string;
  assignmentTitle: string;
  subjectName: string;
  subjectCode: string;
  dueDate: string | null;
  submittedAt: string;
  isLate: boolean;
  marksAwarded: number | null;
  maxMarks: number | null;
  plagiarismFlagged: boolean;
  remarks: string | null;
}

export interface Student360Data {
  id: string;
  admissionNumber: string;
  studentIdentifier?: string | null | undefined;
  rollNumber?: string | null | undefined;
  rollNumberStatus?: "PROVISIONAL" | "FINAL" | undefined;
  penNumber?: string | null | undefined;
  penStatus?: "MISSING" | "PENDING_SDMS_IMPORT" | "VERIFIED" | "DUPLICATE_FLAGGED" | undefined;
  stateStudentCode?: string | null | undefined;
  udiseEnrolledUnder?: string | null | undefined;
  fullName: string;
  isNameRecorded?: boolean;
  photoS3Key?: string | null;
  dateOfBirth: string | null;
  gender: string;
  category: string;
  bloodGroup: string | null;
  aadhaarLast4: string | null;
  aadhaarNameMatch?: boolean | null | undefined;
  aadhaarDobMatch?: boolean | null | undefined;
  aadhaarGenderMatch?: boolean | null | undefined;
  apaarId: string | null;
  apaarIdStatus?:
    | "NOT_REQUESTED"
    | "PENDING"
    | "CONSENT_PENDING"
    | "CONSENT_REFUSED"
    | "DEMOGRAPHIC_MISMATCH"
    | "PENDING_UDISE"
    | "GENERATED"
    | "MANUAL_OVERRIDE"
    | "NOGEN"
    | "WITHDRAWN"
    | "FAILED"
    | undefined;
  apaarConsentStatus?: "NOT_COLLECTED" | "GRANTED" | "OPTED_OUT" | undefined;
  apaarNotes?: string | null | undefined;
  photoUrl: string | null;
  isActive: boolean;
  admissionDate: string;
  leavingDate: string | null;
  leavingReason: string | null;
  // Placement
  classId: string | null;
  className: string;
  sectionName: string;
  academicYearLabel: string;
  classTeacherName: string | null;
  // Family
  familyMembers: Array<{
    id: string;
    relation: string;
    name: string;
    mobile: string | null;
    email: string | null;
    isPrimaryContact: boolean;
    isEmergencyContact: boolean;
    hasConsentAuthority: boolean;
  }>;
  // Academics
  subjects: Array<{
    id: string;
    name: string;
    code: string;
    teacherName: string;
  }>;
  // Attendance
  attendanceSummary: {
    total: number;
    present: number;
    absent: number;
    late: number;
    percentage: number | null;
    scopeLabel?: string;
  };
  attendanceLogs: Array<{
    id: string;
    date: string;
    status: string;
    remarks: string | null;
  }>;
  boardHistory?: Array<{
    id: string;
    label: string;
    status: string;
    detail: string;
  }>;
  sdmsFacility?: {
    cwsnImpairmentCode: string | null;
    disabilityPercentage: number | null;
    sldScreened: boolean;
    asdScreened: boolean;
    adhdScreened: boolean;
    giftedIdentified: boolean;
    nccScoutParticipated: boolean;
    vocationalTradeSector: string | null;
    vocationalJobRole: string | null;
  } | null;
  dpCoreProgress?: Array<{
    component: string;
    status: string;
  }>;
  // Fees
  canViewFees: boolean;
  canMutateFees: boolean;
  feeStructures: Array<{
    id: string;
    name: string;
    term: string;
    amount: string;
    dueDate: string;
  }>;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    feeTypeName?: string;
    netAmount: string;
    paidAmount: string;
    balanceAmount: string;
    status: string;
    dueDate: string;
    term: string;
  }>;
  concessions: Array<{
    id: string;
    concessionName: string;
    concessionType: string;
    discountPercentage: string | null;
    discountAmount: string | null;
  }>;
  // Documents
  documents: Array<{
    id: string;
    documentType: string;
    originalFileName: string;
    isVerified: boolean;
    createdAt: string;
  }>;
  // Class History
  classHistory: Array<{
    id: string;
    academicYearLabel: string;
    className: string;
    sectionName: string;
    promotionStatus: string | null;
    createdAt: string;
  }>;
  // Timeline
  timelineEvents: Array<{
    id: string;
    date: string;
    title: string;
    description: string;
    type: "ADMISSION" | "ENROLLMENT" | "ACADEMIC" | "ATTENDANCE" | "FEE";
  }>;
  // Exams & Homework
  canViewExams: boolean;
  examMarks: ExamMarkItem[];
  reportCards: ReportCardItem[];
  homeworkSubmissions: HomeworkItem[];
  entryRecord?: {
    isMidYear: boolean;
    applicationId?: string;
    applicationNumber?: string;
    joiningDate: string | null;
    effectiveFromDate: string | null;
    previousSchoolName: string | null;
    previousSchoolUdiseCode: string | null;
    previousSchoolTcNumber: string | null;
    previousSchoolBoard: string | null;
    previousSchoolWorkingDays: number;
    previousSchoolDaysPresent: number;
    previousMarksPercentage: string | null;
    previousTcVerificationMethod: string | null;
    tcVerifiedAt: string | null;
    previousTcPortalUrl: string | null;
    sdmsDropboxStatus: string | null;
    previousTcSignedUrl?: string | null;
    previousReportCardSignedUrl?: string | null;
  } | null;
}

function getSafeEntryUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export type StudentTabKey =
  | "OVERVIEW"
  | "ACADEMICS"
  | "ATTENDANCE"
  | "FEES"
  | "FAMILY"
  | "DOCUMENTS"
  | "HISTORY"
  | "TIMELINE"
  | "EXAMS"
  | "HOMEWORK";

export function Student360Client({
  data,
  schoolId,
  userRole,
  availableClasses,
  availableYears,
}: {
  data: Student360Data;
  schoolId: string;
  userRole?: string;
  availableClasses: ClassOption[];
  availableYears: YearOption[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Tab Sync per Law L2
  const urlTab = searchParams.get("tab")?.toUpperCase();
  const validTabs: StudentTabKey[] = [
    "OVERVIEW",
    "ACADEMICS",
    "ATTENDANCE",
    "FEES",
    "FAMILY",
    "DOCUMENTS",
    "HISTORY",
    "TIMELINE",
    "EXAMS",
    "HOMEWORK",
  ];

  const initialTab: StudentTabKey =
    urlTab && validTabs.includes(urlTab as StudentTabKey)
      ? (urlTab as StudentTabKey)
      : "OVERVIEW";

  const [activeTab, setActiveTab] = useState<StudentTabKey>(initialTab);
  const canMutate = ["SUPER_ADMIN", "SCHOOL_ADMIN"].includes(userRole || "");
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  const handlePhotoUpload = async (file: File) => {
    try {
      setIsUploadingPhoto(true);
      const res = await fetch("/api/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          contentType: file.type,
          prefix: "student-photos",
        }),
      });
      const uploadData = await res.json();
      if (!uploadData.success || !uploadData.url || !uploadData.key) {
        alert("Upload initiation failed: " + (uploadData.message || "Unknown error"));
        return;
      }

      const putRes = await fetch(uploadData.url, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!putRes.ok) {
        alert("Failed to upload image to storage.");
        return;
      }

      const updateRes = await updateStudentPhotoAction(data.id, uploadData.key);
      if (updateRes.success) {
        router.refresh();
      } else {
        alert("Failed to save student photo: " + updateRes.message);
      }
    } catch (err: any) {
      alert("Error uploading photo: " + (err?.message || "Unknown error"));
    } finally {
      setIsUploadingPhoto(false);
    }
  };
  const [examSearch, setExamSearch] = useState("");
  const [homeworkSearch, setHomeworkSearch] = useState("");
  const [generatingInvoices, setGeneratingInvoices] = useState(false);
  const [invoiceMessage, setInvoiceMessage] = useState("");
  const [verifyingDocId, setVerifyingDocId] = useState<string | null>(null);

  const handleVerifyStudentDoc = async (docId: string) => {
    setVerifyingDocId(docId);
    try {
      const res = await verifyStudentDocument(docId);
      if (res.success) {
        router.refresh();
      } else {
        alert("Failed to verify document: " + res.message);
      }
    } catch (e: any) {
      alert("Error verifying document: " + (e?.message || "Unknown error"));
    } finally {
      setVerifyingDocId(null);
    }
  };

  const handleRejectStudentDoc = async (docId: string) => {
    const reason = prompt("Enter rejection reason (optional):") ?? undefined;
    setVerifyingDocId(docId);
    try {
      const res = await rejectStudentDocument(docId, reason);
      if (res.success) {
        router.refresh();
      } else {
        alert("Failed to reject document: " + res.message);
      }
    } catch (e: any) {
      alert("Error rejecting document: " + (e?.message || "Unknown error"));
    } finally {
      setVerifyingDocId(null);
    }
  };

  function switchTab(tab: StudentTabKey) {
    setActiveTab(tab);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab.toLowerCase());
    window.history.replaceState(null, "", url.toString());
  }

  const primaryParent =
    data.familyMembers.find((f) => f.isPrimaryContact) || data.familyMembers[0];

  const totalOutstanding = data.invoices.reduce(
    (acc, inv) => acc + parseFloat(inv.balanceAmount || "0"),
    0,
  );
  const pendingInvoices = data.invoices.filter((i) => i.status === "PENDING");
  const unverifiedDocs = data.documents.filter((d) => !d.isVerified);
  const lateHomework = data.homeworkSubmissions.filter((h) => h.isLate);
  const plagiarismHomework = data.homeworkSubmissions.filter(
    (h) => h.plagiarismFlagged,
  );

  // Compute exam metrics
  const scoredExams = data.examMarks.filter(
    (e) => !e.isAbsent && e.percentage !== null,
  );
  const averageExamScore =
    scoredExams.length > 0
      ? Math.round(
          scoredExams.reduce((acc, curr) => acc + (curr.percentage || 0), 0) /
            scoredExams.length,
        )
      : null;

  // Best and Weakest Subject computation
  const subjectScores: Record<string, { totalPct: number; count: number; name: string }> = {};
  for (const m of scoredExams) {
    const existing = subjectScores[m.subjectName] || {
      totalPct: 0,
      count: 0,
      name: m.subjectName,
    };
    existing.totalPct += m.percentage || 0;
    existing.count += 1;
    subjectScores[m.subjectName] = existing;
  }
  const subjectAverages = Object.values(subjectScores).map((s) => ({
    name: s.name,
    avg: Math.round(s.totalPct / s.count),
  }));
  subjectAverages.sort((a, b) => b.avg - a.avg);
  const bestSubject = subjectAverages[0] || null;
  const weakestSubject =
    subjectAverages.length > 1
      ? subjectAverages[subjectAverages.length - 1]
      : null;

  // Overview Story calculation (Law L11, F1-F10)
  const todayDateString = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());

  const hasAttendanceRecords = data.attendanceSummary.total > 0;
  const isAttendanceLow = data.attendanceSummary.percentage !== null && data.attendanceSummary.percentage < 75;

  const attentionItemsCount =
    (isAttendanceLow ? 1 : 0) +
    (totalOutstanding > 0 && data.canViewFees ? 1 : 0) +
    (unverifiedDocs.length > 0 ? 1 : 0) +
    (lateHomework.length > 0 ? 1 : 0) +
    (!data.isNameRecorded ? 1 : 0);

  const humanStorySentence =
    !hasAttendanceRecords && data.homeworkSubmissions.length === 0 && data.examMarks.length === 0
      ? "New enrollment: term attendance and evaluation records will appear once logged."
      : attentionItemsCount === 0
        ? "All attendance, fees, and academic milestones are in excellent standing."
        : attentionItemsCount === 1
          ? "1 item requires administrative or academic attention today."
          : `${attentionItemsCount} items require review and attention today.`;

  // Activity Feed for Story Tab
  const overviewActivityEvents: ActivityEvent[] = data.timelineEvents
    .slice(0, 6)
    .map((evt) => {
      let color: ActivityEvent["color"] = "blue";
      if (evt.type === "ACADEMIC") color = "emerald";
      else if (evt.type === "FEE") color = "amber";
      else if (evt.type === "ATTENDANCE") color = "rose";
      else if (evt.type === "ADMISSION") color = "purple";

      return {
        id: evt.id,
        text: `${evt.title} — ${evt.description}`,
        timestamp: evt.date,
        color,
        actor: data.fullName,
      };
    });

  async function handleGenerateInvoices() {
    setGeneratingInvoices(true);
    setInvoiceMessage("");
    const res = await generateInvoicesForStudent(data.id);
    setGeneratingInvoices(false);
    if (res.success) {
      setInvoiceMessage(res.message || "Invoices generated successfully.");
      router.refresh();
    } else {
      setInvoiceMessage("Error: " + res.message);
    }
  }

  // Filtered lists for scanning tabs
  const filteredExamMarks = data.examMarks.filter((entry) => {
    if (!examSearch) return true;
    const q = examSearch.toLowerCase();
    return (
      entry.examName.toLowerCase().includes(q) ||
      entry.subjectName.toLowerCase().includes(q) ||
      entry.subjectCode.toLowerCase().includes(q) ||
      (entry.grade && entry.grade.toLowerCase().includes(q))
    );
  });

  const filteredHomework = data.homeworkSubmissions.filter((sub) => {
    if (!homeworkSearch) return true;
    const q = homeworkSearch.toLowerCase();
    return (
      sub.assignmentTitle.toLowerCase().includes(q) ||
      sub.subjectName.toLowerCase().includes(q) ||
      sub.subjectCode.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* ─── Sticky Identity Header (Apple HIG Grammar) ─────────────────── */}
      <div className="sticky top-0 z-30 bg-card/95 backdrop-blur-md border-b border-border/40 py-3.5 px-4 sm:px-6 -mx-4 sm:-mx-6 mb-5 transition-all">
        <div className="mb-2 text-xs text-muted-foreground flex items-center gap-1.5">
          <Link href="/students" className="hover:text-foreground transition-colors">
            Students
          </Link>
          <span>/</span>
          <span className="text-foreground font-medium truncate">
            {data.isNameRecorded === false ? "Name not recorded" : data.fullName}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <Avatar
              src={data.photoUrl}
              name={data.fullName}
              size="md"
              canMutate={canMutate}
              isUploading={isUploadingPhoto}
              onUpload={handlePhotoUpload}
            />

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight truncate leading-tight">
                  {data.isNameRecorded === false ? "Name not recorded" : data.fullName}
                </h1>

                <span className="text-[11px] font-mono text-muted-foreground bg-muted/60 px-2 py-0.5 rounded-md border border-border/40">
                  {data.admissionNumber}
                </span>

                <StatusBadge
                  status={data.isActive ? "active" : "neutral"}
                  label={data.isActive ? "Active Student" : "Inactive"}
                  size="sm"
                />

                {data.academicYearLabel && (
                  <span className="text-[11px] font-semibold text-muted-foreground bg-muted/40 px-2 py-0.5 rounded-full border border-border/40">
                    {data.academicYearLabel}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground flex-wrap">
                <span>
                  {data.className
                    ? `${data.className} • Section ${data.sectionName}`
                    : "Unassigned Class"}
                </span>
                <span>•</span>
                <span>
                  Attendance:{" "}
                  <strong className="text-foreground">
                    {data.attendanceSummary.percentage !== null
                      ? `${data.attendanceSummary.percentage}%`
                      : "UNKNOWN"}
                  </strong>
                </span>
                {data.canViewFees && (
                  <>
                    <span>•</span>
                    <span>
                      Fee Due:{" "}
                      <strong className={totalOutstanding > 0 ? "text-semantic-money-owed font-semibold" : "text-foreground"}>
                        ₹{Math.round(totalOutstanding).toLocaleString()}
                      </strong>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Action Row obeying Apple One-Tint Law */}
          <div className="flex items-center gap-2 flex-wrap">
            <PromoteStudentModal
              studentId={data.id}
              schoolId={schoolId}
              availableClasses={availableClasses}
              availableYears={availableYears}
            />
            {canMutate && (
              <Link
                href={`/students/${data.id}/exit`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                Exit / TC
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* ─── Glanceable Metric Cards (Click to Jump Tabs) ────────────────── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
        {/* Attendance */}
        <div
          onClick={() => switchTab("ATTENDANCE")}
          className="cursor-pointer transition-all duration-150 hover:-translate-y-0.5"
        >
          <MetricCard
            title="Attendance"
            value={data.attendanceSummary.percentage !== null ? `${data.attendanceSummary.percentage}%` : "UNKNOWN"}
            subtext={
              data.attendanceSummary.total > 0
                ? `${data.attendanceSummary.present} / ${data.attendanceSummary.total} days (${data.attendanceSummary.scopeLabel || "term"})`
                : "No attendance recorded this term"
            }
            icon={<Calendar className="w-4 h-4" />}
            className={
              data.attendanceSummary.percentage !== null && data.attendanceSummary.percentage < 75
                ? "border-semantic-attention/40 bg-semantic-attention/5"
                : ""
            }
          />
        </div>

        {/* Fees */}
        <div
          onClick={() => switchTab("FEES")}
          className="cursor-pointer transition-all duration-150 hover:-translate-y-0.5"
        >
          <MetricCard
            title="Fee Balance"
            value={
              !data.canViewFees
                ? "Restricted"
                : totalOutstanding > 0
                  ? `₹${Math.round(totalOutstanding).toLocaleString()}`
                  : "₹0"
            }
            subtext={
              !data.canViewFees
                ? "Financial role required"
                : totalOutstanding > 0
                  ? `${pendingInvoices.length} pending bill${pendingInvoices.length === 1 ? "" : "s"}`
                  : "All dues settled"
            }
            icon={<DollarSign className="w-4 h-4" />}
            className={
              data.canViewFees && totalOutstanding > 0
                ? "border-semantic-money-owed/40 bg-semantic-money-owed/5"
                : ""
            }
          />
        </div>

        {/* Curriculum */}
        <div
          onClick={() => switchTab("ACADEMICS")}
          className="cursor-pointer transition-all duration-150 hover:-translate-y-0.5"
        >
          <MetricCard
            title="Curriculum"
            value={`${data.subjects.length} Subjects`}
            subtext={data.classTeacherName ? `Class Teacher: ${data.classTeacherName}` : "Class Teacher unassigned"}
            icon={<BookOpen className="w-4 h-4" />}
          />
        </div>

        {/* Exams */}
        <div
          onClick={() => switchTab("EXAMS")}
          className="cursor-pointer transition-all duration-150 hover:-translate-y-0.5"
        >
          <MetricCard
            title="Exam Performance"
            value={averageExamScore !== null ? `${averageExamScore}%` : "No Marks"}
            subtext={
              bestSubject
                ? `Top: ${bestSubject.name}`
                : data.examMarks.length > 0
                  ? `${data.examMarks.length} exams recorded`
                  : "No exams recorded yet"
            }
            icon={<Award className="w-4 h-4" />}
          />
        </div>
      </div>

      {/* ─── Apple Inset Segmented Tabs ─────────────────────────────────── */}
      <div className="space-y-3">
        <div className="overflow-x-auto no-scrollbar py-1">
          <SegmentedControl<string>
            options={[
              { value: "OVERVIEW", label: "Overview" },
              { value: "ATTENDANCE", label: "Attendance" },
              ...(data.canViewFees ? [{ value: "FEES", label: "Fees" }] : []),
              { value: "HOMEWORK", label: "Homework" },
              { value: "ACADEMICS", label: "Academics" },
              { value: "RECORDS", label: "Records" },
            ]}
            value={
              ["EXAMS", "FAMILY", "DOCUMENTS", "HISTORY", "TIMELINE"].includes(activeTab)
                ? "RECORDS"
                : activeTab
            }
            onChange={(tab) => {
              if (tab === "RECORDS") {
                switchTab(data.canViewExams ? "EXAMS" : "FAMILY");
              } else {
                switchTab(tab as StudentTabKey);
              }
            }}
            size="default"
          />
        </div>

        {/* Sub-navigation for Records Group */}
        {["EXAMS", "FAMILY", "DOCUMENTS", "HISTORY", "TIMELINE"].includes(activeTab) && (
          <div className="p-2 rounded-2xl bg-muted/40 border border-border/40 inline-flex flex-wrap gap-1">
            <SegmentedControl<string>
              options={[
                ...(data.canViewExams ? [{ value: "EXAMS", label: "Exams & Results" }] : []),
                { value: "FAMILY", label: "Family & Guardians" },
                { value: "DOCUMENTS", label: "Documents" },
                { value: "HISTORY", label: "Class History" },
                { value: "TIMELINE", label: "Timeline" },
              ]}
              value={activeTab}
              onChange={(subTab) => switchTab(subTab as StudentTabKey)}
              size="sm"
            />
          </div>
        )}
      </div>

      {/* ─── TAB 1: OVERVIEW (The Story - Law L11, F1-F10) ────────────────── */}
      {activeTab === "OVERVIEW" && (
        <div className="space-y-6">
          {/* Today Strip */}
          <div className="bg-card p-4 sm:p-5 rounded-2xl border border-border/40 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary">
                <Sparkles className="w-3.5 h-3.5 text-primary" />
                <span>Today • {todayDateString}</span>
              </div>
              <p className="text-sm font-semibold text-foreground mt-1">
                {humanStorySentence}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs px-2.5 py-1 rounded-full font-bold bg-white dark:bg-muted/60 border border-gray-200 dark:border-border/40 text-muted-foreground font-mono">
                Adm #{data.admissionNumber}
              </span>
              <span className="text-xs px-2.5 py-1 rounded-full font-bold bg-white dark:bg-muted/60 border border-gray-200 dark:border-border/40 text-muted-foreground">
                Roll #{data.rollNumber || "Pending"} ({data.rollNumberStatus || "PROVISIONAL"})
              </span>
              {data.studentIdentifier && (
                <span className="text-xs px-2.5 py-1 rounded-full font-bold font-mono bg-blue-500/10 border border-blue-500/20 text-blue-700 dark:text-blue-300">
                  {data.studentIdentifier}
                </span>
              )}
              {data.classId && (
                <Link
                  href={`/academics/classes/${data.classId}?tab=roster`}
                  className="bg-muted/60 hover:bg-muted text-foreground border border-border/40 font-semibold px-3 py-1.5 rounded-xl text-xs inline-flex items-center gap-1.5 transition-colors"
                >
                  <span>Class Hub Roster</span>
                  <ArrowRight className="w-3 h-3" />
                </Link>
              )}
            </div>
          </div>

          {/* Needs Attention Cards Row */}
          {attentionItemsCount > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs uppercase font-extrabold text-gray-400 tracking-wider">
                Needs Attention
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {data.attendanceSummary.percentage !== null && data.attendanceSummary.percentage < 75 && (
                  <NeedsAttentionCard
                    severity="rose"
                    title="Low Attendance Warning"
                    description={`Attendance is at ${data.attendanceSummary.percentage}%, below statutory 75% threshold.`}
                    actionLabel="Review Attendance Log"
                    onAction={() => switchTab("ATTENDANCE")}
                    badge="Critical"
                  />
                )}
                {totalOutstanding > 0 && data.canViewFees && (
                  <NeedsAttentionCard
                    severity={totalOutstanding > 10000 ? "rose" : "amber"}
                    title="Outstanding Fee Invoices"
                    description={`₹${totalOutstanding.toFixed(0)} overdue across ${pendingInvoices.length} bill(s).`}
                    actionLabel="View Fee Ledger"
                    onAction={() => switchTab("FEES")}
                    badge="Payment"
                  />
                )}
                {lateHomework.length > 0 && (
                  <NeedsAttentionCard
                    severity="amber"
                    title="Late Homework Submissions"
                    description={`${lateHomework.length} homework assignment(s) submitted past the due deadline.`}
                    actionLabel="Inspect Homework"
                    onAction={() => switchTab("HOMEWORK")}
                    badge="Homework"
                  />
                )}
                {unverifiedDocs.length > 0 && (
                  <NeedsAttentionCard
                    severity="amber"
                    title="Unverified Documents"
                    description={`${unverifiedDocs.length} statutory document(s) pending administrative verification.`}
                    actionLabel="Review Documents"
                    onAction={() => switchTab("DOCUMENTS")}
                    badge="Statutory"
                  />
                )}
              </div>
            </div>
          )}

          {/* Identity & Placement Information Cards */}
          <div className="grid md:grid-cols-2 gap-6">
            {/* Identity & Demographics */}
            <div className="bg-card rounded-2xl p-5 border border-border/40 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-border/40 pb-3">
                <h3 className="font-extrabold text-foreground text-sm">
                  Personal Identity & Demographics
                </h3>
                <span className="text-[11px] font-bold text-gray-400">
                  DPDP Compliant
                </span>
              </div>
              <div className="grid grid-cols-2 gap-y-3.5 text-xs">
                <div>
                  <span className="text-gray-400 block mb-0.5">Date of Birth</span>
                  <span className="font-semibold text-foreground">
                    {formatDisplayDate(data.dateOfBirth)}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Gender</span>
                  <span className="font-semibold text-foreground">
                    {data.gender}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Category</span>
                  <span className="font-semibold text-foreground">
                    {data.category}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Blood Group</span>
                  <span className="font-semibold text-foreground">
                    {data.bloodGroup || "Not Provided"}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Aadhaar Last-4</span>
                  <span className="font-mono font-semibold text-foreground">
                    {data.aadhaarLast4 ? `•••• •••• ${data.aadhaarLast4}` : "Masked"}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Admission Date</span>
                  <span className="font-semibold text-foreground">
                    {formatDisplayDate(data.admissionDate)}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Permanent Student ID</span>
                  <span className="font-mono font-semibold text-foreground">
                    {data.studentIdentifier || "Not Issued"}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">UDISE+ PEN</span>
                  <span className="font-mono font-semibold text-foreground">
                    {data.penNumber || "Not Recorded"}
                  </span>
                  {data.penStatus && (
                    <span className="ml-1.5 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                      {data.penStatus}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">APAAR Status & Consent</span>
                  <span className="font-mono font-semibold text-foreground">
                    {data.apaarIdStatus || "NOT_REQUESTED"} &bull; {data.apaarConsentStatus || "NOT_COLLECTED"}
                  </span>
                  {(data.aadhaarNameMatch !== null ||
                    data.aadhaarDobMatch !== null ||
                    data.aadhaarGenderMatch !== null) && (
                    <span className="block text-[10px] text-muted-foreground mt-0.5">
                      Parity: Name {data.aadhaarNameMatch ? "✓" : "✗"} · DOB{" "}
                      {data.aadhaarDobMatch ? "✓" : "✗"} · Gender{" "}
                      {data.aadhaarGenderMatch ? "✓" : "✗"}
                    </span>
                  )}
                  {data.apaarNotes && (
                    <span className="block text-[11px] text-semantic-attention mt-0.5">
                      {data.apaarNotes}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Academic Placement */}
            <div className="bg-card rounded-2xl p-5 border border-border/40 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-border/40 pb-3">
                <h3 className="font-extrabold text-foreground text-sm">
                  Current Academic Placement
                </h3>
                {data.classId && (
                  <Link
                    href={`/academics/classes/${data.classId}?tab=roster`}
                    className="text-xs font-bold text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <span>View in Class Hub</span>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                )}
              </div>
              <div className="grid grid-cols-2 gap-y-3.5 text-xs">
                <div>
                  <span className="text-gray-400 block mb-0.5">Class & Section</span>
                  <span className="font-bold text-foreground text-sm">
                    {data.className
                      ? `${data.className} • ${data.sectionName}`
                      : "Unassigned"}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Academic Session</span>
                  <span className="font-semibold text-foreground">
                    {data.academicYearLabel || "Active Session"}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Class Teacher</span>
                  <span className="font-semibold text-foreground">
                    {data.classTeacherName || "Not Assigned"}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Enrolled Subjects</span>
                  <span className="font-semibold text-foreground">
                    {data.subjects.length} Subjects
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Primary Contact</span>
                  <span className="font-semibold text-foreground truncate block">
                    {primaryParent
                      ? `${primaryParent.name} (${primaryParent.relation})`
                      : "None recorded"}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block mb-0.5">Contact Phone</span>
                  <span className="font-semibold text-foreground">
                    {primaryParent?.mobile || "Not provided"}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {data.entryRecord?.isMidYear && (
            <div className="bg-card rounded-2xl p-5 border border-indigo-500/30 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 pb-3">
                <div>
                  <h3 className="font-extrabold text-foreground text-sm">
                    Entry record (Mid-Year Inter-School Transfer)
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Effective from{" "}
                    <span className="font-mono font-semibold text-foreground">
                      {data.entryRecord.effectiveFromDate ||
                        data.entryRecord.joiningDate ||
                        "N/A"}
                    </span>{" "}
                    {data.entryRecord.applicationNumber
                      ? `• Application ${data.entryRecord.applicationNumber}`
                      : ""}
                  </p>
                </div>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25">
                  {data.entryRecord.previousTcVerificationMethod || "VERIFIED"}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-muted-foreground block mb-0.5">
                    Previous School
                  </span>
                  <span className="font-semibold text-foreground">
                    {data.entryRecord.previousSchoolName || "N/A"}
                    {data.entryRecord.previousSchoolUdiseCode
                      ? ` (${data.entryRecord.previousSchoolUdiseCode})`
                      : ""}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">
                    TC Number & Board
                  </span>
                  <span className="font-mono font-semibold text-foreground">
                    {data.entryRecord.previousSchoolTcNumber || "N/A"} &bull;{" "}
                    {data.entryRecord.previousSchoolBoard || "N/A"}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">
                    Prior Attendance Carried Forward
                  </span>
                  <span className="font-mono font-semibold text-foreground">
                    {data.entryRecord.previousSchoolDaysPresent} /{" "}
                    {data.entryRecord.previousSchoolWorkingDays} days
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">
                    SDMS Dropbox & Marks
                  </span>
                  <span className="font-semibold text-foreground">
                    {data.entryRecord.sdmsDropboxStatus || "N/A"}
                    {data.entryRecord.previousMarksPercentage
                      ? ` (${data.entryRecord.previousMarksPercentage}%)`
                      : ""}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                {getSafeEntryUrl(data.entryRecord.previousTcSignedUrl) && (
                  <a
                    href={getSafeEntryUrl(data.entryRecord.previousTcSignedUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[#007AFF] hover:underline"
                  >
                    <span>View Uploaded TC</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {getSafeEntryUrl(data.entryRecord.previousReportCardSignedUrl) && (
                  <a
                    href={getSafeEntryUrl(data.entryRecord.previousReportCardSignedUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[#007AFF] hover:underline"
                  >
                    <span>View Report Card</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {getSafeEntryUrl(data.entryRecord.previousTcPortalUrl) && (
                  <a
                    href={getSafeEntryUrl(data.entryRecord.previousTcPortalUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-muted-foreground hover:text-foreground underline"
                  >
                    <span>TC Portal Link</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Chronological Activity Feed (Law L11, F2) */}
          <div className="bg-card rounded-2xl p-5 border border-border/40 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-border/40 pb-3">
              <div>
                <h3 className="font-extrabold text-foreground text-sm">
                  Recent Activity & Milestones
                </h3>
                <p className="text-xs text-gray-500">
                  Chronological progression of academic events, submissions, and status changes
                </p>
              </div>
              <button
                onClick={() => switchTab("TIMELINE")}
                className="text-xs font-bold text-primary hover:underline inline-flex items-center gap-1"
              >
                <span>Full Timeline</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <ActivityFeed
              events={overviewActivityEvents}
              emptyMessage="No recent activity logged for this student."
            />
          </div>
        </div>
      )}

      {/* ─── TAB 2: ACADEMICS ────────────────────────────────────────────── */}
      {activeTab === "ACADEMICS" && (
        <div className="bg-card rounded-2xl p-6 border border-border/40 shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/40 pb-4">
            <div>
              <h3 className="font-extrabold text-base text-foreground">
                Class Curriculum & Assigned Teachers
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Authoritative subjects inherited from Academic Management for {data.className}
              </p>
            </div>
            {data.classId && (
              <Link
                href={`/academics/classes/${data.classId}?tab=roster`}
                className="text-xs font-bold text-primary hover:underline inline-flex items-center gap-1.5 self-start sm:self-auto"
              >
                <span>View in Class Hub Roster</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {data.subjects.length === 0 ? (
              <div className="col-span-full">
                <EmptyStateCTA
                  icon={<BookOpen className="w-10 h-10 text-gray-300" />}
                  title="No subjects enrolled"
                  hint="No active subjects are currently attached to this class."
                  ctaLabel="Open Class Hub"
                  onCta={() =>
                    data.classId
                      ? router.push(`/academics/classes/${data.classId}?tab=subjects`)
                      : router.push("/academics")
                  }
                />
              </div>
            ) : (
              data.subjects.map((sub) => (
                <div
                  key={sub.id}
                  className="p-4 rounded-xl border border-border/40 bg-gray-50/50 dark:bg-muted/60/40 space-y-2 transition-colors hover:border-primary/40"
                >
                  <div className="flex justify-between items-start">
                    <h4 className="font-bold text-foreground text-sm">
                      {sub.name}
                    </h4>
                    <span className="text-[11px] font-mono font-bold bg-semantic-interactive/10 text-semantic-interactive border border-semantic-interactive/20 px-2 py-0.5 rounded">
                      {sub.code || "SUB"}
                    </span>
                  </div>
                  <div className="text-xs text-gray-500">
                    Teacher:{" "}
                    <strong className="text-gray-800 dark:text-gray-200">
                      {sub.teacherName}
                    </strong>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ─── TAB 3: ATTENDANCE (Scanning Tab) ─────────────────────────────── */}
      {activeTab === "ATTENDANCE" && (
        <div className="bg-card rounded-2xl p-6 border border-border/40 shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/40 pb-4">
            <div>
              <h3 className="font-extrabold text-base text-foreground">
                Attendance Record
              </h3>
              <p className="text-xs text-gray-500">
                Daily attendance logs captured from the classroom attendance register
              </p>
            </div>
            <div className="flex items-center gap-4 self-start sm:self-auto">
              <div className="text-right">
                <span className="text-2xl font-extrabold text-primary tabular-nums">
                  {data.attendanceSummary.percentage}%
                </span>
                <span className="text-[11px] text-gray-400 block font-semibold">
                  Overall Present
                </span>
              </div>
              <div className="text-xs text-gray-500 border-l border-border/40 pl-4 space-y-0.5">
                <div>Present: <strong className="text-semantic-money-in">{data.attendanceSummary.present}</strong></div>
                <div>Absent: <strong className="text-semantic-money-owed">{data.attendanceSummary.absent}</strong></div>
                <div>Late: <strong className="text-semantic-attention">{data.attendanceSummary.late}</strong></div>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 dark:bg-muted/60 text-muted-foreground uppercase font-bold text-[11px]">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-center">Status</th>
                  <th className="px-4 py-3">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {data.attendanceLogs.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-10 text-center">
                      <EmptyStateCTA
                        icon={<Calendar className="w-8 h-8 text-gray-300" />}
                        title="No attendance records logged"
                        hint="Attendance entries logged by the class teacher will appear here."
                        ctaLabel="View Class Hub"
                        onCta={() =>
                          data.classId
                            ? router.push(`/academics/classes/${data.classId}`)
                            : router.push("/academics")
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  data.attendanceLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="hover:bg-muted/40 transition-colors"
                    >
                      <td className="px-4 py-3 font-semibold text-foreground">
                        {formatDisplayDate(log.date)}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            log.status === "PRESENT"
                              ? "bg-semantic-money-in/10 text-semantic-money-in border border-semantic-money-in/20"
                              : log.status === "ABSENT"
                                ? "bg-semantic-money-owed/10 text-semantic-money-owed border border-semantic-money-owed/20"
                                : "bg-semantic-attention/10 text-semantic-attention border border-semantic-attention/20"
                          }`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-500">
                        {log.remarks || "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── TAB 4: FEES (Scanning Tab) ─────────────────────────────────── */}
      {activeTab === "FEES" && (
        <div className="bg-card rounded-2xl p-6 border border-border/40 shadow-xs space-y-6">
          {!data.canViewFees ? (
            <div className="p-12 text-center text-gray-500">
              🔒 Financial details and fee structures are restricted to Accountants and School Administrators.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap justify-between items-center gap-4 border-b border-border/40 pb-4">
                <div>
                  <h3 className="font-extrabold text-base text-foreground">
                    Fee Structures & Invoices
                  </h3>
                  <p className="text-xs text-gray-500">
                    Applicable billing plans, dues, and payment history for {data.className}
                  </p>
                </div>

                {(data.canMutateFees || (totalOutstanding > 0 && data.canViewFees)) && (
                  <div className="flex items-center gap-3 flex-wrap">
                    {totalOutstanding > 0 && data.canViewFees && (
                      <Link
                        href={`/school/collect-fees?studentId=${encodeURIComponent(data.id)}` as any}
                        className="inline-flex items-center gap-1.5 bg-[#248A3D] hover:bg-[#1f7232] text-white font-bold py-2 px-3.5 rounded-xl text-xs shadow-xs transition-colors min-h-[40px]"
                      >
                        Collect Fee
                      </Link>
                    )}
                    {data.canMutateFees && (
                      <button
                        onClick={handleGenerateInvoices}
                        disabled={generatingInvoices}
                        className="bg-primary hover:bg-primary/95 text-white font-bold py-2 px-3.5 rounded-xl text-xs shadow-xs transition-colors disabled:opacity-50 min-h-[40px]"
                      >
                        {generatingInvoices ? "Generating..." : "Generate Fee Bills"}
                      </button>
                    )}
                    <Link
                      href={`/students/${data.id}/fees`}
                      className="text-xs font-bold text-primary hover:underline inline-flex items-center gap-1"
                    >
                      <span>Open Full Ledger</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                )}
              </div>

              {invoiceMessage && (
                <div className="p-3 bg-muted/40 text-foreground text-xs rounded-xl font-medium border border-border/40">
                  {invoiceMessage}
                </div>
              )}

              {/* Active Concessions */}
              {data.concessions.length > 0 && (
                <div>
                  <h4 className="text-[11px] font-extrabold uppercase text-gray-400 tracking-wider mb-2">
                    Active Concessions / Scholarships
                  </h4>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {data.concessions.map((c) => (
                      <div
                        key={c.id}
                        className="p-3 rounded-xl bg-semantic-money-in/10 border border-semantic-money-in/20 flex justify-between items-center"
                      >
                        <span className="font-bold text-xs text-semantic-money-in dark:text-semantic-money-in">
                          {c.concessionName} ({c.concessionType})
                        </span>
                        <span className="text-xs font-extrabold text-semantic-money-in dark:text-semantic-money-in">
                          {c.discountPercentage
                            ? `${c.discountPercentage}% OFF`
                            : `₹${c.discountAmount} OFF`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Invoices Table */}
              <div>
                <h4 className="text-[11px] font-extrabold uppercase text-gray-400 tracking-wider mb-2">
                  Generated Invoices & Balances
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 dark:bg-muted/60 text-muted-foreground uppercase font-bold text-[11px]">
                      <tr>
                        <th className="px-4 py-3">Fee Type</th>
                        <th className="px-4 py-3">Term</th>
                        <th className="px-4 py-3 text-right">Net Amount</th>
                        <th className="px-4 py-3 text-right">Balance Due</th>
                        <th className="px-4 py-3">Due Date</th>
                        <th className="px-4 py-3 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {data.invoices.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-gray-400">
                            No fee bills generated yet. Click &quot;Generate Fee Bills&quot; to initialize.
                          </td>
                        </tr>
                      ) : (
                        data.invoices.map((inv) => (
                          <tr
                            key={inv.id}
                            className="hover:bg-muted/40 transition-colors"
                          >
                            <td className="px-4 py-3">
                              <div className="font-bold text-foreground">
                                {inv.feeTypeName || "Tuition / General Fee"}
                              </div>
                              <div className="font-mono text-[11px] text-gray-400">
                                #{inv.invoiceNumber}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-gray-600 dark:text-gray-300">
                              {inv.term}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold tabular-nums">
                              ₹{inv.netAmount}
                            </td>
                            <td className="px-4 py-3 text-right font-extrabold text-semantic-money-owed tabular-nums">
                              ₹{inv.balanceAmount}
                            </td>
                            <td className="px-4 py-3 text-gray-500">
                              {formatDisplayDate(inv.dueDate)}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <span
                                className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                  inv.status === "PAID"
                                    ? "bg-semantic-money-in/10 text-semantic-money-in border border-semantic-money-in/20"
                                    : "bg-semantic-attention/10 text-semantic-attention border border-semantic-attention/20"
                                }`}
                              >
                                {inv.status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ─── TAB 5: EXAMS (NEW Scanning Tab) ─────────────────────────────── */}
      {activeTab === "EXAMS" && (
        <div className="bg-card rounded-2xl p-6 border border-border/40 shadow-xs space-y-6">
          {!data.canViewExams ? (
            <div className="p-12 text-center text-gray-500">
              🔒 Examination records are restricted. You are not assigned to this student&apos;s class or subjects.
            </div>
          ) : (
            <>
              {/* Header KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-gray-50/50 dark:bg-muted/60/40 p-4 rounded-xl border border-border/40">
                <div>
                  <span className="text-[11px] font-bold uppercase text-gray-400 tracking-wider block">
                    Average Score
                  </span>
                  <span className="text-xl font-extrabold text-primary tabular-nums">
                    {averageExamScore !== null ? `${averageExamScore}%` : "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-bold uppercase text-gray-400 tracking-wider block">
                    Best Subject
                  </span>
                  <span className="text-xs font-bold text-semantic-money-in truncate block">
                    {bestSubject ? `${bestSubject.name} (${bestSubject.avg}%)` : "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-bold uppercase text-gray-400 tracking-wider block">
                    Weakest Subject
                  </span>
                  <span className="text-xs font-bold text-semantic-attention truncate block">
                    {weakestSubject
                      ? `${weakestSubject.name} (${weakestSubject.avg}%)`
                      : "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-bold uppercase text-gray-400 tracking-wider block">
                    Exams Recorded
                  </span>
                  <span className="text-xl font-extrabold text-foreground tabular-nums">
                    {data.examMarks.length}
                  </span>
                </div>
              </div>

              {/* Official Report Cards (Result Snapshots) */}
              {data.reportCards.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-[11px] font-extrabold uppercase text-gray-400 tracking-wider">
                    Official Term Report Cards
                  </h4>
                  <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-3">
                    {data.reportCards.map((rc) => (
                      <div
                        key={rc.id}
                        className="p-4 rounded-xl border border-border/40 bg-card space-y-2 shadow-xs"
                      >
                        <div className="flex justify-between items-start">
                          <h5 className="font-extrabold text-xs text-foreground">
                            {rc.setupName}
                          </h5>
                          {rc.rank && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-semantic-interactive/10 text-semantic-interactive border border-semantic-interactive/20">
                              Rank #{rc.rank}
                            </span>
                          )}
                        </div>
                        <div className="flex justify-between items-center text-xs">
                          <span className="text-gray-500">Score Percentage</span>
                          <span className="font-extrabold text-primary">
                            {rc.percentage ? `${rc.percentage}%` : "—"}
                          </span>
                        </div>
                        {rc.grade && (
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-gray-500">Term Grade</span>
                            <span className="font-bold text-semantic-money-in">
                              {rc.grade}
                            </span>
                          </div>
                        )}
                        <div className="text-[11px] text-gray-400 pt-1 border-t border-border/40">
                          Released: {formatDisplayDate(rc.publishedAt || rc.frozenAt)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Exam Marks Table with Pinned Search (Law L1) */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h4 className="text-[11px] font-extrabold uppercase text-gray-400 tracking-wider">
                    Detailed Mark Entries
                  </h4>
                  {data.examMarks.length > 8 && (
                    <div className="relative w-full sm:w-[320px]">
                      <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        type="text"
                        value={examSearch}
                        onChange={(e) => setExamSearch(e.target.value)}
                        placeholder="Search exam or subject..."
                        className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl border border-border/40 bg-card text-foreground focus:outline-none focus:ring-1 focus:ring-primary min-h-[38px]"
                      />
                    </div>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 dark:bg-muted/60 text-muted-foreground uppercase font-bold text-[11px]">
                      <tr>
                        <th className="px-4 py-3">Examination</th>
                        <th className="px-4 py-3">Subject</th>
                        <th className="px-4 py-3 text-right">Marks Obtained</th>
                        <th className="px-4 py-3 text-center">Percentage</th>
                        <th className="px-4 py-3 text-center">Grade</th>
                        <th className="px-4 py-3 text-center">Status</th>
                        <th className="px-4 py-3">Date Logged</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {filteredExamMarks.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center">
                            <EmptyStateCTA
                              icon={<FileText className="w-8 h-8 text-gray-300" />}
                              title="No exam records found"
                              hint="Exam results and evaluations for this student will appear here once recorded and published."
                              ctaLabel="Open Exams Module"
                              onCta={() => router.push("/exams")}
                            />
                          </td>
                        </tr>
                      ) : (
                        filteredExamMarks.map((entry) => (
                          <tr
                            key={entry.id}
                            className="hover:bg-muted/40 transition-colors"
                          >
                            <td className="px-4 py-3 font-bold text-foreground">
                              {entry.examName}
                              {entry.componentName && (
                                <span className="block text-[11px] text-gray-400 font-normal">
                                  {entry.componentName}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <span className="font-semibold text-gray-800 dark:text-gray-200">
                                {entry.subjectName}
                              </span>
                              {entry.subjectCode && (
                                <span className="ml-1.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-muted/60 text-muted-foreground">
                                  {entry.subjectCode}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-extrabold tabular-nums">
                              {entry.isAbsent ? (
                                <span className="text-semantic-money-owed">ABSENT</span>
                              ) : entry.isMedicalExempt ? (
                                <span className="text-semantic-attention">EXEMPT</span>
                              ) : (
                                `${entry.marksObtained ?? "—"} / ${entry.maxMarks}`
                              )}
                            </td>
                            <td className="px-4 py-3 text-center tabular-nums">
                              {entry.percentage !== null ? (
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                    entry.percentage >= 75
                                      ? "bg-semantic-money-in/10 text-semantic-money-in border border-semantic-money-in/20"
                                      : entry.percentage >= 40
                                        ? "bg-semantic-interactive/10 text-semantic-interactive border border-semantic-interactive/20"
                                        : "bg-semantic-money-owed/10 text-semantic-money-owed border border-semantic-money-owed/20"
                                  }`}
                                >
                                  {entry.percentage}%
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="px-4 py-3 text-center font-bold">
                              {entry.grade || "—"}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                                  entry.isAbsent
                                    ? "bg-semantic-money-owed/10 text-semantic-money-owed border border-semantic-money-owed/20"
                                    : entry.isMedicalExempt
                                      ? "bg-semantic-attention/10 text-semantic-attention border border-semantic-attention/20"
                                      : "bg-semantic-money-in/10 text-semantic-money-in border border-semantic-money-in/20"
                                }`}
                              >
                                {entry.isAbsent
                                  ? "Absent"
                                  : entry.isMedicalExempt
                                    ? "Exempt"
                                    : "Present"}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-gray-500">
                              {formatDisplayDate(entry.enteredAt)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ─── TAB 6: HOMEWORK (NEW Scanning Tab) ──────────────────────────── */}
      {activeTab === "HOMEWORK" && (
        <div className="bg-card rounded-2xl p-6 border border-border/40 shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/40 pb-4">
            <div>
              <h3 className="font-extrabold text-base text-foreground">
                Homework & Assignment Submissions
              </h3>
              <p className="text-xs text-gray-500">
                Track submitted coursework, compliance deadlines, and grading feedback
              </p>
            </div>
            {data.homeworkSubmissions.length > 8 && (
              <div className="relative w-full sm:w-[320px]">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={homeworkSearch}
                  onChange={(e) => setHomeworkSearch(e.target.value)}
                  placeholder="Search homework or subject..."
                  className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl border border-border/40 bg-card text-foreground focus:outline-none focus:ring-1 focus:ring-primary min-h-[38px]"
                />
              </div>
            )}
          </div>

          {/* Quick Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-gray-50/50 dark:bg-muted/60/40 p-4 rounded-xl border border-border/40">
            <div>
              <span className="text-[11px] font-bold uppercase text-gray-400 tracking-wider block">
                Total Submissions
              </span>
              <span className="text-xl font-extrabold text-primary tabular-nums">
                {data.homeworkSubmissions.length}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase text-gray-400 tracking-wider block">
                On-Time Rate
              </span>
              <span className="text-xl font-extrabold text-semantic-money-in tabular-nums">
                {data.homeworkSubmissions.length > 0
                  ? `${Math.round(
                      ((data.homeworkSubmissions.length - lateHomework.length) /
                        data.homeworkSubmissions.length) *
                        100,
                    )}%`
                  : "—"}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase text-gray-400 tracking-wider block">
                Late Submissions
              </span>
              <span className="text-xl font-extrabold text-semantic-attention tabular-nums">
                {lateHomework.length}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase text-gray-400 tracking-wider block">
                Plagiarism Alerts
              </span>
              <span className="text-xl font-extrabold text-semantic-money-owed tabular-nums">
                {plagiarismHomework.length}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 dark:bg-muted/60 text-muted-foreground uppercase font-bold text-[11px]">
                <tr>
                  <th className="px-4 py-3">Assignment Title</th>
                  <th className="px-4 py-3">Subject</th>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Submitted At</th>
                  <th className="px-4 py-3 text-center">Submission Status</th>
                  <th className="px-4 py-3 text-right">Score</th>
                  <th className="px-4 py-3 text-center">Plagiarism</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {filteredHomework.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center">
                      <EmptyStateCTA
                        icon={<BookOpen className="w-8 h-8 text-gray-300" />}
                        title="No homework submissions recorded"
                        hint="Completed homework and student assignment uploads will be tracked here."
                        ctaLabel="View Class Workloads"
                        onCta={() =>
                          data.classId
                            ? router.push(
                                `/academics/classes/${data.classId}?tab=assignments`,
                              )
                            : router.push("/academics")
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  filteredHomework.map((sub) => (
                    <tr
                      key={sub.id}
                      className="hover:bg-muted/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <span className="font-bold text-foreground">
                          {sub.assignmentTitle}
                        </span>
                        {sub.remarks && (
                          <span className="block text-[11px] text-gray-400 truncate max-w-xs font-normal">
                            Teacher: {sub.remarks}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-gray-800 dark:text-gray-200">
                          {sub.subjectName}
                        </span>
                        {sub.subjectCode && (
                          <span className="ml-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-muted/60 text-muted-foreground">
                            {sub.subjectCode}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-500">
                        {formatDisplayDate(sub.dueDate)}
                      </td>
                      <td className="px-4 py-3 text-gray-500">
                        {formatDisplayDate(sub.submittedAt)}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            sub.isLate
                              ? "bg-semantic-attention/10 text-semantic-attention border border-semantic-attention/20"
                              : "bg-semantic-money-in/10 text-semantic-money-in border border-semantic-money-in/20"
                          }`}
                        >
                          {sub.isLate ? "Late Submission" : "On Time"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums">
                        {sub.marksAwarded !== null
                          ? `${sub.marksAwarded} / ${sub.maxMarks || "—"}`
                          : "Ungraded"}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {sub.plagiarismFlagged ? (
                          <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-semantic-money-owed/10 text-semantic-money-owed border border-semantic-money-owed/20">
                            Flagged
                          </span>
                        ) : (
                          <span className="text-gray-400 text-xs">Clear</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── TAB 7: FAMILY & GUARDIANS ───────────────────────────────────── */}
      {activeTab === "FAMILY" && (
        <div className="bg-card rounded-2xl p-6 border border-border/40 shadow-xs space-y-6">
          <div className="border-b border-border/40 pb-3">
            <h3 className="font-extrabold text-base text-foreground">
              Family & Guardians Dossier
            </h3>
            <p className="text-xs text-gray-500">
              Verified parents, legal guardians, and statutory emergency contacts
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            {data.familyMembers.length === 0 ? (
              <p className="text-gray-400 text-xs">No family members recorded.</p>
            ) : (
              data.familyMembers.map((fm) => (
                <div
                  key={fm.id}
                  className="p-5 rounded-xl border border-border/40 bg-gray-50/50 dark:bg-muted/60/30 space-y-3"
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <h4 className="font-extrabold text-foreground text-sm">
                        {fm.name}
                      </h4>
                      <span className="text-[11px] text-gray-400 uppercase tracking-wider font-bold">
                        {fm.relation}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {fm.isPrimaryContact && (
                        <span className="text-[10px] font-bold bg-semantic-attention/10 text-semantic-attention border border-semantic-attention/20 px-2 py-0.5 rounded-full">
                          Primary Contact
                        </span>
                      )}
                      {fm.hasConsentAuthority && (
                        <span className="text-[10px] font-bold bg-semantic-interactive/10 text-semantic-interactive border border-semantic-interactive/20 px-2 py-0.5 rounded-full">
                          DPDP Consent Authority
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-xs text-gray-600 dark:text-gray-300 space-y-1">
                    {fm.mobile && <div>📞 Mobile: {fm.mobile}</div>}
                    {fm.email && <div>✉️ Email: {fm.email}</div>}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ─── TAB 8: DOCUMENTS (Scanning Tab) ─────────────────────────────── */}
      {activeTab === "DOCUMENTS" && (
        <div className="bg-card rounded-2xl p-6 border border-border/40 shadow-xs space-y-6">
          <div className="border-b border-border/40 pb-3">
            <h3 className="font-extrabold text-base text-foreground">
              Permanent Student Documents
            </h3>
            <p className="text-xs text-gray-500">
              Verified identity, statutory compliance, and admission certificates
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 dark:bg-muted/60 text-muted-foreground uppercase font-bold text-[11px]">
                <tr>
                  <th className="px-4 py-3">Document Type</th>
                  <th className="px-4 py-3">File Name</th>
                  <th className="px-4 py-3 text-center">Verification State</th>
                  <th className="px-4 py-3">Uploaded Date</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {data.documents.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-gray-400">
                      No documents recorded for this student.
                    </td>
                  </tr>
                ) : (
                  data.documents.map((doc) => (
                    <tr
                      key={doc.id}
                      className="hover:bg-muted/40 transition-colors"
                    >
                      <td className="px-4 py-3 font-semibold text-foreground">
                        {doc.documentType.replace(/_/g, " ")}
                      </td>
                      <td className="px-4 py-3 text-gray-600 dark:text-gray-300">
                        {doc.originalFileName}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            doc.isVerified
                              ? "bg-semantic-money-in/10 text-semantic-money-in border border-semantic-money-in/20"
                              : "bg-semantic-attention/10 text-semantic-attention border border-semantic-attention/20"
                          }`}
                        >
                          {doc.isVerified ? "✓ Verified" : "Pending Review"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-500">
                        {formatDisplayDate(doc.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {!doc.isVerified && (
                            <button
                              type="button"
                              disabled={verifyingDocId === doc.id}
                              onClick={() => handleVerifyStudentDoc(doc.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded bg-semantic-money-in text-white hover:opacity-90 disabled:opacity-50 transition"
                            >
                              {verifyingDocId === doc.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3 h-3" />
                              )}
                              Verify
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={verifyingDocId === doc.id}
                            onClick={() => handleRejectStudentDoc(doc.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-border/40 text-muted-foreground hover:bg-muted/40 disabled:opacity-50 transition"
                          >
                            {verifyingDocId === doc.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <XCircle className="w-3 h-3 text-red-500" />
                            )}
                            Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── TAB 9: CLASS HISTORY ────────────────────────────────────────── */}
      {activeTab === "HISTORY" && (
        <div className="bg-card rounded-2xl p-6 border border-border/40 shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/40 pb-3">
            <div>
              <h3 className="font-extrabold text-base text-foreground">
                Academic Progression History
              </h3>
              <p className="text-xs text-gray-500">
                Authoritative class enrollment and promotion timeline
              </p>
            </div>
            <PromoteStudentModal
              studentId={data.id}
              schoolId={schoolId}
              availableClasses={availableClasses}
              availableYears={availableYears}
            />
          </div>

          <div className="space-y-3">
            {data.classHistory.length === 0 ? (
              <p className="text-gray-400 text-xs">No class progression history recorded.</p>
            ) : (
              data.classHistory.map((h, idx) => (
                <div
                  key={h.id}
                  className="flex items-center p-4 rounded-xl border border-border/40 bg-gray-50/50 dark:bg-muted/60/30 justify-between"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center font-extrabold text-xs">
                      #{idx + 1}
                    </div>
                    <div>
                      <h4 className="font-bold text-foreground text-xs">
                        {h.className} • Section {h.sectionName}
                      </h4>
                      <p className="text-[11px] text-gray-500">
                        Academic Year: {h.academicYearLabel}
                      </p>
                    </div>
                  </div>

                  <div className="text-right">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-semantic-interactive/10 text-semantic-interactive border border-semantic-interactive/20">
                      {h.promotionStatus || "ACTIVE"}
                    </span>
                    <span className="block text-[11px] text-gray-400 mt-1">
                      {formatDisplayDate(h.createdAt)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ─── TAB 10: TIMELINE ────────────────────────────────────────────── */}
      {activeTab === "TIMELINE" && (
        <div className="bg-card rounded-2xl p-6 border border-border/40 shadow-xs space-y-6">
          <div className="border-b border-border/40 pb-3">
            <h3 className="font-extrabold text-base text-foreground">
              Student Trajectory Timeline
            </h3>
            <p className="text-xs text-gray-500">
              Complete chronological audit trail across admissions, enrollment, academic evaluations, and fee milestones
            </p>
          </div>

          <div className="relative border-l-2 border-primary/20 ml-4 space-y-6 py-2">
            {data.timelineEvents.map((evt) => (
              <div key={evt.id} className="relative pl-6">
                <div className="absolute -left-2 top-1.5 w-3.5 h-3.5 rounded-full bg-primary border-2 border-card ring-2 ring-primary/20" />
                <div className="text-[11px] text-gray-400 font-semibold">
                  {formatDisplayDate(evt.date)}
                </div>
                <div className="font-bold text-xs text-foreground mt-0.5">
                  {evt.title}
                </div>
                <div className="text-xs text-gray-600 dark:text-gray-300 mt-0.5">
                  {evt.description}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {data.boardHistory && data.boardHistory.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-foreground mb-3">
            Board History
          </h3>
          <div className="divide-y divide-border">
            {data.boardHistory.map((item) => (
              <div
                key={item.id}
                className="py-2.5 flex items-start justify-between gap-4 text-sm"
              >
                <div>
                  <div className="font-medium text-foreground">{item.label}</div>
                  {item.detail && (
                    <div className="text-xs text-muted-foreground mt-0.5">{item.detail}</div>
                  )}
                </div>
                <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground shrink-0">
                  {item.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {data.sdmsFacility && (
        <div className="rounded-xl border border-semantic-attention/40 bg-semantic-attention/5 p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-foreground mb-2">
            Restricted Facility / CWSN / Vocational Profile (DPDP)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-foreground">
            <div>
              CWSN Code: <span className="font-medium">{data.sdmsFacility.cwsnImpairmentCode || "None"}</span>
              {data.sdmsFacility.disabilityPercentage !== null &&
                ` (${data.sdmsFacility.disabilityPercentage}%)`}
            </div>
            <div>
              Screening:{" "}
              {[
                data.sdmsFacility.sldScreened ? "SLD" : null,
                data.sdmsFacility.asdScreened ? "ASD" : null,
                data.sdmsFacility.adhdScreened ? "ADHD" : null,
                data.sdmsFacility.giftedIdentified ? "Gifted" : null,
              ]
                .filter(Boolean)
                .join(", ") || "None"}
            </div>
            <div>
              NCC/Scouts: {data.sdmsFacility.nccScoutParticipated ? "Yes" : "No"}
              {data.sdmsFacility.vocationalTradeSector &&
                ` · Vocational: ${data.sdmsFacility.vocationalTradeSector} (${data.sdmsFacility.vocationalJobRole || ""})`}
            </div>
          </div>
        </div>
      )}
      {data.dpCoreProgress && data.dpCoreProgress.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-foreground mb-2">
            IB DP Core Progress
          </h3>
          <div className="flex flex-wrap gap-3 text-xs">
            {data.dpCoreProgress.map((dp) => (
              <span
                key={dp.component}
                className="rounded-md border px-2.5 py-1 bg-muted"
              >
                {dp.component}: {dp.status}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default Student360Client;
