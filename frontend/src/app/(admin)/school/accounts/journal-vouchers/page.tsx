import React from "react";
import { redirect } from "next/navigation";
import { getBackendServerAuth } from "@/lib/serverApiClient";
import { getJournalVouchersAction, getChartOfAccountsForJVAction } from "./actions";
import { JournalVouchersClient } from "./JournalVouchersClient";

export const metadata = {
  title: "Journal Vouchers & Contra Entries | SchoolMitra",
  description:
    "Record cash-bank contra entries and multi-row general journal adjustments.",
};

interface PageProps {
  searchParams: {
    sourceType?: string;
  };
}

export default async function JournalVouchersPage({ searchParams }: PageProps) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) {
    redirect("/login");
  }
  if (
    !["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT", "PRINCIPAL"].includes(
      authRes.user.role,
    )
  ) {
    redirect("/dashboard");
  }

  const [vouchersRes, accountsRes] = await Promise.all([
    getJournalVouchersAction({ sourceType: searchParams.sourceType }),
    getChartOfAccountsForJVAction(),
  ]);

  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <JournalVouchersClient
        initialVouchers={vouchersRes.items}
        chartAccounts={accountsRes.accounts}
        bankAccounts={accountsRes.bankAccounts}
        userRole={authRes.user.role}
      />
    </div>
  );
}
