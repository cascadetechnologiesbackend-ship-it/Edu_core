import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { StatusUpdater } from "./StatusUpdater";
import { AdmissionDocumentsList } from "./AdmissionDocumentsList";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";

interface AdmissionDetailResponse {
  application: {
    id: string;
    applicationNumber: string;
    createdAt: string | null;
    status: string;
    enrolledStudentId: string | null;
    preferredClassId: string | null;
    preferredSectionId: string | null;
    preferredClassDisplay: string | null;
    isMidYear: boolean;
    joiningDate: string | null;
    lastClassCompleted: string | null;
    previousSchool: string | null;
    previousSchoolName: string | null;
    previousSchoolUdiseCode: string | null;
    previousSchoolBoard: string | null;
    previousSchoolTcNumber: string | null;
    previousSchoolWorkingDays: number;
    previousSchoolDaysPresent: number;
    previousMarksPercentage: string | null;
    previousTcVerificationMethod: string | null;
    sdmsDropboxStatus: string | null;
    pendingDuesAtPreviousSchool: string | null;
    applicantName: string;
    gradeAppliedFor: string;
    gender: string;
    dateOfBirth: string | null;
    category: string;
    udiseSocialCategory: string | null;
    motherTongue: string | null;
    bloodGroup: string | null;
    entranceScore: string | null;
    interviewScore: string | null;
    optInTransport: boolean;
    optInHostel: boolean;
    isRteApplicant: boolean;
    knownPenNumber: string | null;
    knownApaarId: string | null;
    initialApaarConsentChoice: string;
    isCwsn: boolean;
    cwsnImpairmentCode: string | null;
    aadhaarMasked: string | null;
    fatherName: string;
    motherName: string;
    primaryContactMobile: string;
    primaryContactEmail: string;
    address: string;
    pincode: string;
    documents: Array<{
      id: string;
      documentType: string;
      originalFileName: string;
      s3Key: string;
      isVerified: boolean;
    }>;
    workflowSteps: Array<{
      id: string;
      stepNumber: number;
      stepName: string;
      status: string;
      completedAt: string | null;
      notes: string | null;
    }>;
  };
  availableClasses: Array<{
    id: string;
    name: string;
    sections?: Array<{ id: string; name: string }>;
  }>;
}

export default async function AdmissionDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/admissions", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  let detail: AdmissionDetailResponse;
  try {
    detail = await serverTrpcQuery<AdmissionDetailResponse>(
      "admissions.getDetail",
      { applicationId: params.id },
    );
  } catch (err: any) {
    if (String(err?.message || "").toLowerCase().includes("not found")) {
      notFound();
    }
    throw err;
  }

  const { application, availableClasses } = detail;

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap justify-between items-start gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
            Application {application.applicationNumber}
          </h1>
          <p className="text-gray-500 mt-1">
            Submitted on{" "}
            {application.createdAt
              ? new Date(application.createdAt).toLocaleDateString()
              : ""}
          </p>
        </div>

        <StatusUpdater
          currentStatus={application.status}
          applicationId={application.id}
          enrolledStudentId={application.enrolledStudentId}
          preferredClassId={application.preferredClassId}
          preferredSectionId={application.preferredSectionId}
          availableClasses={availableClasses}
          isMidYear={application.isMidYear}
          joiningDate={application.joiningDate}
          tcVerificationMethod={application.previousTcVerificationMethod}
          sdmsDropboxStatus={application.sdmsDropboxStatus}
          viewerRole={auth.user.role}
        />
      </div>

      {application.isMidYear && (
        <div className="bg-card shadow-sm rounded-2xl p-6 border border-indigo-500/30 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/40 pb-3">
            <div>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 mb-1">
                Mid-Year Transfer Application
              </span>
              <h2 className="text-lg font-semibold text-foreground">
                Previous School, TC & SDMS Dropbox Transfer
              </h2>
            </div>
            <Link
              href={`/admissions/${application.id}/tc-verification`}
              prefetch={false}
              className="min-h-[40px] inline-flex items-center px-4 py-2 rounded-xl bg-[#007AFF] hover:bg-[#0068DB] text-white text-xs font-semibold shadow-sm transition-colors"
            >
              Verify Transfer Certificate →
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-sm">
            <div>
              <p className="text-xs text-muted-foreground">Joining Date</p>
              <p className="font-mono font-medium text-foreground">
                {application.joiningDate || "Not set"}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                Last Class Completed
              </p>
              <p className="font-medium text-foreground">
                {application.lastClassCompleted?.replace("_", " ") || "N/A"}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                Previous School & UDISE
              </p>
              <p className="font-medium text-foreground">
                {application.previousSchoolName || "N/A"}
                {application.previousSchoolUdiseCode
                  ? ` (${application.previousSchoolUdiseCode})`
                  : ""}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Board & TC No.</p>
              <p className="font-mono text-foreground">
                {application.previousSchoolBoard || "N/A"} &bull;{" "}
                {application.previousSchoolTcNumber || "N/A"}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                Prior Attendance / Marks
              </p>
              <p className="font-mono text-foreground">
                {application.previousSchoolDaysPresent}/
                {application.previousSchoolWorkingDays} days
                {application.previousMarksPercentage
                  ? ` (${application.previousMarksPercentage}%)`
                  : ""}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">TC Verification</p>
              <p className="font-semibold text-foreground">
                {application.previousTcVerificationMethod}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                SDMS Dropbox Status
              </p>
              <p className="font-semibold text-foreground">
                {application.sdmsDropboxStatus}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                Previous School Dues (RTE Sec 5 Advisory)
              </p>
              <p className="font-mono text-foreground">
                ₹{application.pendingDuesAtPreviousSchool || "0.00"}{" "}
                (non-blocking)
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Applicant Details */}
        <div className="bg-card shadow-sm rounded-2xl p-6 border border-border/40">
          <h2 className="text-lg font-semibold border-b border-border/40 pb-2 mb-4 text-foreground">
            Applicant Details
          </h2>
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Name</span>
              <span className="col-span-2 font-medium text-foreground">
                {application.applicantName}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Grade Applied</span>
              <span className="col-span-2 font-medium text-foreground">
                {application.gradeAppliedFor.replace("_", " ")}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Class Preference</span>
              <span className="col-span-2 text-foreground">
                {application.preferredClassDisplay || "Auto-assign at enrollment"}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Gender</span>
              <span className="col-span-2 text-foreground">
                {application.gender}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">DOB</span>
              <span className="col-span-2 text-foreground font-mono">
                {application.dateOfBirth
                  ? new Date(application.dateOfBirth).toLocaleDateString()
                  : ""}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Category / UDISE</span>
              <span className="col-span-2 text-foreground">
                {application.category}
                {application.udiseSocialCategory &&
                application.udiseSocialCategory !== application.category
                  ? ` (${application.udiseSocialCategory})`
                  : ""}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Mother Tongue</span>
              <span className="col-span-2 text-foreground">
                {application.motherTongue || "Not Specified"}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Blood Group</span>
              <span className="col-span-2 text-foreground">
                {application.bloodGroup
                  ? application.bloodGroup.replace("_", " ")
                  : "Not Specified"}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Previous School</span>
              <span className="col-span-2 text-foreground">
                {application.previousSchool || "N/A"}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">
                Entrance / Interview
              </span>
              <span className="col-span-2 font-mono text-foreground">
                {application.entranceScore ?? "-"} /{" "}
                {application.interviewScore ?? "-"}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Facility / Quota</span>
              <span className="col-span-2 text-foreground">
                {[
                  application.optInTransport ? "Transport" : null,
                  application.optInHostel ? "Hostel" : null,
                  application.isRteApplicant ? "RTE" : null,
                ]
                  .filter(Boolean)
                  .join(", ") || "None"}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Known PEN / APAAR</span>
              <span className="col-span-2 font-mono text-foreground">
                {application.knownPenNumber || "PEN: N/A"} &bull;{" "}
                {application.knownApaarId || "APAAR: N/A"}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">APAAR Annexure-1</span>
              <span className="col-span-2 text-foreground">
                {application.initialApaarConsentChoice || "UNDECIDED"}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">CWSN</span>
              <span className="col-span-2 text-foreground">
                {application.isCwsn
                  ? `Yes (${application.cwsnImpairmentCode || "Unspecified"})`
                  : "No"}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">Aadhaar</span>
              <span className="col-span-2 font-mono text-foreground">
                {application.aadhaarMasked || "Not Provided"}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-muted-foreground">RTE Applicant</span>
              <span className="col-span-2 text-foreground">
                {application.isRteApplicant ? "Yes" : "No"}
              </span>
            </div>
          </div>
        </div>

        {/* Family Details */}
        <div className="bg-card shadow-sm rounded-2xl p-6 border border-border/40">
          <h2 className="text-lg font-semibold border-b border-border/40 pb-2 mb-4 text-foreground">
            Family & Contact
          </h2>
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-3">
              <span className="text-gray-500">Father's Name</span>
              <span className="col-span-2">{application.fatherName}</span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-gray-500">Mother's Name</span>
              <span className="col-span-2">{application.motherName}</span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-gray-500">Mobile</span>
              <span className="col-span-2 font-medium">
                {application.primaryContactMobile ? (
                  <a
                    href={`tel:${application.primaryContactMobile.replace(/[^+\d]/g, "")}`}
                    className="hover:text-primary hover:underline"
                  >
                    {application.primaryContactMobile}
                  </a>
                ) : (
                  "—"
                )}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-gray-500">Email</span>
              <span className="col-span-2">
                {application.primaryContactEmail ? (
                  <a
                    href={`mailto:${application.primaryContactEmail}`}
                    className="hover:text-primary hover:underline"
                  >
                    {application.primaryContactEmail}
                  </a>
                ) : (
                  "—"
                )}
              </span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-gray-500">Address</span>
              <span className="col-span-2">{application.address}</span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-gray-500">Pincode</span>
              <span className="col-span-2">{application.pincode}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Documents */}
      <div className="bg-card shadow-sm rounded-2xl p-6 border border-border/40">
        <h2 className="text-lg font-semibold border-b border-border/40 pb-2 mb-4 text-foreground">
          Uploaded Documents
        </h2>
        <AdmissionDocumentsList documents={application.documents || []} />
      </div>

      {/* Workflow Steps */}
      <div className="bg-card shadow-sm rounded-2xl p-6 border border-border/40">
        <h2 className="text-lg font-semibold border-b border-border/40 pb-2 mb-4 text-foreground">
          Workflow History
        </h2>
        <div className="space-y-4">
          {application.workflowSteps.map((step) => (
            <div key={step.id} className="flex gap-4 items-start">
              <div className="mt-1 h-3 w-3 rounded-full bg-blue-500"></div>
              <div>
                <p className="font-medium">{step.stepName}</p>
                <p className="text-sm text-gray-500">
                  {step.completedAt
                    ? new Date(step.completedAt).toLocaleString()
                    : ""}
                </p>
                {step.notes && <p className="text-sm mt-1">{step.notes}</p>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
