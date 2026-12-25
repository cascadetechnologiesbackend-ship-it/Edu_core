"use client";

import { useEffect, useState } from "react";
import { updateApplicationStatus } from "./actions";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ADMISSION_STATUSES,
  LEGAL_ADMISSION_TRANSITIONS,
  AdmissionStatus,
  isAdmissionStatus,
} from "@schoolmitra/validators";

interface Section {
  id: string;
  name: string;
}

interface ClassItem {
  id: string;
  name: string;
  sections?: Section[];
}

export function StatusUpdater({
  currentStatus,
  applicationId,
  enrolledStudentId,
  preferredClassId,
  preferredSectionId,
  availableClasses = [],
  isMidYear = false,
  joiningDate = null,
  tcVerificationMethod = null,
  sdmsDropboxStatus = null,
  viewerRole = "",
}: {
  currentStatus: string;
  applicationId: string;
  enrolledStudentId?: string | null;
  preferredClassId?: string | null;
  preferredSectionId?: string | null;
  availableClasses?: ClassItem[];
  isMidYear?: boolean;
  joiningDate?: string | null;
  tcVerificationMethod?: string | null;
  sdmsDropboxStatus?: string | null;
  viewerRole?: string;
}) {
  const [loading, setLoading] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState(currentStatus);
  const [showEnrollModal, setShowEnrollModal] = useState(false);

  useEffect(() => {
    setSelectedStatus(currentStatus);
  }, [currentStatus]);
  const [selectedClassId, setSelectedClassId] = useState(preferredClassId || "");
  const [selectedSectionId, setSelectedSectionId] = useState(preferredSectionId || "");
  const [enrollJoiningDate, setEnrollJoiningDate] = useState(
    joiningDate || new Date().toISOString().slice(0, 10),
  );
  const [allowDropboxOverride, setAllowDropboxOverride] = useState(false);
  const [enrollError, setEnrollError] = useState<{
    errorCode?: string | undefined;
    message: string;
  } | null>(null);
  const router = useRouter();
  const canPrincipalOverride =
    viewerRole === "PRINCIPAL" || viewerRole === "SUPER_ADMIN";

  const isTerminal =
    currentStatus === "ENROLLED" ||
    currentStatus === "REJECTED" ||
    currentStatus === "WITHDRAWN";

  const legalTransitions: readonly AdmissionStatus[] = isAdmissionStatus(currentStatus)
    ? LEGAL_ADMISSION_TRANSITIONS[currentStatus]
    : [];

  const currentClassObj = availableClasses.find(
    (c) => c.id === selectedClassId,
  );
  const availableSections = currentClassObj?.sections || [];

  async function handleStatusChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const newStatus = e.target.value;
    if (newStatus === currentStatus) return;

    if (newStatus === "ENROLLED") {
      // Pre-select applicant's preferred class & section when valid, else first available
      const prefClass = preferredClassId
        ? availableClasses.find((c) => c.id === preferredClassId)
        : undefined;
      const targetClass = prefClass ?? availableClasses[0];
      if (targetClass) {
        setSelectedClassId(targetClass.id);
        const prefSec = preferredSectionId
          ? targetClass.sections?.find((s) => s.id === preferredSectionId)
          : undefined;
        const targetSec = prefSec ?? targetClass.sections?.[0];
        setSelectedSectionId(targetSec?.id || "");
      }
      setEnrollError(null);
      setAllowDropboxOverride(false);
      setShowEnrollModal(true);
      return;
    }

    setLoading(true);
    setSelectedStatus(newStatus);
    const res = await updateApplicationStatus(applicationId, newStatus);
    setLoading(false);

    if (res.success) {
      router.refresh();
    } else {
      alert("Failed to update status: " + res.message);
      setSelectedStatus(currentStatus);
    }
  }

  async function handleConfirmEnroll() {
    if (!selectedClassId || !selectedSectionId) {
      setEnrollError({
        message: "Please select both a class and section for enrollment.",
      });
      return;
    }

    setLoading(true);
    setEnrollError(null);
    const res = await updateApplicationStatus(applicationId, "ENROLLED", {
      classId: selectedClassId,
      sectionId: selectedSectionId,
      ...(isMidYear && enrollJoiningDate ? { joiningDate: enrollJoiningDate } : {}),
      ...(allowDropboxOverride ? { allowPrincipalDropboxOverride: true } : {}),
    });
    setLoading(false);

    if (res.success) {
      setShowEnrollModal(false);
      router.refresh();
    } else {
      setEnrollError({
        errorCode: "errorCode" in res ? res.errorCode : undefined,
        message: res.message || "Enrollment failed.",
      });
    }
  }

  return (
    <div className="flex items-center gap-3">
      {currentStatus === "ENROLLED" && enrolledStudentId ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400">
            ✓ ENROLLED
          </span>
          <Link
            href={`/admissions/${applicationId}/verification`}
            prefetch={false}
            className="text-xs bg-[#007AFF] hover:bg-[#0068DB] text-white font-semibold py-1.5 px-3 rounded-lg shadow-sm transition-colors"
          >
            Verify Enrollment →
          </Link>
          <Link
            href={`/students/${enrolledStudentId}`}
            prefetch={false}
            className="text-xs bg-muted hover:bg-muted/80 text-foreground font-medium py-1.5 px-3 rounded-lg border border-border/60 transition-colors"
          >
            View Student 360 →
          </Link>
        </div>
      ) : currentStatus === "REJECTED" ? (
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-400">
            ✕ REJECTED (Terminal)
          </span>
        </div>
      ) : currentStatus === "WITHDRAWN" ? (
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-muted text-muted-foreground border border-border/40">
            ⊘ WITHDRAWN (Terminal)
          </span>
        </div>
      ) : (
        <>
          <span className="text-sm font-medium text-foreground">
            Status:
          </span>
          <select
            value={selectedStatus}
            onChange={handleStatusChange}
            disabled={loading || isTerminal || legalTransitions.length === 0}
            className="block w-48 rounded-xl border border-border bg-muted/30 text-foreground px-3 py-2 text-sm focus:border-[#007AFF] focus:ring-[#007AFF]/20 min-h-[40px]"
          >
            <option value={currentStatus} disabled>
              {currentStatus.replace("_", " ")} (Current)
            </option>
            {ADMISSION_STATUSES.filter((s) => s !== currentStatus).map((s) => {
              const allowed = legalTransitions.includes(s);
              return (
                <option key={s} value={s} disabled={!allowed}>
                  {s.replace("_", " ")} {!allowed ? "(Not Allowed)" : ""}
                </option>
              );
            })}
          </select>
          {loading && (
            <span className="text-sm text-[#007AFF] dark:text-[#0A84FF]">Updating...</span>
          )}
        </>
      )}

      {/* Enrollment Class & Section Selection Modal */}
      {showEnrollModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-card-elevated rounded-2xl shadow-level-3 border border-border/40 max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-foreground">
              Enroll Student
            </h3>
            <p className="text-sm text-muted-foreground">
              Assign this applicant to an active Class and Section. This will
              atomically create their Student 360 profile, initial academic
              history, and fee structures.
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Target Class
                </label>
                <select
                  value={selectedClassId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    setSelectedClassId(cid);
                    const c = availableClasses.find((x) => x.id === cid);
                    const firstSec = c?.sections?.[0];
                    if (firstSec) {
                      setSelectedSectionId(firstSec.id);
                    } else {
                      setSelectedSectionId("");
                    }
                  }}
                  className="w-full rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm text-foreground min-h-[44px]"
                >
                  {availableClasses.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Target Section
                </label>
                <select
                  value={selectedSectionId}
                  onChange={(e) => setSelectedSectionId(e.target.value)}
                  className="w-full rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm text-foreground min-h-[44px]"
                >
                  {availableSections.length === 0 ? (
                    <option value="">No active sections in this class</option>
                  ) : (
                    availableSections.map((sec) => (
                      <option key={sec.id} value={sec.id}>
                        Section {sec.name}
                      </option>
                    ))
                  )}
                </select>
              </div>

              {isMidYear && (
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1">
                    Mid-Year Joining Date (Effective From)
                  </label>
                  <input
                    type="date"
                    value={enrollJoiningDate}
                    onChange={(e) => setEnrollJoiningDate(e.target.value)}
                    className="w-full rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm text-foreground min-h-[44px]"
                  />
                  {tcVerificationMethod === "UNVERIFIED" && (
                    <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">
                      Transfer certificate is currently UNVERIFIED.{" "}
                      <Link
                        href={`/admissions/${applicationId}/tc-verification`}
                        prefetch={false}
                        className="underline font-semibold"
                      >
                        Verify TC first →
                      </Link>
                    </p>
                  )}
                  {sdmsDropboxStatus === "PENDING_PREVIOUS_SCHOOL_RELEASE" && (
                    <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">
                      SDMS Dropbox release is still pending from the previous school.
                    </p>
                  )}
                </div>
              )}

              {enrollError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-200 space-y-2">
                  <p className="font-medium">{enrollError.message}</p>
                  <div className="flex flex-wrap items-center gap-3">
                    {(enrollError.errorCode === "TC_NOT_VERIFIED" ||
                      enrollError.errorCode === "SDMS_DROPBOX_PENDING") && (
                      <Link
                        href={`/admissions/${applicationId}/tc-verification`}
                        prefetch={false}
                        className="underline font-semibold"
                      >
                        Open TC Verification →
                      </Link>
                    )}
                    {enrollError.errorCode === "SDMS_DROPBOX_PENDING" &&
                      canPrincipalOverride && (
                        <label className="flex items-center gap-2 font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={allowDropboxOverride}
                            onChange={(e) =>
                              setAllowDropboxOverride(e.target.checked)
                            }
                          />
                          <span>Principal Dropbox Override</span>
                        </label>
                      )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-border/40">
              <button
                type="button"
                onClick={() => setShowEnrollModal(false)}
                disabled={loading}
                className="px-4 py-2 text-sm font-semibold text-foreground bg-muted/40 hover:bg-muted/80 rounded-xl transition-colors min-h-[44px] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmEnroll}
                disabled={loading || !selectedClassId || !selectedSectionId}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#007AFF] dark:bg-[#0A84FF] hover:bg-[#0068DB] dark:hover:bg-[#0071E3] rounded-xl shadow-sm transition-colors disabled:opacity-50 min-h-[44px] cursor-pointer"
              >
                {loading ? "Enrolling..." : "Confirm & Enroll"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
