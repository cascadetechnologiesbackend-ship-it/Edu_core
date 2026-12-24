"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import {
  CreditCard,
  ArrowDownRight,
  ArrowUpRight,
  FileText,
  Search,
  BookOpen,
  Building2,
  Receipt,
  FileCheck,
  ShieldCheck,
  Percent,
  History,
  TrendingUp,
  RotateCcw,
  IndianRupee,
  AlertCircle,
  Landmark,
  ArrowLeftRight,
  BadgePercent,
  Undo2,
  Grid3x3,
  User,
} from "lucide-react";
import { ROLE_CONFIGS, type UserRole, type NavItem } from "../../lib/roleConfig";
import { useAuthSession } from "@/components/providers/AuthSessionProvider";
import type { LucideIcon } from "lucide-react";

export interface RecentStudentItem {
  id: string;
  name: string;
  admissionNumber: string;
  className: string;
}

export interface FinanceCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userRole?: string | undefined;
  onSelectCollect?: (() => void) | undefined;
  onSelectIncome?: (() => void) | undefined;
  onSelectExpense?: (() => void) | undefined;
  onSelectStudent?: ((student: RecentStudentItem) => void) | undefined;
}

const PALETTE_ICON_MAP: Record<string, LucideIcon | React.ComponentType<any>> = {
  LayoutDashboard: TrendingUp,
  TrendingUp,
  CreditCard,
  IndianRupee,
  FileText,
  AlertCircle,
  Receipt,
  BookOpen,
  Building2,
  Landmark,
  Percent,
  ArrowLeftRight,
  BadgePercent,
  RotateCcw,
  Undo2,
  Grid3x3,
};

export function FinanceCommandPalette({
  open,
  onOpenChange,
  userRole,
  onSelectCollect,
  onSelectIncome,
  onSelectExpense,
  onSelectStudent,
}: FinanceCommandPaletteProps) {
  const router = useRouter();
  const session = useAuthSession();
  const role = (userRole as UserRole) || (session?.data?.user?.role as UserRole) || "ACCOUNTANT";

  const [recentStudents, setRecentStudents] = useState<RecentStudentItem[]>([]);

  // Load recent students looked up from localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = localStorage.getItem("edu.recent.students");
        if (stored) {
          setRecentStudents(JSON.parse(stored).slice(0, 5));
        }
      } catch { }
    }
  }, [open]);

  // Listen to Alt+G (everywhere for Gateway of Finance) and Cmd+K / Ctrl+K on Accountant Desk
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (e.key === "Escape" && open) {
        onOpenChange(false);
        return;
      }
      const isAltG = e.altKey && (e.key === "g" || e.key === "G");
      const isCmdKInAccountant =
        (e.key === "k" || e.key === "K") &&
        (e.metaKey || e.ctrlKey) &&
        typeof window !== "undefined" &&
        window.location.pathname.includes("/accountant");
      if (isAltG || (isCmdKInAccountant && !inEditable)) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, [open, onOpenChange]);

  const runCommand = (command: () => void) => {
    onOpenChange(false);
    command();
  };

  if (!open) return null;

  // Strict route scoping derived 100% from ROLE_CONFIGS[role].navItems (GT-04 / Spec 4.1.0)
  const allowedNavItems: NavItem[] = ROLE_CONFIGS[role]?.navItems || [];

  // Group items by group
  const groupedNav: Record<string, NavItem[]> = {};
  allowedNavItems.forEach((item) => {
    const groupName = item.group || "Navigate";
    if (!groupedNav[groupName]) {
      groupedNav[groupName] = [];
    }
    groupedNav[groupName].push(item);
  });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 md:pt-28 px-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-150">
      <div
        className="fixed inset-0 -z-10"
        onClick={() => onOpenChange(false)}
      />

      <div className="w-full max-w-2xl bg-card border border-border/40 rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
        <Command label="Finance Quick Jump & Actions" className="w-full">
          <div className="flex items-center px-4 border-b border-border/40">
            <Search className="w-5 h-5 text-gray-400 mr-2 shrink-0" />
            <Command.Input
              placeholder="Type a screen, command, or student... (e.g. collect, dues, day book)"
              className="w-full py-4 text-base bg-transparent border-0 outline-none text-foreground placeholder:text-gray-400"
              autoFocus
            />
          </div>

          <Command.List className="max-h-80 overflow-y-auto p-2 space-y-1">
            <Command.Empty className="py-8 text-center text-sm text-gray-500">
              No matching finance screens or commands found.
            </Command.Empty>

            {/* Section 1: Tally F4–F9 & Gateway Quick Actions */}
            <Command.Group heading="Gateway Quick Actions (Tally F4–F9)" className="text-xs font-semibold text-muted-foreground px-2 py-1">
              <Command.Item
                onSelect={() =>
                  runCommand(() => {
                    if (onSelectCollect) onSelectCollect();
                    else router.push("/school/collect-fees");
                  })
                }
                className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-foreground/85 hover:bg-muted/50 hover:text-[#248A3D] dark:hover:text-[#30D158] cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <CreditCard className="w-4 h-4 text-[#248A3D] dark:text-[#30D158]" />
                  <span>Collect student fee (Counter Terminal)</span>
                </span>
                <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">Fee Ops</kbd>
              </Command.Item>

              {role !== "PRINCIPAL" && (
                <>
                  <Command.Item
                    onSelect={() =>
                      runCommand(() => {
                        if (onSelectIncome) onSelectIncome();
                        else router.push(`${role === "ACCOUNTANT" ? "/accountant" : "/school/accounting"}/vouchers?new=RECEIPT` as any);
                      })
                    }
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-foreground/85 hover:bg-muted/50 hover:text-[#00875A] dark:hover:text-[#63E6BE] cursor-pointer"
                  >
                    <span className="flex items-center gap-3">
                      <ArrowDownRight className="w-4 h-4 text-[#00875A] dark:text-[#63E6BE]" />
                      <span>New Receipt Voucher</span>
                    </span>
                    <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">F6</kbd>
                  </Command.Item>

                  <Command.Item
                    onSelect={() =>
                      runCommand(() => {
                        if (onSelectExpense) onSelectExpense();
                        else router.push(`${role === "ACCOUNTANT" ? "/accountant" : "/school/accounting"}/vouchers?new=PAYMENT` as any);
                      })
                    }
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-foreground/85 hover:bg-muted/50 cursor-pointer"
                  >
                    <span className="flex items-center gap-3">
                      <ArrowUpRight className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      <span>New Payment Voucher</span>
                    </span>
                    <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">F5</kbd>
                  </Command.Item>

                  <Command.Item
                    onSelect={() =>
                      runCommand(() =>
                        router.push(`${role === "ACCOUNTANT" ? "/accountant" : "/school/accounting"}/vouchers?new=CONTRA` as any),
                      )
                    }
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-foreground/85 hover:bg-muted/50 cursor-pointer"
                  >
                    <span className="flex items-center gap-3">
                      <ArrowLeftRight className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <span>New Contra Transfer (Cash ↔ Bank)</span>
                    </span>
                    <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">F4</kbd>
                  </Command.Item>

                  <Command.Item
                    onSelect={() =>
                      runCommand(() =>
                        router.push(`${role === "ACCOUNTANT" ? "/accountant" : "/school/accounting"}/vouchers?new=JOURNAL` as any),
                      )
                    }
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-foreground/85 hover:bg-muted/50 cursor-pointer"
                  >
                    <span className="flex items-center gap-3">
                      <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>New Journal Voucher</span>
                    </span>
                    <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">F7</kbd>
                  </Command.Item>

                  <Command.Item
                    onSelect={() =>
                      runCommand(() =>
                        router.push(`${role === "ACCOUNTANT" ? "/accountant" : "/school/accounting"}/vouchers?new=PURCHASE` as any),
                      )
                    }
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-foreground/85 hover:bg-muted/50 cursor-pointer"
                  >
                    <span className="flex items-center gap-3">
                      <Receipt className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      <span>New Vendor Purchase / Bill (TDS)</span>
                    </span>
                    <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">F9</kbd>
                  </Command.Item>
                </>
              )}

              <Command.Item
                onSelect={() =>
                  runCommand(() => {
                    router.push("/school/due-fees");
                  })
                }
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-foreground/85 hover:bg-muted/50 cursor-pointer"
              >
                <AlertCircle className="w-4 h-4 text-amber-600" />
                <span>Lookup student fee ledger &amp; dues</span>
              </Command.Item>

              <Command.Item
                onSelect={() =>
                  runCommand(() => {
                    router.push(`${role === "ACCOUNTANT" ? "/accountant" : "/school/accounting"}/ledgers` as any);
                  })
                }
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-foreground/85 hover:bg-muted/50 cursor-pointer"
              >
                <BookOpen className="w-4 h-4 text-[#00875A] dark:text-[#63E6BE]" />
                <span>Chart of Accounts &amp; Ledgers Directory</span>
              </Command.Item>

              <Command.Item
                onSelect={() =>
                  runCommand(() => {
                    router.push(`${role === "ACCOUNTANT" ? "/accountant" : "/school/accounting"}/reports` as any);
                  })
                }
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-foreground/85 hover:bg-muted/50 cursor-pointer"
              >
                <Landmark className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Financial Statements &amp; Tally XML Export</span>
              </Command.Item>
            </Command.Group>

            {/* Section 2: Scoped Navigation by Groups */}
            {Object.entries(groupedNav).map(([groupTitle, items]) => (
              <Command.Group
                key={groupTitle}
                heading={groupTitle}
                className="text-xs font-semibold text-gray-400 px-2 py-1"
              >
                {items.map((navItem) => {
                  const ItemIcon = PALETTE_ICON_MAP[navItem.icon] || TrendingUp;
                  return (
                    <Command.Item
                      key={navItem.href}
                      onSelect={() => runCommand(() => router.push(navItem.href as any))}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-muted-foreground hover:bg-muted/40 cursor-pointer"
                    >
                      <ItemIcon className="w-4 h-4 text-gray-500" />
                      <span>{navItem.label}</span>
                      {navItem.access === "read-only" && (
                        <span className="ml-auto text-[10px] text-gray-400 px-1.5 py-0.5 rounded bg-muted/60">
                          Read-only
                        </span>
                      )}
                    </Command.Item>
                  );
                })}
              </Command.Group>
            ))}

            {/* Section 3: Recent Students */}
            {recentStudents.length > 0 && (
              <Command.Group heading="Recent Students (Ledger View)" className="text-xs font-semibold text-gray-400 px-2 py-1">
                {recentStudents.map((st) => (
                  <Command.Item
                    key={st.id}
                    onSelect={() =>
                      runCommand(() => {
                        if (onSelectStudent) {
                          onSelectStudent(st);
                        } else {
                          router.push(`/school/collect-fees?studentId=${st.id}` as any);
                        }
                      })
                    }
                    className="flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium text-muted-foreground hover:bg-muted/40 cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-6 h-6 rounded-lg bg-[#248A3D]/10 dark:bg-[#30D158]/10 text-[#248A3D] dark:text-[#30D158] flex items-center justify-center text-xs font-bold">
                        {st.name.charAt(0)}
                      </div>
                      <span>{st.name}</span>
                      <span className="text-xs text-gray-400 font-mono">#{st.admissionNumber}</span>
                    </div>
                    <span className="text-xs text-gray-400">{st.className}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>

          <div className="flex items-center justify-between px-4 py-2 bg-muted/40 border-t border-border/40 text-[11px] text-muted-foreground">
            <span>Navigation: ↑ ↓ and ↵ to jump • Alt+G anytime in Finance</span>
            <span>ESC to close</span>
          </div>
        </Command>
      </div>
    </div>
  );
}

/**
 * Self-contained Gateway Palette mount listening to Alt+G (and Cmd+K on /accountant/*).
 * Safely gated by Finance/Accounting/Accountant roles.
 */
export function FinancePaletteMount({ userRole }: { userRole?: string | undefined }) {
  const [open, setOpen] = useState(false);
  const effective = userRole || "";
  if (
    effective &&
    !["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT", "PRINCIPAL"].includes(effective)
  ) {
    return null;
  }
  return (
    <FinanceCommandPalette
      open={open}
      onOpenChange={setOpen}
      userRole={effective || undefined}
    />
  );
}
