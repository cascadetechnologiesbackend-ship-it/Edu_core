import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import LateFeePolicyClient from "./LateFeePolicyClient";

export const dynamic = "force-dynamic";

export default async function FeesLatePolicyPage() {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) {
    redirect("/login");
  }

  const data = await serverTrpcQuery<{
    policy: {
      graceDays: number;
      mode: "FLAT" | "PERCENT";
      value: number;
      cap: number;
      appliesToHeadIds: string[];
    };
    feeHeads: Array<{ id: string; name: string; headType: string }>;
  }>("fees.getLateFeePolicyPage");

  return (
    <LateFeePolicyClient
      initialPolicy={data.policy}
      feeHeads={data.feeHeads}
    />
  );
}
