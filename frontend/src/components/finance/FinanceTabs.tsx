"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createIntentPrefetchHandlers } from "@/lib/modulePrepEngine";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";

export interface FinanceTabItem {
  id: string;
  label: string;
  href: string;
  badge?: number | string;
  badgeVariant?: "default" | "warning" | "destructive";
}

export const DEFAULT_FINANCE_PRIMARY_TABS: FinanceTabItem[] = [
  { id: "hub", label: "Finance Hub", href: "/school/fees-dashboard" },
  { id: "collect", label: "Collect Fee", href: "/school/collect-fees" },
  { id: "dues", label: "Dues Work List", href: "/school/due-fees" },
  { id: "daybook", label: "Fee Receipts Book", href: "/school/transactions" },
  { id: "concessions", label: "Concessions", href: "/school/fees-discount" },
  { id: "reconciliation", label: "Online Payments", href: "/school/online-payments" },
];

export const DEFAULT_FINANCE_OVERFLOW_TABS: FinanceTabItem[] = [
  { id: "accounts-hub", label: "Accounts Hub", href: "/school/accounting/dashboard" },
  { id: "reports", label: "Reports", href: "/fees/reports" },
  { id: "pricing-matrix", label: "Pricing Matrix", href: "/school/fee-structures" },
  { id: "assign-fees", label: "Assign Fees", href: "/school/assign-fees" },
  { id: "fee-heads", label: "Fee Heads", href: "/school/fee-types" },
  { id: "fee-groups", label: "Fee Groups", href: "/school/fee-groups" },
  { id: "installments", label: "Installment Plans", href: "/school/installment-plans" },
  { id: "late-policy", label: "Late Fee Policy", href: "/school/fees-late-policy" },
  { id: "concession-approvals", label: "Concession Approvals", href: "/school/concession-approvals" },
  { id: "defaulters", label: "Defaulter List", href: "/school/defaulter-list" },
  { id: "due-slips", label: "Due Slips", href: "/school/generate-due-slip" },
  { id: "challans", label: "Challans", href: "/school/fee-challans" },
  { id: "refunds", label: "Refunds", href: "/school/refunds" },
  { id: "carry-forward", label: "Carry Forward", href: "/school/fees-carry-forward" },
  { id: "import-center", label: "Import Center", href: "/school/import-center" },
  { id: "audit-log", label: "Audit Log", href: "/school/fee-audit" },
];

export const DEFAULT_ACCOUNTS_PRIMARY_TABS: FinanceTabItem[] = [
  { id: "accounts-hub", label: "Accounts Hub", href: "/school/accounting/dashboard" },
  { id: "vouchers", label: "Vouchers (F4–F9)", href: "/school/accounting/vouchers" },
  { id: "day-book", label: "GL Day Book", href: "/school/accounting/day-book" },
  { id: "ledgers", label: "CoA & Ledgers", href: "/school/accounting/ledgers" },
  { id: "brs", label: "BRS Reconcile", href: "/school/accounting/bank-reconciliation" },
  { id: "reports", label: "Statements & Tally", href: "/school/accounting/reports" },
];

export const DEFAULT_ACCOUNTS_OVERFLOW_TABS: FinanceTabItem[] = [
  { id: "approvals", label: "Voucher Approvals", href: "/school/accounting/vouchers/approvals" },
  { id: "sub-ledgers", label: "Sub-Ledgers & Creditors", href: "/school/accounting/sub-ledgers" },
  { id: "vendors", label: "Vendors Master", href: "/school/accounting/vendors" },
  { id: "cost-centres", label: "Cost Centres", href: "/school/accounting/cost-centres" },
  { id: "budgets", label: "Budgets & Variance", href: "/school/accounting/budgets" },
  { id: "cheques", label: "Cheques & PDC Register", href: "/school/accounting/cheques" },
  { id: "petty-cash", label: "Petty Cash Imprest", href: "/school/accounting/petty-cash" },
  { id: "receipts-payments", label: "Receipts & Payments A/c", href: "/school/accounting/reports/receipts-payments" },
  { id: "trial-balance", label: "Trial Balance", href: "/school/accounting/reports/trial-balance" },
  { id: "income-expenditure", label: "Income & Expenditure", href: "/school/accounting/reports/income-expenditure" },
  { id: "balance-sheet", label: "Balance Sheet", href: "/school/accounting/reports/balance-sheet" },
  { id: "concession-summary", label: "Concession Summary", href: "/school/accounting/reports/concessions" },
  { id: "bank-accounts", label: "Bank Vaults", href: "/school/accounts/bank-accounts" },
  { id: "incomes", label: "Misc Incomes", href: "/school/accounts/incomes" },
  { id: "expenses", label: "Expense Entry", href: "/school/accounts/expenses" },
  { id: "income-heads", label: "Income Heads", href: "/school/accounts/income-heads" },
  { id: "expense-heads", label: "Expense Heads", href: "/school/accounts/expense-heads" },
  { id: "year-end", label: "Year-End Closing", href: "/school/accounting/year-end-closing" },
  { id: "audit", label: "CA Audit Trail", href: "/school/accounting/audit" },
];

export const ACCOUNTANT_FINANCE_PRIMARY_TABS: FinanceTabItem[] = [
  { id: "hub", label: "Finance Hub", href: "/school/fees-dashboard" },
  { id: "accountant-desk", label: "Accountant Desk", href: "/school/accounting/dashboard" },
  { id: "collect", label: "Collect Fee", href: "/school/collect-fees" },
  { id: "dues", label: "Dues Work List", href: "/school/due-fees" },
  { id: "daybook", label: "Fee Receipts Book", href: "/school/transactions" },
  { id: "concessions", label: "Concessions", href: "/school/fees-discount" },
];

export const ACCOUNTANT_FINANCE_OVERFLOW_TABS: FinanceTabItem[] = [
  { id: "accounts-hub", label: "Accounts Hub", href: "/school/accounting/dashboard" },
  { id: "refunds", label: "Refunds", href: "/school/refunds" },
  { id: "challans", label: "Challans", href: "/school/fee-challans" },
  { id: "due-slips", label: "Due Slips", href: "/school/generate-due-slip" },
  { id: "reconciliation", label: "Online Payments", href: "/school/online-payments" },
  { id: "pricing-matrix", label: "Pricing Matrix", href: "/school/fee-structures" },
  { id: "cheques", label: "Cheques & PDC", href: "/accountant/cheques" },
];

export const ACCOUNTANT_ACCOUNTS_PRIMARY_TABS: FinanceTabItem[] = [
  { id: "accounts-hub", label: "Accounts Hub", href: "/school/accounting/dashboard" },
  { id: "vouchers", label: "Vouchers (F4–F9)", href: "/accountant/vouchers" },
  { id: "day-book", label: "GL Day Book", href: "/accountant/day-book" },
  { id: "ledgers", label: "CoA & Ledgers", href: "/accountant/ledgers" },
  { id: "brs", label: "BRS Reconcile", href: "/accountant/bank-reconciliation" },
  { id: "reports", label: "Statements & Tally", href: "/accountant/reports" },
];

export const ACCOUNTANT_ACCOUNTS_OVERFLOW_TABS: FinanceTabItem[] = [
  { id: "sub-ledgers", label: "Sub-Ledgers & Creditors", href: "/accountant/sub-ledgers" },
  { id: "vendors", label: "Vendors Master", href: "/accountant/vendors" },
  { id: "cost-centres", label: "Cost Centres", href: "/accountant/cost-centres" },
  { id: "budgets", label: "Budgets", href: "/accountant/budgets" },
  { id: "cheques", label: "Cheques & PDC", href: "/accountant/cheques" },
  { id: "petty-cash", label: "Petty Cash", href: "/accountant/petty-cash" },
  { id: "bank-accounts", label: "Bank Vaults", href: "/school/accounts/bank-accounts" },
  { id: "incomes", label: "Misc Incomes", href: "/school/accounts/incomes" },
  { id: "expenses", label: "Expenses", href: "/school/accounts/expenses" },
  { id: "concession-summary", label: "Concession Summary", href: "/school/accounting/reports/concessions" },
  { id: "audit", label: "CA Audit Trail", href: "/accountant/audit" },
];

export interface FinanceTabsProps {
  primaryTabs?: FinanceTabItem[];
  overflowTabs?: FinanceTabItem[];
  activeSection?: "finance" | "accounts";
  storageKey?: string;
  className?: string;
  userRole?: string;
}

export function FinanceTabs({
  primaryTabs,
  overflowTabs,
  activeSection = "finance",
  storageKey = "finance_active_tab",
  className,
  userRole,
}: FinanceTabsProps) {
  const router = useRouter();
  const isAccountant = userRole === "ACCOUNTANT";

  const effectivePrimary = useMemo(
    () =>
      primaryTabs ||
      (isAccountant
        ? activeSection === "accounts"
          ? ACCOUNTANT_ACCOUNTS_PRIMARY_TABS
          : ACCOUNTANT_FINANCE_PRIMARY_TABS
        : activeSection === "accounts"
        ? DEFAULT_ACCOUNTS_PRIMARY_TABS
        : DEFAULT_FINANCE_PRIMARY_TABS),
    [primaryTabs, isAccountant, activeSection],
  );

  const effectiveOverflow = useMemo(
    () =>
      overflowTabs ||
      (isAccountant
        ? activeSection === "accounts"
          ? ACCOUNTANT_ACCOUNTS_OVERFLOW_TABS
          : ACCOUNTANT_FINANCE_OVERFLOW_TABS
        : activeSection === "accounts"
        ? DEFAULT_ACCOUNTS_OVERFLOW_TABS
        : DEFAULT_FINANCE_OVERFLOW_TABS),
    [overflowTabs, isAccountant, activeSection],
  );

  const pathname = usePathname();
  const [dropdownOpen, setDropdownOpen] = useState(false);

  // Store active tab preference in localStorage
  useEffect(() => {
    const currentTab = [...effectivePrimary, ...effectiveOverflow].find(
      (t) => pathname === t.href || pathname.startsWith(t.href + "/")
    );
    if (currentTab && typeof window !== "undefined") {
      try {
        localStorage.setItem(storageKey, currentTab.id);
      } catch {}
    }
  }, [pathname, effectivePrimary, effectiveOverflow, storageKey]);

  const isOverflowActive = effectiveOverflow.some(
    (t) => pathname === t.href || pathname.startsWith(t.href + "/")
  );

  return (
    <div className={cn("relative w-fit max-w-full p-1.5 rounded-2xl bg-muted/40 border border-border/40", className)}>
      <nav className="flex flex-wrap items-center gap-1" aria-label="Finance Navigation Tabs">
        {effectivePrimary.map((tab) => {
          const isActive =
            pathname === tab.href ||
            (!isOverflowActive && pathname.startsWith(tab.href + "/"));
          const activeColorClass =
            activeSection === "accounts"
              ? "bg-card text-[#00875A] dark:text-[#63E6BE] shadow-sm font-bold border border-border/40"
              : "bg-card text-[#248A3D] dark:text-[#30D158] shadow-sm font-bold border border-border/40";
          return (
            <Link
              key={tab.id}
              href={tab.href as any}
              prefetch={false}
              {...createIntentPrefetchHandlers(tab.href, router, userRole)}
              className={cn(
                "relative inline-flex items-center gap-2 px-4 py-2 min-h-[40px] shrink-0 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-150 outline-none",
                isActive
                  ? activeColorClass
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
              )}
              aria-current={isActive ? "page" : undefined}
            >
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span
                  className={cn(
                    "px-1.5 py-0.5 text-[11px] font-bold rounded-full",
                    isActive
                      ? "bg-[#248A3D]/10 text-[#248A3D] dark:bg-[#30D158]/10 dark:text-[#30D158]"
                      : tab.badgeVariant === "destructive"
                      ? "bg-semantic-money-owed/15 text-semantic-money-owed"
                      : tab.badgeVariant === "warning"
                      ? "bg-semantic-attention/15 text-semantic-attention"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {tab.badge}
                </span>
              )}
            </Link>
          );
        })}

        {effectiveOverflow.length > 0 && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setDropdownOpen(!dropdownOpen)}
              className={cn(
                "inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl text-xs sm:text-sm font-semibold transition-all duration-150 outline-none",
                isOverflowActive
                  ? activeSection === "accounts"
                    ? "bg-card text-[#00875A] dark:text-[#63E6BE] font-bold border border-border/40 shadow-sm"
                    : "bg-card text-[#248A3D] dark:text-[#30D158] font-bold border border-border/40 shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
              )}
              aria-expanded={dropdownOpen}
              aria-haspopup="true"
            >
              <MoreHorizontal className="w-4 h-4" />
              <span>More</span>
              <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", dropdownOpen && "rotate-180")} />
            </button>

            {dropdownOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setDropdownOpen(false)}
                />
                <div className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-56 max-h-80 overflow-y-auto rounded-2xl bg-card border border-border/40 shadow-level-3 py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 text-card-foreground">
                  <div className="px-3 py-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Setup & Operations
                  </div>
                  {effectiveOverflow.map((tab) => {
                    const isActive = pathname === tab.href || pathname.startsWith(tab.href + "/");
                    return (
                      <Link
                        key={tab.id}
                        href={tab.href as any}
                        prefetch={false}
                        {...createIntentPrefetchHandlers(tab.href, router, userRole)}
                        onClick={() => setDropdownOpen(false)}
                        className={cn(
                          "flex items-center justify-between px-3 py-2 text-sm transition-colors rounded-xl mx-1",
                          isActive
                            ? "bg-muted text-foreground font-semibold"
                            : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
                        )}
                      >
                        <span>{tab.label}</span>
                        {tab.badge !== undefined && (
                          <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-muted text-muted-foreground">
                            {tab.badge}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </nav>
    </div>
  );
}
