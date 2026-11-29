"use client";

import React, { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  Plus,
  Search,
  Receipt,
  CreditCard,
  SlidersHorizontal,
  CheckCircle2,
  XCircle,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { AccountingVendorView } from "@schoolmitra/backend/lib/tallyMastersService";
import { createVendorAction, updateVendorAction } from "./actions";
import { cn } from "@/lib/utils";

const CATEGORIES = [
  "SUPPLIER",
  "TRANSPORT",
  "CONSTRUCTION",
  "UTILITY",
  "PROFESSIONAL",
  "AMC",
];

interface Props {
  basePath: string;
  vendors: AccountingVendorView[];
  canMutate: boolean;
}

export function VendorsClient({ basePath, vendors, canMutate }: Props) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AccountingVendorView | null>(null);

  const [vendorCode, setVendorCode] = useState("");
  const [name, setName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [category, setCategory] = useState("SUPPLIER");
  const [gstin, setGstin] = useState("");
  const [pan, setPan] = useState("");
  const [tdsApplicable, setTdsApplicable] = useState(false);
  const [defaultTdsSection, setDefaultTdsSection] = useState("194C");
  const [defaultTdsRate, setDefaultTdsRate] = useState("2");
  const [creditDays, setCreditDays] = useState("30");
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankIfsc, setBankIfsc] = useState("");
  const [openingBalance, setOpeningBalance] = useState("0");

  const [isPending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vendors;
    return vendors.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.vendorCode.toLowerCase().includes(q) ||
        (v.gstin || "").toLowerCase().includes(q) ||
        (v.pan || "").toLowerCase().includes(q),
    );
  }, [vendors, search]);

  const totalPayable = useMemo(
    () => vendors.reduce((s, v) => s + Math.max(0, Number(v.outstandingBalance || 0)), 0),
    [vendors],
  );

  function openCreate() {
    setEditing(null);
    setVendorCode(`VND-${String(vendors.length + 1).padStart(3, "0")}`);
    setName("");
    setLegalName("");
    setCategory("SUPPLIER");
    setGstin("");
    setPan("");
    setTdsApplicable(false);
    setDefaultTdsSection("194C");
    setDefaultTdsRate("2");
    setCreditDays("30");
    setContactPhone("");
    setContactEmail("");
    setBankAccountNumber("");
    setBankIfsc("");
    setOpeningBalance("0");
    setModalOpen(true);
  }

  function openEdit(v: AccountingVendorView) {
    setEditing(v);
    setVendorCode(v.vendorCode);
    setName(v.name);
    setLegalName(v.legalName || "");
    setCategory(v.category);
    setGstin(v.gstin || "");
    setPan(v.pan || "");
    setTdsApplicable(v.tdsApplicable);
    setDefaultTdsSection(v.defaultTdsSection || "194C");
    setDefaultTdsRate(v.defaultTdsRate || "0");
    setCreditDays(String(v.creditDays));
    setContactPhone(v.contactPhone || "");
    setContactEmail(v.contactEmail || "");
    setBankAccountNumber(v.bankAccountNumber || "");
    setBankIfsc(v.bankIfsc || "");
    setOpeningBalance(v.openingBalance || "0");
    setModalOpen(true);
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      if (editing) {
        const res = await updateVendorAction(editing.id, {
          name,
          legalName: legalName || null,
          category,
          gstin: gstin || null,
          pan: pan || null,
          tdsApplicable,
          defaultTdsSection: tdsApplicable ? defaultTdsSection || null : null,
          defaultTdsRate: tdsApplicable ? Number(defaultTdsRate || 0) : 0,
          creditDays: Number(creditDays || 30),
          contactPhone: contactPhone || null,
          contactEmail: contactEmail || null,
          bankAccountNumber: bankAccountNumber || null,
          bankIfsc: bankIfsc || null,
        });
        if (res.success) {
          toast.success(`Updated vendor ${name}`);
          setModalOpen(false);
          router.refresh();
        } else {
          toast.error(res.error);
        }
      } else {
        const res = await createVendorAction({
          vendorCode,
          name,
          legalName: legalName || null,
          category,
          gstin: gstin || null,
          pan: pan || null,
          tdsApplicable,
          defaultTdsSection: tdsApplicable ? defaultTdsSection || null : null,
          defaultTdsRate: tdsApplicable ? Number(defaultTdsRate || 0) : 0,
          creditDays: Number(creditDays || 30),
          contactPhone: contactPhone || null,
          contactEmail: contactEmail || null,
          bankAccountNumber: bankAccountNumber || null,
          bankIfsc: bankIfsc || null,
          openingBalance: Number(openingBalance || 0),
        });
        if (res.success) {
          toast.success(`Registered vendor ${vendorCode}`);
          setModalOpen(false);
          router.refresh();
        } else {
          toast.error(res.error);
        }
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="bg-card border border-border/40 rounded-2xl p-6 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#00875A]/10 text-[#00875A] dark:text-[#63E6BE] border border-[#00875A]/20">
            <Building2 className="w-3.5 h-3.5" />
            Sundry Creditors Master
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            School Vendors &amp; Contractors
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Maintain supplier GSTIN/PAN, default TDS rules (194C/194J/194I), and book F9 bills or F5 vendor settlements directly.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="px-4 py-2 rounded-xl bg-muted/40 border border-border/40 text-right">
            <div className="text-[11px] font-medium text-muted-foreground">Total Payable</div>
            <div className="text-lg font-bold text-rose-600 dark:text-rose-400 font-mono tabular-nums">
              ₹{totalPayable.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </div>
          </div>
          {canMutate && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-sm font-semibold shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>Add Vendor</span>
            </button>
          )}
        </div>
      </div>

      <div className="bg-card border border-border/40 rounded-2xl p-4">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vendor name, code, GSTIN, PAN..."
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-border/60 bg-background text-sm text-foreground"
          />
        </div>
      </div>

      <div className="bg-card border border-border/40 rounded-2xl overflow-x-auto shadow-sm">
        <table className="w-full text-sm text-left">
          <thead className="bg-muted/40 text-muted-foreground border-b border-border/40 text-xs uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3 font-semibold">Code &amp; Vendor</th>
              <th className="px-4 py-3 font-semibold">Category</th>
              <th className="px-4 py-3 font-semibold">GSTIN / PAN</th>
              <th className="px-4 py-3 font-semibold">TDS Default</th>
              <th className="px-4 py-3 font-semibold text-right">Net Payable</th>
              <th className="px-4 py-3 font-semibold text-right">Quick Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                  No vendors registered yet. Click &ldquo;Add Vendor&rdquo; to set up Sundry Creditors.
                </td>
              </tr>
            ) : (
              filtered.map((v) => (
                <tr key={v.id} className={cn("hover:bg-muted/30", !v.isActive && "opacity-55")}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-foreground">{v.name}</div>
                    <div className="text-xs font-mono text-muted-foreground">{v.vendorCode}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 rounded-md bg-muted text-xs font-medium">
                      {v.category}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs font-mono text-muted-foreground">
                    <div>{v.gstin ? `GSTIN: ${v.gstin}` : "Unregistered GST"}</div>
                    {v.pan && <div>PAN: {v.pan}</div>}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {v.tdsApplicable ? (
                      <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 font-mono">
                        {v.defaultTdsSection || "TDS"} @ {v.defaultTdsRate}%
                      </span>
                    ) : (
                      <span className="text-muted-foreground">No TDS</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-foreground">
                    ₹{Number(v.outstandingBalance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {canMutate && (
                        <>
                          <Link
                            href={`${basePath}/vouchers?new=PURCHASE&partyType=VENDOR&partyId=${encodeURIComponent(v.id)}` as any}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border/60 hover:bg-muted text-xs font-semibold text-foreground"
                          >
                            <Receipt className="w-3 h-3" /> Bill (F9)
                          </Link>
                          <Link
                            href={`${basePath}/vouchers?new=PAYMENT&partyType=VENDOR&partyId=${encodeURIComponent(v.id)}` as any}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold"
                          >
                            <CreditCard className="w-3 h-3" /> Pay (F5)
                          </Link>
                          <button
                            type="button"
                            onClick={() => openEdit(v)}
                            className="p-1.5 rounded-lg border border-border/60 hover:bg-muted text-muted-foreground hover:text-foreground"
                            title="Edit Vendor"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() =>
                              startTransition(async () => {
                                const res = await updateVendorAction(v.id, { isActive: !v.isActive });
                                if (res.success) {
                                  toast.success(`${v.name} updated`);
                                  router.refresh();
                                } else toast.error(res.error);
                              })
                            }
                            className="p-1.5 rounded-lg border border-border/60 hover:bg-muted"
                          >
                            {v.isActive ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-rose-500" />
                            )}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="w-full max-w-xl bg-card border border-border/50 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-border/40 flex items-center justify-between">
              <h2 className="text-lg font-bold text-foreground">
                {editing ? `Edit Vendor: ${editing.vendorCode}` : "Register Vendor (Sundry Creditor)"}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Vendor Code</label>
                  <input
                    required
                    disabled={Boolean(editing)}
                    value={vendorCode}
                    onChange={(e) => setVendorCode(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold mb-1">Vendor Display Name</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Bharat Bus Transport Services"
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Legal Entity Name</label>
                  <input
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">GSTIN</label>
                  <input
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder="27AAAAA0000A1Z5"
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">PAN</label>
                  <input
                    value={pan}
                    onChange={(e) => setPan(e.target.value.toUpperCase())}
                    placeholder="AAAAA0000A"
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Credit Days</label>
                  <input
                    type="number"
                    min="0"
                    value={creditDays}
                    onChange={(e) => setCreditDays(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-muted/30 border border-border/40 space-y-3">
                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={tdsApplicable}
                    onChange={(e) => setTdsApplicable(e.target.checked)}
                  />
                  <span>TDS Deductible on Vendor Bills (Auto-split 2400 TDS Payable in F9)</span>
                </label>
                {tdsApplicable && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">TDS Section</label>
                      <select
                        value={defaultTdsSection}
                        onChange={(e) => setDefaultTdsSection(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono"
                      >
                        <option value="194C">194C — Contractor (1% / 2%)</option>
                        <option value="194J">194J — Professional / Audit (10%)</option>
                        <option value="194I">194I — Rent (10%)</option>
                        <option value="194H">194H — Commission (5%)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Default TDS Rate %</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="30"
                        value={defaultTdsRate}
                        onChange={(e) => setDefaultTdsRate(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>

              {!editing && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Opening Payable Balance (INR)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={openingBalance}
                    onChange={(e) => setOpeningBalance(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Bank Account #</label>
                  <input
                    value={bankAccountNumber}
                    onChange={(e) => setBankAccountNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">IFSC Code</label>
                  <input
                    value={bankIfsc}
                    onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-border/60 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="px-5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {isPending ? "Saving..." : editing ? "Save Vendor" : "Create Vendor"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
