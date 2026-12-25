export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { ParentApaarConsentClient } from "./ParentApaarConsentClient";
import type { WardApaarConsentStatus } from "./actions";

export const metadata = {
  title: "APAAR ID Consent | Parent Portal",
  description: "DPDP Act 2023 verifiable parental consent for MoE Annexure-1 APAAR ID.",
};

export default async function ParentApaarConsentPage({
  searchParams,
}: {
  searchParams?: { studentId?: string; locale?: string };
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }
  const access = assertRouteAccess(auth.user.role, "/parent/consent", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed || auth.user.role !== "PARENT") {
    redirect(access.redirectUrl || "/login");
  }

  let studentId = searchParams?.studentId || "";
  if (!studentId) {
    const dash = await serverTrpcQuery<any>("parent.getDashboardData", {});
    studentId = dash?.currentStudent?.id || "";
  }
  if (!studentId) {
    redirect("/parent/dashboard");
  }

  const initialStatus = await serverTrpcQuery<WardApaarConsentStatus>(
    "parent.getWardApaarConsentStatus",
    { studentId },
  );

  const locale: "en" | "kn" | "hi" =
    searchParams?.locale === "kn"
      ? "kn"
      : searchParams?.locale === "hi"
        ? "hi"
        : "en";

  return (
    <ParentApaarConsentClient initialStatus={initialStatus} locale={locale} />
  );
}
