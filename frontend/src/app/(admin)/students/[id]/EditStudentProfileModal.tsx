"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Save } from "lucide-react";
import { toast } from "sonner";
import { AppModal } from "@/components/ui/AppModal";
import { updateStudentProfileAction } from "../actions";
import type { Student360Data } from "./Student360Client";

interface EditStudentProfileModalProps {
  student: Student360Data;
  triggerClassName?: string;
}

function splitNameFallback(fullName: string): {
  firstName: string;
  middleName: string;
  lastName: string;
} {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", middleName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0]!, middleName: "", lastName: parts[0]! };
  if (parts.length === 2) return { firstName: parts[0]!, middleName: "", lastName: parts[1]! };
  return {
    firstName: parts[0]!,
    middleName: parts.slice(1, -1).join(" "),
    lastName: parts[parts.length - 1]!,
  };
}

function toIsoDateInput(val: string | null | undefined): string {
  if (!val) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

export function EditStudentProfileModal({
  student,
  triggerClassName,
}: EditStudentProfileModalProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const primaryGuardian =
    student.familyMembers.find((f) => f.isPrimaryContact) ||
    student.familyMembers[0] ||
    null;

  const initialNames = splitNameFallback(student.fullName || "");

  const [form, setForm] = useState({
    firstName: initialNames.firstName,
    middleName: initialNames.middleName,
    lastName: initialNames.lastName,
    dateOfBirth: toIsoDateInput(student.dateOfBirth),
    gender: (student.gender || "MALE") as "MALE" | "FEMALE" | "OTHER",
    category: (student.category || "GENERAL") as "GENERAL" | "SC" | "ST" | "OBC" | "EWS",
    bloodGroup: student.bloodGroup || "",
    aadhaarLast4: student.aadhaarLast4 || "",
    penNumber: student.penNumber || "",
    stateStudentCode: student.stateStudentCode || "",
    apaarId: student.apaarId || "",
    guardianName: primaryGuardian?.name || "",
    guardianMobile: primaryGuardian?.mobile || "",
    guardianEmail: primaryGuardian?.email || "",
    editReason: "",
  });

  useEffect(() => {
    if (!open) return;
    const names = splitNameFallback(student.fullName || "");
    const g =
      student.familyMembers.find((f) => f.isPrimaryContact) ||
      student.familyMembers[0] ||
      null;
    setForm({
      firstName: names.firstName,
      middleName: names.middleName,
      lastName: names.lastName,
      dateOfBirth: toIsoDateInput(student.dateOfBirth),
      gender: (student.gender || "MALE") as "MALE" | "FEMALE" | "OTHER",
      category: (student.category || "GENERAL") as "GENERAL" | "SC" | "ST" | "OBC" | "EWS",
      bloodGroup: student.bloodGroup || "",
      aadhaarLast4: student.aadhaarLast4 || "",
      penNumber: student.penNumber || "",
      stateStudentCode: student.stateStudentCode || "",
      apaarId: student.apaarId || "",
      guardianName: g?.name || "",
      guardianMobile: g?.mobile || "",
      guardianEmail: g?.email || "",
      editReason: "",
    });
  }, [open, student]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.firstName.trim() || !form.lastName.trim()) {
      toast.error("First name and last name are required.");
      return;
    }
    if (!form.dateOfBirth) {
      toast.error("Date of birth is required.");
      return;
    }

    setSaving(true);
    try {
      const res = await updateStudentProfileAction({
        studentId: student.id,
        firstName: form.firstName.trim(),
        middleName: form.middleName.trim() || null,
        lastName: form.lastName.trim(),
        dateOfBirth: form.dateOfBirth,
        gender: form.gender,
        category: form.category,
        bloodGroup: form.bloodGroup ? (form.bloodGroup as any) : null,
        aadhaarLast4: form.aadhaarLast4.trim() || null,
        penNumber: form.penNumber.trim() || null,
        stateStudentCode: form.stateStudentCode.trim() || null,
        apaarId: form.apaarId.trim() || null,
        guardianName: form.guardianName.trim() || null,
        guardianMobile: form.guardianMobile.trim() || null,
        guardianEmail: form.guardianEmail.trim() || null,
        editReason: form.editReason.trim() || null,
      });

      if (res.success) {
        toast.success("Student profile updated successfully.");
        setOpen(false);
        router.refresh();
      } else {
        toast.error(res.message || "Failed to update student profile.");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to update student profile.");
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    "mt-1 w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-[#007AFF] focus:outline-none focus:ring-2 focus:ring-[#007AFF]/20 transition";
  const labelClass =
    "block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          triggerClassName ||
          "inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors"
        }
      >
        <Pencil className="w-3.5 h-3.5" />
        Edit Profile
      </button>

      <AppModal
        open={open}
        onClose={() => setOpen(false)}
        size="lg"
        title="Edit Student Profile"
        description={`${student.admissionNumber} · ${student.className}${student.sectionName ? ` – ${student.sectionName}` : ""} (Read-only placement)`}
      >
        <form onSubmit={handleSubmit} className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
          {/* Section 1: Identity & Demographics */}
          <div className="rounded-xl border border-border/50 bg-muted/20 p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
              1. Identity &amp; Demographics
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={labelClass}>First Name *</label>
                <input
                  type="text"
                  required
                  value={form.firstName}
                  onChange={(e) => setForm((p) => ({ ...p, firstName: e.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Middle Name</label>
                <input
                  type="text"
                  value={form.middleName}
                  onChange={(e) => setForm((p) => ({ ...p, middleName: e.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Last Name *</label>
                <input
                  type="text"
                  required
                  value={form.lastName}
                  onChange={(e) => setForm((p) => ({ ...p, lastName: e.target.value }))}
                  className={inputClass}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className={labelClass}>Date of Birth *</label>
                <input
                  type="date"
                  required
                  value={form.dateOfBirth}
                  onChange={(e) => setForm((p) => ({ ...p, dateOfBirth: e.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Gender *</label>
                <select
                  value={form.gender}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, gender: e.target.value as any }))
                  }
                  className={inputClass}
                >
                  <option value="MALE">Male</option>
                  <option value="FEMALE">Female</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
              <div>
                <label className={labelClass}>Category *</label>
                <select
                  value={form.category}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, category: e.target.value as any }))
                  }
                  className={inputClass}
                >
                  <option value="GENERAL">General</option>
                  <option value="SC">SC</option>
                  <option value="ST">ST</option>
                  <option value="OBC">OBC</option>
                  <option value="EWS">EWS</option>
                </select>
              </div>
              <div>
                <label className={labelClass}>Blood Group</label>
                <select
                  value={form.bloodGroup}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, bloodGroup: e.target.value }))
                  }
                  className={inputClass}
                >
                  <option value="">Not recorded</option>
                  <option value="A_POSITIVE">A+</option>
                  <option value="A_NEGATIVE">A-</option>
                  <option value="B_POSITIVE">B+</option>
                  <option value="B_NEGATIVE">B-</option>
                  <option value="AB_POSITIVE">AB+</option>
                  <option value="AB_NEGATIVE">AB-</option>
                  <option value="O_POSITIVE">O+</option>
                  <option value="O_NEGATIVE">O-</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: Statutory Identifiers */}
          <div className="rounded-xl border border-border/50 bg-muted/20 p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
              2. Statutory Identifiers (DPDP Compliant)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className={labelClass}>Aadhaar Last 4</label>
                <input
                  type="text"
                  maxLength={4}
                  placeholder="1234"
                  value={form.aadhaarLast4}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      aadhaarLast4: e.target.value.replace(/\D/g, "").slice(0, 4),
                    }))
                  }
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>UDISE+ PEN (11 digits)</label>
                <input
                  type="text"
                  maxLength={11}
                  placeholder="12345678901"
                  value={form.penNumber}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      penNumber: e.target.value.replace(/\D/g, "").slice(0, 11),
                    }))
                  }
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>State Student Code</label>
                <input
                  type="text"
                  placeholder="e.g. KA-SATS-001"
                  value={form.stateStudentCode}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, stateStudentCode: e.target.value }))
                  }
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>APAAR ID (12 digits)</label>
                <input
                  type="text"
                  maxLength={12}
                  placeholder="123456789012"
                  value={form.apaarId}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      apaarId: e.target.value.replace(/\D/g, "").slice(0, 12),
                    }))
                  }
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
          </div>

          {/* Section 3: Primary Guardian Contact */}
          <div className="rounded-xl border border-border/50 bg-muted/20 p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
              3. Primary Guardian Contact
            </h3>
            <p className="text-[11px] text-muted-foreground">
              Updating contact details here keeps existing parent login accounts intact.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={labelClass}>Guardian Name</label>
                <input
                  type="text"
                  value={form.guardianName}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, guardianName: e.target.value }))
                  }
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Mobile (10 digits)</label>
                <input
                  type="tel"
                  maxLength={10}
                  value={form.guardianMobile}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      guardianMobile: e.target.value.replace(/\D/g, "").slice(0, 10),
                    }))
                  }
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Email</label>
                <input
                  type="email"
                  value={form.guardianEmail}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, guardianEmail: e.target.value }))
                  }
                  className={inputClass}
                />
              </div>
            </div>
          </div>

          {/* Section 4: Audit Note */}
          <div>
            <label className={labelClass}>Reason for Edit (Audit Log)</label>
            <input
              type="text"
              placeholder="e.g. Updated parent mobile per written request"
              value={form.editReason}
              onChange={(e) =>
                setForm((p) => ({ ...p, editReason: e.target.value }))
              }
              className={inputClass}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border/40">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-4 py-2 rounded-xl border border-border/60 bg-background text-xs font-medium text-foreground hover:bg-muted transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] text-white text-xs font-semibold hover:opacity-95 disabled:opacity-50 transition"
            >
              {saving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  Save Changes
                </>
              )}
            </button>
          </div>
        </form>
      </AppModal>
    </>
  );
}
