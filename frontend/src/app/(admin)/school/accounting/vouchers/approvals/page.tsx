import { loadApprovalsPageData } from "@/components/accounting/loaders";
import { VoucherApprovalsClient } from "@/components/accounting/VoucherApprovalsClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingVoucherApprovalsPage() {
  const pending = await loadApprovalsPageData(
    "/school/accounting/vouchers/approvals",
  );
  return <VoucherApprovalsClient pending={pending} />;
}
