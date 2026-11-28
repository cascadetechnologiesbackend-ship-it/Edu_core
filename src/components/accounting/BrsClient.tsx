"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  autoMatchBrsAction,
  importBankStatementAction,
  manualMatchBrsAction,
} from "./actions";

interface BankOption {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
}

interface StatementItemView {
  id: string;
  statementDate: string;
  reference: string | null;
  description: string;
  amount: string;
  direction: string;
  ledgerTransactionId: string | null;
}

interface UnreconciledLedgerView {
  id: string;
  transactionNumber: string;
  transactionDate: string;
  transactionType: string;
  amount: string;
  description: string | null;
}

interface Props {
  basePath: string;
  banks: BankOption[];
  selectedBankId: string;
  statementBalance: string;
  reconciledTotal: string;
  unmatchedStatement: StatementItemView[];
  unreconciledLedger: UnreconciledLedgerView[];
}

export function BrsClient({
  basePath,
  banks,
  selectedBankId,
  statementBalance,
  reconciledTotal,
  unmatchedStatement,
  unreconciledLedger,
}: Props) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [selectedLedgerMap, setSelectedLedgerMap] = useState<Record<string, string>>({});
  const [isPending, startTransition] = useTransition();

  function handleImport(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    setMessage(null);
    startTransition(async () => {
      const res = await importBankStatementAction(formData);
      if (res.success) {
        setMessage(
          `Imported ${res.importedCount} statement line(s); ${res.skippedCount} duplicate(s) skipped.`,
        );
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  function handleAutoMatch() {
    if (!selectedBankId) return;
    setMessage(null);
    startTransition(async () => {
      const res = await autoMatchBrsAction(selectedBankId);
      if (res.success) {
        setMessage(`Auto-matched ${res.matchedCount} transaction(s).`);
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  function handleManualMatch(itemId: string) {
    const ledgerId = selectedLedgerMap[itemId];
    if (!ledgerId) return;
    setMessage(null);
    startTransition(async () => {
      const res = await manualMatchBrsAction(itemId, ledgerId);
      if (res.success) {
        setMessage("Statement item matched.");
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Reconcile bank statements
          </h1>
          <p className="text-sm text-slate-600">
            Import CSV/XLSX statements, auto-match inverted bank/book sides within ±3 days, or match manually.
          </p>
        </div>
        {selectedBankId && (
          <div className="flex gap-2">
            <a
              href={`/api/accounting/export?report=brs&format=csv&bankAccountId=${selectedBankId}`}
              className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
            >
              Export CSV
            </a>
            <a
              href={`/api/accounting/export?report=brs&format=xlsx&bankAccountId=${selectedBankId}`}
              className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium"
            >
              Export XLSX
            </a>
          </div>
        )}
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4">
        <select
          value={selectedBankId}
          onChange={(e) =>
            router.push(`${basePath}/bank-reconciliation?bankAccountId=${e.target.value}`)
          }
          className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
        >
          {banks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.bankName} — {b.accountName} ({b.accountNumber})
            </option>
          ))}
        </select>

        <div className="flex gap-6 text-sm">
          <div>
            Statement Net:{" "}
            <span className="font-bold">₹{Number(statementBalance).toLocaleString("en-IN")}</span>
          </div>
          <div>
            Reconciled:{" "}
            <span className="font-bold text-emerald-700">
              ₹{Number(reconciledTotal).toLocaleString("en-IN")}
            </span>
          </div>
        </div>
      </div>

      <form
        onSubmit={handleImport}
        className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center gap-3"
      >
        <input type="hidden" name="bankAccountId" value={selectedBankId} />
        <input type="file" name="file" accept=".csv,.xlsx,.xls" required className="text-sm" />
        <button
          type="submit"
          disabled={isPending || !selectedBankId}
          className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium"
        >
          Import Statement
        </button>
        <button
          type="button"
          disabled={isPending || !selectedBankId}
          onClick={handleAutoMatch}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium"
        >
          Auto-Match (±3 Days)
        </button>
      </form>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-medium">Date</th>
              <th className="px-4 py-3 font-medium">Direction</th>
              <th className="px-4 py-3 font-medium">Description</th>
              <th className="px-4 py-3 font-medium text-right">Amount</th>
              <th className="px-4 py-3 font-medium">Manual Match</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {unmatchedStatement.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  No unmatched bank statement lines.
                </td>
              </tr>
            ) : (
              unmatchedStatement.map((item) => (
                <tr key={item.id}>
                  <td className="px-4 py-2.5">{item.statementDate}</td>
                  <td className="px-4 py-2.5">{item.direction}</td>
                  <td className="px-4 py-2.5">{item.description}</td>
                  <td className="px-4 py-2.5 text-right font-mono">₹{item.amount}</td>
                  <td className="px-4 py-2.5 flex items-center gap-2">
                    <select
                      value={selectedLedgerMap[item.id] || ""}
                      onChange={(e) =>
                        setSelectedLedgerMap({
                          ...selectedLedgerMap,
                          [item.id]: e.target.value,
                        })
                      }
                      className="px-2 py-1 rounded border border-slate-300 text-xs max-w-xs"
                    >
                      <option value="">Select ledger entry...</option>
                      {unreconciledLedger.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.transactionDate} • {l.transactionType} ₹{l.amount} •{" "}
                          {l.transactionNumber}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={isPending || !selectedLedgerMap[item.id]}
                      onClick={() => handleManualMatch(item.id)}
                      className="px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-medium"
                    >
                      Match
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
