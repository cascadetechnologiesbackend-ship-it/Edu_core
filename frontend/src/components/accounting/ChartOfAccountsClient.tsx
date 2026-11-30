"use client";

import React, { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Search,
  Plus,
  BookOpen,
  Scale,
  ArrowUpRight,
  SlidersHorizontal,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { CoaDirectoryItem } from "@schoolmitra/backend/lib/chartOfAccountsEngine";
import type { SchoolAccountingSettings } from "@schoolmitra/backend/lib/erpAccountingPostingService";
import {
  createLedgerAccountAction,
  updateLedgerAccountAction,
  postOpeningBalancesAction,
  updateAccountingSettingsAction,
  runFixedAssetDepreciationAction,
  recordAssetOrPurchaseVoucherAction,
} from "./actions";
import { cn } from "@/lib/utils";

const TYPE_META: Record<
  CoaDirectoryItem["type"],
  { label: string; color: string; pill: string }
> = {
  ASSET: {
    label: "Assets",
    color: "text-[#00875A] dark:text-[#63E6BE]",
    pill: "bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] border-emerald-500/20",
  },
  LIABILITY: {
    label: "Liabilities & Duties",
    color: "text-amber-600 dark:text-amber-400",
    pill: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20",
  },
  EQUITY: {
    label: "Corpus & Trust Funds",
    color: "text-indigo-600 dark:text-indigo-400",
    pill: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/20",
  },
  REVENUE: {
    label: "Income",
    color: "text-[#248A3D] dark:text-[#30D158]",
    pill: "bg-green-500/10 text-[#248A3D] dark:text-[#30D158] border-green-500/20",
  },
  EXPENSE: {
    label: "Expenses",
    color: "text-rose-600 dark:text-rose-400",
    pill: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20",
  },
};

const TALLY_SUBGROUP_OPTIONS = [
  "Cash-in-Hand",
  "Bank Accounts",
  "Current Assets",
  "Sundry Debtors",
  "Loans & Advances (Asset)",
  "Fixed Assets",
  "Deposits (Liability)",
  "Current Liabilities",
  "Sundry Creditors",
  "Provisions",
  "Duties & Taxes",
  "Capital Account",
  "Reserves & Surplus",
  "Direct Incomes",
  "Indirect Incomes",
  "Direct Expenses",
  "Indirect Expenses",
];

function formatInr(val: string | number): string {
  const num = typeof val === "number" ? val : Number(val || 0);
  const abs = Math.abs(num).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-₹${abs}` : `₹${abs}`;
}

interface Props {
  basePath: string;
  accounts: CoaDirectoryItem[];
  accountingSettings?: SchoolAccountingSettings;
  vendors?: Array<{
    id: string;
    name: string;
    defaultTdsSection?: string | null;
    defaultTdsRate?: string | null;
  }>;
  costCentres?: Array<{
    id: string;
    code: string;
    name: string;
    isActive: boolean;
  }>;
  canEdit: boolean;
  canCreate: boolean;
}

export function ChartOfAccountsClient({
  basePath,
  accounts,
  accountingSettings = { feeAccountingMode: "RECEIPT_BASIS", autoPostErpVouchers: true },
  vendors = [],
  costCentres = [],
  canEdit,
  canCreate,
}: Props) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [activeType, setActiveType] = useState<string>("ALL");
  const [showInactive, setShowInactive] = useState(false);

  const [feeMode, setFeeMode] = useState<"RECEIPT_BASIS" | "ACCRUAL_ON_INVOICE">(
    accountingSettings.feeAccountingMode,
  );
  const [autoPostErp, setAutoPostErp] = useState<boolean>(
    accountingSettings.autoPostErpVouchers,
  );

  const [depOpen, setDepOpen] = useState(false);
  const [depRunKey, setDepRunKey] = useState(
    () => `DEP-${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`,
  );
  const [depDate, setDepDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [depAmount, setDepAmount] = useState("");
  const [depNarration, setDepNarration] = useState("Annual Fixed Asset Depreciation Journal");

  const [poOpen, setPoOpen] = useState(false);
  const [poMode, setPoMode] = useState<"PURCHASE_EXPENSE" | "FIXED_ASSET">("FIXED_ASSET");
  const [poAssetCode, setPoAssetCode] = useState<"1500" | "1510" | "1520" | "1530">("1520");
  const [poVendorId, setPoVendorId] = useState("");
  const [poCostCentreId, setPoCostCentreId] = useState("");
  const [poBaseAmount, setPoBaseAmount] = useState("");
  const [poGstAmount, setPoGstAmount] = useState("0");
  const [poTdsAmount, setPoTdsAmount] = useState("0");
  const [poBillRef, setPoBillRef] = useState("");
  const [poNarration, setPoNarration] = useState("");

  // Create/Edit Modal State
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<CoaDirectoryItem | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [type, setType] = useState<CoaDirectoryItem["type"]>("EXPENSE");
  const [subGroup, setSubGroup] = useState("Indirect Expenses");
  const [gstApplicability, setGstApplicability] = useState("EXEMPT");
  const [hsnSacCode, setHsnSacCode] = useState("");
  const [gstRate, setGstRate] = useState("0");
  const [tdsSection, setTdsSection] = useState("");
  const [isPettyCash, setIsPettyCash] = useState(false);
  const [description, setDescription] = useState("");

  // Go-Live Opening Balances Drawer State
  const [obOpen, setObOpen] = useState(false);
  const [obDate, setObDate] = useState(() => {
    const now = new Date();
    const fyYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    return `${fyYear}-04-01`;
  });
  const [obNarration, setObNarration] = useState("Go-live Opening Balance Entry");
  const [autoBalanceEquity, setAutoBalanceEquity] = useState(true);
  const [obRows, setObRows] = useState<
    Array<{ accountId: string; side: "DEBIT" | "CREDIT"; amount: string }>
  >(() => [
    {
      accountId: accounts[0]?.id || "",
      side: "DEBIT",
      amount: "",
    },
  ]);

  const [isPending, startTransition] = useTransition();

  const typeTotals = useMemo(() => {
    const map: Record<CoaDirectoryItem["type"], { count: number; total: number }> = {
      ASSET: { count: 0, total: 0 },
      LIABILITY: { count: 0, total: 0 },
      EQUITY: { count: 0, total: 0 },
      REVENUE: { count: 0, total: 0 },
      EXPENSE: { count: 0, total: 0 },
    };
    for (const a of accounts) {
      if (!a.isActive) continue;
      map[a.type].count += 1;
      map[a.type].total += Number(a.closingBalance || 0);
    }
    return map;
  }, [accounts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => {
      if (!showInactive && !a.isActive) return false;
      if (activeType !== "ALL" && a.type !== activeType) return false;
      if (!q) return true;
      return (
        a.code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.subGroup.toLowerCase().includes(q)
      );
    });
  }, [accounts, search, activeType, showInactive]);

  const groupedBySubGroup = useMemo(() => {
    const groups = new Map<string, CoaDirectoryItem[]>();
    for (const acc of filtered) {
      const key = `${acc.type}::${acc.subGroup}`;
      const list = groups.get(key) || [];
      list.push(acc);
      groups.set(key, list);
    }
    return Array.from(groups.entries()).map(([key, items]) => {
      const [gType, gName] = key.split("::");
      return {
        type: gType as CoaDirectoryItem["type"],
        subGroup: gName || "General",
        items,
      };
    });
  }, [filtered]);

  const obTotals = useMemo(() => {
    let dr = 0;
    let cr = 0;
    for (const r of obRows) {
      const amt = Number(r.amount || 0);
      if (!Number.isFinite(amt) || amt <= 0) continue;
      if (r.side === "DEBIT") dr += amt;
      else cr += amt;
    }
    return {
      dr,
      cr,
      diff: Math.abs(dr - cr),
      balanced: dr > 0 && Math.round(dr * 100) === Math.round(cr * 100),
    };
  }, [obRows]);

  function openCreateDrawer() {
    setEditing(null);
    setCode("");
    setName("");
    setType("EXPENSE");
    setSubGroup("Indirect Expenses");
    setGstApplicability("EXEMPT");
    setHsnSacCode("");
    setGstRate("0");
    setTdsSection("");
    setIsPettyCash(false);
    setDescription("");
    setDrawerOpen(true);
  }

  function openEditDrawer(acc: CoaDirectoryItem) {
    setEditing(acc);
    setCode(acc.code);
    setName(acc.name);
    setType(acc.type);
    setSubGroup(acc.subGroup);
    setGstApplicability(acc.gstApplicability || "EXEMPT");
    setHsnSacCode(acc.hsnSacCode || "");
    setGstRate(acc.gstRate || "0");
    setTdsSection(acc.tdsSection || "");
    setIsPettyCash(acc.isPettyCash);
    setDescription(acc.description || "");
    setDrawerOpen(true);
  }

  function handleSaveLedger(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      if (editing) {
        const res = await updateLedgerAccountAction(editing.id, {
          name,
          subGroup,
          gstApplicability,
          hsnSacCode: hsnSacCode || null,
          gstRate: Number(gstRate || 0),
          tdsSection: tdsSection || null,
          isPettyCash,
          description: description || null,
        });
        if (res.success) {
          toast.success(`Updated ledger ${editing.code}`);
          setDrawerOpen(false);
          router.refresh();
        } else {
          toast.error(res.error);
        }
      } else {
        const res = await createLedgerAccountAction({
          code,
          name,
          type,
          subGroup,
          gstApplicability,
          hsnSacCode: hsnSacCode || null,
          gstRate: Number(gstRate || 0),
          tdsSection: tdsSection || null,
          isPettyCash,
          description: description || null,
        });
        if (res.success) {
          toast.success(`Created ledger ${code.toUpperCase()} — ${name}`);
          setDrawerOpen(false);
          router.refresh();
        } else {
          toast.error(res.error);
        }
      }
    });
  }

  function handleToggleStatus(acc: CoaDirectoryItem) {
    startTransition(async () => {
      const res = await updateLedgerAccountAction(acc.id, {
        isActive: !acc.isActive,
      });
      if (res.success) {
        toast.success(
          `${acc.code} ${!acc.isActive ? "activated" : "deactivated"} cleanly.`,
        );
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handlePostOpeningBalances(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await postOpeningBalancesAction({
        voucherDate: obDate,
        narration: obNarration,
        autoBalanceWithOpeningEquity: autoBalanceEquity,
        entries: obRows
          .filter((r) => r.accountId && Number(r.amount || 0) > 0)
          .map((r) => ({
            accountId: r.accountId,
            side: r.side,
            amount: Number(r.amount),
          })),
      });
      if (res.success) {
        toast.success(`Opening balance voucher ${res.voucherNumber} posted!`);
        setObOpen(false);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handleSaveAccountingSettings(
    nextMode: "RECEIPT_BASIS" | "ACCRUAL_ON_INVOICE",
    nextAutoPost: boolean,
  ) {
    startTransition(async () => {
      const res = await updateAccountingSettingsAction({
        feeAccountingMode: nextMode,
        autoPostErpVouchers: nextAutoPost,
      });
      if (res.success) {
        setFeeMode(res.settings.feeAccountingMode);
        setAutoPostErp(res.settings.autoPostErpVouchers);
        toast.success(
          `Updated: ${
            res.settings.feeAccountingMode === "ACCRUAL_ON_INVOICE"
              ? "Accrual-on-Invoice (1200/4000)"
              : "Receipt Basis (Indian Cash-Fee Default)"
          }`,
        );
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handlePostDepreciation(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await runFixedAssetDepreciationAction({
        runKey: depRunKey,
        depreciationAmount: Number(depAmount),
        periodDate: depDate,
        narration: depNarration,
      });
      if (res.success) {
        toast.success("Depreciation journal (5500 Dr / 1590 Cr) posted.");
        setDepOpen(false);
        setDepAmount("");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handleRecordPurchaseOrAsset(e: React.FormEvent) {
    e.preventDefault();
    const matchedVendor = vendors.find((v) => v.id === poVendorId);
    startTransition(async () => {
      const res = await recordAssetOrPurchaseVoucherAction({
        referenceId: poBillRef.trim() || `BILL-${Date.now()}`,
        mode: poMode,
        baseAmount: Number(poBaseAmount),
        gstInputAmount: Number(poGstAmount || 0),
        tdsAmount: Number(poTdsAmount || 0),
        fixedAssetCode: poMode === "FIXED_ASSET" ? poAssetCode : undefined,
        vendorId: poVendorId || null,
        vendorName: matchedVendor?.name || null,
        billReference: poBillRef.trim() || null,
        costCentreId: poCostCentreId || null,
        narration: poNarration,
      });
      if (res.success) {
        toast.success("Purchase / Fixed Asset voucher posted to GL.");
        setPoOpen(false);
        setPoBaseAmount("");
        setPoGstAmount("0");
        setPoTdsAmount("0");
        setPoBillRef("");
        setPoNarration("");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* Header Bar — Apple HIG Material */}
      <div className="bg-card border border-border/40 rounded-2xl p-6 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#00875A]/10 text-[#00875A] dark:text-[#63E6BE] border border-[#00875A]/20">
            <BookOpen className="w-3.5 h-3.5" />
            Accounts Info &bull; Chart of Accounts
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            School Chart of Accounts &amp; Ledgers
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Tally-grouped ledgers covering Trust Funds, Fixed Assets, Duties &amp; Taxes, Fee Heads, and Bank Vaults. Click any ledger to inspect its running statement.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {canCreate && (
            <>
              <button
                type="button"
                onClick={() => setPoOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-sm font-semibold text-foreground transition"
              >
                <ArrowUpRight className="w-4 h-4 text-[#00875A] dark:text-[#63E6BE]" />
                <span>Purchase / Asset</span>
              </button>
              <button
                type="button"
                onClick={() => setDepOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-sm font-semibold text-foreground transition"
              >
                <SlidersHorizontal className="w-4 h-4 text-[#00875A] dark:text-[#63E6BE]" />
                <span>Depreciation</span>
              </button>
            </>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => setObOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-sm font-semibold text-foreground transition"
            >
              <Scale className="w-4 h-4 text-[#00875A] dark:text-[#63E6BE]" />
              <span>Opening Balances</span>
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={openCreateDrawer}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-sm font-semibold shadow-sm transition active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>Create Ledger</span>
            </button>
          )}
        </div>
      </div>

      {/* Accounting Mode & ERP Posting Controls (Apple HIG) */}
      <div className="bg-card border border-border/40 rounded-2xl p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#00875A] dark:text-[#63E6BE]" />
            <h2 className="text-sm font-semibold text-foreground">
              Accounting Basis &amp; Cross-Module Auto-Posting
            </h2>
          </div>
          <p className="text-xs text-muted-foreground">
            {feeMode === "ACCRUAL_ON_INVOICE"
              ? "Accrual Mode: Fee & Late Fee invoices debit 1200 Student Receivable on issue; TC fee waivers auto-post Credit Notes."
              : "Receipt Mode (Indian School Default): Fee income books on receipt; Caution Deposit (2100), Payroll, Library Fines, RTE 25% & PO/Asset journals auto-post."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="inline-flex rounded-xl border border-border/60 bg-muted/40 p-1">
            <button
              type="button"
              disabled={!canEdit || isPending}
              onClick={() => handleSaveAccountingSettings("RECEIPT_BASIS", autoPostErp)}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-semibold transition",
                feeMode === "RECEIPT_BASIS"
                  ? "bg-card text-foreground shadow-sm border border-border/40"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Receipt Basis
            </button>
            <button
              type="button"
              disabled={!canEdit || isPending}
              onClick={() => handleSaveAccountingSettings("ACCRUAL_ON_INVOICE", autoPostErp)}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-semibold transition",
                feeMode === "ACCRUAL_ON_INVOICE"
                  ? "bg-card text-foreground shadow-sm border border-border/40"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Accrual on Invoice
            </button>
          </div>

          <button
            type="button"
            disabled={!canEdit || isPending}
            onClick={() => handleSaveAccountingSettings(feeMode, !autoPostErp)}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition",
              autoPostErp
                ? "border-emerald-500/30 bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE]"
                : "border-border/60 bg-background text-muted-foreground",
            )}
          >
            {autoPostErp ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <XCircle className="w-3.5 h-3.5" />
            )}
            <span>Auto-Post ERP Vouchers: {autoPostErp ? "ON" : "OFF"}</span>
          </button>
        </div>
      </div>

      {/* Category Filter Cards (1-Tap Group Switching) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <button
          type="button"
          onClick={() => setActiveType("ALL")}
          className={cn(
            "text-left p-4 rounded-2xl border transition-all",
            activeType === "ALL"
              ? "bg-card border-[#00875A] ring-2 ring-[#00875A]/20 shadow-sm"
              : "bg-card border-border/40 hover:bg-muted/40",
          )}
        >
          <div className="text-xs font-medium text-muted-foreground">All Ledgers</div>
          <div className="text-lg font-bold text-foreground tabular-nums mt-1">
            {accounts.filter((a) => showInactive || a.isActive).length} Accounts
          </div>
        </button>

        {(Object.keys(TYPE_META) as CoaDirectoryItem["type"][]).map((tKey) => {
          const meta = TYPE_META[tKey];
          const stat = typeTotals[tKey];
          const isSelected = activeType === tKey;
          return (
            <button
              key={tKey}
              type="button"
              onClick={() => setActiveType(isSelected ? "ALL" : tKey)}
              className={cn(
                "text-left p-4 rounded-2xl border transition-all",
                isSelected
                  ? "bg-card border-[#00875A] ring-2 ring-[#00875A]/20 shadow-sm"
                  : "bg-card border-border/40 hover:bg-muted/40",
              )}
            >
              <div className="text-xs font-medium text-muted-foreground flex items-center justify-between">
                <span>{meta.label}</span>
                <span className="tabular-nums">{stat.count}</span>
              </div>
              <div className={cn("text-lg font-bold tabular-nums mt-1", meta.color)}>
                {formatInr(stat.total)}
              </div>
            </button>
          );
        })}
      </div>

      {/* Search & Controls */}
      <div className="bg-card border border-border/40 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by ledger code, name, or Tally group (e.g. 2400, Caution, Building Fund, TDS)..."
            className="w-full pl-10 pr-4 py-2.5 min-h-[42px] rounded-xl border border-border/60 bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground cursor-pointer px-3 py-2 rounded-xl hover:bg-muted/40">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
            className="rounded border-border"
          />
          <span>Show deactivated ledgers</span>
        </label>
      </div>

      {/* Grouped Ledger Sections */}
      <div className="space-y-4">
        {groupedBySubGroup.length === 0 ? (
          <div className="bg-card border border-border/40 rounded-2xl p-10 text-center text-sm text-muted-foreground">
            No ledgers match your search filter.
          </div>
        ) : (
          groupedBySubGroup.map((group) => {
            const meta = TYPE_META[group.type];
            return (
              <div
                key={`${group.type}-${group.subGroup}`}
                className="bg-card border border-border/40 rounded-2xl overflow-hidden shadow-sm"
              >
                <div className="px-5 py-3 bg-muted/30 border-b border-border/40 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className={cn("px-2.5 py-0.5 text-[11px] font-semibold rounded-full border", meta.pill)}>
                      {meta.label}
                    </span>
                    <h2 className="text-sm font-semibold text-foreground">
                      {group.subGroup}
                    </h2>
                  </div>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {group.items.length} ledger{group.items.length === 1 ? "" : "s"}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="border-b border-border/40 text-xs text-muted-foreground">
                      <tr>
                        <th className="px-5 py-2.5 font-medium">Code</th>
                        <th className="px-5 py-2.5 font-medium">Ledger Name</th>
                        <th className="px-5 py-2.5 font-medium">Tax / Control</th>
                        <th className="px-5 py-2.5 font-medium text-right">Total Debit</th>
                        <th className="px-5 py-2.5 font-medium text-right">Total Credit</th>
                        <th className="px-5 py-2.5 font-medium text-right">Net Balance</th>
                        <th className="px-5 py-2.5 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {group.items.map((acc) => (
                        <tr
                          key={acc.id}
                          className={cn(
                            "hover:bg-muted/30 transition-colors",
                            !acc.isActive && "opacity-55",
                          )}
                        >
                          <td className="px-5 py-3 font-mono text-xs font-semibold text-foreground whitespace-nowrap">
                            {acc.code}
                          </td>
                          <td className="px-5 py-3">
                            <Link
                              href={`${basePath}/ledgers/${acc.id}` as any}
                              className="font-semibold text-foreground hover:text-[#00875A] dark:hover:text-[#63E6BE] inline-flex items-center gap-1.5 group"
                            >
                              <span>{acc.name}</span>
                              <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                            </Link>
                            {acc.description && (
                              <div className="text-xs text-muted-foreground line-clamp-1">
                                {acc.description}
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-3 text-xs">
                            <div className="flex flex-wrap gap-1">
                              {acc.isSystem && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-muted text-muted-foreground font-medium">
                                  <ShieldCheck className="w-3 h-3" /> System
                                </span>
                              )}
                              {acc.isPettyCash && (
                                <span className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 font-medium">
                                  Petty Cash
                                </span>
                              )}
                              <span className="px-2 py-0.5 rounded-md bg-muted/60 text-muted-foreground">
                                GST: {acc.gstApplicability}
                                {Number(acc.gstRate) > 0 ? ` (${acc.gstRate}%)` : ""}
                              </span>
                              {acc.tdsSection && (
                                <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 font-mono">
                                  TDS {acc.tdsSection}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums text-xs text-muted-foreground">
                            {formatInr(acc.totalDebits)}
                          </td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums text-xs text-muted-foreground">
                            {formatInr(acc.totalCredits)}
                          </td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums font-semibold text-foreground">
                            {formatInr(acc.closingBalance)}{" "}
                            <span className="text-[10px] font-sans text-muted-foreground">
                              {acc.normalSide === "DEBIT" ? "Dr" : "Cr"}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Link
                                href={`${basePath}/ledgers/${acc.id}` as any}
                                className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-border/60 hover:bg-muted text-foreground transition"
                              >
                                Statement
                              </Link>
                              {canEdit && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditDrawer(acc)}
                                    className="p-1.5 rounded-lg border border-border/60 hover:bg-muted text-muted-foreground hover:text-foreground transition"
                                    title="Alter Ledger (GST / TDS / Group)"
                                  >
                                    <SlidersHorizontal className="w-3.5 h-3.5" />
                                  </button>
                                  {!acc.isSystem && (
                                    <button
                                      type="button"
                                      disabled={isPending}
                                      onClick={() => handleToggleStatus(acc)}
                                      className="p-1.5 rounded-lg border border-border/60 hover:bg-muted text-muted-foreground hover:text-foreground transition"
                                      title={acc.isActive ? "Deactivate Ledger" : "Activate Ledger"}
                                    >
                                      {acc.isActive ? (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                      ) : (
                                        <XCircle className="w-3.5 h-3.5 text-rose-500" />
                                      )}
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Create / Alter Ledger Sheet */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="w-full max-w-lg bg-card border border-border/50 rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-border/40 flex items-center justify-between">
              <h2 className="text-lg font-bold text-foreground">
                {editing ? `Alter Ledger: ${editing.code}` : "Create Ledger Account"}
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveLedger} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    Ledger Code
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editing)}
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="e.g. 5420-LAB"
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    Primary Classification
                  </label>
                  <select
                    disabled={Boolean(editing)}
                    value={type}
                    onChange={(e) => setType(e.target.value as CoaDirectoryItem["type"])}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm disabled:opacity-60"
                  >
                    <option value="ASSET">ASSET</option>
                    <option value="LIABILITY">LIABILITY</option>
                    <option value="EQUITY">EQUITY / FUND</option>
                    <option value="REVENUE">INCOME / REVENUE</option>
                    <option value="EXPENSE">EXPENSE</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Ledger Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Science Lab Consumables"
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    Tally Group (Under)
                  </label>
                  <select
                    value={subGroup}
                    onChange={(e) => setSubGroup(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  >
                    {TALLY_SUBGROUP_OPTIONS.map((sg) => (
                      <option key={sg} value={sg}>
                        {sg}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    GST Applicability
                  </label>
                  <select
                    value={gstApplicability}
                    onChange={(e) => setGstApplicability(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  >
                    <option value="EXEMPT">Exempt (Education)</option>
                    <option value="TAXABLE">Taxable (Commercial/Goods)</option>
                    <option value="NA">Not Applicable</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    HSN / SAC
                  </label>
                  <input
                    type="text"
                    value={hsnSacCode}
                    onChange={(e) => setHsnSacCode(e.target.value)}
                    placeholder="999293"
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    GST Rate %
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="28"
                    value={gstRate}
                    onChange={(e) => setGstRate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    TDS Section
                  </label>
                  <input
                    type="text"
                    value={tdsSection}
                    onChange={(e) => setTdsSection(e.target.value.toUpperCase())}
                    placeholder="194C / 194J"
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Description / Audit Notes
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={isPettyCash}
                  onChange={(e) => setIsPettyCash(e.target.checked)}
                />
                <span>Treat as Petty Cash Imprest Ledger</span>
              </label>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="px-4 py-2 rounded-xl border border-border/60 text-sm font-medium text-foreground hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="px-5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {isPending ? "Saving..." : editing ? "Save Changes" : "Create Ledger"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Go-Live Opening Balances Modal */}
      {obOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="w-full max-w-2xl bg-card border border-border/50 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-border/40 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-foreground">
                  Post Go-Live Opening Balances
                </h2>
                <p className="text-xs text-muted-foreground">
                  Posts a balanced JOURNAL voucher through postManualOpeningBalance inside an OPEN fiscal period.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setObOpen(false)}
                className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePostOpeningBalances} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Opening Date</label>
                  <input
                    type="date"
                    required
                    value={obDate}
                    onChange={(e) => setObDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Narration</label>
                  <input
                    type="text"
                    required
                    value={obNarration}
                    onChange={(e) => setObNarration(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  />
                </div>
              </div>

              <div className="space-y-2">
                {obRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={row.accountId}
                      onChange={(e) =>
                        setObRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, accountId: e.target.value } : r)),
                        )
                      }
                      className="col-span-6 px-3 py-2 rounded-xl border border-border/60 bg-background text-xs"
                    >
                      {accounts
                        .filter((a) => a.isActive)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.code} — {a.name}
                          </option>
                        ))}
                    </select>
                    <select
                      value={row.side}
                      onChange={(e) =>
                        setObRows((prev) =>
                          prev.map((r, i) =>
                            i === idx
                              ? { ...r, side: e.target.value as "DEBIT" | "CREDIT" }
                              : r,
                          ),
                        )
                      }
                      className="col-span-2 px-2 py-2 rounded-xl border border-border/60 bg-background text-xs font-semibold"
                    >
                      <option value="DEBIT">Dr</option>
                      <option value="CREDIT">Cr</option>
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={row.amount}
                      onChange={(e) =>
                        setObRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r)),
                        )
                      }
                      className="col-span-3 px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono text-right"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setObRows((prev) =>
                          prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev,
                        )
                      }
                      className="col-span-1 text-center text-rose-500 text-xs font-bold py-2"
                    >
                      &times;
                    </button>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() =>
                    setObRows((prev) => [
                      ...prev,
                      { accountId: accounts[0]?.id || "", side: "CREDIT", amount: "" },
                    ])
                  }
                  className="text-xs font-semibold text-[#00875A] dark:text-[#63E6BE] hover:underline"
                >
                  + Add Ledger Line
                </button>
              </div>

              <div className="p-3.5 rounded-xl bg-muted/40 border border-border/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="space-x-4 font-mono tabular-nums">
                  <span>Dr: {formatInr(obTotals.dr)}</span>
                  <span>Cr: {formatInr(obTotals.cr)}</span>
                  <span
                    className={
                      obTotals.balanced ? "text-emerald-600 font-semibold" : "text-amber-600 font-semibold"
                    }
                  >
                    {obTotals.balanced
                      ? "Matched"
                      : `Difference: ${formatInr(obTotals.diff)}`}
                  </span>
                </div>
                <label className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={autoBalanceEquity}
                    onChange={(e) => setAutoBalanceEquity(e.target.checked)}
                  />
                  <span>Auto-offset diff to 3000 Opening Equity</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setObOpen(false)}
                  className="px-4 py-2 rounded-xl border border-border/60 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending || (obTotals.dr === 0 && obTotals.cr === 0)}
                  className="px-5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {isPending ? "Posting..." : "Post Opening Balances"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fixed Asset / Purchase Voucher Modal */}
      {poOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/40 rounded-2xl w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-border/40 flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground">
                Post Purchase / Fixed Asset Capitalization
              </h2>
              <button
                type="button"
                onClick={() => setPoOpen(false)}
                className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted/60"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRecordPurchaseOrAsset} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    Voucher Target
                  </label>
                  <select
                    value={poMode}
                    onChange={(e) =>
                      setPoMode(e.target.value as "PURCHASE_EXPENSE" | "FIXED_ASSET")
                    }
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  >
                    <option value="FIXED_ASSET">Fixed Asset (Capitalize)</option>
                    <option value="PURCHASE_EXPENSE">Campus Expense (5400)</option>
                  </select>
                </div>
                {poMode === "FIXED_ASSET" && (
                  <div>
                    <label className="block text-xs font-semibold text-muted-foreground mb-1">
                      Asset Ledger Block
                    </label>
                    <select
                      value={poAssetCode}
                      onChange={(e) =>
                        setPoAssetCode(
                          e.target.value as "1500" | "1510" | "1520" | "1530",
                        )
                      }
                      className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                    >
                      <option value="1500">1500 • Land &amp; Buildings</option>
                      <option value="1510">1510 • Furniture &amp; Fixtures</option>
                      <option value="1520">1520 • Computers &amp; Lab Equipment</option>
                      <option value="1530">1530 • School Buses &amp; Vehicles</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    Sundry Creditor / Vendor
                  </label>
                  <select
                    value={poVendorId}
                    onChange={(e) => setPoVendorId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  >
                    <option value="">General Sundry Creditor (2200)</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    Cost Centre (Optional)
                  </label>
                  <select
                    value={poCostCentreId}
                    onChange={(e) => setPoCostCentreId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  >
                    <option value="">None</option>
                    {costCentres
                      .filter((c) => c.isActive)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code} • {c.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    Base Amount (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={poBaseAmount}
                    onChange={(e) => setPoBaseAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    GST Input 1300 (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={poGstAmount}
                    onChange={(e) => setPoGstAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    TDS 2400 (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={poTdsAmount}
                    onChange={(e) => setPoTdsAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    Bill / PO Number
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. PO-2026-014"
                    value={poBillRef}
                    onChange={(e) => setPoBillRef(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    Narration
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Smartboards for Block B"
                    value={poNarration}
                    onChange={(e) => setPoNarration(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPoOpen(false)}
                  className="px-4 py-2 rounded-xl border border-border/60 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="px-5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {isPending ? "Posting..." : "Post Purchase Voucher"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fixed Asset Depreciation Journal Modal */}
      {depOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/40 rounded-2xl w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-border/40 flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground">
                Post Fixed Asset Depreciation (5500 / 1590)
              </h2>
              <button
                type="button"
                onClick={() => setDepOpen(false)}
                className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted/60"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePostDepreciation} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1">
                  Run Key (Idempotent Reference)
                </label>
                <input
                  type="text"
                  required
                  value={depRunKey}
                  onChange={(e) => setDepRunKey(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    Period Date
                  </label>
                  <input
                    type="date"
                    required
                    value={depDate}
                    onChange={(e) => setDepDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    Depreciation Amount (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={depAmount}
                    onChange={(e) => setDepAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1">
                  Narration
                </label>
                <input
                  type="text"
                  required
                  value={depNarration}
                  onChange={(e) => setDepNarration(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDepOpen(false)}
                  className="px-4 py-2 rounded-xl border border-border/60 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="px-5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {isPending ? "Posting..." : "Post Depreciation"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
