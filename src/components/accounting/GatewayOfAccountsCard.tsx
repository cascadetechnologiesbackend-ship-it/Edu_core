"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Building2,
  Calculator,
  Calendar,
  CreditCard,
  FileSpreadsheet,
  FileText,
  Keyboard,
  Landmark,
  Layers,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import { useTallyHotkeys, type TallyHotVoucherType } from "./useTallyHotkeys";

interface Props {
  basePath: "/school/accounting" | "/accountant";
  userRole: string;
}

const VOUCHER_KEYS: Array<{
  hotkey: string;
  type: TallyHotVoucherType;
  label: string;
}> = [
  { hotkey: "F4", type: "CONTRA", label: "Contra" },
  { hotkey: "F5", type: "PAYMENT", label: "Payment" },
  { hotkey: "F6", type: "RECEIPT", label: "Receipt" },
  { hotkey: "F7", type: "JOURNAL", label: "Journal" },
  { hotkey: "F8", type: "SALES", label: "Sales" },
  { hotkey: "F9", type: "PURCHASE", label: "Purchase" },
];

export function GatewayOfAccountsCard({ basePath, userRole }: Props) {
  const router = useRouter();
  const isApprover = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(
    userRole,
  );

  useTallyHotkeys({
    onVoucherType: (hotType) => {
      router.push(`${basePath}/vouchers?new=${hotType}` as any);
    },
  });

  const masterLinks = [
    {
      href: `${basePath}/ledgers`,
      label: "Chart of Accounts & Ledgers",
      icon: Layers,
    },
    {
      href: `${basePath}/vendors`,
      label: "Vendors (Creditors)",
      icon: Building2,
    },
    {
      href: `${basePath}/cost-centres`,
      label: "Cost Centres (Depts)",
      icon: Calculator,
    },
    {
      href: `${basePath}/budgets`,
      label: "Budgets & Variance",
      icon: Calendar,
    },
    {
      href: `${basePath}/cheques`,
      label: "Cheques & PDC Register",
      icon: CreditCard,
    },
    {
      href: `${basePath}/petty-cash`,
      label: "Petty Cash Imprest",
      icon: Wallet,
    },
  ];

  const statementLinks = [
    {
      href: `${basePath}/vouchers`,
      label: "Voucher Entry (F4–F9)",
      icon: FileText,
    },
    {
      href: `${basePath}/day-book`,
      label: "Day Book Register",
      icon: BookOpen,
    },
    {
      href: `${basePath}/sub-ledgers`,
      label: "Debtors, RTE & Creditors",
      icon: Users,
    },
    {
      href:
        basePath === "/accountant"
          ? "/accountant/bank-reconciliation"
          : "/school/accounts/bank-reconciliation",
      label: "Bank Reconciliation",
      icon: Landmark,
    },
    {
      href: `${basePath}/reports`,
      label: "Final Statements & Reports",
      icon: FileSpreadsheet,
    },
    ...(isApprover
      ? [
          {
            href: `${basePath}/vouchers/approvals`,
            label: "Approvals & Maker-Checker",
            icon: ShieldCheck,
          },
          {
            href: `${basePath}/year-end-closing`,
            label: "Year-End Closing",
            icon: Calendar,
          },
        ]
      : [
          {
            href: `${basePath}/audit`,
            label: "Voucher Audit Log",
            icon: ShieldCheck,
          },
        ]),
  ];

  return (
    <div className="bg-card rounded-2xl border border-border/40 shadow-xs p-5 space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-border/40">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#00875A] dark:text-[#63E6BE]">
            <Keyboard className="w-3.5 h-3.5" /> Gateway of School Accounts
          </span>
          <h2 className="text-base font-bold text-foreground mt-0.5">
            Fingertip Vouchers, Masters & Statutory Statements
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {VOUCHER_KEYS.map((vk) => (
            <Link
              key={vk.hotkey}
              href={`${basePath}/vouchers?new=${vk.type}` as any}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-border/50 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition"
            >
              <kbd className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-500/15 text-[#00875A] dark:text-[#63E6BE]">
                {vk.hotkey}
              </kbd>
              {vk.label}
            </Link>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Masters, Ledgers & Cash Controls
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {masterLinks.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href as any}
                  className="flex items-center gap-2 p-2.5 rounded-xl border border-border/40 bg-muted/20 hover:bg-muted/50 text-xs font-semibold text-foreground transition"
                >
                  <Icon className="w-3.5 h-3.5 text-[#00875A] dark:text-[#63E6BE] shrink-0" />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Transactions, BRS & Financial Statements
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {statementLinks.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href as any}
                  className="flex items-center gap-2 p-2.5 rounded-xl border border-border/40 bg-muted/20 hover:bg-muted/50 text-xs font-semibold text-foreground transition"
                >
                  <Icon className="w-3.5 h-3.5 text-[#00875A] dark:text-[#63E6BE] shrink-0" />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
