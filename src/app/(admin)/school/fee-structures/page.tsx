export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { Layers } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { FeeHeadsMaster } from "../../fees/structures/FeeHeadsMaster";
import { ClassFeePricingMatrix } from "../../fees/structures/ClassFeePricingMatrix";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";

export default async function SchoolFeeStructuresPage() {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) {
    redirect("/login");
  }

  const data = await serverTrpcQuery<{
    userRole: string;
    activeYear: { id: string; label: string; isActive: boolean } | null;
    allAcademicYears?: Array<{ id: string; label: string; isActive: boolean }>;
    classes?: any[];
    feeHeads?: any[];
    existingStructures?: any[];
  }>("fees.getFeeStructuresPage");

  if (!data?.activeYear) {
    return (
      <div className="space-y-6">
        <FinanceTabs activeSection="finance" userRole={session.user.role} />
        <div className="p-8 bg-card rounded-3xl border border-amber-200 dark:border-amber-900/40 text-center space-y-2">
          <h2 className="text-lg font-bold text-foreground">No Active Academic Year Found</h2>
          <p className="text-sm text-muted-foreground">
            Please configure and activate an Academic Year first to set up fee pricing.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <FinanceTabs activeSection="finance" userRole={data.userRole || session.user.role} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#248A3D]/10 dark:bg-[#30D158]/10 text-[#248A3D] dark:text-[#30D158] border border-[#248A3D]/20 dark:border-[#30D158]/20">
            <Layers className="w-3.5 h-3.5" /> Financial Architecture & Setup
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Fee Heads & Class Pricing Matrix
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Configure ordered fee heads, class-wide fee pricing schedules, and cohort carry-forwards for{" "}
            <span className="font-semibold text-foreground">{data.activeYear.label}</span>.
          </p>
        </div>

        <QuickActionBar userRole={data.userRole || session.user.role} />
      </div>

      <FeeHeadsMaster feeHeads={data.feeHeads || []} />

      <ClassFeePricingMatrix
        activeYear={data.activeYear}
        allAcademicYears={data.allAcademicYears || []}
        classes={data.classes || []}
        feeHeads={data.feeHeads || []}
        existingStructures={data.existingStructures || []}
      />
    </div>
  );
}
