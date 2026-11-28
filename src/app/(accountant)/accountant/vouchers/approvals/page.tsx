import { loadApprovalsPageData } from "@/components/accounting/loaders";
import { VoucherApprovalsClient } from "@/components/accounting/VoucherApprovalsClient";

export const dynamic = "force-dynamic";

export default async function AccountantVoucherApprovalsPage() {
  const pending = await loadApprovalsPageData("/accountant/vouchers/approvals");
  return <VoucherApprovalsClient pending={pending} />;
}
