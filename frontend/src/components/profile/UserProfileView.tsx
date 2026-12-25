"use client";

import React, { useState, useTransition, useRef, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
import {
  User,
  Camera,
  Upload,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Building2,
  Phone,
  Mail,
  MapPin,
  HeartPulse,
  Briefcase,
  GraduationCap,
  Bus,
  KeyRound,
  Globe,
  Moon,
  Sun,
  Loader2,
  Save,
  Check,
  Info,
  FileText,
  Trash2,
  Eye,
  RefreshCw,
  Laptop,
  Lock,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { StaffPunchCard } from "@/components/attendance/StaffPunchCard";
import {
  updateSelfProfileAction,
  uploadAvatarAction,
  deleteAvatarAction,
  changePasswordAction,
  listMySessionsAction,
  revokeMySessionAction,
  revokeAllOtherSessionsAction,
  getMySecurityEventsAction,
  updateMyNotificationPreferencesAction,
  getMyOnboardingDocumentsStatus,
  saveMyStaffDocument,
  deleteMyStaffDocument,
  getMyStaffDocumentPreviewUrl,
  type DecryptedSelfProfile,
  type ReadOnlyProfileDetails,
  type SecurityProfileSummary,
  type SchoolProfileSummary,
  type OnboardingDocumentsStatus,
  type OnboardingDocRow,
} from "@/app/actions/profile";
import { AppModal } from "@/components/ui/AppModal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { CompletenessResult } from "@/lib/profileCompleteness";
import Link from "next/link";

const STAFF_ONBOARDING_DOC_SLOTS = [
  { type: "PAN_CARD", label: "PAN Card", required: true, hint: "PDF, JPG, PNG or WebP · Max 5 MB" },
  { type: "AADHAAR_ID", label: "Aadhaar Card / ID", required: true, hint: "e-Aadhaar PDF or photo · Max 5 MB" },
  { type: "QUALIFICATION_CERT", label: "Qualification Certificate", required: true, hint: "Highest degree / B.Ed. · Max 5 MB" },
  { type: "BANK_PROOF", label: "Bank Passbook / Cancelled Cheque", required: true, hint: "Account number & IFSC · Max 5 MB" },
  { type: "POLICE_VERIFICATION", label: "Police Verification", required: false, hint: "Optional · School safety clearance" },
  { type: "MEDICAL_FITNESS", label: "Medical Fitness Certificate", required: false, hint: "Optional · Annual health clearance" },
] as const;

const ALLOWED_DOC_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

function inferDocMimeType(file: File): string {
  if (file.type && ALLOWED_DOC_MIMES.has(file.type)) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "pdf") return "application/pdf";
  return "";
}

interface UserProfileViewProps {
  initialProfile: DecryptedSelfProfile;
  initialCompleteness: CompletenessResult;
  initialReadOnlyDetails?: ReadOnlyProfileDetails | undefined;
  initialSecurity?: SecurityProfileSummary | undefined;
  initialSchoolSummary?: SchoolProfileSummary | null | undefined;
}

type ProfileSectionId = "overview" | "personal" | "role" | "documents" | "security";

function getExpiryBadge(dateStr?: string) {
  if (!dateStr) return null;
  const daysLeft = Math.ceil((new Date(dateStr).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  if (daysLeft < 0) {
    return { label: `Expired`, cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30" };
  }
  if (daysLeft <= 30) {
    return { label: `${daysLeft}d left`, cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30" };
  }
  return { label: "Valid", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30" };
}

export function UserProfileView({
  initialProfile,
  initialCompleteness,
  initialReadOnlyDetails,
  initialSecurity,
  initialSchoolSummary,
}: UserProfileViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setTheme } = useTheme();
  const [profile, setProfile] = useState<DecryptedSelfProfile>(initialProfile);
  const [completeness, setCompleteness] = useState<CompletenessResult>(initialCompleteness);
  const [readOnlyDetails] = useState<ReadOnlyProfileDetails>(initialReadOnlyDetails || {});
  const [security] = useState<SecurityProfileSummary | undefined>(initialSecurity);
  const [schoolSummary] = useState<SchoolProfileSummary | null | undefined>(initialSchoolSummary);
  const isStudentMinor = profile.role === "STUDENT";

  const initialSectionParam = searchParams.get("section") as ProfileSectionId | null;
  const validSections: ProfileSectionId[] = ["overview", "personal", "role", "documents", "security"];
  const [activeSection, setActiveSectionState] = useState<ProfileSectionId>(
    initialSectionParam && validSections.includes(initialSectionParam) ? initialSectionParam : "overview",
  );

  const setActiveSection = (sec: ProfileSectionId) => {
    setActiveSectionState(sec);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("section", sec);
      window.history.replaceState(null, "", url.toString());
    }
  };

  // Security & Sessions state
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [pwForm, setPwForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [isChangingPw, setIsChangingPw] = useState(false);
  const [sessionsList, setSessionsList] = useState<
    Array<{ id: string; ipAddress: string; userAgent: string; createdAt: string; expiresAt: string; isCurrentSession: boolean }>
  >([]);
  const [securityEvents, setSecurityEvents] = useState<
    Array<{ id: string; action: string; ipAddress: string; createdAt: string }>
  >([]);
  const [securityLoaded, setSecurityLoaded] = useState(false);

  // Parent notification prefs state
  const [quietStart, setQuietStart] = useState(readOnlyDetails.notificationPreferences?.quietHoursStart || "21:00");
  const [quietEnd, setQuietEnd] = useState(readOnlyDetails.notificationPreferences?.quietHoursEnd || "07:00");

  useEffect(() => {
    if (activeSection === "security" && !securityLoaded) {
      setSecurityLoaded(true);
      Promise.all([
        listMySessionsAction().catch(() => []),
        getMySecurityEventsAction().catch(() => []),
      ]).then(([sess, evts]) => {
        setSessionsList(sess);
        setSecurityEvents(evts);
      });
    }
  }, [activeSection, securityLoaded]);
  const [isSaving, startTransition] = useTransition();
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialProfile.avatarUrl || null);
  const [dpdpConsent, setDpdpConsent] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Form inputs
  const [formData, setFormData] = useState({
    firstName: initialProfile.firstName || "",
    middleName: initialProfile.middleName || "",
    lastName: initialProfile.lastName || "",
    mobile: initialProfile.mobile || "",
    email: initialProfile.email || "",
    address: initialProfile.address || "",
    emergencyContact: initialProfile.emergencyContact || "",
    bloodGroup: initialProfile.bloodGroup || "",
    preferredLanguage: (initialProfile.preferredLanguage as "en" | "hi") || "en",
    themePreference: (initialProfile.prefersDarkMode ? "dark" : "light") as "light" | "dark",
  });

  const getInitials = () => {
    const f = formData.firstName ? formData.firstName.charAt(0) : "U";
    const l = formData.lastName ? formData.lastName.charAt(0) : "";
    return `${f}${l}`.toUpperCase();
  };

  const handleAvatarSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast.error("Please select a JPEG, PNG, or WebP image");
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      toast.error("Avatar size must not exceed 2MB");
      return;
    }

    // Local instant preview
    const objectUrl = URL.createObjectURL(file);
    setAvatarUrl(objectUrl);

    setIsUploadingAvatar(true);
    const fd = new FormData();
    fd.append("file", file);

    try {
      const res = await uploadAvatarAction(fd);
      if (res.success && res.avatarUrl) {
        setAvatarUrl(res.avatarUrl);
        toast.success("Profile photo updated successfully!");
      } else {
        toast.error(res.error || "Failed to upload avatar");
        setAvatarUrl(initialProfile.avatarUrl || null);
      }
    } catch (err: any) {
      toast.error(err.message || "Avatar upload failed");
      setAvatarUrl(initialProfile.avatarUrl || null);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleSave = () => {
    const needsConsent =
      (Boolean(formData.emergencyContact) && formData.emergencyContact !== initialProfile.emergencyContact) ||
      (Boolean(formData.address) && formData.address !== initialProfile.address) ||
      (Boolean(formData.bloodGroup) && formData.bloodGroup !== initialProfile.bloodGroup);

    if (needsConsent && !dpdpConsent) {
      toast.error("Please check the DPDP consent box to save emergency contact or address details.");
      return;
    }

    startTransition(async () => {
      try {
        const payload = isStudentMinor
          ? {
              preferredLanguage: formData.preferredLanguage,
              themePreference: formData.themePreference,
            }
          : {
              firstName: formData.firstName.trim() || undefined,
              middleName: formData.middleName.trim() || null,
              lastName: formData.lastName.trim() || undefined,
              mobile: formData.mobile.trim() || undefined,
              email: formData.email.trim() || undefined,
              address: formData.address.trim() || null,
              emergencyContact: formData.emergencyContact.trim() || null,
              bloodGroup: (formData.bloodGroup.trim() || null) as any,
              preferredLanguage: formData.preferredLanguage,
              themePreference: formData.themePreference,
              hasGivenDpdpConsent: dpdpConsent || undefined,
            };

        const res = await updateSelfProfileAction(payload);

        if (res.success) {
          setTheme(formData.themePreference);
          toast.success("Profile updated successfully!");
          setProfile((prev) => ({
            ...prev,
            firstName: isStudentMinor ? prev.firstName : formData.firstName,
            middleName: isStudentMinor ? prev.middleName : formData.middleName,
            lastName: isStudentMinor ? prev.lastName : formData.lastName,
            mobile: isStudentMinor ? prev.mobile : formData.mobile,
            address: isStudentMinor ? prev.address : formData.address,
            emergencyContact: isStudentMinor ? prev.emergencyContact : formData.emergencyContact,
            bloodGroup: isStudentMinor ? prev.bloodGroup : formData.bloodGroup,
            preferredLanguage: formData.preferredLanguage,
            prefersDarkMode: formData.themePreference === "dark",
          }));
          router.refresh();
        } else {
          toast.error(res.error || "Failed to update profile");
        }
      } catch (err: any) {
        toast.error(err.message || "An unexpected error occurred");
      }
    });
  };

  const getScoreColor = (score: number) => {
    if (score >= 90) return "bg-emerald-500 text-emerald-500 border-emerald-500/30";
    if (score >= 50) return "bg-amber-500 text-amber-500 border-amber-500/30";
    return "bg-rose-500 text-rose-500 border-rose-500/30";
  };

  const getProgressBg = (score: number) => {
    if (score >= 90) return "bg-emerald-500";
    if (score >= 50) return "bg-amber-500";
    return "bg-rose-500";
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      {/* Geofenced Daily Staff Attendance (auto-hides cleanly when no staff row is linked) */}
      <StaffPunchCard />
      {/* Apple HIG Segmented Tabs (?section= never collides with Parent ?view=) */}
      <div className="bg-muted/40 p-1 rounded-2xl border border-border/60 overflow-x-auto no-scrollbar">
        <nav className="flex items-center gap-1 min-w-max" aria-label="Profile Sections">
          {(
            [
              { id: "overview", label: "Overview", icon: User },
              { id: "personal", label: "Personal & Contact", icon: Mail },
              { id: "role", label: "Role Record", icon: Briefcase },
              { id: "documents", label: "Documents", icon: FileText },
              { id: "security", label: "Security & Sessions", icon: ShieldCheck },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
                  active
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? "text-[#007AFF]" : "text-muted-foreground"}`} />
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Forced Password Change Notice */}
      {profile.mustChangePassword && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-500 mt-0.5 flex-shrink-0" />
            <div>
              <h4 className="text-sm font-semibold text-amber-300">
                Action Required: Default Password in Use
              </h4>
              <p className="text-xs text-amber-200/80 mt-0.5">
                For security compliance, please change your default password to protect sensitive ERP records.
              </p>
            </div>
          </div>
          <Link
            href="/force-password-change"
            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs whitespace-nowrap transition flex items-center gap-1.5 shadow"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Change Password
          </Link>
        </div>
      )}

      {/* Hero Profile Banner with Avatar & Completeness Meter */}
      <div className="rounded-2xl border border-border glass-surface p-6 md:p-8 shadow-xl relative overflow-hidden">
        <div className="flex flex-col md:flex-row items-center md:items-start gap-6">
          {/* Avatar with Camera Picker */}
          <div className="relative group flex-shrink-0">
            <div className="w-24 h-24 rounded-2xl overflow-hidden border-2 border-indigo-500/30 bg-muted shadow-inner flex items-center justify-center text-3xl font-bold text-indigo-300">
              {avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={avatarUrl}
                  alt={`${profile.firstName} ${profile.lastName}`}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>{getInitials()}</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploadingAvatar}
              aria-label="Upload profile picture"
              className="absolute -bottom-2 -right-2 p-2 rounded-xl bg-semantic-interactive hover:bg-semantic-interactive/90 text-foreground shadow-lg border border-indigo-400/30 transition transform hover:scale-105 disabled:opacity-50"
            >
              {isUploadingAvatar ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Camera className="w-4 h-4" />
              )}
            </button>
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleAvatarSelect}
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
            />
          </div>

          {/* User Headline & Roles */}
          <div className="flex-1 text-center md:text-left space-y-2">
            <div className="flex flex-col md:flex-row md:items-center gap-2">
              <h1 className="text-2xl font-bold text-foreground tracking-tight">
                {profile.firstName} {profile.middleName ? `${profile.middleName} ` : ""}{profile.lastName}
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 w-fit mx-auto md:mx-0">
                <ShieldCheck className="w-3.5 h-3.5" />
                {profile.role.replace(/_/g, " ")}
              </span>
            </div>

            <p className="text-sm text-muted-foreground flex items-center justify-center md:justify-start gap-2 flex-wrap">
              <Mail className="w-3.5 h-3.5 text-slate-500" />
              <a href={`mailto:${profile.email}`} className="hover:text-foreground hover:underline">
                {profile.email}
              </a>
              {profile.mobile && (
                <>
                  <span className="text-slate-600">•</span>
                  <Phone className="w-3.5 h-3.5 text-slate-500" />
                  <a href={`tel:${profile.mobile.replace(/[^+\d]/g, "")}`} className="hover:text-foreground hover:underline">
                    {profile.mobile}
                  </a>
                </>
              )}
            </p>

            {/* Completeness Bar */}
            <div className="pt-2 max-w-md">
              <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                <span className="text-foreground/80 flex items-center gap-1.5">
                  Profile Completeness
                  <span className="text-[10px] text-muted-foreground">
                    ({completeness.completed.length}/{completeness.completed.length + completeness.missing.length})
                  </span>
                </span>
                <span className={`font-bold ${completeness.percent >= 90 ? "text-emerald-400" : completeness.percent >= 50 ? "text-amber-400" : "text-rose-400"}`}>
                  {completeness.percent}%
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-muted overflow-hidden border border-border">
                <div
                  className={`h-full transition-all duration-500 ${getProgressBg(completeness.percent)}`}
                  style={{ width: `${completeness.percent}%` }}
                />
              </div>

              {completeness.missing.length > 0 && (
                <div className="mt-2 text-[11px] text-muted-foreground">
                  <span className="text-slate-500 font-medium">Missing: </span>
                  {completeness.missing.map((f: string, i: number) => (
                    <span key={f} className="inline-block mr-1.5">
                      • {f.replace(/([A-Z])/g, " $1").toLowerCase()}
                      {i < completeness.missing.length - 1 ? "" : ""}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Read-Only Role Identity Badges */}
      {(readOnlyDetails.designationName ||
        readOnlyDetails.employeeCode ||
        readOnlyDetails.admissionNumber ||
        readOnlyDetails.licenceNumber) && (
        <div className="p-5 rounded-2xl border border-border glass-surface backdrop-blur shadow-sm space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
            <Briefcase className="w-4 h-4 text-indigo-400" /> Institutional Record (Verified)
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
            {readOnlyDetails.employeeCode && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border">
                <span className="text-slate-500 block">Employee Code</span>
                <span className="font-semibold text-foreground font-mono mt-0.5 block">
                  {readOnlyDetails.employeeCode}
                </span>
              </div>
            )}
            {readOnlyDetails.designationName && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border">
                <span className="text-slate-500 block">Designation</span>
                <span className="font-semibold text-indigo-300 mt-0.5 block truncate">
                  {readOnlyDetails.designationName}
                </span>
              </div>
            )}
            {readOnlyDetails.departmentName && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border">
                <span className="text-slate-500 block">Department</span>
                <span className="font-semibold text-foreground/90 mt-0.5 block truncate">
                  {readOnlyDetails.departmentName}
                </span>
              </div>
            )}
            {readOnlyDetails.joiningDate && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border">
                <span className="text-slate-500 block">Joining Date</span>
                <span className="font-semibold text-foreground/90 mt-0.5 block">
                  {readOnlyDetails.joiningDate}
                </span>
              </div>
            )}
            {readOnlyDetails.admissionNumber && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border">
                <span className="text-slate-500 block">Admission Number</span>
                <span className="font-semibold text-foreground font-mono mt-0.5 block">
                  {readOnlyDetails.admissionNumber}
                </span>
              </div>
            )}
            {readOnlyDetails.className && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border">
                <span className="text-slate-500 block">Class & Section</span>
                <span className="font-semibold text-indigo-300 mt-0.5 block">
                  {readOnlyDetails.className} {readOnlyDetails.sectionName ? `(${readOnlyDetails.sectionName})` : ""}
                </span>
              </div>
            )}
            {readOnlyDetails.classTeacherName && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border">
                <span className="text-slate-500 block">Class Teacher</span>
                <span className="font-semibold text-emerald-400 mt-0.5 block">
                  {readOnlyDetails.classTeacherName}
                  {readOnlyDetails.classTeacherDesignation ? (
                    <span className="text-xs text-muted-foreground font-normal ml-1.5">
                      • {readOnlyDetails.classTeacherDesignation}
                    </span>
                  ) : null}
                </span>
              </div>
            )}
            {readOnlyDetails.licenceNumber && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border">
                <span className="text-slate-500 block">Driving Licence</span>
                <span className="font-semibold text-foreground font-mono mt-0.5 block">
                  {readOnlyDetails.licenceNumber}
                </span>
              </div>
            )}
            {readOnlyDetails.assignedVehicle && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border">
                <span className="text-slate-500 block">Assigned Bus</span>
                <span className="font-semibold text-emerald-400 mt-0.5 block truncate">
                  {readOnlyDetails.assignedVehicle}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Editable Form Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Section 1: Personal Details */}
        <div className="p-5 rounded-2xl border border-border glass-surface shadow-sm space-y-4">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2 border-b border-border pb-3">
            <User className="w-4 h-4 text-indigo-400" /> Personal Identity
          </h3>

          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">First Name *</label>
                <input
                  type="text"
                  value={formData.firstName}
                  onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-background/80 border border-border text-sm text-foreground focus:outline-none focus:border-semantic-interactive"
                  placeholder="First name"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">Middle Name</label>
                <input
                  type="text"
                  value={formData.middleName}
                  onChange={(e) => setFormData({ ...formData, middleName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-background/80 border border-border text-sm text-foreground focus:outline-none focus:border-semantic-interactive"
                  placeholder="Middle"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">Last Name *</label>
                <input
                  type="text"
                  value={formData.lastName}
                  onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-background/80 border border-border text-sm text-foreground focus:outline-none focus:border-semantic-interactive"
                  placeholder="Last name"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">Preferred Language</label>
                <select
                  value={formData.preferredLanguage}
                  onChange={(e) => setFormData({ ...formData, preferredLanguage: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-xl bg-background/80 border border-border text-sm text-foreground focus:outline-none focus:border-semantic-interactive"
                >
                  <option value="en">English (en-IN)</option>
                  <option value="hi">Hindi (hi-IN)</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">Theme Mode</label>
                <select
                  value={formData.themePreference}
                  onChange={(e) => setFormData({ ...formData, themePreference: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-xl bg-background/80 border border-border text-sm text-foreground focus:outline-none focus:border-semantic-interactive"
                >
                  <option value="dark">Dark Interface</option>
                  <option value="light">Light Interface</option>
                </select>
              </div>
            </div>

            {profile.aadhaarLast4 && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/80 flex items-center justify-between text-xs mt-2">
                <span className="text-muted-foreground">Masked Aadhaar (DPDP compliant)</span>
                <span className="font-mono text-foreground/90">•••• •••• {profile.aadhaarLast4}</span>
              </div>
            )}
          </div>
        </div>

        {/* Section 2: Contact Information */}
        <div className="p-5 rounded-2xl border border-border glass-surface shadow-sm space-y-4">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2 border-b border-border pb-3">
            <Phone className="w-4 h-4 text-emerald-400" /> Contact & Residence
          </h3>

          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-muted-foreground">Mobile Number (India +91) *</label>
                {profile.isMobileVerified ? (
                  <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-semibold">
                    <CheckCircle2 className="w-3 h-3" /> Verified
                  </span>
                ) : (
                  <span className="text-[10px] text-amber-400 font-semibold">Unverified</span>
                )}
              </div>
              <input
                type="tel"
                value={formData.mobile}
                onChange={(e) => setFormData({ ...formData, mobile: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-background/80 border border-border text-sm text-foreground focus:outline-none focus:border-semantic-interactive font-mono"
                placeholder="10-digit mobile number"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-muted-foreground">Official / Account Email</label>
                {profile.isEmailVerified && (
                  <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-semibold">
                    <CheckCircle2 className="w-3 h-3" /> Verified
                  </span>
                )}
              </div>
              <input
                type="email"
                value={formData.email}
                disabled
                className="w-full px-3 py-2 rounded-xl bg-muted/40 border border-border text-sm text-muted-foreground cursor-not-allowed"
                title="Email address is managed by platform identity administrator"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">Residential Address</label>
              <textarea
                rows={2}
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-background/80 border border-border text-sm text-foreground focus:outline-none focus:border-semantic-interactive resize-none"
                placeholder="Street address, city, state, postal code"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Section 3: Sensitive Health & Emergency Info (DPDP Act 2023 Regulated) */}
      <div className="p-6 rounded-2xl border border-indigo-950/60 glass-surface shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-4 border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <HeartPulse className="w-4 h-4 text-rose-400" />
            <h3 className="text-sm font-semibold text-foreground">
              Emergency Contact & Medical Details
            </h3>
          </div>
          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
            DPDP Act 2023 Protected
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">
              Emergency Contact Number (India +91)
            </label>
            <input
              type="tel"
              value={formData.emergencyContact}
              onChange={(e) => setFormData({ ...formData, emergencyContact: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-background/80 border border-border text-sm text-foreground focus:outline-none focus:border-semantic-interactive font-mono"
              placeholder="e.g. 9876543210"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">Blood Group</label>
            <select
              value={formData.bloodGroup}
              onChange={(e) => setFormData({ ...formData, bloodGroup: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-background/80 border border-border text-sm text-foreground focus:outline-none focus:border-semantic-interactive"
            >
              <option value="">Select Blood Group</option>
              <option value="A+">A+</option>
              <option value="A-">A-</option>
              <option value="B+">B+</option>
              <option value="B-">B-</option>
              <option value="AB+">AB+</option>
              <option value="AB-">AB-</option>
              <option value="O+">O+</option>
              <option value="O-">O-</option>
            </select>
          </div>
        </div>

        {/* DPDP Consent Notice & Checkbox */}
        <div className="mt-3 p-4 rounded-xl bg-muted/40 border border-border flex items-start gap-3">
          <input
            id="dpdpConsent"
            type="checkbox"
            checked={dpdpConsent}
            onChange={(e) => setDpdpConsent(e.target.checked)}
            className="w-4 h-4 rounded border-border bg-card text-indigo-600 focus:ring-indigo-500 mt-0.5 cursor-pointer"
          />
          <label htmlFor="dpdpConsent" className="text-xs text-foreground/80 leading-relaxed cursor-pointer select-none">
            <span className="font-semibold text-foreground">Explicit DPDP Consent: </span>
            I hereby give explicit consent for SchoolMitra ERP and my school to collect and encrypt my personal residential address, emergency contact, and medical information solely for safety, health, and campus emergency communication. This data will never be shared with unauthorized third parties.
          </label>
        </div>
      </div>

      {/* Save Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPwModalOpen(true)}
            className="ios-cta-secondary w-full sm:w-auto"
          >
            <KeyRound className="w-4 h-4 text-muted-foreground shrink-0" />
            Change Password
          </button>
          {avatarUrl && (
            <button
              type="button"
              onClick={async () => {
                const res = await deleteAvatarAction();
                if (res.success) {
                  setAvatarUrl(null);
                  toast.success("Profile photo removed.");
                  router.refresh();
                } else {
                  toast.error(res.error || "Could not remove photo");
                }
              }}
              className="px-3 py-2 rounded-xl text-xs font-semibold border border-border/60 text-muted-foreground hover:text-rose-500 hover:border-rose-500/40 transition"
            >
              Remove Photo
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="ios-cta-primary w-full sm:w-auto"
        >
          {isSaving ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Saving...
            </>
          ) : (
            <>
              <Save className="w-4 h-4" />
              Save Profile Changes
            </>
          )}
        </button>
      </div>

      {/* DPDP Minor Student Notice */}
      {isStudentMinor && (
        <div className="p-3.5 rounded-xl bg-muted/40 border border-border/60 flex items-start gap-2.5 text-xs text-muted-foreground">
          <Lock className="w-4 h-4 text-[#007AFF] shrink-0 mt-0.5" />
          <span>
            Under DPDP Act 2023 minor-safety rules, legal identity, date of birth, guardian contacts, and statutory documents are managed by your Parent or School Office. You may update your display theme, language, and password.
          </span>
        </div>
      )}

      {/* Extended Role & Statutory Record Card */}
      {activeSection === "role" && (
        <div className="p-5 rounded-2xl bg-card border border-border/60 space-y-4">
          <div className="flex items-center justify-between border-b border-border/40 pb-3">
            <h3 className="text-sm font-semibold text-foreground">Complete Role &amp; Statutory Record</h3>
            {schoolSummary && (
              <span className="text-[11px] font-medium text-muted-foreground">
                {schoolSummary.name} · {schoolSummary.board}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {readOnlyDetails.rollNumber && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase text-muted-foreground block">Roll Number</span>
                <span className="font-semibold text-foreground font-mono">{readOnlyDetails.rollNumber}</span>
              </div>
            )}
            {readOnlyDetails.contractType && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase text-muted-foreground block">Contract Type</span>
                <span className="font-semibold text-foreground">{readOnlyDetails.contractType}</span>
              </div>
            )}
            {readOnlyDetails.qualification && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase text-muted-foreground block">Qualification</span>
                <span className="font-semibold text-foreground">{readOnlyDetails.qualification}</span>
              </div>
            )}
            {readOnlyDetails.experience && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase text-muted-foreground block">Experience</span>
                <span className="font-semibold text-foreground">{readOnlyDetails.experience}</span>
              </div>
            )}
            {readOnlyDetails.panMasked && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase text-muted-foreground block">PAN (Masked)</span>
                <span className="font-semibold text-foreground font-mono">{readOnlyDetails.panMasked}</span>
              </div>
            )}
            {readOnlyDetails.bankAccountLast4 && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase text-muted-foreground block">Bank Account</span>
                <span className="font-semibold text-foreground font-mono">
                  {readOnlyDetails.bankNameMasked ? `${readOnlyDetails.bankNameMasked} · ` : ""}•••• {readOnlyDetails.bankAccountLast4}
                </span>
              </div>
            )}
            {readOnlyDetails.penNumber && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase text-muted-foreground block">PEN</span>
                <span className="font-semibold text-foreground font-mono">{readOnlyDetails.penNumber}</span>
              </div>
            )}
            {readOnlyDetails.apaarMasked && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase text-muted-foreground block">APAAR ID (Masked)</span>
                <span className="font-semibold text-foreground font-mono">{readOnlyDetails.apaarMasked}</span>
              </div>
            )}
            {readOnlyDetails.vehicleDetails?.fitnessCertExpiryDate && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40 flex items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase text-muted-foreground block">Fitness Cert Expiry</span>
                  <span className="font-semibold text-foreground font-mono">{readOnlyDetails.vehicleDetails.fitnessCertExpiryDate}</span>
                </div>
                {getExpiryBadge(readOnlyDetails.vehicleDetails.fitnessCertExpiryDate) && (
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getExpiryBadge(readOnlyDetails.vehicleDetails.fitnessCertExpiryDate)!.cls}`}>
                    {getExpiryBadge(readOnlyDetails.vehicleDetails.fitnessCertExpiryDate)!.label}
                  </span>
                )}
              </div>
            )}
            {readOnlyDetails.vehicleDetails?.insuranceExpiryDate && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40 flex items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase text-muted-foreground block">Insurance Expiry</span>
                  <span className="font-semibold text-foreground font-mono">{readOnlyDetails.vehicleDetails.insuranceExpiryDate}</span>
                </div>
                {getExpiryBadge(readOnlyDetails.vehicleDetails.insuranceExpiryDate) && (
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getExpiryBadge(readOnlyDetails.vehicleDetails.insuranceExpiryDate)!.cls}`}>
                    {getExpiryBadge(readOnlyDetails.vehicleDetails.insuranceExpiryDate)!.label}
                  </span>
                )}
              </div>
            )}
            {readOnlyDetails.assignedRoute && (
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase text-muted-foreground block">Assigned Route</span>
                <span className="font-semibold text-foreground">
                  {readOnlyDetails.assignedRoute.routeName} ({readOnlyDetails.assignedRoute.stopCount} stops)
                </span>
              </div>
            )}
          </div>

          {profile.role === "PARENT" && (
            <div className="pt-3 border-t border-border/40 space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="text-[10px] uppercase text-muted-foreground block mb-1">Quiet Hours Start</label>
                  <input
                    type="time"
                    value={quietStart}
                    onChange={(e) => setQuietStart(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] uppercase text-muted-foreground block mb-1">Quiet Hours End</label>
                  <input
                    type="time"
                    value={quietEnd}
                    onChange={(e) => setQuietEnd(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await updateMyNotificationPreferencesAction({
                      quietHoursStart: quietStart,
                      quietHoursEnd: quietEnd,
                    });
                    if (res.success) toast.success("Notification quiet hours saved.");
                    else toast.error(res.error || "Failed to save preferences.");
                  }}
                  className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold"
                >
                  Save Quiet Hours
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Security & Active Sessions Panel */}
      {activeSection === "security" && (
        <div className="p-5 rounded-2xl bg-card border border-border/60 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/40 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Security, 2FA &amp; Active Sessions</h3>
              <p className="text-xs text-muted-foreground">
                2FA Status:{" "}
                <strong className={security?.totpEnabled ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}>
                  {security?.totpEnabled ? "Enabled (Authenticator App)" : "Not enabled"}
                </strong>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPwModalOpen(true)}
                className="px-3 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold"
              >
                Change Password
              </button>
              {sessionsList.length > 1 && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await revokeAllOtherSessionsAction();
                    if (res.success) {
                      toast.success("Signed out of all other devices.");
                      setSecurityLoaded(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl border border-rose-500/30 text-rose-500 text-xs font-semibold hover:bg-rose-500/10"
                >
                  Sign Out Other Devices
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Laptop className="w-3.5 h-3.5" /> Active Devices ({sessionsList.length})
            </h4>
            {sessionsList.length === 0 ? (
              <p className="text-xs text-muted-foreground">No active session records found.</p>
            ) : (
              <div className="divide-y divide-border/40 rounded-xl border border-border/50 overflow-hidden">
                {sessionsList.map((s) => (
                  <div key={s.id} className="p-3 flex items-center justify-between gap-3 text-xs bg-background/40">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground truncate">{s.userAgent}</p>
                      <p className="text-[11px] text-muted-foreground font-mono">
                        {s.ipAddress} · Started {new Date(s.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    {s.isCurrentSession ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 shrink-0">
                        Current device
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await revokeMySessionAction(s.id);
                          if (res.success) {
                            setSessionsList((prev) => prev.filter((item) => item.id !== s.id));
                            toast.success("Session revoked.");
                          } else {
                            toast.error(res.error || "Could not revoke session.");
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg border border-border/60 text-xs font-semibold text-rose-500 hover:bg-rose-500/10 shrink-0"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {securityEvents.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" /> Recent Security Activity
              </h4>
              <div className="divide-y divide-border/40 rounded-xl border border-border/50 overflow-hidden">
                {securityEvents.slice(0, 8).map((ev) => (
                  <div key={ev.id} className="px-3 py-2 flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground">{ev.action}</span>
                    <span className="text-[11px] text-muted-foreground font-mono">
                      {ev.ipAddress} · {new Date(ev.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Documents Section: Staff Vault for all staff-linked roles; Parent/Student/SuperAdmin clear cards */}
      {(activeSection === "documents" || activeSection === "overview") &&
        (readOnlyDetails.hasStaffRecord ||
          profile.role === "TEACHER" ||
          profile.role === "STAFF") && <StaffOnboardingDocumentsVault />}

      {activeSection === "documents" && profile.role === "PARENT" && (
        <div className="p-5 rounded-2xl bg-card border border-border/60 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Ward Documents</h3>
            <p className="text-xs text-muted-foreground">
              View, download verified documents, or upload requested documents for your linked child.
            </p>
          </div>
          <Link
            href="/parent/documents"
            className="px-3.5 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition"
          >
            Open Ward Documents
          </Link>
        </div>
      )}

      {activeSection === "documents" && profile.role === "STUDENT" && (
        <div className="p-5 rounded-2xl bg-card border border-border/60 text-xs text-muted-foreground space-y-1">
          <p className="text-sm font-semibold text-foreground">Student Documents (Read-Only)</p>
          <p>
            Official school documents (Birth Certificate, TC, Marksheets) are managed and verified by your Parent and the School Office under DPDP minor-safety rules.
          </p>
        </div>
      )}

      {activeSection === "documents" && profile.role === "SUPER_ADMIN" && (
        <div className="p-5 rounded-2xl bg-card border border-border/60 text-xs text-muted-foreground space-y-1">
          <p className="text-sm font-semibold text-foreground">Platform Operator Account</p>
          <p>Super Admin accounts do not use a tenant staff document vault. Only your profile avatar is stored.</p>
        </div>
      )}

      {/* In-Page Change Password Modal */}
      <AppModal
        open={pwModalOpen}
        onClose={() => setPwModalOpen(false)}
        size="sm"
        title="Change Password"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPwModalOpen(false)}
              className="px-3.5 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted rounded-xl"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isChangingPw || !pwForm.currentPassword || !pwForm.newPassword}
              onClick={async () => {
                setIsChangingPw(true);
                try {
                  const resp = await fetch("/api/profile/change-password", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify(pwForm),
                  });
                  const res = (await resp.json().catch(() => null)) as {
                    success?: boolean;
                    message?: string;
                  } | null;
                  if (resp.ok && res?.success) {
                    toast.success(res.message || "Password updated. You remain signed in on this device.");
                    setPwModalOpen(false);
                    setPwForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
                    setSecurityLoaded(false);
                  } else {
                    toast.error(res?.message || "Failed to update password.");
                  }
                } catch (err: any) {
                  toast.error(err?.message || "Failed to update password.");
                } finally {
                  setIsChangingPw(false);
                }
              }}
              className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-50"
            >
              {isChangingPw ? "Updating…" : "Update Password"}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold text-muted-foreground mb-1">Current Password</label>
            <input
              type="password"
              value={pwForm.currentPassword}
              onChange={(e) => setPwForm((p) => ({ ...p, currentPassword: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-border bg-background text-foreground"
            />
          </div>
          <div>
            <label className="block font-semibold text-muted-foreground mb-1">New Strong Password</label>
            <input
              type="password"
              value={pwForm.newPassword}
              onChange={(e) => setPwForm((p) => ({ ...p, newPassword: e.target.value }))}
              placeholder="10+ chars, upper, lower, number, symbol"
              className="w-full px-3 py-2 rounded-xl border border-border bg-background text-foreground"
            />
          </div>
          <div>
            <label className="block font-semibold text-muted-foreground mb-1">Confirm New Password</label>
            <input
              type="password"
              value={pwForm.confirmPassword}
              onChange={(e) => setPwForm((p) => ({ ...p, confirmPassword: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-border bg-background text-foreground"
            />
          </div>
        </div>
      </AppModal>
    </div>
  );
}

export function StaffOnboardingDocumentsVault({
  initialStatus,
}: {
  initialStatus?: OnboardingDocumentsStatus | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<OnboardingDocumentsStatus | null>(initialStatus ?? null);
  const [loading, setLoading] = useState(!initialStatus);
  const [uploadingType, setUploadingType] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<{ id: string; label: string } | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ url: string; fileName: string; label: string } | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);

  useEffect(() => {
    if (initialStatus) return;
    let active = true;
    getMyOnboardingDocumentsStatus()
      .then((res) => {
        if (active) setStatus(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialStatus]);

  const handleFileUpload = async (docType: string, file: File) => {
    const contentType = inferDocMimeType(file);
    if (!contentType) {
      toast.error("Please select a PDF, JPG, PNG, or WebP file.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("File size must not exceed 5 MB.");
      return;
    }

    setUploadingType(docType);
    setUploadProgress(0);
    try {
      const presignRes = await fetch("/api/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          contentType,
          prefix: "staff-documents",
        }),
      });
      const presignData = await presignRes.json();
      if (!presignRes.ok || !presignData.url || !presignData.key) {
        throw new Error(presignData.message || presignData.error || "Failed to initialize upload");
      }

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", presignData.url);
        xhr.setRequestHeader("Content-Type", contentType);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            reject(new Error("Failed to upload file"));
          }
        };
        xhr.onerror = () => reject(new Error("Network error while uploading"));
        xhr.send(file);
      });

      const saveRes = await saveMyStaffDocument({
        documentType: docType,
        fileName: file.name,
        fileS3Key: presignData.key,
      });
      if (!saveRes.success) {
        throw new Error(saveRes.error || "Failed to save document record");
      }

      const refreshed = await getMyOnboardingDocumentsStatus();
      setStatus(refreshed);
      toast.success("Document uploaded");
      router.refresh();
    } catch (err: any) {
      toast.error(err.message || "Document upload failed");
    } finally {
      setUploadingType(null);
      setUploadProgress(0);
    }
  };

  const handlePreview = async (doc: OnboardingDocRow, label: string) => {
    setLoadingPreviewId(doc.id);
    try {
      const res = await getMyStaffDocumentPreviewUrl(doc.id);
      if (!res.success || !res.url) {
        throw new Error(res.error || "Unable to load preview");
      }
      setPreviewDoc({ url: res.url, fileName: res.fileName || doc.fileName, label });
    } catch (err: any) {
      toast.error(err.message || "Preview failed");
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteDoc) return;
    const { id } = confirmDeleteDoc;
    setDeletingId(id);
    try {
      const res = await deleteMyStaffDocument(id);
      if (!res.success) {
        throw new Error(res.error || "Failed to delete document");
      }
      const refreshed = await getMyOnboardingDocumentsStatus();
      setStatus(refreshed);
      toast.success("Document removed");
      router.refresh();
    } catch (err: any) {
      toast.error(err.message || "Delete failed");
    } finally {
      setDeletingId(null);
      setConfirmDeleteDoc(null);
    }
  };

  if (loading) {
    return (
      <div
        id="onboarding-documents"
        className="bg-card border border-border rounded-lg p-6 flex items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading onboarding documents...
      </div>
    );
  }

  if (!status?.hasStaffRecord) {
    return null;
  }

  const requiredSlots = STAFF_ONBOARDING_DOC_SLOTS.filter((s) => s.required);
  const optionalSlots = STAFF_ONBOARDING_DOC_SLOTS.filter((s) => !s.required);
  const uploadedCount = requiredSlots.filter((s) => status.uploadedTypes.includes(s.type)).length;
  const totalRequired = requiredSlots.length;
  const progressPct = totalRequired > 0 ? Math.round((uploadedCount / totalRequired) * 100) : 0;

  const renderSlotCard = (slot: (typeof STAFF_ONBOARDING_DOC_SLOTS)[number]) => {
    const existingDoc = status.documents.find((d) => d.documentType === slot.type);
    const isUploading = uploadingType === slot.type;
    const isAnyUploading = uploadingType !== null;

    return (
      <div
        key={slot.type}
        className="rounded-md border border-border bg-background/50 dark:bg-card-elevated/40 p-4 flex flex-col justify-between gap-3 transition-colors"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[13px] font-semibold text-foreground">{slot.label}</span>
              <span
                className={`text-[10px] font-medium uppercase tracking-wider px-1.5 py-0.5 rounded-xs ${
                  slot.required
                    ? "bg-muted text-foreground border border-border"
                    : "text-muted-foreground"
                }`}
              >
                {slot.required ? "Required" : "Optional"}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">{slot.hint}</p>
          </div>
          {existingDoc && (
            <CheckCircle2 className="w-4 h-4 text-semantic-money-in-foreground shrink-0 mt-0.5" />
          )}
        </div>

        {isUploading ? (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
              <span>Uploading...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full bg-semantic-interactive transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        ) : existingDoc ? (
          <div className="space-y-2.5 pt-2 border-t border-border/70">
            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="truncate font-medium text-foreground">{existingDoc.fileName}</span>
              <span className="shrink-0">Pending HR Review</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handlePreview(existingDoc, slot.label)}
                disabled={loadingPreviewId === existingDoc.id}
                className="flex-1 min-h-[40px] px-3 py-2 rounded-sm bg-muted hover:bg-accent text-foreground border border-border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
              >
                {loadingPreviewId === existingDoc.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Eye className="w-3.5 h-3.5 text-muted-foreground" />
                )}
                Preview
              </button>
              <label
                className={`min-h-[40px] px-3 py-2 rounded-sm bg-muted hover:bg-accent text-foreground border border-border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  isAnyUploading ? "opacity-50 pointer-events-none" : ""
                }`}
              >
                <RefreshCw className="w-3.5 h-3.5 text-muted-foreground" />
                Replace
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp"
                  className="hidden"
                  disabled={isAnyUploading}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleFileUpload(slot.type, file);
                    e.target.value = "";
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => setConfirmDeleteDoc({ id: existingDoc.id, label: slot.label })}
                disabled={deletingId === existingDoc.id}
                aria-label={`Remove ${slot.label}`}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-sm border border-border text-muted-foreground hover:text-semantic-money-owed-foreground hover:bg-semantic-money-owed/10 transition-colors disabled:opacity-50"
              >
                {deletingId === existingDoc.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        ) : (
          <label
            className={`ios-cta-secondary cursor-pointer w-full ${
              isAnyUploading ? "opacity-50 pointer-events-none" : ""
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-muted-foreground" />
            <span>Upload {slot.label}</span>
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp"
              className="hidden"
              disabled={isAnyUploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFileUpload(slot.type, file);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
    );
  };

  return (
    <section
      id="onboarding-documents"
      className="bg-card border border-border rounded-lg p-5 sm:p-6 space-y-5 shadow-card"
    >
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-sm bg-muted border border-border flex items-center justify-center shrink-0">
                <FileText className="w-3.5 h-3.5 text-foreground" />
              </div>
              <h2 className="text-[17px] font-semibold text-foreground tracking-tight">
                Onboarding Documents
              </h2>
            </div>
            <p className="text-xs text-muted-foreground leading-snug">
              Uploads save automatically — add them anytime at your own pace.
            </p>
          </div>
          <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-muted border border-border text-[11px] font-medium text-foreground tabular-nums">
            {status.isOnboardingComplete && (
              <CheckCircle2 className="w-3.5 h-3.5 text-semantic-money-in-foreground" />
            )}
            {uploadedCount} of {totalRequired} required
          </span>
        </div>

        <div
          role="progressbar"
          aria-valuenow={uploadedCount}
          aria-valuemin={0}
          aria-valuemax={totalRequired}
          className="w-full h-1.5 rounded-full bg-muted overflow-hidden"
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              status.isOnboardingComplete ? "bg-semantic-money-in" : "bg-semantic-interactive"
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      <div className="space-y-2.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Required Documents ({totalRequired})
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {requiredSlots.map(renderSlotCard)}
        </div>
      </div>

      <div className="space-y-2.5 pt-1">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Optional Documents ({optionalSlots.length})
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {optionalSlots.map(renderSlotCard)}
        </div>
      </div>

      {previewDoc && (
        <AppModal
          open={true}
          onClose={() => setPreviewDoc(null)}
          title={`${previewDoc.label} — ${previewDoc.fileName}`}
          size="lg"
        >
          <div className="space-y-4">
            {previewDoc.fileName.toLowerCase().endsWith(".pdf") ? (
              <iframe
                src={previewDoc.url}
                title={previewDoc.fileName}
                className="w-full h-[65vh] rounded-sm border border-border bg-background"
              />
            ) : (
              <div className="flex items-center justify-center bg-muted/40 rounded-sm border border-border p-2 max-h-[65vh] overflow-auto">
                <img
                  src={previewDoc.url}
                  alt={previewDoc.fileName}
                  className="max-w-full max-h-[60vh] object-contain rounded-xs"
                />
              </div>
            )}
          </div>
        </AppModal>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteDoc)}
        onClose={() => setConfirmDeleteDoc(null)}
        onConfirm={handleConfirmDelete}
        title={confirmDeleteDoc ? `Remove ${confirmDeleteDoc.label}?` : "Remove document?"}
        description="This will remove the uploaded file from your onboarding records. You can upload a replacement anytime."
        isLoading={Boolean(deletingId)}
      />
    </section>
  );
}
