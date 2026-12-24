import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import InstallmentPlansClient from "./InstallmentPlansClient";

export const dynamic = "force-dynamic";

export default async function InstallmentPlansPage() {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) {
    redirect("/login");
  }

  const data = await serverTrpcQuery<{
    canApprove: boolean;
    plans: any[];
    openInvoices: any[];
  }>("fees.getInstallmentPlansPage");

  return (
    <InstallmentPlansClient
      initialPlans={data.plans}
      openInvoices={data.openInvoices}
      canApprove={data.canApprove}
    />
  );
}
