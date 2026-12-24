import { redirect } from "next/navigation";
import { getBackendServerAuth } from "@/lib/serverApiClient";

interface PageProps {
  searchParams: {
    bankAccountId?: string;
  };
}

export default async function BankReconciliationPage({ searchParams }: PageProps) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id) {
    redirect("/login");
  }
  if (!["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"].includes(authRes.user.role)) {
    redirect("/dashboard");
  }
  const base =
    authRes.user.role === "ACCOUNTANT"
      ? "/accountant/bank-reconciliation"
      : "/school/accounting/bank-reconciliation";
  const qs = searchParams.bankAccountId
    ? `?bankAccountId=${encodeURIComponent(searchParams.bankAccountId)}`
    : "";
  redirect(`${base}${qs}`);
}
