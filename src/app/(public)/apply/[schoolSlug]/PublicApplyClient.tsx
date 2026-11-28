"use client";

import { useState } from "react";

interface Props {
  schoolName: string;
  schoolSlug: string;
}

export default function PublicApplyClient({ schoolName, schoolSlug }: Props) {
  const [applicantName, setApplicantName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [gender, setGender] = useState<"MALE" | "FEMALE" | "OTHER">("MALE");
  const [gradeAppliedFor, setGradeAppliedFor] = useState("CLASS_1");
  const [fatherName, setFatherName] = useState("");
  const [motherName, setMotherName] = useState("");
  const [guardianMobile, setGuardianMobile] = useState("");
  const [guardianEmail, setGuardianEmail] = useState("");
  const [address, setAddress] = useState("");
  const [pincode, setPincode] = useState("");
  const [isRteApplicant, setIsRteApplicant] = useState(false);
  const [apaarChoice, setApaarChoice] = useState<
    "UNDECIDED" | "OPTION_A_CONSENT" | "OPTION_B_REFUSED"
  >("UNDECIDED");
  const [knownApaarId, setKnownApaarId] = useState("");
  const [dpdpConsentAccepted, setDpdpConsentAccepted] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/apply/${encodeURIComponent(schoolSlug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicantName,
          dateOfBirth,
          gender,
          gradeAppliedFor,
          fatherName,
          motherName,
          guardianMobile,
          guardianEmail,
          address,
          pincode,
          isRteApplicant,
          initialApaarConsentChoice: apaarChoice,
          knownApaarId: apaarChoice === "OPTION_A_CONSENT" ? knownApaarId : undefined,
          dpdpConsentAccepted,
          dpdpConsentVersion: "v1.0",
        }),
      });
      const json = (await res.json()) as {
        accepted?: boolean;
        applicationNumber?: string;
        error?: string;
      };
      if (!res.ok) {
        setStatusMsg(json.error || "Submission failed.");
      } else {
        setStatusMsg(
          `Application submitted (${json.applicationNumber}). Please note this reference number.`,
        );
      }
    } catch {
      setStatusMsg("Network error while submitting application.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="max-w-2xl mx-auto bg-white rounded-xl border border-slate-200 p-6 space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Apply for Admission — {schoolName}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Online admission intake protected under DPDP Act 2023.
          </p>
        </div>

        {statusMsg && (
          <div className="rounded-lg border bg-indigo-50 border-indigo-200 p-3 text-sm text-indigo-900">
            {statusMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              className="rounded-md border px-3 py-2 text-sm"
              placeholder="Applicant Full Name"
              value={applicantName}
              onChange={(e) => setApplicantName(e.target.value)}
              required
            />
            <input
              type="date"
              className="rounded-md border px-3 py-2 text-sm"
              value={dateOfBirth}
              onChange={(e) => setDateOfBirth(e.target.value)}
              required
            />
            <select
              className="rounded-md border px-3 py-2 text-sm"
              value={gender}
              onChange={(e) => setGender(e.target.value as typeof gender)}
            >
              <option value="MALE">Male</option>
              <option value="FEMALE">Female</option>
              <option value="OTHER">Other</option>
            </select>
            <input
              className="rounded-md border px-3 py-2 text-sm"
              placeholder="Grade (e.g. CLASS_1)"
              value={gradeAppliedFor}
              onChange={(e) => setGradeAppliedFor(e.target.value)}
              required
            />
            <input
              className="rounded-md border px-3 py-2 text-sm"
              placeholder="Father Name"
              value={fatherName}
              onChange={(e) => setFatherName(e.target.value)}
              required
            />
            <input
              className="rounded-md border px-3 py-2 text-sm"
              placeholder="Mother Name"
              value={motherName}
              onChange={(e) => setMotherName(e.target.value)}
              required
            />
            <input
              className="rounded-md border px-3 py-2 text-sm"
              placeholder="Guardian Mobile (10 digits)"
              value={guardianMobile}
              onChange={(e) => setGuardianMobile(e.target.value)}
              required
            />
            <input
              type="email"
              className="rounded-md border px-3 py-2 text-sm"
              placeholder="Guardian Email"
              value={guardianEmail}
              onChange={(e) => setGuardianEmail(e.target.value)}
              required
            />
            <input
              className="rounded-md border px-3 py-2 text-sm md:col-span-2"
              placeholder="Residential Address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              required
            />
            <input
              className="rounded-md border px-3 py-2 text-sm"
              placeholder="6-digit Pincode"
              value={pincode}
              onChange={(e) => setPincode(e.target.value)}
              required
            />
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isRteApplicant}
                onChange={(e) => setIsRteApplicant(e.target.checked)}
              />
              RTE 25% Quota Applicant
            </label>
          </div>

          <div className="rounded-lg border p-3 space-y-2 bg-slate-50 text-xs">
            <div className="font-medium text-slate-800">
              Optional APAAR ID Consent / वैकल्पिक अपार (APAAR) सहमति
            </div>
            <p className="text-slate-600">
              APAAR ID is optional for admission. Refusal never blocks admission.
            </p>
            <select
              className="rounded-md border px-2 py-1.5 text-xs bg-white"
              value={apaarChoice}
              onChange={(e) => setApaarChoice(e.target.value as typeof apaarChoice)}
            >
              <option value="UNDECIDED">Decide Later</option>
              <option value="OPTION_A_CONSENT">Option A — Consent to share/create APAAR</option>
              <option value="OPTION_B_REFUSED">Option B — Opt out (does not block admission)</option>
            </select>
            {apaarChoice === "OPTION_A_CONSENT" && (
              <input
                className="w-full rounded-md border px-2 py-1.5 text-xs bg-white"
                placeholder="12-digit APAAR ID (if available)"
                value={knownApaarId}
                onChange={(e) => setKnownApaarId(e.target.value)}
              />
            )}
          </div>

          <label className="flex items-start gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={dpdpConsentAccepted}
              onChange={(e) => setDpdpConsentAccepted(e.target.checked)}
              required
            />
            <span>
              I give explicit guardian consent under Section 9(1) of the DPDP Act 2023 for processing my child&apos;s admission data.
            </span>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-md bg-indigo-600 text-white py-2.5 text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
          >
            {submitting ? "Submitting..." : "Submit Admission Application"}
          </button>
        </form>
      </div>
    </div>
  );
}
