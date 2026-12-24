export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { CreditCard } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { CounterCollectionClient } from "./CounterCollectionClient";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import type { StudentFeeCard } from "@schoolmitra/validators";

export default async function CollectFeesPage({
  searchParams,
}: {
  searchParams?: Promise<{ studentId?: string; invoiceId?: string }> | { studentId?: string; invoiceId?: string };
}) {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");
  // Separation of Duties: Principal has read-only finance oversight only
  if (session.user.role === "PRINCIPAL") {
    redirect("/school/due-fees");
  }

  const resolvedParams = searchParams ? await Promise.resolve(searchParams) : {};
  const initialStudentId = resolvedParams.studentId?.trim() || undefined;
  const initialInvoiceId = resolvedParams.invoiceId?.trim() || undefined;

  const [data, initialStudentsRes] = await Promise.all([
    serverTrpcQuery<{
      userRole: string;
      schoolName: string;
      schoolAddress?: string;
      schoolPhone?: string;
      mappedBanks: Array<{
        id: string;
        accountName: string;
        bankName: string;
        accountNumber: string;
      }>;
    } | null>("fees.getCollectFeesPage"),
    serverTrpcQuery<{
      success: boolean;
      students: StudentFeeCard[];
    }>("fees.searchStudentsForFees", { limit: 20 }),
  ]);

  if (!data) redirect("/dashboard");

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={data.userRole || session.user.role} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#248A3D]/10 dark:bg-[#30D158]/10 text-[#248A3D] dark:text-[#30D158] border border-[#248A3D]/20 dark:border-[#30D158]/20">
            <CreditCard className="w-3.5 h-3.5" /> POS Counter Terminal
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Collect Student Fees
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Rapid POS fee collection with multi-invoice settlement, dynamic UPI QR, cash change calculator, and instant 80mm thermal receipt printing.
          </p>
        </div>

        <QuickActionBar userRole={data.userRole || session.user.role} />
      </div>

      <CounterCollectionClient
        initialStudents={initialStudentsRes?.students || []}
        bankAccounts={data.mappedBanks}
        schoolName={data.schoolName}
        schoolAddress={data.schoolAddress}
        schoolPhone={data.schoolPhone}
        initialStudentId={initialStudentId}
        initialInvoiceId={initialInvoiceId}
      />
    </div>
  );
}
