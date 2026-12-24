import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import RolloverApprovalsClient from "./RolloverApprovalsClient";

export const dynamic = "force-dynamic";

export default async function RolloverApprovalsPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) {
    redirect("/login");
  }
  if (!["SUPER_ADMIN", "PRINCIPAL"].includes(authRes.user.role)) {
    redirect("/dashboard");
  }

  const runs = await serverTrpcQuery<any[]>("principal.listRolloverRuns");

  return <RolloverApprovalsClient runs={runs} />;
}
