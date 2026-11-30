import { redirect } from "next/navigation";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { withTenant } from "@/db";
import { academicYears, bankAccounts, feeConcessions, feeInvoices, students } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { decryptData } from "@/lib/encryption";
import { getRteReimbursementClaims } from "@schoolmitra/backend/lib/feeHardeningService";
import ConcessionApprovalsClient from "./ConcessionApprovalsClient";

export const dynamic = "force-dynamic";

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) || "";
  } catch {
    return "";
  }
}

export default async function ConcessionApprovalsPage() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/school/concession-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);

  const [data, rteClaims] = await Promise.all([
    withTenant(school.id, async (tx) => {
      const [concessions, studentRows, yearRows, invoiceRows, bankAccountRows] = await Promise.all([
        tx.query.feeConcessions.findMany({
          where: eq(feeConcessions.schoolId, school.id),
          orderBy: [desc(feeConcessions.createdAt)],
        }),
        tx.query.students.findMany({
          where: and(eq(students.schoolId, school.id), eq(students.isActive, true)),
          columns: {
            id: true,
            admissionNumber: true,
            firstNameEncrypted: true,
            lastNameEncrypted: true,
          },
        }),
        tx.query.academicYears.findMany({
          where: eq(academicYears.schoolId, school.id),
          columns: { id: true, label: true, isActive: true },
        }),
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, school.id),
            isNull(feeInvoices.deletedAt),
            inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
          ),
          columns: {
            studentId: true,
            balanceAmount: true,
          },
        }),
        tx.query.bankAccounts.findMany({
          where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
          columns: { id: true, bankName: true, accountName: true },
        }),
      ]);

      const studentMap = new Map(
        studentRows.map((s) => [
          s.id,
          {
            admissionNumber: s.admissionNumber,
            name: `${safeDecrypt(s.firstNameEncrypted)} ${safeDecrypt(s.lastNameEncrypted)}`.trim() || "Student",
          },
        ]),
      );

      const balanceByStudent = new Map<string, number>();
      for (const inv of invoiceRows) {
        balanceByStudent.set(
          inv.studentId,
          (balanceByStudent.get(inv.studentId) || 0) + Number(inv.balanceAmount || 0),
        );
      }

      return {
        concessions: concessions.map((c) => {
          const st = c.studentId ? studentMap.get(c.studentId) : undefined;
          return {
            id: c.id,
            studentId: c.studentId || "",
            studentName: st?.name || "Student",
            admissionNumber: st?.admissionNumber || "—",
            concessionName: c.concessionName,
            concessionCategory: c.concessionCategory,
            concessionType: c.concessionType,
            discountPercentage: c.discountPercentage,
            discountAmount: c.discountAmount,
            approvalStatus: c.approvalStatus,
            decisionNotes: c.decisionNotes,
            currentPendingBalance: (
              (c.studentId ? balanceByStudent.get(c.studentId) : 0) || 0
            ).toFixed(2),
          };
        }),
        students: studentRows.map((s) => ({
          id: s.id,
          admissionNumber: s.admissionNumber,
          name: `${safeDecrypt(s.firstNameEncrypted)} ${safeDecrypt(s.lastNameEncrypted)}`.trim() || "Student",
        })),
        currentAcademicYearId:
          yearRows.find((y) => y.isActive)?.id || yearRows[0]?.id || "",
        bankAccounts: bankAccountRows,
      };
    }),
    getRteReimbursementClaims(school.id),
  ]);

  const canApprove = ctx.role === "PRINCIPAL" || ctx.role === "SUPER_ADMIN";
  const canSettleRte =
    ctx.role === "SUPER_ADMIN" ||
    ctx.role === "SCHOOL_ADMIN" ||
    ctx.role === "ACCOUNTANT";

  return (
    <ConcessionApprovalsClient
      concessions={data.concessions}
      students={data.students}
      academicYearId={data.currentAcademicYearId}
      rteClaims={rteClaims.map((r) => ({
        id: r.id,
        studentName: r.studentName,
        admissionNumber: r.admissionNumber,
        exemptedAmount: r.tuitionExemptedAmount,
        claimStatus: r.claimStatus,
      }))}
      bankAccounts={data.bankAccounts}
      canApprove={canApprove}
      canSettleRte={canSettleRte}
    />
  );
}
