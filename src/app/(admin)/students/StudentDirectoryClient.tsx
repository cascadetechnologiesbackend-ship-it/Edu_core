"use client";

import { useState, useMemo, useDeferredValue, useTransition, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, UserPlus, Users, ChevronRight, ShieldAlert, KeyRound, Download, Trash2 } from "lucide-react";
import { searchStudentsAction, exportStudentsAction } from "./actions";
import dynamic from "next/dynamic";
import { EmptyStateCTA } from "@/components/ui/EmptyStateCTA";
import type { ExportRequestPayload } from "@/components/import-export/ExportDialog";

const ExportDialog = dynamic(
  () => import("@/components/import-export/ExportDialog").then((m) => m.ExportDialog),
  { ssr: false }
);
import { toast } from "sonner";
import { deleteStudentCompletely } from "./actions";
import { getSoftAvatarColor, getInitials, formatTitleCase } from "@/lib/utils";

export interface StudentListItem {
  id: string;
  admissionNumber: string;
  fullName: string;
  gender: string;
  photoUrl?: string | null;
  className: string;
  sectionName: string;
  classId: string | null;
  sectionId: string | null;
  isActive: boolean;
  createdAt: string;
  penStatus?: string | null;
  udiseTransferStatus?: string | null;
  apaarIdStatus?: string | null;
  apaarConsentStatus?: string | null;
  aadhaarNameMatch?: boolean | null;
  aadhaarDobMatch?: boolean | null;
  aadhaarGenderMatch?: boolean | null;
}

type ComplianceFilterKey =
  | "ALL"
  | "MISSING_PEN"
  | "PENDING_DROPBOX"
  | "APAAR_READY"
  | "MISMATCH"
  | "CONSENT_PENDING";

interface ClassOption {
  id: string;
  name: string;
}

interface StudentDirectoryClientProps {
  initialStudents?: StudentListItem[];
  students?: StudentListItem[]; // Backward compatibility
  initialNextCursor?: string | null;
  classes: ClassOption[];
}

export function StudentDirectoryClient({
  initialStudents,
  students: legacyStudents,
  initialNextCursor = null,
  classes,
}: StudentDirectoryClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const classIdParam = searchParams.get("classId");

  const [studentList, setStudentList] = useState<StudentListItem[]>(
    initialStudents || legacyStudents || [],
  );
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [searchTerm, setSearchTerm] = useState("");
  const deferredSearchTerm = useDeferredValue(searchTerm);

  // Initialize selectedClassId from URL param (?classId=) if present
  const [selectedClassId, setSelectedClassId] = useState<string>(
    classIdParam || "ALL",
  );
  const [selectedStatus, setSelectedStatus] = useState("ALL");
  const [complianceFilter, setComplianceFilter] =
    useState<ComplianceFilterKey>("ALL");
  const [isPending, startTransition] = useTransition();
  const [loadingMore, setLoadingMore] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  // Sync if URL param changes
  useEffect(() => {
    if (classIdParam) {
      setSelectedClassId(classIdParam);
    }
  }, [classIdParam]);

  // Filter in-memory for instant feedback on active page
  const filteredStudents = useMemo(() => {
    return studentList.filter((s) => {
      // Class filter
      if (selectedClassId !== "ALL" && s.classId !== selectedClassId) {
        return false;
      }
      // Status filter
      if (selectedStatus === "ACTIVE" && !s.isActive) return false;
      if (selectedStatus === "INACTIVE" && s.isActive) return false;

      // UDISE+ / PEN / APAAR compliance filter pills
      if (complianceFilter === "MISSING_PEN") {
        if (s.penStatus && s.penStatus !== "MISSING") return false;
      } else if (complianceFilter === "PENDING_DROPBOX") {
        if (
          s.udiseTransferStatus !== "WAITING_PREVIOUS_SCHOOL_DROPBOX" &&
          s.udiseTransferStatus !== "READY_FOR_IMPORT"
        ) {
          return false;
        }
      } else if (complianceFilter === "APAAR_READY") {
        if (s.apaarIdStatus !== "PENDING_UDISE" && s.apaarIdStatus !== "PENDING") {
          return false;
        }
      } else if (complianceFilter === "MISMATCH") {
        if (
          s.apaarIdStatus !== "DEMOGRAPHIC_MISMATCH" &&
          s.aadhaarNameMatch !== false &&
          s.aadhaarDobMatch !== false &&
          s.aadhaarGenderMatch !== false
        ) {
          return false;
        }
      } else if (complianceFilter === "CONSENT_PENDING") {
        if (
          s.apaarConsentStatus !== "NOT_COLLECTED" &&
          s.apaarIdStatus !== "CONSENT_PENDING"
        ) {
          return false;
        }
      }

      // Text search (name or admission number) using deferred value
      if (deferredSearchTerm.trim()) {
        const term = deferredSearchTerm.toLowerCase();
        const matchesName = s.fullName.toLowerCase().includes(term);
        const matchesAdm = s.admissionNumber.toLowerCase().includes(term);
        if (!matchesName && !matchesAdm) return false;
      }
      return true;
    });
  }, [
    studentList,
    deferredSearchTerm,
    selectedClassId,
    selectedStatus,
    complianceFilter,
  ]);

  // Server-side search trigger when filter changes or user presses enter
  const handleServerSearch = () => {
    startTransition(async () => {
      try {
        const res = await searchStudentsAction({
          search: searchTerm,
          classId: selectedClassId,
          status: selectedStatus,
          limit: 30,
        });
        setStudentList(res.students);
        setNextCursor(res.nextCursor);
      } catch (err) {
        console.error("Failed to search students:", err);
      }
    });
  };

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await searchStudentsAction({
        search: searchTerm,
        classId: selectedClassId,
        status: selectedStatus,
        cursor: nextCursor,
        limit: 30,
      });
      setStudentList((prev) => [...prev, ...res.students]);
      setNextCursor(res.nextCursor);
    } catch (err) {
      console.error("Failed to load more students:", err);
    } finally {
      setLoadingMore(false);
    }
  };

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    selectedClassId !== "ALL" ||
    selectedStatus !== "ALL" ||
    complianceFilter !== "ALL";

  const clearAllFilters = () => {
    setSearchTerm("");
    setSelectedClassId("ALL");
    setSelectedStatus("ALL");
    setComplianceFilter("ALL");
  };

  const getComplianceBadge = (student: StudentListItem) => {
    if (
      student.apaarIdStatus === "DEMOGRAPHIC_MISMATCH" ||
      student.aadhaarNameMatch === false ||
      student.aadhaarDobMatch === false ||
      student.aadhaarGenderMatch === false
    ) {
      return {
        label: "Aadhaar Mismatch",
        className: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
      };
    }
    if (
      student.udiseTransferStatus === "WAITING_PREVIOUS_SCHOOL_DROPBOX" ||
      student.udiseTransferStatus === "READY_FOR_IMPORT"
    ) {
      return {
        label: "Dropbox Pending",
        className: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20",
      };
    }
    if (!student.penStatus || student.penStatus === "MISSING") {
      return {
        label: "PEN Pending",
        className: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20",
      };
    }
    if (student.apaarIdStatus === "GENERATED" || student.apaarIdStatus === "VERIFIED") {
      return {
        label: "APAAR Verified",
        className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20",
      };
    }
    if (
      student.apaarConsentStatus === "NOT_COLLECTED" ||
      student.apaarIdStatus === "CONSENT_PENDING"
    ) {
      return {
        label: "Consent Pending",
        className: "bg-blue-500/10 text-blue-600 dark:text-blue-300 border-blue-500/20",
      };
    }
    return {
      label: "APAAR Ready",
      className: "bg-muted text-muted-foreground border-border/50",
    };
  };

  return (
    <div className="space-y-5">
      {/* Unified 2-Row Frosted Toolbar Card (Apple HIG) */}
      <div className="rounded-2xl border border-border/60 bg-card/95 backdrop-blur-sm p-3.5 space-y-3 shadow-xs">
        {/* Row 1: Search left + Export & Primary CTA right */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-0 max-w-md">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search students by name or admission #..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleServerSearch();
              }}
              className="w-full h-9 pl-9 pr-3 text-xs rounded-xl border border-border/60 bg-muted/40 hover:bg-muted/60 focus:bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium border border-border/60 bg-muted/30 hover:bg-muted/60 text-foreground transition"
            >
              <Download className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Export</span>
            </button>
            <Link
              href="/admissions/new"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 active:scale-[0.98] text-white transition shadow-xs"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Enroll Student</span>
            </Link>
          </div>
        </div>

        {/* Row 2: Class & Status Filters left | Quiet Queue Links right */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2.5 border-t border-border/40">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              aria-label="Filter by class"
              className="h-9 px-3 text-xs font-medium rounded-xl border border-border/60 bg-muted/30 hover:bg-muted/60 text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
            >
              <option value="ALL">All Classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              aria-label="Filter by status"
              className="h-9 px-3 text-xs font-medium rounded-xl border border-border/60 bg-muted/30 hover:bg-muted/60 text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
            >
              <option value="ALL">All Status</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>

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

          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              href="/students/linkage"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-medium border border-border/60 bg-muted/25 hover:bg-muted/60 text-foreground transition"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
              <span>Parent Linkage</span>
            </Link>
            <Link
              href="/students/id-issuance"
              prefetch={false}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-medium border border-border/60 bg-muted/25 hover:bg-muted/60 text-foreground transition"
            >
              <span>ID &amp; Roll Issuance</span>
            </Link>
            <Link
              href="/students/access"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-medium border border-border/60 bg-muted/25 hover:bg-muted/60 text-foreground transition"
            >
              <KeyRound className="w-3.5 h-3.5 text-blue-500" />
              <span>Student Access</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Compliance Filter Pills + Live Count */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {(
            [
              { key: "ALL", label: "All Students" },
              { key: "MISSING_PEN", label: "Missing PEN" },
              { key: "PENDING_DROPBOX", label: "Pending UDISE Dropbox" },
              { key: "APAAR_READY", label: "APAAR Ready" },
              { key: "MISMATCH", label: "Demographic Mismatch" },
              { key: "CONSENT_PENDING", label: "Consent Pending" },
            ] as Array<{ key: ComplianceFilterKey; label: string }>
          ).map((pill) => {
            const active = complianceFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setComplianceFilter(pill.key)}
                className={`h-8 px-3 rounded-full text-xs font-medium whitespace-nowrap border transition ${
                  active
                    ? "bg-foreground text-background border-foreground"
                    : "bg-card text-muted-foreground border-border/60 hover:text-foreground"
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>

        <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
          {filteredStudents.length} student{filteredStudents.length === 1 ? "" : "s"}
          {isPending && <span className="ml-2 text-blue-500 animate-pulse">Searching…</span>}
        </span>
      </div>

      {/* Data Container: Mobile Inset Grouped List (< md) + Desktop 5-Column Table (>= md) */}
      <div className="bg-card rounded-2xl shadow-xs border border-border/60 overflow-hidden">
        {/* Mobile iOS Inset Grouped List */}
        <div className="md:hidden divide-y divide-border/50">
          {filteredStudents.length === 0 ? (
            <div className="px-4 py-12">
              <EmptyStateCTA
                icon={Users}
                title="No students match criteria"
                hint="Try adjusting your search terms or clearing the filters."
                ctaLabel="Reset Filter"
                onCta={() => {
                  clearAllFilters();
                  handleServerSearch();
                }}
              />
            </div>
          ) : (
            filteredStudents.map((student) => {
              const avatarClass = getSoftAvatarColor(student.fullName);
              const initials = getInitials(student.fullName);
              const comp = getComplianceBadge(student);
              return (
                <div
                  key={student.id}
                  onClick={() => router.push(`/students/${student.id}`)}
                  className="p-3.5 flex items-center gap-3 hover:bg-muted/30 transition cursor-pointer"
                >
                  {student.photoUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={student.photoUrl}
                      alt={student.fullName}
                      className="w-10 h-10 rounded-full object-cover shrink-0 border border-border/50"
                    />
                  ) : (
                    <span
                      className={`w-10 h-10 rounded-full flex items-center justify-center font-semibold text-xs shrink-0 ${avatarClass}`}
                    >
                      {initials}
                    </span>
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-foreground truncate">
                        {student.fullName}
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground shrink-0">
                        <span className={`w-1.5 h-1.5 rounded-full ${student.isActive ? "bg-emerald-500" : "bg-rose-500"}`} />
                        {student.isActive ? "Active" : "Inactive"}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {student.className ? `${student.className} · Sec ${student.sectionName || "A"}` : "Unassigned"} · {formatTitleCase(student.gender)}
                    </p>
                    <div className="flex items-center gap-2 pt-0.5">
                      <span className="text-[10px] font-mono text-muted-foreground">{student.admissionNumber}</span>
                      <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium border ${comp.className}`}>
                        {comp.label}
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-muted-foreground/60 shrink-0" />
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Spacious 5-Column Apple HIG Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/30 text-muted-foreground font-medium text-[11px] border-b border-border/50">
              <tr>
                <th className="px-5 py-3">Student</th>
                <th className="px-5 py-3">Class &amp; Section</th>
                <th className="px-5 py-3">ID &amp; Compliance</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-12">
                    <EmptyStateCTA
                      icon={Users}
                      title="No students match criteria"
                      hint="Try adjusting your search terms or clearing the class filter."
                      ctaLabel="Reset Filter"
                      onCta={() => {
                        clearAllFilters();
                        handleServerSearch();
                      }}
                    />
                  </td>
                </tr>
              ) : (
                filteredStudents.map((student) => {
                  const avatarClass = getSoftAvatarColor(student.fullName);
                  const initials = getInitials(student.fullName);
                  const comp = getComplianceBadge(student);

                  return (
                    <tr
                      key={student.id}
                      onClick={() => router.push(`/students/${student.id}`)}
                      className="hover:bg-muted/35 transition-colors cursor-pointer group"
                    >
                      {/* Student Identity (merged Admission # · Gender) */}
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3 min-w-0">
                          {student.photoUrl ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={student.photoUrl}
                              alt={student.fullName}
                              className="w-9 h-9 rounded-full object-cover shrink-0 border border-border/50"
                            />
                          ) : (
                            <span
                              className={`w-9 h-9 rounded-full flex items-center justify-center font-semibold text-xs shrink-0 ${avatarClass}`}
                            >
                              {initials}
                            </span>
                          )}
                          <span className="min-w-0">
                            <span className="font-semibold text-[13px] text-foreground block truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition">
                              {student.fullName}
                            </span>
                            <span className="text-[11px] text-muted-foreground block">
                              <span className="font-mono">{student.admissionNumber}</span>
                              {student.gender ? ` · ${formatTitleCase(student.gender)}` : ""}
                            </span>
                          </span>
                        </div>
                      </td>

                      {/* Class & Section */}
                      <td className="px-5 py-3.5">
                        {student.className ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-medium bg-muted/60 text-foreground border border-border/50">
                            {student.className} · Sec {student.sectionName || "A"}
                          </span>
                        ) : (
                          <span className="text-muted-foreground text-xs italic">
                            Unassigned
                          </span>
                        )}
                      </td>

                      {/* ID & Compliance */}
                      <td className="px-5 py-3.5">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border ${comp.className}`}>
                          {comp.label}
                        </span>
                      </td>

                      {/* Status (6px emerald/rose dot + Title Case) */}
                      <td className="px-5 py-3.5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              student.isActive ? "bg-emerald-500" : "bg-rose-500"
                            }`}
                          />
                          {student.isActive ? "Active" : "Inactive"}
                        </span>
                      </td>

                      {/* Quiet Ghost Actions */}
                      <td className="px-5 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (
                                !confirm(
                                  `Permanently delete ${student.fullName} (${student.admissionNumber}) and all related records? This cannot be undone.`
                                )
                              ) {
                                return;
                              }
                              const res = await deleteStudentCompletely(student.id);
                              if (res.success) {
                                toast.success(`${student.fullName} deleted permanently`);
                                router.refresh();
                              } else {
                                toast.error(res.message || "Failed to delete student");
                              }
                            }}
                            aria-label={`Delete ${student.fullName}`}
                            title="Delete student"
                            className="p-1.5 rounded-lg text-muted-foreground/70 hover:text-rose-500 hover:bg-rose-500/10 transition cursor-pointer opacity-75 group-hover:opacity-100"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <Link
                            href={`/students/${student.id}`}
                            prefetch={false}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-0.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline transition"
                          >
                            Student 360
                            <ChevronRight className="w-3.5 h-3.5" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Load More Pagination */}
        {nextCursor && (
          <div className="p-3 sm:p-4 border-t border-gray-100 dark:border-slate-800 text-center bg-gray-50/50 dark:bg-slate-800/20">
            <button
              onClick={handleLoadMore}
              disabled={loadingMore}
              className="w-full sm:w-auto min-h-[40px] px-6 py-2 bg-white dark:bg-slate-800 hover:bg-gray-100 dark:hover:bg-slate-700 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-gray-200 text-xs font-bold rounded-xl shadow-xs transition disabled:opacity-50"
            >
              {loadingMore ? "Loading more..." : "Load More Students ↓"}
            </button>
          </div>
        )}
      </div>

      {exportOpen && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          datasetKey="STUDENTS"
          filteredCount={filteredStudents.length}
          onConfirm={async (payload: ExportRequestPayload) => {
            const [rows, { DATASET_SCHEMAS }, { downloadExportRows }] = await Promise.all([
              exportStudentsAction({
                search: payload.scope === "filtered" ? searchTerm : undefined,
                classId: payload.scope === "filtered" ? selectedClassId : "ALL",
                status: payload.scope === "filtered" ? selectedStatus : "ALL",
                dateFrom: payload.dateFrom,
                dateTo: payload.dateTo,
              }),
              import("@/lib/importExportEngine"),
              import("@/lib/exportDownload"),
            ]);
            const schema = DATASET_SCHEMAS.STUDENTS;
            const cols = payload.columns.map((key) => ({
              key,
              label: schema.columns.find((c) => c.key === key)?.label || key,
            }));
            await downloadExportRows({
              rows,
              columns: cols,
              format: payload.format,
              fileName: `students-export-${new Date().toISOString().slice(0, 10)}`,
              sheetName: "Students",
              title: "Student Directory Export",
            });
            toast.success(`Exported ${rows.length} student records (${payload.format})`);
          }}
        />
      )}
    </div>
  );
}
