"use client";

import React, { useState, useEffect } from "react";

interface VerifiedCertificate {
  tcNumber: string;
  issueDate: string;
  academicYear: string;
  classAtLeaving: string;
  duesCleared: boolean;
  isDuplicate: boolean;
  isRevoked: boolean;
  revokedAt: string | null;
  studentName: string;
  schoolName: string;
  udiseCode: string;
}

export default function VerifyTcClient({
  schoolSlug,
  schoolName,
  initialHash,
}: {
  schoolSlug: string;
  schoolName: string;
  initialHash?: string;
}) {
  const [tcNumber, setTcNumber] = useState("");
  const [admissionNumber, setAdmissionNumber] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    verified: boolean;
    status: string;
    certificate?: VerifiedCertificate;
  } | null>(null);

  async function runLookup(payload: Record<string, string>) {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(`/api/verify-tc/${encodeURIComponent(schoolSlug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok && res.status !== 404) {
        setError(data.error || "Verification failed.");
        return;
      }
      setResult(data);
    } catch {
      setError("Network error while verifying certificate.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialHash) {
      void runLookup({ verificationHash: initialHash });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialHash]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!tcNumber.trim() || !admissionNumber.trim()) {
      setError("Both TC Number and Admission Number are required.");
      return;
    }
    void runLookup({
      tcNumber: tcNumber.trim(),
      admissionNumber: admissionNumber.trim(),
    });
  }

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="mx-auto max-w-xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="border-b border-slate-100 pb-4 mb-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            Official Transfer Certificate Verification
          </p>
          <h1 className="mt-1 text-xl font-bold text-slate-900">{schoolName}</h1>
          <p className="mt-1 text-sm text-slate-600">
            Verify authenticity using TC Number and Admission Number, or scan the certificate QR code.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700">
              TC Number (e.g. TC-2026-0001)
            </label>
            <input
              type="text"
              value={tcNumber}
              onChange={(e) => setTcNumber(e.target.value)}
              placeholder="TC-2026-0001"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">
              Admission Number
            </label>
            <input
              type="text"
              value={admissionNumber}
              onChange={(e) => setAdmissionNumber(e.target.value)}
              placeholder="ADM-2023-0042"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {loading ? "Verifying..." : "Verify Transfer Certificate"}
          </button>
        </form>

        {error && (
          <div className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {result && result.status === "NOT_FOUND" && (
          <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            No matching Transfer Certificate was found for these details.
          </div>
        )}

        {result?.certificate && (
          <div
            className={`mt-5 rounded-lg border p-4 ${
              result.certificate.isRevoked
                ? "border-red-300 bg-red-50"
                : "border-emerald-300 bg-emerald-50"
            }`}
          >
            <div className="flex items-center justify-between mb-3">
              <span
                className={`text-sm font-bold ${
                  result.certificate.isRevoked ? "text-red-800" : "text-emerald-800"
                }`}
              >
                {result.certificate.isRevoked
                  ? "CERTIFICATE REVOKED"
                  : "VERIFIED AUTHENTIC"}
              </span>
              {result.certificate.isDuplicate && (
                <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                  DUPLICATE COPY
                </span>
              )}
            </div>

            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Student Name</dt>
                <dd className="font-medium text-slate-900">
                  {result.certificate.studentName}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">TC Number</dt>
                <dd className="font-medium text-slate-900">
                  {result.certificate.tcNumber}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Class at Leaving</dt>
                <dd className="font-medium text-slate-900">
                  {result.certificate.classAtLeaving}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Issue Date</dt>
                <dd className="font-medium text-slate-900">
                  {result.certificate.issueDate}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">School UDISE</dt>
                <dd className="font-medium text-slate-900">
                  {result.certificate.udiseCode}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Dues Status</dt>
                <dd className="font-medium text-slate-900">
                  {result.certificate.duesCleared ? "Cleared" : "Statutory Non-Blocking"}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </div>
    </div>
  );
}
