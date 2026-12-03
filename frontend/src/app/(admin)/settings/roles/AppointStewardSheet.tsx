"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { AppModal } from "@/components/ui/AppModal";
import { EmployeeCodeField } from "@/components/ui/FormField";
import { AppleSelect } from "../../admissions/new/components/AppleSelect";
import { STEWARD_ARCHETYPES } from "@/lib/roleConfig";
import { appointStewardAction } from "./actions";
import { previewEmployeeCodeAction } from "../../hr/actions";

export interface StaffCandidate {
  staffId: string;
  userId: string;
  fullName: string;
  email: string;
  employeeCode: string;
  designationName: string;
  departmentName: string;
  currentRole: string;
  isTeaching: boolean;
}

export interface StewardSeatItem {
  stewardshipId: string;
  userId: string;
  seatRole: "PRINCIPAL" | "HR_MANAGER";
  isActing: boolean;
  expiresAt: Date | string | null;
  fullName: string;
  email: string;
  employeeCode: string | null;
  totpEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: Date | string | null;
  createdAt: Date | string | null;
}

interface AppointStewardSheetProps {
  open: boolean;
  seatRole: "PRINCIPAL" | "HR_MANAGER";
  incumbentPrincipal: StewardSeatItem | null;
  staffCandidates: StaffCandidate[];
  schoolName: string;
  onClose: () => void;
  onSuccess: () => void;
}

export function AppointStewardSheet({
  open,
  seatRole,
  incumbentPrincipal,
  staffCandidates,
  schoolName,
  onClose,
  onSuccess,
}: AppointStewardSheetProps) {
  const archetype = STEWARD_ARCHETYPES[seatRole];

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [mode, setMode] = useState<"PROMOTE" | "CREATE">(
    staffCandidates.length > 0 ? "PROMOTE" : "CREATE",
  );
  const [selectedStaffId, setSelectedStaffId] = useState<string>("");
  const [keepTeacherRole, setKeepTeacherRole] = useState(true);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [joiningDate, setJoiningDate] = useState(
    () => new Date().toISOString().split("T")[0]!,
  );

  const [handoverMode, setHandoverMode] = useState<"TRANSFER" | "ACTING">("TRANSFER");
  const [actingExpiresAt, setActingExpiresAt] = useState("");
  const [reason, setReason] = useState("Annual institutional leadership appointment");

  const [submitting, setSubmitting] = useState(false);
  const [codePreview, setCodePreview] = useState(
    seatRole === "PRINCIPAL" ? "PRIN-2026-0001" : "HRM-2026-0001",
  );
  const [allowOverride, setAllowOverride] = useState(true);

  useEffect(() => {
    if (!open) return;
    let active = true;
    previewEmployeeCodeAction(seatRole).then((res) => {
      if (active && res.success && res.previewCode) {
        setCodePreview(res.previewCode);
        setAllowOverride(res.allowManualOverride ?? true);
      }
    });
    return () => {
      active = false;
    };
  }, [open, seatRole]);
  const [copied, setCopied] = useState(false);
  const [receipt, setReceipt] = useState<{
    stewardName: string;
    stewardEmail: string;
    employeeCode?: string | undefined;
    seatRole: "PRINCIPAL" | "HR_MANAGER";
    roleDisplayName: string;
    landingPath: string;
    handoverCompleted: boolean;
    tempPassword: string | null;
    delivery: {
      whatsapp: { delivered: boolean; unconfigured?: boolean; error?: string };
      sms: { delivered: boolean; unconfigured?: boolean; error?: string };
    };
  } | null>(null);

  const selectedCandidate = useMemo(
    () => staffCandidates.find((c) => c.staffId === selectedStaffId) || null,
    [staffCandidates, selectedStaffId],
  );

  const canAdvanceFromStep1 =
    mode === "PROMOTE"
      ? Boolean(selectedStaffId)
      : Boolean(
          firstName.trim() &&
            email.trim().includes("@") &&
            mobile.replace(/\D/g, "").length >= 10,
        );

  const handleAppoint = async () => {
    setSubmitting(true);
    try {
      const res = await appointStewardAction({
        seatRole,
        mode,
        ...(mode === "PROMOTE"
          ? { staffId: selectedStaffId, keepTeacherRole }
          : {
              firstName: firstName.trim(),
              lastName: lastName.trim(),
              email: email.trim(),
              mobile: mobile.trim(),
              employeeCode: employeeCode.trim() || undefined,
              joiningDate,
            }),
        ...(seatRole === "PRINCIPAL" && incumbentPrincipal
          ? {
              handoverMode,
              ...(handoverMode === "ACTING" && actingExpiresAt
                ? { actingExpiresAt }
                : {}),
            }
          : {}),
        reason: reason.trim() || "Institutional leadership appointment",
      });

      if (!res.success) {
        toast.error(res.message || "Failed to appoint steward.");
        return;
      }

      setReceipt(res.receipt);
      setStep(3);
      toast.success(res.message);
      onSuccess();
    } catch (err: any) {
      toast.error(err?.message || "Unexpected error appointing steward.");
    } finally {
      setSubmitting(false);
    }
  };

  const resetAndClose = () => {
    setStep(1);
    setReceipt(null);
    setSelectedStaffId("");
    setFirstName("");
    setLastName("");
    setEmail("");
    setMobile("");
    setEmployeeCode("");
    onClose();
  };

  return (
    <AppModal
      open={open}
      onClose={resetAndClose}
      size="2xl"
      title={
        step === 3
          ? `Confirmed: ${archetype.title} Appointed`
          : `Appoint ${archetype.title}`
      }
    >
      <div className="space-y-5">
        {/* Step Progress Strip */}
        <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-muted/40 border border-border/40 text-xs">
          <div className="flex items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: archetype.accentHex }}
            />
            <span className="font-semibold text-foreground">{archetype.title}</span>
            <span className="text-muted-foreground hidden sm:inline">
              · {schoolName}
            </span>
          </div>
          <span className="font-mono text-[11px] font-semibold text-muted-foreground">
            Step {step} of 3
          </span>
        </div>

        {/* ── STEP 1: DUAL-PATH SELECTION ── */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-muted/50 border border-border/40">
              <button
                type="button"
                onClick={() => setMode("PROMOTE")}
                className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  mode === "PROMOTE"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                Promote Existing Staff
              </button>
              <button
                type="button"
                onClick={() => setMode("CREATE")}
                className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  mode === "CREATE"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                Appoint New External Steward
              </button>
            </div>

            {mode === "PROMOTE" ? (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Select Active Staff Member
                  </label>
                  <AppleSelect
                    value={selectedStaffId}
                    onChange={setSelectedStaffId}
                    placeholder={
                      staffCandidates.length > 0
                        ? "Choose staff member to elevate..."
                        : "No active staff yet — switch to New External Steward"
                    }
                    options={staffCandidates.map((c) => ({
                      value: c.staffId,
                      label: `${c.fullName} · ${c.designationName} (${c.employeeCode})`,
                    }))}
                  />
                </div>

                {selectedCandidate?.isTeaching && (
                  <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#007AFF]/5 dark:bg-[#0A84FF]/10 border border-[#007AFF]/20 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={keepTeacherRole}
                      onChange={(e) => setKeepTeacherRole(e.target.checked)}
                      className="mt-0.5 rounded"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-foreground">
                        Keep Teaching Faculty allocations (Dual-Hat)
                      </div>
                      <div className="text-muted-foreground mt-0.5">
                        Preserves {selectedCandidate.fullName}&apos;s current class &amp; timetable assignments while adding {archetype.title} authority.
                      </div>
                    </div>
                  </label>
                )}
              </div>
            ) : (
              <div className="space-y-3.5">
                <p className="text-xs text-muted-foreground">
                  Fast leadership onboarding — only identity &amp; contact are required now. Payroll, PAN, and bank details can be added later in Staff 360.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      First Name *
                    </label>
                    <input
                      type="text"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="e.g., Dr. Kavita"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-border/60 bg-card text-sm text-foreground outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      Last Name
                    </label>
                    <input
                      type="text"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder="e.g., Deshmukh"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-border/60 bg-card text-sm text-foreground outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      Work Email (Login ID) *
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="principal@school.edu.in"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-border/60 bg-card text-sm text-foreground outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      Mobile (WhatsApp &amp; SMS) *
                    </label>
                    <input
                      type="tel"
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="10-digit mobile"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-border/60 bg-card text-sm text-foreground outline-none focus:ring-2 focus:ring-[#007AFF]/30 font-mono"
                    />
                  </div>
                  <div>
                    <EmployeeCodeField
                      id="steward-employee-code"
                      label="Employee Code"
                      value={employeeCode}
                      onChange={setEmployeeCode}
                      previewCode={codePreview}
                      allowManualOverride={allowOverride}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      Joining Date
                    </label>
                    <input
                      type="date"
                      value={joiningDate}
                      onChange={(e) => setJoiningDate(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-border/60 bg-card text-sm text-foreground outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-border/40">
              <button
                type="button"
                onClick={resetAndClose}
                className="px-4 py-2 rounded-xl border border-border/60 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canAdvanceFromStep1}
                onClick={() => setStep(2)}
                className="px-4 py-2 rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                Review Authority &amp; Handover →
              </button>
            </div>
          </div>
        )}

        {/* ── STEP 2: AUTHORITY PREVIEW & HANDOVER CHECK ── */}
        {step === 2 && (
          <div className="space-y-4">
            {/* Two-Column Power vs Guardrail Preview */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4 rounded-2xl bg-[#F5F5F7] dark:bg-[#1C1C1E] border border-border/40">
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  What They Gain ({archetype.navCount} Workspace Items)
                </div>
                <ul className="space-y-1.5">
                  {archetype.gains.map((g) => (
                    <li key={g} className="text-xs text-foreground flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{g}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  Protected Boundaries (Separation of Duties)
                </div>
                <ul className="space-y-1.5">
                  {archetype.boundaries.map((b) => (
                    <li key={b} className="text-xs text-muted-foreground flex items-start gap-2">
                      <Lock className="w-3 h-3 text-amber-500 shrink-0 mt-0.5" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Principal Seat Handover Option (if incumbent exists) */}
            {seatRole === "PRINCIPAL" && incumbentPrincipal && (
              <div className="p-4 rounded-2xl border border-amber-500/30 bg-amber-500/5 space-y-3">
                <div className="text-xs font-semibold text-foreground">
                  Active Principal Seat Held by {incumbentPrincipal.fullName}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setHandoverMode("TRANSFER")}
                    className={`p-3 rounded-xl border text-left text-xs transition cursor-pointer ${
                      handoverMode === "TRANSFER"
                        ? "border-[#007AFF] bg-[#007AFF]/10"
                        : "border-border/50 bg-card"
                    }`}
                  >
                    <div className="font-semibold text-foreground">
                      Atomic Seat Handover
                    </div>
                    <div className="text-muted-foreground mt-0.5">
                      Revokes {incumbentPrincipal.fullName}&apos;s Principal authority &amp; updates official School Head.
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHandoverMode("ACTING")}
                    className={`p-3 rounded-xl border text-left text-xs transition cursor-pointer ${
                      handoverMode === "ACTING"
                        ? "border-[#007AFF] bg-[#007AFF]/10"
                        : "border-border/50 bg-card"
                    }`}
                  >
                    <div className="font-semibold text-foreground">
                      Acting Principal Delegation
                    </div>
                    <div className="text-muted-foreground mt-0.5">
                      Temporary delegate while substantive Principal remains on record.
                    </div>
                  </button>
                </div>
                {handoverMode === "ACTING" && (
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                      Delegation Expiry Date (Optional)
                    </label>
                    <input
                      type="date"
                      value={actingExpiresAt}
                      onChange={(e) => setActingExpiresAt(e.target.value)}
                      className="w-full sm:w-60 min-h-[40px] px-3 rounded-xl border border-border/60 bg-card text-xs text-foreground"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Audit Reason */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Governance Audit Reason (DPDP Trail)
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-border/60 bg-card text-sm text-foreground outline-none focus:ring-2 focus:ring-[#007AFF]/30"
              />
            </div>

            <div className="flex justify-between gap-2 pt-3 border-t border-border/40">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-4 py-2 rounded-xl border border-border/60 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
              >
                ← Back
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleAppoint}
                className="px-5 py-2.5 rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  Appoint{" "}
                  {mode === "PROMOTE"
                    ? selectedCandidate?.fullName || "Staff"
                    : `${firstName} ${lastName}`.trim()}{" "}
                  as {archetype.title}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* ── STEP 3: STEWARDSHIP RECEIPT (FINISHED STATE) ── */}
        {step === 3 && receipt && (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <div className="font-semibold text-foreground text-sm">
                  {receipt.stewardName} is now seated as {receipt.roleDisplayName}
                </div>
                <div className="text-muted-foreground">
                  {receipt.employeeCode && (
                    <>
                      Employee Code:{" "}
                      <span className="font-mono font-semibold text-foreground">
                        {receipt.employeeCode}
                      </span>{" "}
                      ·{" "}
                    </>
                  )}
                  Landing Workspace: <span className="font-mono text-foreground">{receipt.landingPath}</span>
                  {receipt.handoverCompleted && " · Previous Principal seat cleanly handed over"}
                </div>
              </div>
            </div>

            {receipt.tempPassword && (
              <div className="p-4 rounded-2xl bg-[#F5F5F7] dark:bg-[#1C1C1E] border border-border/50 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    <KeyRound className="w-4 h-4 text-[#007AFF] dark:text-[#0A84FF]" />
                    Executive Onboarding Pass
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold">
                    <span
                      className={`px-2 py-0.5 rounded-full ${
                        receipt.delivery.whatsapp.delivered
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      WhatsApp: {receipt.delivery.whatsapp.delivered ? "Sent" : "Manual Copy"}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full ${
                        receipt.delivery.sms.delivered
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      SMS: {receipt.delivery.sms.delivered ? "Sent" : "Manual Copy"}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono bg-card p-3 rounded-xl border border-border/40">
                  <div>
                    <span className="text-muted-foreground">Email: </span>
                    <span className="text-foreground font-semibold">{receipt.stewardEmail}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Temp Password: </span>
                    <span className="text-[#007AFF] dark:text-[#0A84FF] font-bold">
                      {receipt.tempPassword}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(
                      `${schoolName} — ${receipt.roleDisplayName} Access\nPortal: ${window.location.origin}/login\nEmail: ${receipt.stewardEmail}\nTemporary Password: ${receipt.tempPassword}\n(You will set a personal password + Authenticator 2FA on first sign-in.)`,
                    );
                    setCopied(true);
                    toast.success("Executive Onboarding Pass copied!");
                  }}
                  className="w-full py-2.5 rounded-xl border border-border/60 bg-card hover:bg-muted/60 text-xs font-semibold text-foreground flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copied ? "Copied Onboarding Kit" : "Copy Steward Onboarding Kit"}
                </button>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={resetAndClose}
                className="px-5 py-2.5 rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Done — Return to Stewardship Bench
              </button>
            </div>
          </div>
        )}
      </div>
    </AppModal>
  );
}
