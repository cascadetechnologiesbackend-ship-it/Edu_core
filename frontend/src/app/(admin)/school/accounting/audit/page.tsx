import { loadVoucherAuditPageData } from "@/components/accounting/loaders";
import { VoucherAuditClient } from "@/components/accounting/VoucherAuditClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingAuditPage() {
  const rows = await loadVoucherAuditPageData("/school/accounting/audit");
  return <VoucherAuditClient rows={rows} />;
}
