"use client";

import React, { useMemo, useRef, useState, useTransition } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  FileText,
  Plus,
  Printer,
  Edit3,
  Clock,
  CheckCircle2,
  XCircle,
  Search,
  Sparkles,
  Keyboard,
  Trash2,
  RotateCcw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  cancelVoucherAction,
  clearPostDatedVoucherAction,
  createManualVoucherAction,
  editDraftVoucherAction,
} from "./actions";
import { useTallyHotkeys, type TallyHotVoucherType } from "./useTallyHotkeys";
import { VoucherPrintSheet, type VoucherPrintItem } from "./VoucherPrintSheet";
import { cn } from "@/lib/utils";

type VoucherTypeValue =
  | "RECEIPT"
  | "PAYMENT"
  | "CONTRA"
  | "JOURNAL"
  | "CREDIT_NOTE"
  | "DEBIT_NOTE"
  | "SALES"
  | "PURCHASE";

export interface VoucherLineItem {
  id: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debitAmount: string;
  creditAmount: string;
  costCentreId: string | null;
  costCentreLabel: string | null;
}

export interface VoucherItem {
  id: string;
  voucherNumber: string;
  voucherType: string;
  voucherDate: string;
  narration: string;
  amount: string;
  status: string;
  sourceType: string;
  rejectionReason: string | null;
  partyType: string | null;
  partyId: string | null;
  partyLabel: string | null;
  bankAccountId: string | null;
  costCentreId: string | null;
  costCentreLabel: string | null;
  billReference: string | null;
  isPostDated: boolean;
  pdcDate: string | null;
  instrumentNumber: string | null;
  instrumentDate: string | null;
  lines: VoucherLineItem[];
}

export interface AccountOption {
  id: string;
  code: string;
  name: string;
  type: string;
  subGroup?: string | null | undefined;
  tdsSection?: string | null | undefined;
  tdsRate?: string | null | undefined;
  gstRate?: string | null | undefined;
}

export interface VendorOption {
  id: string;
  vendorCode: string;
  name: string;
  tdsApplicable: boolean;
  defaultTdsSection: string | null;
  defaultTdsRate: string;
  gstin: string | null;
}

export interface CostCentreOption {
  id: string;
  code: string;
  name: string;
  category: string;
}

export interface BankAccountOption {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
}

interface PresetQuery {
  new?: string | undefined;
  partyType?: string | undefined;
  partyId?: string | undefined;
  amount?: string | undefined;
  narration?: string | undefined;
}

interface EditableLine {
  accountId: string;
  side: "DEBIT" | "CREDIT";
  amount: string;
  costCentreId: string;
}

const VOUCHER_TYPES: VoucherTypeValue[] = [
  "CONTRA",
  "PAYMENT",
  "RECEIPT",
  "JOURNAL",
  "SALES",
  "PURCHASE",
  "DEBIT_NOTE",
  "CREDIT_NOTE",
];

const HOTKEY_CHIPS: Array<{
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

function isValidVoucherType(val?: string): val is VoucherTypeValue {
  return Boolean(val && VOUCHER_TYPES.includes(val as VoucherTypeValue));
}

export function VouchersClient({
  basePath = "/school/accounting",
  schoolName,
  initialVouchers,
  accounts,
  vendors = [],
  costCentres = [],
  bankAccounts = [],
  canCancel,
  canApprove = false,
  initialPreset,
}: {
  basePath?: string | undefined;
  schoolName?: string | undefined;
  initialVouchers: VoucherItem[];
  accounts: AccountOption[];
  vendors?: VendorOption[] | undefined;
  costCentres?: CostCentreOption[] | undefined;
  bankAccounts?: BankAccountOption[] | undefined;
  canCancel: boolean;
  canApprove?: boolean | undefined;
  initialPreset?: PresetQuery | undefined;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const presetType = isValidVoucherType(initialPreset?.new?.toUpperCase())
    ? (initialPreset?.new?.toUpperCase() as VoucherTypeValue)
    : "PAYMENT";

  const [showForm, setShowForm] = useState(Boolean(initialPreset?.new));
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [printTarget, setPrintTarget] = useState<VoucherPrintItem | null>(null);
  const [reverseDialogTarget, setReverseDialogTarget] = useState<VoucherItem | null>(null);
  const [reverseReason, setReverseReason] = useState("");

  const [voucherType, setVoucherType] = useState<VoucherTypeValue>(presetType);
  const [voucherDate, setVoucherDate] = useState(
    () => new Date().toISOString().slice(0, 10),
  );
  const [narration, setNarration] = useState(initialPreset?.narration || "");
  const [partyType, setPartyType] = useState<"NONE" | "VENDOR" | "OTHER">(
    initialPreset?.partyType === "VENDOR" ? "VENDOR" : "NONE",
  );
  const [partyId, setPartyId] = useState(initialPreset?.partyId || "");
  const [bankAccountId, setBankAccountId] = useState("");
  const [costCentreId, setCostCentreId] = useState("");
  const [billReference, setBillReference] = useState("");
  const [instrumentNumber, setInstrumentNumber] = useState("");
  const [instrumentDate, setInstrumentDate] = useState("");
  const [isPostDated, setIsPostDated] = useState(false);
  const [pdcDate, setPdcDate] = useState("");

  // Optional TDS & GST Tax Helper inputs
  const [grossBillInput, setGrossBillInput] = useState(initialPreset?.amount || "");
  const [gstRateInput, setGstRateInput] = useState("0");
  const [tdsRateInput, setTdsRateInput] = useState(() => {
    const v = vendors.find((row) => row.id === initialPreset?.partyId);
    return v?.tdsApplicable ? v.defaultTdsRate : "0";
  });

  const defaultDrAcc = useMemo(
    () =>
      accounts.find((a) => a.type === "EXPENSE")?.id || accounts[0]?.id || "",
    [accounts],
  );
  const defaultCrAcc = useMemo(
    () =>
      accounts.find((a) => a.code === "1000" || a.code.startsWith("1010"))?.id ||
      accounts[1]?.id ||
      accounts[0]?.id ||
      "",
    [accounts],
  );

  const [lines, setLines] = useState<EditableLine[]>([
    {
      accountId: defaultDrAcc,
      side: "DEBIT",
      amount: initialPreset?.amount || "0",
      costCentreId: "",
    },
    {
      accountId: defaultCrAcc,
      side: "CREDIT",
      amount: initialPreset?.amount || "0",
      costCentreId: "",
    },
  ]);

  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  function openNewVoucher(nextType: VoucherTypeValue) {
    setEditingDraftId(null);
    setVoucherType(nextType);
    setShowForm(true);
    setNarration("");
    setBillReference("");
    setInstrumentNumber("");
    setInstrumentDate("");
    setIsPostDated(false);
    setPdcDate("");
  }

  useTallyHotkeys({
    onVoucherType: (hotType) => openNewVoucher(hotType),
    onDateFilterFocus: () => {
      searchInputRef.current?.focus();
    },
    onTogglePdc: () => {
      if (showForm) setIsPostDated((prev) => !prev);
    },
    onEscape: () => {
      if (printTarget) {
        setPrintTarget(null);
        return;
      }
      if (reverseDialogTarget) {
        setReverseDialogTarget(null);
        return;
      }
      if (showForm) {
        setShowForm(false);
        setEditingDraftId(null);
      }
    },
  });

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return initialVouchers.filter((v) => {
      if (typeFilter !== "ALL" && v.voucherType !== typeFilter) return false;
      if (statusFilter !== "ALL" && v.status !== statusFilter) return false;
      if (!q) return true;
      return (
        v.voucherNumber.toLowerCase().includes(q) ||
        v.narration.toLowerCase().includes(q) ||
        (v.partyLabel || "").toLowerCase().includes(q) ||
        (v.billReference || "").toLowerCase().includes(q) ||
        (v.instrumentNumber || "").toLowerCase().includes(q)
      );
    });
  }, [initialVouchers, typeFilter, statusFilter, searchQuery]);

  const totals = useMemo(() => {
    let dr = 0;
    let cr = 0;
    for (const l of lines) {
      const amt = Number(l.amount) || 0;
      if (l.side === "DEBIT") dr += amt;
      else cr += amt;
    }
    return {
      dr,
      cr,
      balanced: dr > 0 && Math.abs(dr - cr) < 0.01,
    };
  }, [lines]);

  function handleSelectVendor(vendorId: string) {
    setPartyId(vendorId);
    const v = vendors.find((item) => item.id === vendorId);
    if (v?.tdsApplicable) {
      setTdsRateInput(v.defaultTdsRate || "2");
    } else {
      setTdsRateInput("0");
    }
  }

  function applyTaxAndTdsSplit() {
    const gross = Number(grossBillInput);
    if (!Number.isFinite(gross) || gross <= 0) {
      toast.error("Enter a valid positive base/gross bill amount first.");
      return;
    }
    const gstPct = Math.max(0, Math.min(28, Number(gstRateInput) || 0));
    const tdsPct = Math.max(0, Math.min(30, Number(tdsRateInput) || 0));

    const gstAmount = Math.round((gross * gstPct) / 100 * 100) / 100;
    const invoiceTotal = Math.round((gross + gstAmount) * 100) / 100;
    const tdsAmount = Math.round((gross * tdsPct) / 100 * 100) / 100;
    const netPayable = Math.round((invoiceTotal - tdsAmount) * 100) / 100;

    const expenseAcc =
      accounts.find((a) => a.type === "EXPENSE")?.id || defaultDrAcc;
    const gstInputAcc =
      accounts.find((a) => a.code === "1300" || a.name.toLowerCase().includes("gst input"))?.id ||
      expenseAcc;
    const tdsPayableAcc =
      accounts.find((a) => a.code === "2400" || a.name.toLowerCase().includes("tds payable"))?.id ||
      accounts.find((a) => a.subGroup === "Duties & Taxes")?.id ||
      defaultCrAcc;
    const payableOrBankAcc =
      voucherType === "PURCHASE"
        ? accounts.find((a) => a.code === "2200" || a.subGroup === "Sundry Creditors")?.id ||
          defaultCrAcc
        : bankAccountId
          ? accounts.find((a) => a.code === `1010-${bankAccountId.slice(0, 8).toUpperCase()}`)?.id ||
            defaultCrAcc
          : defaultCrAcc;

    const nextLines: EditableLine[] = [
      {
        accountId: expenseAcc,
        side: "DEBIT",
        amount: gross.toFixed(2),
        costCentreId,
      },
    ];
    if (gstAmount > 0) {
      nextLines.push({
        accountId: gstInputAcc,
        side: "DEBIT",
        amount: gstAmount.toFixed(2),
        costCentreId,
      });
    }
    if (tdsAmount > 0) {
      nextLines.push({
        accountId: tdsPayableAcc,
        side: "CREDIT",
        amount: tdsAmount.toFixed(2),
        costCentreId: "",
      });
    }
    nextLines.push({
      accountId: payableOrBankAcc,
      side: "CREDIT",
      amount: netPayable.toFixed(2),
      costCentreId: "",
    });
    setLines(nextLines);
    toast.success(
      `Split applied: Base ₹${gross.toFixed(2)}${gstAmount > 0 ? ` + GST ₹${gstAmount.toFixed(2)}` : ""}${tdsAmount > 0 ? ` − TDS ₹${tdsAmount.toFixed(2)}` : ""} = Net ₹${netPayable.toFixed(2)}`,
    );
  }

  function loadDraftIntoForm(v: VoucherItem) {
    setEditingDraftId(v.id);
    setVoucherType(
      isValidVoucherType(v.voucherType) ? v.voucherType : "JOURNAL",
    );
    setVoucherDate(v.voucherDate);
    setNarration(v.narration);
    setPartyType(v.partyType === "VENDOR" ? "VENDOR" : "NONE");
    setPartyId(v.partyId || "");
    setBankAccountId(v.bankAccountId || "");
    setCostCentreId(v.costCentreId || "");
    setBillReference(v.billReference || "");
    setInstrumentNumber(v.instrumentNumber || "");
    setInstrumentDate(v.instrumentDate || "");
    setIsPostDated(v.isPostDated);
    setPdcDate(v.pdcDate || "");
    setLines(
      v.lines.map((l) => ({
        accountId: l.accountId,
        side: Number(l.debitAmount) > 0 ? "DEBIT" : "CREDIT",
        amount:
          Number(l.debitAmount) > 0
            ? String(l.debitAmount)
            : String(l.creditAmount),
        costCentreId: l.costCentreId || "",
      })),
    );
    setShowForm(true);
  }

  function submitVoucher(submitForApproval: boolean) {
    if (!totals.balanced) {
      toast.error("Total Debits must equal Total Credits before saving.");
      return;
    }
    if (narration.trim().length < 3) {
      toast.error("Please enter a narration of at least 3 characters.");
      return;
    }
    if (isPostDated && !pdcDate) {
      toast.error("Please select the PDC maturity date for Post-Dated vouchers.");
      return;
    }

    const payload = {
      voucherType,
      voucherDate,
      narration: narration.trim(),
      partyType: partyType === "NONE" ? null : partyType,
      partyId: partyType === "VENDOR" && partyId ? partyId : null,
      bankAccountId: bankAccountId || null,
      costCentreId: costCentreId || null,
      billReference: billReference.trim() || null,
      instrumentNumber: instrumentNumber.trim() || null,
      instrumentDate: instrumentDate || null,
      isPostDated,
      pdcDate: isPostDated && pdcDate ? pdcDate : null,
      tdsRate: Number(tdsRateInput) || 0,
      amount: totals.dr,
      submitForApproval,
      lines: lines.map((l) => ({
        accountId: l.accountId,
        costCentreId: l.costCentreId || costCentreId || null,
        debitAmount: l.side === "DEBIT" ? Number(l.amount) : 0,
        creditAmount: l.side === "CREDIT" ? Number(l.amount) : 0,
      })),
    };

    startTransition(async () => {
      const res = editingDraftId
        ? await editDraftVoucherAction({ ...payload, voucherId: editingDraftId })
        : await createManualVoucherAction(payload);
      if (res.success) {
        toast.success(
          `Voucher ${res.voucherNumber} (${res.status}) saved successfully.`,
        );
        setShowForm(false);
        setEditingDraftId(null);
        setNarration("");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handleClearPdc(v: VoucherItem) {
    startTransition(async () => {
      const res = await clearPostDatedVoucherAction(v.id);
      if (res.success) {
        toast.success(`PDC ${res.voucherNumber} cleared and posted to general ledger.`);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function confirmReversal() {
    if (!reverseDialogTarget) return;
    if (reverseReason.trim().length < 3) {
      toast.error("Please provide a valid reversal reason (at least 3 chars).");
      return;
    }
    const targetId = reverseDialogTarget.id;
    startTransition(async () => {
      const res = await cancelVoucherAction(targetId, reverseReason.trim());
      if (res.success) {
        toast.success(`Reversed via contra voucher ${res.reversalVoucherNumber}.`);
        setReverseDialogTarget(null);
        setReverseReason("");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-card p-6 rounded-2xl border border-border/40 shadow-xs">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] border border-emerald-500/20">
            <Keyboard className="w-3.5 h-3.5" /> Tally Hotkeys Active (F4–F9)
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Voucher Entry & Day Journal
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Double-entry vouchers with TDS/GST auto-split, Cost Centres, Post-Dated (PDC) controls, and audit reversals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canApprove && (
            <Link
              href={`${basePath}/vouchers/approvals` as any}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition"
            >
              <Clock className="w-3.5 h-3.5 text-amber-500" />
              Approvals Queue
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              if (showForm) {
                setShowForm(false);
                setEditingDraftId(null);
              } else {
                openNewVoucher("PAYMENT");
              }
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition cursor-pointer shadow-xs"
          >
            {showForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {showForm ? "Close Entry (Esc)" : "New Voucher"}
          </button>
        </div>
      </div>

      {/* Tally Function Key Quick Dock */}
      <div className="flex flex-wrap items-center gap-2 bg-card px-4 py-3 rounded-2xl border border-border/40">
        {HOTKEY_CHIPS.map((chip) => {
          const active = showForm && voucherType === chip.type;
          return (
            <button
              key={chip.hotkey}
              type="button"
              onClick={() => openNewVoucher(chip.type)}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer border",
                active
                  ? "bg-[#00875A] text-white border-[#00875A]"
                  : "bg-background hover:bg-muted/60 text-foreground border-border/50",
              )}
            >
              <kbd className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-black/10 dark:bg-white/10">
                {chip.hotkey}
              </kbd>
              {chip.label}
            </button>
          );
        })}
        <span className="ml-auto text-[11px] font-mono text-muted-foreground hidden sm:inline">
          Alt+F2 Search • Alt+T Toggle PDC • Esc Close
        </span>
      </div>

      {showForm && (
        <div className="bg-card rounded-3xl border border-border/40 shadow-sm p-5 md:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border/40">
            <div>
              <h2 className="text-base font-bold text-foreground">
                {editingDraftId
                  ? `Edit Draft Voucher (${voucherType})`
                  : `New ${voucherType} Voucher`}
              </h2>
              <p className="text-xs text-muted-foreground">
                {canApprove
                  ? "Admin/Principal submissions post directly to General Ledger unless marked Post-Dated (PDC)."
                  : "Submissions enter PENDING_APPROVAL until verified by Principal/Admin."}
              </p>
            </div>
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-border/50 bg-background text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={isPostDated}
                onChange={(e) => setIsPostDated(e.target.checked)}
                className="accent-[#00875A]"
              />
              Post-Dated (PDC) <kbd className="font-mono text-[10px] opacity-70">Alt+T</kbd>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Voucher Type
              </label>
              <select
                value={voucherType}
                onChange={(e) => setVoucherType(e.target.value as VoucherTypeValue)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm text-foreground"
              >
                {VOUCHER_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.replace("_", " ")}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Voucher Date *
              </label>
              <input
                type="date"
                value={voucherDate}
                onChange={(e) => setVoucherDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono text-foreground"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Party Type / Vendor
              </label>
              <div className="flex gap-1.5">
                <select
                  value={partyType}
                  onChange={(e) => {
                    const next = e.target.value as "NONE" | "VENDOR" | "OTHER";
                    setPartyType(next);
                    if (next !== "VENDOR") setPartyId("");
                  }}
                  className="w-28 px-2 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
                >
                  <option value="NONE">None</option>
                  <option value="VENDOR">Vendor</option>
                  <option value="OTHER">Other</option>
                </select>
                {partyType === "VENDOR" && (
                  <select
                    value={partyId}
                    onChange={(e) => handleSelectVendor(e.target.value)}
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
                  >
                    <option value="">Select vendor...</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.vendorCode})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Department / Cost Centre
              </label>
              <select
                value={costCentreId}
                onChange={(e) => setCostCentreId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm text-foreground"
              >
                <option value="">Unallocated (General)</option>
                {costCentres.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} — {cc.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Bank Account
              </label>
              <select
                value={bankAccountId}
                onChange={(e) => setBankAccountId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm text-foreground"
              >
                <option value="">Cash / Ledger Direct</option>
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bankName} — {b.accountName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Bill / Invoice Ref
              </label>
              <input
                type="text"
                placeholder="e.g. INV-2026-089"
                value={billReference}
                onChange={(e) => setBillReference(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono text-foreground"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Cheque / UTR Number
              </label>
              <input
                type="text"
                placeholder="Optional Chq / NEFT Ref"
                value={instrumentNumber}
                onChange={(e) => setInstrumentNumber(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono text-foreground"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                {isPostDated ? "PDC Maturity Date *" : "Instrument Date"}
              </label>
              <input
                type="date"
                value={isPostDated ? pdcDate : instrumentDate}
                onChange={(e) =>
                  isPostDated
                    ? setPdcDate(e.target.value)
                    : setInstrumentDate(e.target.value)
                }
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono text-foreground"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Narration *
            </label>
            <input
              type="text"
              required
              minLength={3}
              value={narration}
              onChange={(e) => setNarration(e.target.value)}
              placeholder="Being transaction towards..."
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm text-foreground"
            />
          </div>

          {/* Tally TDS & GST Auto-Split Strip */}
          <div className="p-3.5 rounded-2xl bg-muted/30 border border-border/40 flex flex-wrap items-end gap-3">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#00875A] dark:text-[#63E6BE] flex items-center gap-1 mb-1">
                <Sparkles className="w-3.5 h-3.5" /> TDS & GST Auto-Split
              </span>
              <input
                type="number"
                min={0}
                step="0.01"
                placeholder="Base ₹"
                value={grossBillInput}
                onChange={(e) => setGrossBillInput(e.target.value)}
                className="w-32 px-2.5 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-muted-foreground mb-1">
                GST %
              </label>
              <input
                type="number"
                min={0}
                max={28}
                step="0.5"
                value={gstRateInput}
                onChange={(e) => setGstRateInput(e.target.value)}
                className="w-20 px-2.5 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-muted-foreground mb-1">
                TDS %
              </label>
              <input
                type="number"
                min={0}
                max={30}
                step="0.5"
                value={tdsRateInput}
                onChange={(e) => setTdsRateInput(e.target.value)}
                className="w-20 px-2.5 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-mono tabular-nums"
              />
            </div>
            <button
              type="button"
              onClick={applyTaxAndTdsSplit}
              className="px-3.5 py-1.5 rounded-xl border border-border/60 bg-card hover:bg-muted/60 text-xs font-semibold text-foreground transition cursor-pointer"
            >
              Auto-Split Bill Lines
            </button>
          </div>

          {/* Double Entry Lines */}
          <div className="space-y-2">
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                <select
                  value={line.accountId}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx] = { ...line, accountId: e.target.value };
                    setLines(next);
                  }}
                  className="md:col-span-5 px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name} ({a.type})
                    </option>
                  ))}
                </select>
                <select
                  value={line.costCentreId}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx] = { ...line, costCentreId: e.target.value };
                    setLines(next);
                  }}
                  className="md:col-span-2 px-2.5 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
                >
                  <option value="">Line CC: Inherit</option>
                  {costCentres.map((cc) => (
                    <option key={cc.id} value={cc.id}>
                      {cc.code}
                    </option>
                  ))}
                </select>
                <select
                  value={line.side}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx] = { ...line, side: e.target.value as "DEBIT" | "CREDIT" };
                    setLines(next);
                  }}
                  className="md:col-span-2 px-2.5 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
                >
                  <option value="DEBIT">Debit (Dr)</option>
                  <option value="CREDIT">Credit (Cr)</option>
                </select>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={line.amount}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx] = { ...line, amount: e.target.value };
                    setLines(next);
                  }}
                  className="md:col-span-2 px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono tabular-nums text-foreground"
                />
                <button
                  type="button"
                  disabled={lines.length <= 2}
                  onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                  className="md:col-span-1 p-2 rounded-xl text-muted-foreground hover:text-rose-600 disabled:opacity-30 cursor-pointer justify-self-end"
                  title="Remove line"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}

            <div className="flex flex-wrap items-center justify-between pt-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  setLines([
                    ...lines,
                    { accountId: accounts[0]?.id || "", side: "DEBIT", amount: "0", costCentreId: "" },
                  ])
                }
                className="text-[#00875A] dark:text-[#63E6BE] font-semibold hover:underline cursor-pointer"
              >
                + Add Particular Line
              </button>
              <div
                className={cn(
                  "font-mono tabular-nums font-bold",
                  totals.balanced
                    ? "text-[#00875A] dark:text-[#63E6BE]"
                    : "text-rose-600 dark:text-rose-400",
                )}
              >
                Dr ₹{totals.dr.toLocaleString("en-IN", { minimumFractionDigits: 2 })} | Cr ₹
                {totals.cr.toLocaleString("en-IN", { minimumFractionDigits: 2 })}{" "}
                {totals.balanced ? "(Balanced)" : "(Out of Balance)"}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border/40">
            <button
              type="button"
              disabled={isPending || !totals.balanced}
              onClick={() => submitVoucher(false)}
              className="px-4 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition disabled:opacity-50 cursor-pointer"
            >
              Save as Draft
            </button>
            <button
              type="button"
              disabled={isPending || !totals.balanced}
              onClick={() => submitVoucher(true)}
              className="px-4 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition disabled:opacity-50 cursor-pointer"
            >
              {isPending
                ? "Posting..."
                : editingDraftId
                  ? "Update & Submit"
                  : canApprove
                    ? "Post Voucher"
                    : "Submit for Approval"}
            </button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 bg-card p-3.5 rounded-2xl border border-border/40">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by voucher no, narration, vendor, bill ref, cheque no (Alt+F2)..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
        >
          <option value="ALL">All Types</option>
          {VOUCHER_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
        >
          <option value="ALL">All Statuses</option>
          {["DRAFT", "PENDING_APPROVAL", "APPROVED", "POSTED", "CANCELLED"].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {/* Voucher Register */}
      <div className="bg-card rounded-2xl border border-border/40 overflow-x-auto shadow-xs">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="bg-muted/40 text-muted-foreground border-b border-border/40 uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3 font-semibold">Voucher #</th>
              <th className="px-4 py-3 font-semibold">Date</th>
              <th className="px-4 py-3 font-semibold">Type</th>
              <th className="px-4 py-3 font-semibold">Party & Narration</th>
              <th className="px-4 py-3 font-semibold text-right">Amount</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                  <FileText className="w-6 h-6 mx-auto mb-2 opacity-40" />
                  No vouchers match the active filters.
                </td>
              </tr>
            ) : (
              filtered.map((v) => (
                <tr key={v.id} className="hover:bg-muted/20 transition">
                  <td className="px-4 py-3 font-mono font-semibold text-foreground whitespace-nowrap">
                    {v.voucherNumber}
                    {v.billReference && (
                      <div className="text-[10px] text-muted-foreground font-normal">
                        Ref: {v.billReference}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                    {v.voucherDate}
                    {v.isPostDated && (
                      <div className="text-[10px] text-amber-600 dark:text-amber-400">
                        PDC: {v.pdcDate || "Scheduled"}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-foreground font-medium whitespace-nowrap">
                    {v.voucherType}
                  </td>
                  <td className="px-4 py-3 text-foreground max-w-md">
                    {v.partyLabel && (
                      <div className="text-[11px] font-semibold text-[#00875A] dark:text-[#63E6BE]">
                        {v.partyLabel}
                      </div>
                    )}
                    <div className="line-clamp-2">{v.narration}</div>
                    {v.rejectionReason && (
                      <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">
                        Returned: {v.rejectionReason}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-foreground whitespace-nowrap">
                    ₹{Number(v.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border",
                        v.status === "POSTED"
                          ? "bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] border-emerald-500/20"
                          : v.status === "CANCELLED"
                            ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20"
                            : v.status === "PENDING_APPROVAL" || v.status === "APPROVED"
                              ? "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20"
                              : "bg-muted text-muted-foreground border-border/50",
                      )}
                    >
                      {v.status === "POSTED" ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : v.status === "CANCELLED" ? (
                        <XCircle className="w-3 h-3" />
                      ) : null}
                      {v.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPrintTarget({
                            voucherNumber: v.voucherNumber,
                            voucherType: v.voucherType,
                            voucherDate: v.voucherDate,
                            status: v.status,
                            narration: v.narration,
                            amount: v.amount,
                            partyLabel: v.partyLabel,
                            billReference: v.billReference,
                            instrumentNumber: v.instrumentNumber,
                            instrumentDate: v.instrumentDate,
                            isPostDated: v.isPostDated,
                            pdcDate: v.pdcDate,
                            costCentreLabel: v.costCentreLabel,
                            lines: v.lines,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border/50 bg-background hover:bg-muted/60 text-[11px] font-semibold text-foreground cursor-pointer"
                        title="Print voucher"
                      >
                        <Printer className="w-3 h-3" />
                        Print
                      </button>

                      {v.status === "DRAFT" && (
                        <button
                          type="button"
                          onClick={() => loadDraftIntoForm(v)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border/50 bg-background hover:bg-muted/60 text-[11px] font-semibold text-foreground cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          Edit
                        </button>
                      )}

                      {canApprove && v.status === "APPROVED" && v.isPostDated && (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleClearPdc(v)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#00875A] hover:bg-[#00734D] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Clear PDC
                        </button>
                      )}

                      {canCancel && v.status === "POSTED" && (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => {
                            setReverseDialogTarget(v);
                            setReverseReason("");
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-semibold cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reverse
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Radix Reversal Reason Dialog (replaces window.prompt) */}
      <DialogPrimitive.Root
        open={Boolean(reverseDialogTarget)}
        onOpenChange={(open) => {
          if (!open) setReverseDialogTarget(null);
        }}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
          <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[92vw] max-w-md rounded-3xl bg-card border border-border/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <DialogPrimitive.Title className="text-base font-bold text-foreground">
                Reverse Voucher {reverseDialogTarget?.voucherNumber}
              </DialogPrimitive.Title>
              <DialogPrimitive.Close className="p-1.5 rounded-xl text-muted-foreground hover:bg-muted/60">
                <X className="w-4 h-4" />
              </DialogPrimitive.Close>
            </div>
            <DialogPrimitive.Description className="text-xs text-muted-foreground">
              Creates a balanced contra reversal voucher in General Ledger and restores bank balances cleanly.
            </DialogPrimitive.Description>
            <textarea
              rows={3}
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder="Reason for reversal (minimum 3 characters)..."
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReverseDialogTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-border/60 bg-background text-xs font-semibold text-foreground cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending || reverseReason.trim().length < 3}
                onClick={confirmReversal}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {isPending ? "Reversing..." : "Confirm Reversal"}
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {printTarget && (
        <VoucherPrintSheet
          voucher={printTarget}
          schoolName={schoolName}
          onClose={() => setPrintTarget(null)}
        />
      )}
    </div>
  );
}
