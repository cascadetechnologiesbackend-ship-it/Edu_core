import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export async function verifyRteApplicationAction(input: {
  applicationId: string;
  rteCategory?: string | null;
  rteDocumentVerified: boolean;
  rteVerificationStatus: "PENDING" | "VERIFIED" | "REJECTED";
}) {
  return await trpcMutation<any>("admissions.rte.verifyApplication", input);
}

export async function exportRteComplianceCsvAction() {
  return await trpcQuery<string>("admissions.rte.exportCsv");
}
