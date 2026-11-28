import { loadVouchersPageData } from "@/components/accounting/loaders";
import { VouchersClient } from "@/components/accounting/VouchersClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingVouchersPage() {
  const data = await loadVouchersPageData("/school/accounting/vouchers");
  return (
    <VouchersClient
      initialVouchers={data.vouchers}
      accounts={data.accounts}
      canCancel={data.canCancel}
    />
  );
}
