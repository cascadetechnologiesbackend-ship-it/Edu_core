"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Award,
  CheckCircle2,
  KeyRound,
  Lock,
  ShieldCheck,
  UserCheck,
  UserPlus,
  UserX,
} from "lucide-react";
import { toast } from "sonner";
import { STEWARD_ARCHETYPES } from "@/lib/roleConfig";
import {
  AppointStewardSheet,
  type StaffCandidate,
  type StewardSeatItem,
} from "./AppointStewardSheet";
import { revokeStewardSeatAction } from "./actions";

interface StewardshipStudioProps {
  schoolName: string;
  stewardSeats: StewardSeatItem[];
  staffCandidates: StaffCandidate[];
  onRefresh: () => void;
  onResetCredentials: (userId: string, name: string) => void;
}

export function StewardshipStudio({
  schoolName,
  stewardSeats,
  staffCandidates,
  onRefresh,
  onResetCredentials,
}: StewardshipStudioProps) {
  const searchParams = useSearchParams();
  const [sheetRole, setSheetRole] = useState<"PRINCIPAL" | "HR_MANAGER" | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  useEffect(() => {
    const appointParam = searchParams.get("appoint")?.toUpperCase();
    if (appointParam === "PRINCIPAL" || appointParam === "HR_MANAGER") {
      setSheetRole(appointParam);
    }
  }, [searchParams]);

  const principalSeats = stewardSeats.filter((s) => s.seatRole === "PRINCIPAL");
  const primaryPrincipal = principalSeats.find((s) => !s.isActing) || principalSeats[0] || null;
  const hrSeats = stewardSeats.filter((s) => s.seatRole === "HR_MANAGER");
  const hasAnySteward = Boolean(primaryPrincipal || hrSeats.length > 0);

  const handleRevoke = async (seat: StewardSeatItem) => {
    const reason = prompt(`Enter governance reason to revoke ${seat.fullName}'s ${seat.seatRole} seat:`);
    if (!reason?.trim()) return;
    setRevokingId(seat.userId);
    try {
      const res = await revokeStewardSeatAction({
        userId: seat.userId,
        seatRole: seat.seatRole,
        reason,
      });
      if (res.success) {
        toast.success(res.message);
        onRefresh();
      } else {
        toast.error(res.message || "Failed to revoke seat.");
      }
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Job Framing Banner */}
      <div className="rounded-2xl p-5 bg-[#FAFAFC] dark:bg-[#1C1C1E] border border-border/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#007AFF] dark:text-[#0A84FF]">
            Delegated Authority &amp; Stewardship
          </div>
          <h2 className="text-lg font-semibold text-foreground tracking-tight mt-0.5">
            Key Governance Seats for {schoolName}
          </h2>
          <p className="text-xs text-muted-foreground mt-1 max-w-2xl">
            Appoint your Principal and HR Manager without exposing master School Admin keys. Each seat enforces Separation of Duties, 2FA readiness, and atomic succession handover.
          </p>
        </div>
      </div>

      {/* Next Step Handoff Banner once leadership seats are appointed */}
      {hasAnySteward && (
        <div className="rounded-2xl p-4 bg-[#007AFF]/8 dark:bg-[#0A84FF]/12 border border-[#007AFF]/20 dark:border-[#0A84FF]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-[#007AFF]/15 text-[#007AFF] dark:text-[#0A84FF] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-semibold text-foreground">
                Leadership seats are ready — next, add teaching &amp; non-teaching staff by department
              </p>
              <p className="text-[11px] text-muted-foreground">
                HR can seed standard school departments and add teachers, drivers, accountants &amp; librarians with SMS/WhatsApp app links.
              </p>
            </div>
          </div>
          <Link
            href="/hr?tab=directory&action=add"
            className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] text-white text-xs font-semibold hover:opacity-95 transition"
          >
            <span>Open HR Setup</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* Two Hero Seat Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* ── 1. PRINCIPAL SEAT CARD ── */}
        <div className="rounded-2xl bg-[#FAFAFC] dark:bg-[#1C1C1E] border border-border/50 p-5 flex flex-col justify-between space-y-4 shadow-xs">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#5856D6]/15 border border-[#5856D6]/25 flex items-center justify-center text-[#5856D6]">
                  <Award className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-foreground">
                      Principal Seat
                    </h3>
                    <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-[#5856D6]/15 text-[#5856D6]">
                      1 Active Seat
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {STEWARD_ARCHETYPES.PRINCIPAL.subtitle}
                  </p>
                </div>
              </div>
            </div>

            {primaryPrincipal ? (
              <div className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-border/40 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#5856D6] text-white font-bold text-sm flex items-center justify-center shrink-0">
                      {primaryPrincipal.fullName.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-foreground truncate">
                        {primaryPrincipal.fullName}
                      </div>
                      <div className="text-xs text-muted-foreground truncate font-mono flex items-center gap-1.5">
                        <span className="truncate">{primaryPrincipal.email}</span>
                        {primaryPrincipal.employeeCode && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-[10px] font-semibold shrink-0">
                            {primaryPrincipal.employeeCode}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-3 h-3" />
                      {primaryPrincipal.isActing ? "Acting" : "Active Seat"}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-muted text-muted-foreground">
                      <Lock className="w-2.5 h-2.5" />
                      {primaryPrincipal.totpEnabled ? "2FA Active" : "2FA Pending"}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/40 text-[11px]">
                  <span className="font-mono text-muted-foreground">
                    Lands on /principal/dashboard
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onResetCredentials(primaryPrincipal.userId, primaryPrincipal.fullName)
                      }
                      className="px-2.5 py-1 rounded-lg border border-border/60 bg-card hover:bg-muted text-foreground font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3" />
                      Reset Keys
                    </button>
                    <button
                      type="button"
                      disabled={revokingId === primaryPrincipal.userId}
                      onClick={() => handleRevoke(primaryPrincipal)}
                      className="px-2.5 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-500 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <UserX className="w-3 h-3" />
                      Revoke
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-dashed border-border/60 text-xs text-muted-foreground">
                No Principal appointed yet. Exam schedule approvals, academic rollovers, and ID/Roll sign-offs remain un-delegated.
              </div>
            )}
          </div>

          <button
            type="button"
            data-tour-id="cta-appoint-steward"
            onClick={() => setSheetRole("PRINCIPAL")}
            className="w-full py-2.5 px-4 rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] hover:opacity-95 text-white text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            {primaryPrincipal ? "Handover / Appoint Acting Principal" : "Appoint Principal"}
          </button>
        </div>

        {/* ── 2. HR MANAGER SEAT CARD ── */}
        <div className="rounded-2xl bg-[#FAFAFC] dark:bg-[#1C1C1E] border border-border/50 p-5 flex flex-col justify-between space-y-4 shadow-xs">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-600 dark:text-amber-400">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-foreground">
                      HR &amp; Payroll Manager
                    </h3>
                    <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      {hrSeats.length} Active
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {STEWARD_ARCHETYPES.HR_MANAGER.subtitle}
                  </p>
                </div>
              </div>
            </div>

            {hrSeats.length > 0 ? (
              <div className="space-y-2">
                {hrSeats.map((hr) => (
                  <div
                    key={hr.stewardshipId}
                    className="p-3.5 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-border/40 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-amber-600 text-white font-bold text-xs flex items-center justify-center shrink-0">
                          {hr.fullName.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-foreground truncate">
                            {hr.fullName}
                          </div>
                          <div className="text-xs text-muted-foreground truncate font-mono flex items-center gap-1.5">
                            <span className="truncate">{hr.email}</span>
                            {hr.employeeCode && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[10px] font-semibold shrink-0">
                                {hr.employeeCode}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
                        <ShieldCheck className="w-3 h-3" />
                        {hr.totpEnabled ? "2FA Active" : "Active"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/40 text-[11px]">
                      <span className="font-mono text-muted-foreground">
                        Lands on /hr/dashboard
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onResetCredentials(hr.userId, hr.fullName)}
                          className="px-2.5 py-1 rounded-lg border border-border/60 bg-card hover:bg-muted text-foreground font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <KeyRound className="w-3 h-3" />
                          Reset Keys
                        </button>
                        <button
                          type="button"
                          disabled={revokingId === hr.userId}
                          onClick={() => handleRevoke(hr)}
                          className="px-2.5 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-500 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <UserX className="w-3 h-3" />
                          Revoke
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-dashed border-border/60 text-xs text-muted-foreground">
                No HR Manager appointed yet. Staff onboarding, leave approvals, and monthly payroll preparation are currently handled directly by School Admin.
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setSheetRole("HR_MANAGER")}
            className="w-full py-2.5 px-4 rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] hover:opacity-95 text-white text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            Appoint HR Manager
          </button>
        </div>
      </div>

      {sheetRole && (
        <AppointStewardSheet
          open={Boolean(sheetRole)}
          seatRole={sheetRole}
          incumbentPrincipal={primaryPrincipal}
          staffCandidates={staffCandidates}
          schoolName={schoolName}
          onClose={() => setSheetRole(null)}
          onSuccess={onRefresh}
        />
      )}
    </div>
  );
}
