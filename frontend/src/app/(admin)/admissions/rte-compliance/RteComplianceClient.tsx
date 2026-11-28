"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  exportRteComplianceCsvAction,
  verifyRteApplicationAction,
} from "./actions";

interface Props {
  initialData: {
    sectionRows: Array<{
      id: string;
      name: string;
      capacity: number;
      rteReservedSeats: number;
    }>;
    rteApps: Array<{
      id: string;
      applicationNumber: string;
      gradeAppliedFor: string;
      rteCategory: string | null;
      rteDocumentVerified: boolean;
      rteVerificationStatus: string;
      status: string;
    }>;
  };
}

export default function RteComplianceClient({ initialData }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  function handleVerify(appId: string) {
    startTransition(async () => {
      try {
        await verifyRteApplicationAction({
          applicationId: appId,
          rteCategory: "EWS/DG",
          rteDocumentVerified: true,
          rteVerificationStatus: "VERIFIED",
        });
        setMessage("RTE document verified.");
        router.refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Failed to verify.");
      }
    });
  }

  function handleExport() {
    startTransition(async () => {
      const csv = await exportRteComplianceCsvAction();
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "rte_compliance_export.csv";
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Manage RTE 25% quota and compliance
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Monitor section-wise RTE reserved seats, verify statutory documents, and export compliance registers.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExport}
          disabled={isPending}
          className="rounded-md border px-3 py-2 text-xs font-medium"
        >
          Export Sanitized CSV
        </button>
      </div>

      {message && <div className="rounded-lg border bg-card p-3 text-sm">{message}</div>}

      <div className="rounded-xl border bg-card p-4 space-y-2">
        <h2 className="text-sm font-semibold">
          RTE Applicants ({initialData.rteApps.length})
        </h2>
        <div className="divide-y text-sm">
          {initialData.rteApps.map((app) => (
            <div key={app.id} className="py-2.5 flex items-center justify-between">
              <div>
                <span className="font-mono text-xs mr-2">{app.applicationNumber}</span>
                <span>{app.gradeAppliedFor}</span>
                <span className="ml-2 text-xs text-muted-foreground">
                  ({app.rteVerificationStatus})
                </span>
              </div>
              {app.rteVerificationStatus !== "VERIFIED" && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleVerify(app.id)}
                  className="rounded-md bg-emerald-600 text-white px-3 py-1 text-xs"
                >
                  Verify RTE Docs
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
