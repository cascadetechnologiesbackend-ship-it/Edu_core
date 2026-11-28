import { loadVoucherAuditPageData } from "@/components/accounting/loaders";
import { VoucherAuditClient } from "@/components/accounting/VoucherAuditClient";

export const dynamic = "force-dynamic";

export default async function AccountantAuditPage() {
  const rows = await loadVoucherAuditPageData("/accountant/audit");
  return <VoucherAuditClient rows={rows} />;
}
