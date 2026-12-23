import { revalidatePath } from "next/cache";

const CROSS_ROLE_REVALIDATE_PATHS = [
  "/portal",
  "/parent/dashboard",
  "/parent/fees",
  "/student/dashboard",
  "/student/fees",
  "/fees",
  "/fees/collect",
  "/fees/reports",
  "/school/fees-dashboard",
  "/school/collect-fees",
  "/school/online-payments",
  "/school/transactions",
  "/school/due-fees",
  "/school/defaulter-list",
  "/school/fees-carry-forward",
  "/school/fee-audit",
  "/school/refunds",
  "/academics/rollover",
  "/school/accounts/bank-accounts",
  "/school/accounts/bank-reconciliation",
  "/school/accounting/dashboard",
  "/school/accounting/day-book",
  "/school/accounting/vouchers",
  "/school/accounting/sub-ledgers",
  "/school/accounting/bank-reconciliation",
  "/school/accounting/reports",
  "/school/accounting/reports/concessions",
  "/school/accounting/audit",
  "/accountant/dashboard",
  "/accountant/day-book",
  "/accountant/vouchers",
  "/accountant/sub-ledgers",
  "/accountant/bank-reconciliation",
  "/accountant/reports",
  "/accountant/audit",
] as const;

export function safeRevalidateFinancePaths(extraPaths: string[] = []): void {
  const allPaths = Array.from(
    new Set<string>([...CROSS_ROLE_REVALIDATE_PATHS, ...extraPaths]),
  );
  for (const path of allPaths) {
    try {
      revalidatePath(path);
    } catch {
      // Safe no-op outside Next.js request render/action store (e.g. Vitest)
    }
  }
}
