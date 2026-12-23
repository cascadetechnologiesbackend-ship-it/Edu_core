import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import ConcessionApprovalsClient from "./ConcessionApprovalsClient";

export const dynamic = "force-dynamic";

export default async function ConcessionApprovalsPage() {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) {
    redirect("/login");
  }

  const data = await serverTrpcQuery<{
    userRole: string;
    canApprove: boolean;
    canSettleRte: boolean;
    concessions: any[];
    students: Array<{ id: string; admissionNumber: string; name: string }>;
    currentAcademicYearId: string;
    bankAccounts: Array<{ id: string; bankName: string; accountName: string }>;
    rteClaims: Array<{
      id: string;
      studentName: string;
      admissionNumber: string;
      exemptedAmount: string;
      claimStatus: string;
    }>;
  }>("fees.getConcessionApprovalsPage");

  return (
    <ConcessionApprovalsClient
      concessions={data.concessions}
      students={data.students}
      academicYearId={data.currentAcademicYearId}
      rteClaims={data.rteClaims}
      bankAccounts={data.bankAccounts}
      canApprove={data.canApprove}
      canSettleRte={data.canSettleRte}
    />
  );
}
