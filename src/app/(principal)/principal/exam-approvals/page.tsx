import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import PrincipalExamApprovalsClient from "./PrincipalExamApprovalsClient";

export const dynamic = "force-dynamic";

export default async function PrincipalExamApprovalsPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) {
    redirect("/login");
  }
  if (!["PRINCIPAL", "SUPER_ADMIN"].includes(authRes.user.role)) {
    redirect("/dashboard");
  }

  const items = await serverTrpcQuery<
    Array<{
      id: string;
      name: string;
      examSeriesType: any;
      approvalStatus: any;
      submittedAt: string | null;
      scheduledApprovalAt: string | null;
      snapshot: Record<string, any>;
    }>
  >("principal.listExamApprovals");

  return <PrincipalExamApprovalsClient items={items} />;
}
