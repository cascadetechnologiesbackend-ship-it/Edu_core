import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/serverAuth";

interface PageProps {
  searchParams: {
    bankAccountId?: string;
  };
}

export default async function BankReconciliationPage({ searchParams }: PageProps) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const base =
    ctx.role === "ACCOUNTANT"
      ? "/accountant/bank-reconciliation"
      : "/school/accounting/bank-reconciliation";
  const qs = searchParams.bankAccountId
    ? `?bankAccountId=${encodeURIComponent(searchParams.bankAccountId)}`
    : "";
  redirect(`${base}${qs}`);
}
