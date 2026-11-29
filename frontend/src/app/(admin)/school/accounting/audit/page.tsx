import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadVoucherAuditPageData } from "@/components/accounting/loaders";
import { VoucherAuditClient } from "@/components/accounting/VoucherAuditClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingAuditPage() {
  const rows = await loadVoucherAuditPageData("/school/accounting/audit");
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" />
      <VoucherAuditClient rows={rows} />
    </div>
  );
}
