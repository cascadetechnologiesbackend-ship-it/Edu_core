import { redirect } from "next/navigation";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { withTenant } from "@/db";
import { feeInstallmentPlans, feeInvoices, students } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { decryptData } from "@/lib/encryption";
import InstallmentPlansClient from "./InstallmentPlansClient";

export const dynamic = "force-dynamic";

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) || "";
  } catch {
    return "";
  }
}

export default async function InstallmentPlansPage() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/school/installment-plans", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const [plans, invoices, studentRows] = await Promise.all([
      tx.query.feeInstallmentPlans.findMany({
        where: eq(feeInstallmentPlans.schoolId, school.id),
        with: { items: true },
        orderBy: [desc(feeInstallmentPlans.createdAt)],
      }),
      tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, school.id),
          isNull(feeInvoices.deletedAt),
          inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
        ),
        columns: {
          id: true,
          invoiceNumber: true,
          studentId: true,
          balanceAmount: true,
          dueDate: true,
        },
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

    const invoiceMap = new Map(invoices.map((i) => [i.id, i]));

    return {
      plans: plans.map((p) => {
        const st = studentMap.get(p.studentId);
        const inv = invoiceMap.get(p.invoiceId);
        return {
          id: p.id,
          studentId: p.studentId,
          studentName: st?.name || "Student",
          admissionNumber: st?.admissionNumber || "—",
          invoiceId: p.invoiceId,
          invoiceNumber: inv?.invoiceNumber || p.invoiceId.slice(0, 8),
          totalInstallments: p.totalInstallments,
          status: p.status,
          items: [...p.items]
            .sort((a, b) => a.sequenceNo - b.sequenceNo)
            .map((item) => ({
              id: item.id,
              installmentNo: item.sequenceNo,
              dueDate: item.dueDate,
              amountDue: item.amount,
              amountPaid: item.paidAmount,
              status: item.status,
            })),
        };
      }),
      openInvoices: invoices
        .filter((i) => Number(i.balanceAmount) > 0)
        .map((i) => {
          const st = studentMap.get(i.studentId);
          return {
            invoiceId: i.id,
            invoiceNumber: i.invoiceNumber,
            studentId: i.studentId,
            studentName: st?.name || "Student",
            admissionNumber: st?.admissionNumber || "—",
            balanceAmount: i.balanceAmount,
            dueDate: i.dueDate.toISOString().slice(0, 10),
          };
        }),
    };
  });

  const canApprove = ctx.role === "PRINCIPAL" || ctx.role === "SUPER_ADMIN";

  return (
    <InstallmentPlansClient
      initialPlans={data.plans}
      openInvoices={data.openInvoices}
      canApprove={canApprove}
    />
  );
}
