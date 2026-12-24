import { notFound, redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import {
  VerificationClient,
  type EnrollmentSummaryProps,
} from "./VerificationClient";

export default async function EnrollmentVerificationPage({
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

  let summary: EnrollmentSummaryProps | null = null;
  try {
    summary = await serverTrpcQuery<EnrollmentSummaryProps>(
      "admissions.getEnrollmentSummary",
      { applicationId: params.id },
    );
  } catch (err: any) {
    if (String(err?.message || "").toLowerCase().includes("not found")) {
      notFound();
    }
    throw err;
  }

  if (!summary) {
    notFound();
  }

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto">
      <VerificationClient summary={summary} />
    </div>
  );
}
