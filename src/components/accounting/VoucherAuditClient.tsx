"use client";

interface AuditRow {
  id: string;
  createdAt: string;
  userEmail: string;
  userRole: string;
  purposeId: string | null;
  recordId: string | null;
  metadata: unknown;
}

export function VoucherAuditClient({ rows }: { rows: AuditRow[] }) {
  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Trace voucher history</h1>
        <p className="text-sm text-slate-600">
          Immutable audit trail of voucher creation, approval, rejection, reversal, and fiscal locks.
        </p>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-medium">Timestamp</th>
              <th className="px-4 py-3 font-medium">Actor</th>
              <th className="px-4 py-3 font-medium">Action</th>
              <th className="px-4 py-3 font-medium">Record</th>
              <th className="px-4 py-3 font-medium">Metadata</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-2.5 text-xs text-slate-600">{r.createdAt}</td>
                <td className="px-4 py-2.5 text-slate-800">
                  {r.userEmail} ({r.userRole})
                </td>
                <td className="px-4 py-2.5 font-mono text-xs">{r.purposeId}</td>
                <td className="px-4 py-2.5 font-mono text-xs">{r.recordId}</td>
                <td className="px-4 py-2.5 font-mono text-xs text-slate-600">
                  {JSON.stringify(r.metadata)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
