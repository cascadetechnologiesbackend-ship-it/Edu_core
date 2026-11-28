import { loadVouchersPageData } from "@/components/accounting/loaders";
import { VouchersClient } from "@/components/accounting/VouchersClient";

export const dynamic = "force-dynamic";

export default async function AccountantVouchersPage() {
  const data = await loadVouchersPageData("/accountant/vouchers");
  return (
    <VouchersClient
      initialVouchers={data.vouchers}
      accounts={data.accounts}
      canCancel={data.canCancel}
    />
  );
}
