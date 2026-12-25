"use client";

import React, { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as AvatarPrimitive from "@radix-ui/react-avatar";
import {
  Users,
  Search,
  Filter,
  PlusCircle,
  GraduationCap,
  Briefcase,
  Eye,
  Lock,
  Edit,
  UserX,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Copy,
  KeyRound,
  ShieldCheck,
  Building2,
  Calendar,
  Download,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { ImportWizard, ExportDialog, type ExportRequestPayload } from "@/components/import-export";
import { EmployeeCodeField } from "@/components/ui/FormField";
import { previewEmployeeCodeAction } from "../actions";
import { DATASET_SCHEMAS } from "@/lib/importExportEngine";
import { downloadExportRows } from "@/lib/exportDownload";
import { commitStaffImportAction } from "../../school/import-center/actions";
import { AppModal } from "@/components/ui/AppModal";
import { Combobox, type ComboboxOption } from "@/components/forms/Combobox";
import { AddressAutofill, type AddressValue, formatAddressForStorage } from "@/components/forms/AddressAutofill";
import { DepartmentPackPicker } from "../components/DepartmentPackPicker";
import { getSoftAvatarColor, getInitials, formatTitleCase } from "@/lib/utils";
import {
  createStaff,
  updateStaff,
  confirmStaffProbation,
  offboardStaff,
  revealStaffPii,
  revealStaffEmail,
  createDepartment,
  createDesignation,
} from "../actions";

interface StaffTabProps {
  staffList: any[];
  departments: any[];
  designations: any[];
  isAuthorizedHR: boolean;
  school: any;
  teacherAllocSummary?: Record<string, { classTeacherOf: string[]; subjectCount: number }>;
  initialAction?: string | undefined;
  initialDeptId?: string | undefined;
  onRefresh?: (() => void) | undefined;
}

export function StaffTab({
  staffList,
  departments,
  designations,
  isAuthorizedHR,
  school,
  teacherAllocSummary = {},
  initialAction,
  initialDeptId,
  onRefresh,
}: StaffTabProps) {
  const router = useRouter();

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState("");
  const [deptFilter, setDeptFilter] = useState("ALL");
  const [desigFilter, setDesigFilter] = useState("ALL");
  const [trackFilter, setTrackFilter] = useState<"ALL" | "TEACHING" | "NON_TEACHING">("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "PROBATION" | "SEPARATED" | "LEGAL_HOLD">("ALL");
  const [viewMode, setViewMode] = useState<"list" | "department">("department");

  // Modals
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [editStaffTarget, setEditStaffTarget] = useState<any>(null);
  const [offboardTarget, setOffboardTarget] = useState<any>(null);
  const [manualCredentials, setManualCredentials] = useState<{
    email: string;
    tempPassword: string;
    dashboardUrl: string;
    installUrl?: string | undefined;
    roleDisplayName: string;
    smsStatus?: "sent" | "failed" | "skipped" | undefined;
    whatsappStatus?: "sent" | "failed" | "skipped" | undefined;
  } | null>(null);

  // PII reveal state
  const [revealedPii, setRevealedPii] = useState<Record<string, { pan?: string; bank?: string }>>({});
  const [revealedEmails, setRevealedEmails] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [createAttempted, setCreateAttempted] = useState(false);
  const [offboardWarning, setOffboardWarning] = useState<any>(null);
  const [codePreview, setCodePreview] = useState("TCH-2026-0001");
  const [allowCodeOverride, setAllowCodeOverride] = useState(true);

  // Staff creation form state
  const [selectedTrack, setSelectedTrack] = useState<"TEACHING" | "NON_TEACHING">("TEACHING");
  const [staffForm, setStaffForm] = useState({
    firstName: "",
    lastName: "",
    dateOfBirth: "1990-01-01",
    gender: "MALE",
    mobile: "",
    email: "",
    emergencyContact: "",
    employeeCode: "",
    departmentId: "",
    designationId: "",
    contractType: "PROBATION" as const,
    joiningDate: new Date().toISOString().slice(0, 10),
    aadhaarLast4: "",
    pan: "",
    bankName: "",
    bankAccount: "",
    bankIfsc: "",
    qualification: "",
    experience: "",
  });

  // Deep-link auto-open helper: /hr?tab=directory&action=add&dept=<id>
  const openAddStaffForDepartment = (deptId?: string) => {
    const matchedDesig = deptId
      ? designations.find((d: any) => d.departmentId === deptId)
      : undefined;
    setSelectedTrack(matchedDesig?.isTeaching ? "TEACHING" : "NON_TEACHING");
    setStaffForm({
      firstName: "",
      lastName: "",
      dateOfBirth: "1990-01-01",
      gender: "MALE",
      mobile: "",
      email: "",
      emergencyContact: "",
      employeeCode: "",
      departmentId: deptId || "",
      designationId: matchedDesig?.id || "",
      contractType: "PROBATION",
      joiningDate: new Date().toISOString().slice(0, 10),
      aadhaarLast4: "",
      pan: "",
      bankName: "",
      bankAccount: "",
      bankIfsc: "",
      qualification: "",
      experience: "",
    });
    setAddressForm({
      pincode: "",
      state: school?.state || "",
      district: "",
      city: school?.city || "",
      line1: "",
      line2: "",
    });
    setCreateAttempted(false);
    setIsCreateOpen(true);
  };

  useEffect(() => {
    if (isAuthorizedHR && initialAction === "add" && departments.length > 0) {
      openAddStaffForDepartment(initialDeptId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAction, initialDeptId, isAuthorizedHR]);

  useEffect(() => {
    if (!isCreateOpen) return;
    const desig = designations.find((d: any) => d.id === staffForm.designationId);
    const previewRole =
      selectedTrack === "TEACHING"
        ? "TEACHER"
        : desig?.mappedRole || "STAFF";
    let active = true;
    previewEmployeeCodeAction(previewRole).then((res) => {
      if (active && res.success && res.previewCode) {
        setCodePreview(res.previewCode);
        setAllowCodeOverride(res.allowManualOverride ?? true);
      }
    });
    return () => {
      active = false;
    };
  }, [isCreateOpen, selectedTrack, staffForm.designationId, designations]);

  const [addressForm, setAddressForm] = useState<AddressValue>({
    pincode: "",
    state: school?.state || "",
    district: "",
    city: school?.city || "",
    line1: "",
    line2: "",
  });

  // Edit staff form state
  const [editForm, setEditForm] = useState({
    firstName: "",
    lastName: "",
    mobile: "",
    email: "",
    address: "",
    emergencyContact: "",
    departmentId: "",
    designationId: "",
    contractType: "PERMANENT" as any,
    joiningDate: "",
    qualification: "",
    experience: "",
  });

  // Offboard form state
  const [offboardData, setOffboardData] = useState({
    separationType: "RESIGNATION" as "RESIGNATION" | "TERMINATION" | "RETIREMENT" | "OTHER",
    relievingDate: new Date().toISOString().slice(0, 10),
    separationReason: "",
    forceReassign: false,
  });

  const handleTrackChange = (track: "TEACHING" | "NON_TEACHING") => {
    if (track === selectedTrack) return;
    setSelectedTrack(track);
    setStaffForm((prev) => ({
      ...prev,
      departmentId: "",
      designationId: "",
    }));
  };

  // Track-filtered departments & designations for onboarding form
  const trackDepartments = useMemo(() => {
    const isTeaching = selectedTrack === "TEACHING";

    const filtered = departments.filter((dept) => {
      // 1. Designation-based matching: if any designation linked to this department matches track
      const deptDesignations = designations.filter((des) => des.departmentId === dept.id);
      if (deptDesignations.length > 0) {
        if (isTeaching) {
          return deptDesignations.some((des) => Boolean(des.isTeaching));
        } else {
          return deptDesignations.some((des) => !des.isTeaching);
        }
      }

      // 2. Keyword fallback for newly created departments without designations yet
      const name = (dept.name || "").toLowerCase();
      const isOperationalOrAdmin = /finance|account|human resource|\bhr\b|transport|fleet|facilit|campus|maintenance|security|\bit\b|technology|bursar/i.test(name);
      const isPureClassroomAcademic = /^(pre-primary|primary|middle school|high school|senior secondary)\s+academic\s+department$/i.test(name.trim());

      if (isTeaching) {
        if (isOperationalOrAdmin) return false;
        return /academic|teach|faculty|curriculum|primary|middle|high|secondary|kg|kindergarten|science|math|language|english|hindi|social|arts/i.test(name);
      } else {
        if (isPureClassroomAcademic) return false;
        return true;
      }
    });

    const finalList = filtered.length > 0 ? filtered : departments;
    return finalList.map((d) => ({
      value: d.id,
      label: d.name,
    }));
  }, [departments, designations, selectedTrack]);

  const trackDesignations = useMemo(() => {
    const isTeachingTarget = selectedTrack === "TEACHING";
    let list = designations.filter((d) => Boolean(d.isTeaching) === isTeachingTarget);
    if (staffForm.departmentId) {
      const filteredByDept = list.filter((d) => d.departmentId === staffForm.departmentId);
      if (filteredByDept.length > 0) list = filteredByDept;
    }
    const finalList = list.length > 0 ? list : designations;
    return finalList.map((d) => ({
      value: d.id,
      label: d.name,
      group: d.department?.name || (d.isTeaching ? "Teaching" : "Non-Teaching"),
      badge: d.mappedRole || (d.isTeaching ? "TEACHER" : "STAFF"),
    }));
  }, [designations, selectedTrack, staffForm.departmentId]);

  // Filter options for Staff list
  const deptFilterOptions: ComboboxOption[] = useMemo(() => {
    return [
      { value: "ALL", label: "All Departments" },
      ...departments.map((d) => ({ value: d.id, label: d.name })),
    ];
  }, [departments]);

  const desigFilterOptions: ComboboxOption[] = useMemo(() => {
    return [
      { value: "ALL", label: "All Designations" },
      ...designations.map((d) => ({
        value: d.id,
        label: d.name,
        badge: d.isTeaching ? "Teaching" : "Non-Teaching",
      })),
    ];
  }, [designations]);

  // Filtered staff list
  const filteredStaff = useMemo(() => {
    return staffList.filter((s) => {
      // Search
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const fName = (s.firstName || "").toLowerCase();
        const lName = (s.lastName || "").toLowerCase();
        const code = (s.employeeCode || "").toLowerCase();
        const email = (s.email || "").toLowerCase();
        const desName = (s.designation?.name || "").toLowerCase();
        const deptName = (s.department?.name || "").toLowerCase();
        const match =
          fName.includes(q) ||
          lName.includes(q) ||
          code.includes(q) ||
          email.includes(q) ||
          desName.includes(q) ||
          deptName.includes(q);
        if (!match) return false;
      }

      // Department
      if (deptFilter !== "ALL" && s.departmentId !== deptFilter) return false;

      // Designation
      if (desigFilter !== "ALL" && s.designationId !== desigFilter) return false;

      // Faculty Track
      if (trackFilter === "TEACHING" && !s.designation?.isTeaching) return false;
      if (trackFilter === "NON_TEACHING" && s.designation?.isTeaching) return false;

      // Status
      if (statusFilter === "ACTIVE" && !s.isActive) return false;
      if (statusFilter === "PROBATION" && (s.contractType !== "PROBATION" || !s.isActive)) return false;
      if (statusFilter === "SEPARATED" && s.isActive) return false;
      if (statusFilter === "LEGAL_HOLD" && !s.legalHold) return false;

      return true;
    });
  }, [staffList, searchQuery, deptFilter, desigFilter, trackFilter, statusFilter]);

  // Handlers
  const handleReveal = async (staffId: string, field: "pan" | "bank") => {
    const res = await revealStaffPii(staffId, field);
    if (res.success && res.decrypted) {
      setRevealedPii((prev) => ({
        ...prev,
        [staffId]: {
          ...prev[staffId],
          [field]: res.decrypted,
        },
      }));
    } else {
      toast.error(res.message || "Failed to reveal PII information");
    }
  };

  const handleRevealEmail = async (staffId: string) => {
    const res = await revealStaffEmail(staffId);
    if (res.success && res.email) {
      setRevealedEmails((prev) => ({
        ...prev,
        [staffId]: res.email!,
      }));
    } else {
      toast.error(res.message || "Failed to reveal email");
    }
  };

  const handleCreateStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateAttempted(true);
    if (!staffForm.departmentId || !staffForm.designationId) {
      toast.error("Please select a department and designation.");
      return;
    }

    setLoading(true);
    try {
      const combinedAddress = formatAddressForStorage(addressForm);
      const res = await createStaff({
        ...staffForm,
        address: combinedAddress,
        state: addressForm.state || undefined,
        district: addressForm.district || undefined,
        pincode: addressForm.pincode || undefined,
      });
      setLoading(false);

      if (res.success) {
        const assignedRole = (res as any).assignedRole || "STAFF";
        const creds = (res as any).credentials;
        const delivery = (res as any).delivery;
        if (creds) {
          setManualCredentials({
            ...creds,
            smsStatus: delivery?.sms,
            whatsappStatus: delivery?.whatsapp,
          });
        }
        if ((res as any).warning && creds) {
          toast.warning(
            `Staff onboarded with role ${assignedRole}! SMS/WhatsApp not delivered — share credentials & app link manually.`,
            { duration: 6000 }
          );
        } else {
          toast.success(
            `Staff onboarded successfully! Assigned role: ${assignedRole}`,
            { duration: 5000 }
          );
        }
        setIsCreateOpen(false);
        setCreateAttempted(false);
        router.refresh();
        onRefresh?.();
      } else {
        toast.error(res.message || "Failed to create staff profile");
      }
    } catch (err: any) {
      setLoading(false);
      toast.error(err?.message || "Failed to create staff profile");
    }
  };

  const handleEditStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editStaffTarget) return;
    setLoading(true);
    const res = await updateStaff(editStaffTarget.id, editForm);
    setLoading(false);
    if (res.success) {
      toast.success("Staff profile updated successfully!");
      setEditStaffTarget(null);
      router.refresh();
      onRefresh?.();
    } else {
      toast.error(res.message || "Failed to update staff profile");
    }
  };

  const handleConfirmProbation = async (staffId: string, name: string) => {
    if (!confirm(`Confirm probation for ${name}? This will mark their contract as permanent.`)) return;
    setLoading(true);
    const res = await confirmStaffProbation(staffId);
    setLoading(false);
    if (res.success) {
      toast.success("Staff probation confirmed successfully!");
      router.refresh();
      onRefresh?.();
    } else {
      toast.error(res.message || "Failed to confirm probation");
    }
  };

  const handleOffboardStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offboardTarget) return;
    setLoading(true);
    const res = await offboardStaff(offboardTarget.id, offboardData);
    setLoading(false);
    if (!res.success) {
      if (res.requiresReassignment) {
        setOffboardWarning(res);
      } else {
        toast.error(res.message || "Offboarding failed");
      }
    } else {
      toast.success("Staff member offboarded successfully.");
      setOffboardTarget(null);
      setOffboardWarning(null);
      router.refresh();
      onRefresh?.();
    }
  };

  // Inline department creation from Combobox
  const handleInlineCreateDept = async (name: string) => {
    const res = await createDepartment(name);
    if (res.success && res.department) {
      toast.success(`Department "${name}" created!`);
      router.refresh();
      setStaffForm((prev) => ({ ...prev, departmentId: res.department.id }));
    } else {
      toast.error(res.message || "Failed to create department");
    }
  };

  // Inline designation creation from Combobox
  const handleInlineCreateDesig = async (name: string) => {
    if (!staffForm.departmentId) {
      toast.error("Please pick a department before adding a designation.");
      return;
    }
    const res = await createDesignation({
      name,
      departmentId: staffForm.departmentId,
      isTeaching: selectedTrack === "TEACHING",
      mappedRole: selectedTrack === "TEACHING" ? "TEACHER" : "STAFF",
    });
    if (res.success && res.designation) {
      toast.success(`Designation "${name}" created!`);
      router.refresh();
      setStaffForm((prev) => ({ ...prev, designationId: res.designation.id }));
    } else {
      toast.error(res.message || "Failed to create designation");
    }
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    deptFilter !== "ALL" ||
    desigFilter !== "ALL" ||
    trackFilter !== "ALL";

  const clearAllFilters = () => {
    setSearchQuery("");
    setDeptFilter("ALL");
    setDesigFilter("ALL");
    setTrackFilter("ALL");
  };

  return (
    <div className="space-y-5">
      {/* Compact Apple HIG KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" aria-hidden="true" />
            <span>Total Staff</span>
          </div>
          <p className="text-2xl font-bold mt-1 text-foreground tabular-nums tracking-tight">{staffList.length}</p>
        </div>
        <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            <span>Active</span>
          </div>
          <p className="text-2xl font-bold mt-1 text-foreground tabular-nums tracking-tight">
            {staffList.filter((s) => s.isActive).length}
          </p>
        </div>
        <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500" aria-hidden="true" />
            <span>Teaching Faculty</span>
          </div>
          <p className="text-2xl font-bold mt-1 text-foreground tabular-nums tracking-tight">
            {staffList.filter((s) => s.designation?.isTeaching && s.isActive).length}
          </p>
        </div>
        <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-hidden="true" />
            <span>On Probation</span>
          </div>
          <p className="text-2xl font-bold mt-1 text-foreground tabular-nums tracking-tight">
            {staffList.filter((s) => s.contractType === "PROBATION" && s.isActive).length}
          </p>
        </div>
      </div>

      {/* Unified 2-Row Frosted Toolbar Card (Zero Gap, Uniform h-9) */}
      <div className="rounded-2xl border border-border/60 bg-card/95 backdrop-blur-sm p-3.5 space-y-3 shadow-xs">
        {/* Row 1: Search left + Actions right */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-0 max-w-md">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search staff by name, code, or role..."
              className="w-full h-9 pl-9 pr-3 text-xs rounded-xl border border-border/60 bg-muted/40 hover:bg-muted/60 focus:bg-background text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/20 focus:border-primary outline-hidden transition"
            />
          </div>

          {isAuthorizedHR && (
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium border border-border/60 bg-muted/30 hover:bg-muted/60 text-foreground transition"
              >
                <Upload className="w-3.5 h-3.5 text-muted-foreground" />
                Import
              </button>
              <button
                type="button"
                onClick={() => setExportOpen(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium border border-border/60 bg-muted/30 hover:bg-muted/60 text-foreground transition"
              >
                <Download className="w-3.5 h-3.5 text-muted-foreground" />
                Export
              </button>
              <button
                type="button"
                onClick={() => {
                  setStaffForm({
                    firstName: "",
                    lastName: "",
                    dateOfBirth: "1990-01-01",
                    gender: "MALE",
                    mobile: "",
                    email: "",
                    emergencyContact: "",
                    employeeCode: "",
                    departmentId: "",
                    designationId: "",
                    contractType: "PROBATION",
                    joiningDate: new Date().toISOString().slice(0, 10),
                    aadhaarLast4: "",
                    pan: "",
                    bankName: "",
                    bankAccount: "",
                    bankIfsc: "",
                    qualification: "",
                    experience: "",
                  });
                  setAddressForm({
                    pincode: "",
                    state: school?.state || "",
                    district: "",
                    city: school?.city || "",
                    line1: "",
                    line2: "",
                  });
                  setCreateAttempted(false);
                  setIsCreateOpen(true);
                }}
                data-tour-id="cta-onboard-staff"
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-[0.98] text-white text-xs font-semibold transition shadow-xs"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                Onboard Staff
              </button>
            </div>
          )}
        </div>

        {/* Row 2: Track + Department + Designation left | View Toggle + Count right */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2.5 border-t border-border/40">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="inline-flex h-9 items-center p-0.5 bg-muted/50 border border-border/50 rounded-xl">
              {(["ALL", "TEACHING", "NON_TEACHING"] as const).map((track) => (
                <button
                  key={track}
                  type="button"
                  onClick={() => setTrackFilter(track)}
                  className={`h-full px-2.5 text-xs font-medium rounded-[10px] transition ${
                    trackFilter === track
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {track === "ALL" ? "All Faculty" : track === "TEACHING" ? "Teaching" : "Non-Teaching"}
                </button>
              ))}
            </div>

            <div className="w-40 sm:w-44">
              <Combobox
                options={deptFilterOptions}
                value={deptFilter}
                onChange={setDeptFilter}
                placeholder="Department..."
                clearable={false}
              />
            </div>

            <div className="w-40 sm:w-44">
              <Combobox
                options={desigFilterOptions}
                value={desigFilter}
                onChange={setDesigFilter}
                placeholder="Designation..."
                clearable={false}
              />
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="h-9 px-2.5 rounded-xl text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 transition"
              >
                Clear filters
              </button>
            )}
          </div>

          {departments.length > 0 && (
            <div className="flex items-center justify-between lg:justify-end gap-3 shrink-0">
              <span className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                {departments.length} depts · {filteredStaff.length} staff
              </span>
              <div className="inline-flex h-9 items-center rounded-xl border border-border/50 bg-muted/50 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode("department")}
                  className={`h-full px-2.5 rounded-[10px] text-xs font-medium transition ${
                    viewMode === "department"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  By Department
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  className={`h-full px-2.5 rounded-[10px] text-xs font-medium transition ${
                    viewMode === "list"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  All Staff
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Empty-state Quick-Start Department Packs */}
      {isAuthorizedHR && departments.length === 0 && (
        <DepartmentPackPicker
          existingDepartmentNames={[]}
          onSeeded={() => {
            router.refresh();
            onRefresh?.();
          }}
        />
      )}

      {/* Department-Grouped Card View */}
      {viewMode === "department" && departments.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {departments
            .filter((d) => deptFilter === "ALL" || d.id === deptFilter)
            .map((dept) => {
              const deptStaff = filteredStaff.filter(
                (s) => s.departmentId === dept.id || s.department?.id === dept.id,
              );
              const deptRoles = designations.filter(
                (dg) => dg.departmentId === dept.id,
              );
              return (
                <div
                  key={dept.id}
                  className="rounded-2xl border border-border/50 bg-card p-4 space-y-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-3 border-b border-border/30 pb-2.5">
                    <div>
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-[#007AFF] dark:text-[#0A84FF]" />
                        <h4 className="text-sm font-semibold text-foreground">
                          {dept.name}
                        </h4>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground">
                          {deptStaff.length}
                        </span>
                      </div>
                      {deptRoles.length > 0 && (
                        <p className="text-[10px] text-muted-foreground mt-1">
                          Roles: {deptRoles.map((r) => r.name).join(" · ")}
                        </p>
                      )}
                    </div>
                    {isAuthorizedHR && (
                      <button
                        type="button"
                        onClick={() => openAddStaffForDepartment(dept.id)}
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#007AFF]/10 text-[#007AFF] dark:text-[#0A84FF] hover:bg-[#007AFF]/15 text-[11px] font-semibold transition"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        Add Staff
                      </button>
                    )}
                  </div>

                  {deptStaff.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground py-2">
                      No staff added to {dept.name} yet.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {deptStaff.slice(0, 6).map((s) => {
                        const name =
                          `${s.firstName || ""} ${s.lastName || ""}`.trim() ||
                          "Staff Member";
                        return (
                          <div
                            key={s.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-muted/25 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-foreground truncate">
                                {name}
                              </div>
                              <div className="text-[10px] text-muted-foreground truncate">
                                {s.designation?.name || "Staff"} ·{" "}
                                <span className="font-mono">{s.employeeCode}</span>
                              </div>
                            </div>
                            <Link
                              href={`/hr/staff/${s.id}`}
                              className="text-[10px] font-semibold text-[#007AFF] dark:text-[#0A84FF] hover:underline shrink-0"
                            >
                              View →
                            </Link>
                          </div>
                        );
                      })}
                      {deptStaff.length > 6 && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeptFilter(dept.id);
                            setViewMode("list");
                          }}
                          className="text-[11px] font-semibold text-[#007AFF] dark:text-[#0A84FF] pt-1"
                        >
                          View all {deptStaff.length} in table →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      )}

      {/* Staff Mobile Inset Grouped List (< md) + Desktop Table (>= md) */}
      <div className={`bg-card rounded-2xl border border-border/60 shadow-xs overflow-hidden ${viewMode === "department" && departments.length > 0 ? "hidden" : ""}`}>
        {/* Mobile iOS Inset Grouped List */}
        <div className="md:hidden divide-y divide-border/50">
          {filteredStaff.length === 0 ? (
            <div className="py-12 px-4 text-center text-muted-foreground">
              <Users className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="font-medium text-sm">No staff members match these filters.</p>
            </div>
          ) : (
            filteredStaff.map((s) => {
              const fullName = `${s.firstName || ""} ${s.lastName || ""}`.trim() || "Staff Member";
              const avatarClass = getSoftAvatarColor(fullName);
              const initials = getInitials(fullName);
              const isTeaching = Boolean(s.designation?.isTeaching);
              return (
                <div key={s.id} className="p-3.5 flex items-center gap-3 hover:bg-muted/30 transition-colors">
                  <AvatarPrimitive.Root className="relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full">
                    <AvatarPrimitive.Fallback className={`flex h-full w-full items-center justify-center font-semibold text-xs ${avatarClass}`}>
                      {initials}
                    </AvatarPrimitive.Fallback>
                  </AvatarPrimitive.Root>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={`/hr/staff/${s.id}`} className="font-semibold text-sm text-foreground truncate hover:text-primary">
                        {fullName}
                      </Link>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground shrink-0">
                        <span className={`w-1.5 h-1.5 rounded-full ${s.isActive ? "bg-emerald-500" : "bg-rose-500"}`} />
                        {s.isActive ? "Active" : "Separated"}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {s.designation?.name || "Staff"} · {isTeaching ? "Teaching" : "Non-Teaching"}
                    </p>
                    <p className="text-[10px] font-mono text-muted-foreground/80 truncate">
                      {s.employeeCode}{s.email ? ` · ${revealedEmails[s.id] || s.email}` : ""}
                    </p>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Spacious Apple HIG Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-border/50 bg-muted/30 text-[11px] font-medium text-muted-foreground">
                <th className="py-3 px-4">Staff Member</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Designation</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Records</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {filteredStaff.map((s) => {
                const fullName = `${s.firstName || ""} ${s.lastName || ""}`.trim() || "Staff Member";
                const isTeaching = Boolean(s.designation?.isTeaching);
                const avatarClass = getSoftAvatarColor(fullName);
                const initials = getInitials(fullName);
                const desigLabel = s.designation?.name || "Staff";
                const mappedRoleTitle = s.designation?.mappedRole
                  ? formatTitleCase(s.designation.mappedRole)
                  : "";
                const showSubRole =
                  mappedRoleTitle &&
                  !desigLabel.toLowerCase().includes(mappedRoleTitle.toLowerCase());

                return (
                  <tr
                    key={s.id}
                    className="hover:bg-muted/35 transition-colors group"
                  >
                    {/* Staff Person (soft monogram avatar + no orphan bullet) */}
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <AvatarPrimitive.Root className="relative flex h-9 w-9 shrink-0 overflow-hidden rounded-full">
                          <AvatarPrimitive.Fallback className={`flex h-full w-full items-center justify-center font-semibold text-xs ${avatarClass}`}>
                            {initials}
                          </AvatarPrimitive.Fallback>
                        </AvatarPrimitive.Root>
                        <div className="min-w-0">
                          <div className="font-semibold text-foreground text-[13px] truncate">
                            {fullName}
                          </div>
                          <div className="text-[11px] text-muted-foreground font-mono flex items-center gap-1.5 flex-wrap">
                            <span>{s.employeeCode}</span>
                            {s.email && (
                              <span className="inline-flex items-center gap-1">
                                <span aria-hidden="true">·</span>
                                <span>{revealedEmails[s.id] || s.email}</span>
                                {isAuthorizedHR && !revealedEmails[s.id] && (
                                  <button
                                    type="button"
                                    onClick={() => handleRevealEmail(s.id)}
                                    className="text-muted-foreground/70 hover:text-foreground p-0.5 rounded transition-colors"
                                    aria-label={`Reveal email for ${fullName}`}
                                    title="Reveal full email"
                                  >
                                    <Eye className="w-3 h-3" />
                                  </button>
                                )}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Department & Track (calm typographic hierarchy + subtle allocation micro-pills) */}
                    <td className="py-3 px-4">
                      <div className="flex flex-col gap-1">
                        <div className="text-xs text-foreground truncate">
                          <span className="font-medium">{s.department?.name || "General"}</span>
                          <span className="text-muted-foreground"> · {isTeaching ? "Teaching" : "Non-Teaching"}</span>
                        </div>

                        {s.userId && teacherAllocSummary[s.userId] && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {teacherAllocSummary[s.userId]!.classTeacherOf?.length > 0 && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                                CT: {teacherAllocSummary[s.userId]!.classTeacherOf.join(", ")}
                              </span>
                            )}
                            {teacherAllocSummary[s.userId]!.subjectCount > 0 && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-muted text-muted-foreground border border-border/50">
                                {teacherAllocSummary[s.userId]!.subjectCount} {teacherAllocSummary[s.userId]!.subjectCount === 1 ? "subject" : "subjects"}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </td>

                    {/* Designation (Title Case, omit redundant role repetition) */}
                    <td className="py-3 px-4">
                      <div className="font-medium text-foreground">
                        {desigLabel}
                      </div>
                      {showSubRole && (
                        <span className="text-[11px] text-muted-foreground">
                          {mappedRoleTitle}
                        </span>
                      )}
                    </td>

                    {/* Status & Contract (6px dot + Title Case) */}
                    <td className="py-3 px-4">
                      <div className="space-y-0.5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                          <span className={`w-1.5 h-1.5 rounded-full ${s.isActive ? "bg-emerald-500" : "bg-rose-500"}`} />
                          {s.isActive ? "Active" : "Separated"}
                        </span>
                        <div className="text-[11px] text-muted-foreground">
                          {s.contractType === "PROBATION" ? (
                            <span className="text-amber-600 dark:text-amber-400 font-medium">Probation</span>
                          ) : (
                            formatTitleCase(s.contractType || "Permanent")
                          )}
                        </div>
                      </div>
                    </td>

                    {/* Statutory PII (single compact hairline row) */}
                    <td className="py-3 px-4">
                      <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-border/50 bg-muted/25 text-[10px] text-muted-foreground">
                        <Lock className="w-3 h-3 shrink-0 opacity-75" />
                        <button
                          type="button"
                          onClick={() => handleReveal(s.id, "pan")}
                          className="hover:text-foreground transition font-medium"
                          title="Click to reveal encrypted PAN"
                        >
                          {revealedPii[s.id]?.pan ? revealedPii[s.id]!.pan : "PAN"}
                        </button>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => handleReveal(s.id, "bank")}
                          className="hover:text-foreground transition font-medium"
                          title="Click to reveal encrypted Bank Account"
                        >
                          {revealedPii[s.id]?.bank ? revealedPii[s.id]!.bank : "Bank"}
                        </button>
                      </div>
                    </td>

                    {/* Quiet Ghost Actions */}
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-0.5 opacity-75 group-hover:opacity-100 transition-opacity">
                        <Link
                          href={`/hr/staff/${s.id}`}
                          className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                          aria-label={`View profile for ${fullName}`}
                          title="View Staff 360"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </Link>

                        {isAuthorizedHR && s.isActive && (
                          <>
                            {s.contractType === "PROBATION" && (
                              <button
                                type="button"
                                onClick={() => handleConfirmProbation(s.id, fullName)}
                                className="p-1.5 rounded-lg text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 transition-colors"
                                aria-label={`Confirm probation for ${fullName}`}
                                title="Confirm probation to permanent"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditStaffTarget(s);
                                setEditForm({
                                  firstName: s.firstName || "",
                                  lastName: s.lastName || "",
                                  mobile: s.mobile || "",
                                  email: "",
                                  address: "",
                                  emergencyContact: "",
                                  departmentId: s.departmentId || "",
                                  designationId: s.designationId || "",
                                  contractType: s.contractType || "PERMANENT",
                                  joiningDate: s.joiningDate
                                    ? new Date(s.joiningDate).toISOString().slice(0, 10)
                                    : "",
                                  qualification: s.qualification || "",
                                  experience: s.experience || "",
                                });
                              }}
                              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                              aria-label={`Edit ${fullName}`}
                              title="Edit profile"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOffboardTarget(s);
                                setOffboardData({
                                  separationType: "RESIGNATION",
                                  relievingDate: new Date().toISOString().slice(0, 10),
                                  separationReason: "",
                                  forceReassign: false,
                                });
                              }}
                              className="p-1.5 rounded-lg text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                              aria-label={`Offboard ${fullName}`}
                              title="Offboard staff member"
                            >
                              <UserX className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredStaff.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-muted-foreground">
                    <Users className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    <p className="font-medium text-sm">No staff members match these filters.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ─── ONBOARD STAFF MODAL (AppModal size="4xl") ───────────────────────── */}
      <AppModal
        open={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        size="4xl"
        title={
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-primary/10 text-primary">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <span className="font-bold text-base sm:text-lg">Onboard Staff Member</span>
              <p className="text-xs font-normal text-gray-500 dark:text-gray-400 mt-0.5">
                Categorized faculty track onboarding with online postal PIN code address verification.
              </p>
            </div>
          </div>
        }
      >
        <form onSubmit={handleCreateStaffSubmit} className="space-y-5 text-xs pt-1">
          {/* Track Selection Cards (Law L11 & Surface 8) */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2">
              Select Staff Faculty Track
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => handleTrackChange("TEACHING")}
                className={`p-3.5 rounded-2xl border text-left flex items-start gap-3.5 transition-all ${
                  selectedTrack === "TEACHING"
                    ? "border-primary bg-primary/5 dark:bg-primary/10 ring-2 ring-primary/20 shadow-xs"
                    : "border-gray-200 dark:border-border/40 hover:border-gray-300 dark:hover:border-border/40 bg-white dark:bg-card"
                }`}
              >
                <div className={`p-2.5 rounded-xl shrink-0 ${selectedTrack === "TEACHING" ? "bg-primary text-white" : "bg-slate-100/80 dark:bg-white/[0.04] dark:bg-muted/60 text-gray-500"}`}>
                  <GraduationCap className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-bold text-sm text-gray-900 dark:text-white">Teaching Faculty</div>
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                    Subject teachers, class teachers, coordinators, and academic HODs
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleTrackChange("NON_TEACHING")}
                className={`p-3.5 rounded-2xl border text-left flex items-start gap-3.5 transition-all ${
                  selectedTrack === "NON_TEACHING"
                    ? "border-primary bg-primary/5 dark:bg-primary/10 ring-2 ring-primary/20 shadow-xs"
                    : "border-gray-200 dark:border-border/40 hover:border-gray-300 dark:hover:border-border/40 bg-white dark:bg-card"
                }`}
              >
                <div className={`p-2.5 rounded-xl shrink-0 ${selectedTrack === "NON_TEACHING" ? "bg-primary text-white" : "bg-slate-100/80 dark:bg-white/[0.04] dark:bg-muted/60 text-gray-500"}`}>
                  <Briefcase className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-bold text-sm text-gray-900 dark:text-white">Administrative & Support</div>
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                    Finance, HR, IT, library, transport, security, and campus maintenance
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* Department & Designation Comboboxes */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                Department <span className="text-rose-500">*</span>
              </label>
              <Combobox
                options={trackDepartments}
                value={staffForm.departmentId}
                onChange={(deptId) => setStaffForm({ ...staffForm, departmentId: deptId, designationId: "" })}
                placeholder={selectedTrack === "TEACHING" ? "Choose Academic Department..." : "Choose Administrative Department..."}
                searchPlaceholder="Search departments..."
                allowCreate={true}
                createLabel="Create new Department"
                onCreateNew={handleInlineCreateDept}
                clearable={false}
              />
              {createAttempted && !staffForm.departmentId && (
                <p className="text-[11px] text-rose-500 font-semibold mt-1">Please select a department</p>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                Designation <span className="text-rose-500">*</span>
              </label>
              <Combobox
                options={trackDesignations}
                value={staffForm.designationId}
                onChange={(desigId) => setStaffForm({ ...staffForm, designationId: desigId })}
                placeholder={selectedTrack === "TEACHING" ? "Choose Academic Designation..." : "Choose Administrative Designation..."}
                searchPlaceholder="Search designations..."
                allowCreate={true}
                createLabel="Create new Designation"
                onCreateNew={handleInlineCreateDesig}
                clearable={false}
              />
              {createAttempted && !staffForm.designationId && (
                <p className="text-[11px] text-rose-500 font-semibold mt-1">Please select a designation</p>
              )}
            </div>
          </div>

          {/* Personal Information (3 Columns) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                First Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={staffForm.firstName}
                onChange={(e) => setStaffForm({ ...staffForm, firstName: e.target.value })}
                placeholder="e.g. Priya"
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Last Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={staffForm.lastName}
                onChange={(e) => setStaffForm({ ...staffForm, lastName: e.target.value })}
                placeholder="e.g. Sharma"
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <EmployeeCodeField
                id="staff-employee-code"
                label="Employee Code"
                value={staffForm.employeeCode}
                onChange={(next) => setStaffForm({ ...staffForm, employeeCode: next })}
                previewCode={codePreview}
                allowManualOverride={allowCodeOverride}
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Email Address <span className="text-rose-500">*</span>
              </label>
              <input
                type="email"
                required
                value={staffForm.email}
                onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })}
                placeholder="priya.sharma@school.edu"
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Mobile Number <span className="text-rose-500">*</span>
              </label>
              <input
                type="tel"
                required
                value={staffForm.mobile}
                onChange={(e) => setStaffForm({ ...staffForm, mobile: e.target.value })}
                placeholder="9876543210"
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Joining Date
              </label>
              <input
                type="date"
                value={staffForm.joiningDate}
                onChange={(e) => setStaffForm({ ...staffForm, joiningDate: e.target.value })}
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>
          </div>

          {/* Address Block via AddressAutofill (Surface 9) */}
          <div className="p-4 rounded-2xl bg-slate-100/80 dark:bg-white/[0.04] dark:bg-muted/30 border border-gray-200 dark:border-border/40 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-xs uppercase tracking-wider text-gray-700 dark:text-gray-300">
                Residential Address & Geographical Location
              </h4>
              <span className="text-[11px] text-gray-400 hidden sm:inline">
                Instant online postal address resolution from India Post
              </span>
            </div>
            <AddressAutofill
              value={addressForm}
              onChange={setAddressForm}
              required={false}
            />
          </div>

          {/* Personal, Qualification & Contact Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Date of Birth
              </label>
              <input
                type="date"
                value={staffForm.dateOfBirth}
                onChange={(e) => setStaffForm({ ...staffForm, dateOfBirth: e.target.value })}
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Gender
              </label>
              <select
                value={staffForm.gender}
                onChange={(e) => setStaffForm({ ...staffForm, gender: e.target.value as any })}
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              >
                <option value="MALE">Male</option>
                <option value="FEMALE">Female</option>
                <option value="OTHER">Other</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Contract Type
              </label>
              <select
                value={staffForm.contractType}
                onChange={(e) => setStaffForm({ ...staffForm, contractType: e.target.value as any })}
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              >
                <option value="PROBATION">Probation</option>
                <option value="PERMANENT">Permanent</option>
                <option value="CONTRACTUAL">Contractual</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Emergency Contact
              </label>
              <input
                type="text"
                value={staffForm.emergencyContact}
                onChange={(e) => setStaffForm({ ...staffForm, emergencyContact: e.target.value })}
                placeholder="+91 98XXXXXXXX"
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Qualification
              </label>
              <input
                type="text"
                value={staffForm.qualification}
                onChange={(e) => setStaffForm({ ...staffForm, qualification: e.target.value })}
                placeholder="M.Sc, B.Ed, CTET"
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Prior Experience
              </label>
              <input
                type="text"
                value={staffForm.experience}
                onChange={(e) => setStaffForm({ ...staffForm, experience: e.target.value })}
                placeholder="e.g. 5 Years"
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>
          </div>

          {/* Statutory PII (Aadhaar last 4, PAN, Bank, IFSC) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Aadhaar Last 4 (Optional)
              </label>
              <input
                type="text"
                maxLength={4}
                value={staffForm.aadhaarLast4}
                onChange={(e) => setStaffForm({ ...staffForm, aadhaarLast4: e.target.value.replace(/\D/g, "") })}
                placeholder="1234"
                className="w-full h-10 px-3 text-xs md:text-sm font-mono rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                PAN Number
              </label>
              <input
                type="text"
                maxLength={10}
                value={staffForm.pan}
                onChange={(e) => setStaffForm({ ...staffForm, pan: e.target.value.toUpperCase() })}
                placeholder="ABCDE1234F"
                className="w-full h-10 px-3 text-xs md:text-sm font-mono rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Bank Name
              </label>
              <input
                type="text"
                value={staffForm.bankName}
                onChange={(e) => setStaffForm({ ...staffForm, bankName: e.target.value })}
                placeholder="State Bank of India"
                className="w-full h-10 px-3 text-xs md:text-sm rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                Account Number
              </label>
              <input
                type="text"
                value={staffForm.bankAccount}
                onChange={(e) => setStaffForm({ ...staffForm, bankAccount: e.target.value })}
                placeholder="Account number"
                className="w-full h-10 px-3 text-xs md:text-sm font-mono rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                IFSC Code
              </label>
              <input
                type="text"
                maxLength={11}
                value={staffForm.bankIfsc}
                onChange={(e) => setStaffForm({ ...staffForm, bankIfsc: e.target.value.toUpperCase() })}
                placeholder="SBIN0001234"
                className="w-full h-10 px-3 text-xs md:text-sm font-mono rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card text-gray-900 dark:text-gray-100 outline-hidden focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-gray-100 dark:border-border/40">
            <button
              type="button"
              onClick={() => setIsCreateOpen(false)}
              className="px-4 py-2.5 rounded-xl border border-gray-300 dark:border-border/40 text-xs font-bold hover:bg-slate-100/80 dark:bg-white/[0.04] dark:hover:bg-muted/60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2.5 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 disabled:opacity-50 transition-all shadow-md"
            >
              {loading ? "Onboarding..." : "Confirm & Onboard Staff"}
            </button>
          </div>
        </form>
      </AppModal>

      {/* ─── EDIT STAFF MODAL (AppModal size="lg") ─────────────────────────── */}
      <AppModal
        open={!!editStaffTarget}
        onClose={() => setEditStaffTarget(null)}
        size="lg"
        title="Edit Staff Member"
        description="Update profile details, contact information, and role designation."
      >
        <form onSubmit={handleEditStaffSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase text-gray-400 mb-1">First Name</label>
              <input
                type="text"
                required
                value={editForm.firstName}
                onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })}
                className="w-full h-10 px-3 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-gray-400 mb-1">Last Name</label>
              <input
                type="text"
                required
                value={editForm.lastName}
                onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })}
                className="w-full h-10 px-3 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase text-gray-400 mb-1">Mobile</label>
              <input
                type="tel"
                value={editForm.mobile}
                onChange={(e) => setEditForm({ ...editForm, mobile: e.target.value })}
                className="w-full h-10 px-3 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-gray-400 mb-1">Qualification</label>
              <input
                type="text"
                value={editForm.qualification}
                onChange={(e) => setEditForm({ ...editForm, qualification: e.target.value })}
                className="w-full h-10 px-3 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-gray-100 dark:border-border/40">
            <button
              type="button"
              onClick={() => setEditStaffTarget(null)}
              className="px-4 py-2 rounded-xl border text-xs font-bold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 rounded-xl bg-primary text-white text-xs font-bold"
            >
              {loading ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </form>
      </AppModal>

      {/* ─── OFFBOARD STAFF MODAL (AppModal size="md") ──────────────────────── */}
      <AppModal
        open={!!offboardTarget}
        onClose={() => {
          setOffboardTarget(null);
          setOffboardWarning(null);
        }}
        size="md"
        title="Offboard Staff Member"
        description="Formal separation and reassignment of active teaching and administrative responsibilities."
      >
        <form onSubmit={handleOffboardStaffSubmit} className="space-y-4 text-xs">
          {offboardWarning && (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-300 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <div>
                <p className="font-bold">Active responsibilities found:</p>
                <p className="mt-0.5">{offboardWarning.message}</p>
                <label className="flex items-center gap-2 mt-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={offboardData.forceReassign}
                    onChange={(e) => setOffboardData({ ...offboardData, forceReassign: e.target.checked })}
                    className="rounded"
                  />
                  <span>Reassign responsibilities and proceed with offboarding</span>
                </label>
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold uppercase text-gray-400 mb-1">Separation Type</label>
            <select
              value={offboardData.separationType}
              onChange={(e) => setOffboardData({ ...offboardData, separationType: e.target.value as any })}
              className="w-full h-10 px-3 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card"
            >
              <option value="RESIGNATION">Resignation</option>
              <option value="TERMINATION">Termination</option>
              <option value="RETIREMENT">Retirement</option>
              <option value="OTHER">Other</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-gray-400 mb-1">Relieving Date</label>
            <input
              type="date"
              value={offboardData.relievingDate}
              onChange={(e) => setOffboardData({ ...offboardData, relievingDate: e.target.value })}
              className="w-full h-10 px-3 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-gray-400 mb-1">Reason / Remarks</label>
            <textarea
              rows={3}
              value={offboardData.separationReason}
              onChange={(e) => setOffboardData({ ...offboardData, separationReason: e.target.value })}
              placeholder="Provide reason for separation..."
              className="w-full p-2.5 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-card"
            />
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-gray-100 dark:border-border/40">
            <button
              type="button"
              onClick={() => {
                setOffboardTarget(null);
                setOffboardWarning(null);
              }}
              className="px-4 py-2 rounded-xl border text-xs font-bold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700"
            >
              {loading ? "Processing..." : "Confirm Offboarding"}
            </button>
          </div>
        </form>
      </AppModal>

      {/* Onboarding credentials & delivery confirmation modal */}
      {manualCredentials && (
        <AppModal
          open={!!manualCredentials}
          onClose={() => setManualCredentials(null)}
          size="sm"
          title="Staff Credentials & App Install Link"
          description="One-time onboarding pass. Share securely if SMS/WhatsApp delivery is pending or unconfigured."
        >
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-2">
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                  manualCredentials.smsStatus === "sent"
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    : manualCredentials.smsStatus === "failed"
                      ? "bg-rose-500/15 text-rose-500"
                      : "bg-muted text-muted-foreground"
                }`}
              >
                SMS: {manualCredentials.smsStatus || "skipped"}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                  manualCredentials.whatsappStatus === "sent"
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    : manualCredentials.whatsappStatus === "failed"
                      ? "bg-rose-500/15 text-rose-500"
                      : "bg-muted text-muted-foreground"
                }`}
              >
                WhatsApp: {manualCredentials.whatsappStatus || "skipped"}
              </span>
            </div>
            <div className="p-3 bg-slate-100/80 dark:bg-white/[0.04] dark:bg-muted/60 rounded-xl space-y-1 font-mono break-all">
              <div><span className="text-gray-400">Email:</span> {manualCredentials.email}</div>
              <div><span className="text-gray-400">Password:</span> <span className="font-bold text-primary">{manualCredentials.tempPassword}</span></div>
              <div><span className="text-gray-400">Role:</span> {manualCredentials.roleDisplayName}</div>
              <div>
                <span className="text-gray-400">App Link:</span>{" "}
                {manualCredentials.installUrl || `${window.location.origin}${manualCredentials.dashboardUrl}?install=1`}
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  const appLink =
                    manualCredentials.installUrl ||
                    `${window.location.origin}${manualCredentials.dashboardUrl}?install=1`;
                  navigator.clipboard.writeText(
                    `SchoolMitra Onboarding:\nRole: ${manualCredentials.roleDisplayName}\nEmail: ${manualCredentials.email}\nTemporary Password: ${manualCredentials.tempPassword}\nInstall & Open App: ${appLink}`
                  );
                  toast.success("Login & app link copied to clipboard!");
                  setManualCredentials(null);
                }}
                className="flex items-center gap-1.5 px-4 py-2 bg-primary text-white rounded-xl text-xs font-bold"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Login &amp; App Link
              </button>
            </div>
          </div>
        </AppModal>
      )}
      <ImportWizard
        open={importOpen}
        onOpenChange={setImportOpen}
        datasetKey="STAFF"
        onExecuteImport={async (validRows) => {
          const res = await commitStaffImportAction(validRows, { resilient: true });
          if (!res.success && res.createdCount === 0) {
            throw new Error(res.errors?.[0] || res.message || "Staff import failed");
          }
          onRefresh?.();
          router.refresh();
          return {
            importedCount: res.createdCount,
            message: res.message || `Imported ${res.createdCount} staff records.`,
          };
        }}
      />

      <ExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        datasetKey="STAFF"
        filteredCount={filteredStaff.length}
        totalCount={staffList.length}
        onConfirm={async (payload: ExportRequestPayload) => {
          const source = payload.scope === "filtered" ? filteredStaff : staffList;
          const rows = source
            .filter((s) => {
              if (payload.scope !== "dateRange") return true;
              const jDate = s.joiningDate ? String(s.joiningDate).slice(0, 10) : "";
              if (!jDate) return false;
              if (payload.dateFrom && jDate < payload.dateFrom) return false;
              if (payload.dateTo && jDate > payload.dateTo) return false;
              return true;
            })
            .map((s) => ({
              employee_code: s.employeeCode || "",
              first_name: s.firstName || "",
              last_name: s.lastName || "",
              email: s.email || "",
              mobile: s.mobile || "",
              gender: s.gender || "",
              department: s.departmentName || "",
              designation: s.designationName || "",
              joining_date: s.joiningDate ? String(s.joiningDate).slice(0, 10) : "",
              contract_type: s.contractType || "",
              role: s.role || "",
            }));
          const schema = DATASET_SCHEMAS.STAFF;
          const cols = payload.columns.map((key) => ({
            key,
            label: schema.columns.find((c) => c.key === key)?.label || key,
          }));
          await downloadExportRows({
            rows,
            columns: cols,
            format: payload.format,
            fileName: `staff-directory-${new Date().toISOString().slice(0, 10)}`,
            sheetName: "Staff Directory",
            title: "Staff Directory Export",
          });
          toast.success(`Exported ${rows.length} staff records (${payload.format})`);
        }}
      />
    </div>
  );
}
