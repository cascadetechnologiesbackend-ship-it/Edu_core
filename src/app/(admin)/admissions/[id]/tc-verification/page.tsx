import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { admissionApplications } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { decryptData } from "@/lib/encryption";
import { BUCKET_NAME, getSignedDownloadUrl } from "@/lib/s3";
import { buildSdmsReleaseNoticeContent } from "@/lib/midYearTransferService";
import { TcVerificationClient } from "./TcVerificationClient";

export default async function TcVerificationPage({
  params,
}: {
  params: { id: string };
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const access = assertRouteAccess(
    ctx.role,
    `/admissions/${params.id}/tc-verification`,
    { id: ctx.userId, email: ctx.email },
  );
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);

  const application = await withTenant(school.id, (tx) =>
    tx.query.admissionApplications.findFirst({
      where: and(
        eq(admissionApplications.id, params.id),
        eq(admissionApplications.schoolId, school.id),
      ),
      with: {
        documents: true,
      },
    }),
  );

  if (!application) {
    notFound();
  }

  if (!application.isMidYear) {
    return (
      <div className="p-6 max-w-3xl mx-auto space-y-4">
        <h1 className="text-2xl font-bold text-foreground">
          Verify transfer certificate
        </h1>
        <div className="rounded-2xl border border-border bg-card p-6 space-y-3">
          <p className="text-sm text-muted-foreground">
            Application{" "}
            <strong className="font-mono">{application.applicationNumber}</strong>{" "}
            is not a mid-year transfer application.
          </p>
          <Link
            href={`/admissions/${application.id}`}
            prefetch={false}
            className="inline-flex items-center px-4 py-2 rounded-xl bg-[#007AFF] text-white text-xs font-semibold"
          >
            Back to Application →
          </Link>
        </div>
      </div>
    );
  }

  const studentName =
    decryptData(application.applicantNameEncrypted) || "Mid-Year Applicant";

  const docsWithUrls = await Promise.all(
    (application.documents || [])
      .filter(
        (d) =>
          d.documentType === "PREVIOUS_TC" ||
          d.documentType === "PREVIOUS_REPORT_CARD",
      )
      .map(async (d) => {
        let signedUrl: string | null = null;
        try {
          signedUrl = await getSignedDownloadUrl(
            d.s3Key,
            BUCKET_NAME,
            900,
            school.id,
          );
        } catch {
          signedUrl = null;
        }
        return {
          id: d.id,
          documentType: d.documentType,
          originalFileName: d.originalFileName,
          mimeType: d.mimeType,
          isVerified: d.isVerified,
          signedUrl,
        };
      }),
  );

  const releaseNoticeTemplate = buildSdmsReleaseNoticeContent({
    receivingSchoolName: school.name,
    receivingSchoolUdise: school.udiseCode ?? null,
    applicationNumber: application.applicationNumber,
    studentName,
    knownPenNumber: application.knownPenNumber,
    previousSchoolName: application.previousSchoolName,
    previousSchoolUdiseCode: application.previousSchoolUdiseCode,
    previousSchoolTcNumber: application.previousSchoolTcNumber,
    joiningDate: application.joiningDate,
  });

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto">
      <TcVerificationClient
        application={{
          id: application.id,
          applicationNumber: application.applicationNumber,
          status: application.status,
          enrolledStudentId: application.enrolledStudentId ?? null,
          studentName,
          gradeAppliedFor: application.gradeAppliedFor,
          joiningDate: application.joiningDate,
          lastClassCompleted: application.lastClassCompleted,
          previousSchoolName: application.previousSchoolName,
          previousSchoolUdiseCode: application.previousSchoolUdiseCode,
          previousSchoolBoard: application.previousSchoolBoard,
          previousSchoolTcNumber: application.previousSchoolTcNumber,
          previousTcPortalUrl: application.previousTcPortalUrl,
          previousTcVerificationMethod:
            application.previousTcVerificationMethod,
          previousSchoolWorkingDays: application.previousSchoolWorkingDays ?? 0,
          previousSchoolDaysPresent: application.previousSchoolDaysPresent ?? 0,
          previousMarksPercentage: application.previousMarksPercentage,
          pendingDuesAtPreviousSchool: application.pendingDuesAtPreviousSchool,
          tcVerifiedAt: application.tcVerifiedAt
            ? application.tcVerifiedAt.toISOString()
            : null,
          sdmsDropboxStatus: application.sdmsDropboxStatus,
          knownPenNumber: application.knownPenNumber,
          knownApaarId: application.knownApaarId,
        }}
        documents={docsWithUrls}
        releaseNoticeTemplate={releaseNoticeTemplate}
        viewerRole={ctx.role}
      />
    </div>
  );
}
