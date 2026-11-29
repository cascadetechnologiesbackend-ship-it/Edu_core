import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadApprovalsPageData } from "@/components/accounting/loaders";
import { VoucherApprovalsClient } from "@/components/accounting/VoucherApprovalsClient";

export const dynamic = "force-dynamic";

export default async function AccountantVoucherApprovalsPage() {
  const pending = await loadApprovalsPageData("/accountant/vouchers/approvals");
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" />
      <VoucherApprovalsClient basePath="/accountant" pending={pending} />
    </div>
  );
}
