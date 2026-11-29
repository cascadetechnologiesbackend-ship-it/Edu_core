import { withTenant } from "@/db";
import { feeInvoices, feePayments, students, academicYears } from "@/db/schema";
import { eq, desc, inArray, and, isNull, ne } from "drizzle-orm";
import { ExportButton } from "./ExportButton";
import { decryptData } from "@/lib/encryption";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import { getCarriedFromYearIdsByStudent } from "@schoolmitra/backend/lib/feeCarryForwardService";

export default async function FeeReportsPage() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const reportData = await withTenant(school.id, async (tx) => {
    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.isActive, true),
        eq(academicYears.schoolId, school.id),
      ),
    });

    if (!activeYear) return null;

    const [allPayments, allInvoices, carriedFromMap] = await Promise.all([
      tx.query.feePayments.findMany({
        where: and(
          eq(feePayments.schoolId, school.id),
          eq(feePayments.isCancelled, false),
          ne(feePayments.status, "REVERSED"),
        ),
        with: { invoice: true },
        orderBy: [desc(feePayments.paymentDate)],
      }),
      tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, school.id),
          eq(feeInvoices.academicYearId, activeYear.id),
          isNull(feeInvoices.deletedAt),
        ),
      }),
      getCarriedFromYearIdsByStudent(school.id, tx),
    ]);

    const pendingInvoices = allInvoices.filter(
      (i) =>
        ["PENDING", "PARTIAL", "OVERDUE"].includes(i.status) &&
        parseFloat(i.balanceAmount) > 0 &&
        !(i.academicYearId && carriedFromMap.get(i.studentId)?.has(i.academicYearId)),
    );

    const allStudentIds = Array.from(
      new Set(pendingInvoices.map((i) => i.studentId)),
    );
    let mappedStudents: Record<string, any> = {};
    if (allStudentIds.length > 0) {
      const s = await tx.query.students.findMany({
        where: and(
          eq(students.schoolId, school.id),
          inArray(students.id, allStudentIds),
        ),
      });
      mappedStudents = s.reduce(
        (acc, student) => {
          acc[student.id] = {
            name: `${decryptData(student.firstNameEncrypted)} ${decryptData(student.lastNameEncrypted)}`.trim(),
            admissionNumber: student.admissionNumber,
          };
          return acc;
        },
        {} as Record<string, any>,
      );
    }

    return {
      activeYear,
      allPayments,
      pendingInvoices,
      mappedStudents,
    };
  });

  if (!reportData) return <div>No active academic year found.</div>;

  const { allPayments, pendingInvoices, mappedStudents } = reportData;

  // Daily grouping of active non-cancelled collections (latest 10 days)
  const collectionsByDate = allPayments.reduce(
    (acc, p) => {
      const dateStr =
        new Date(p.paymentDate).toISOString().split("T")[0] || "Unknown Date";
      if (!acc[dateStr]) acc[dateStr] = 0;
      acc[dateStr] += parseFloat(p.amountPaid);
      return acc;
    },
    {} as Record<string, number>,
  );

  const dailyCollectionData = Object.entries(collectionsByDate)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 10);

  const ageingBuckets = {
    "0_30": 0,
    "31_60": 0,
    "61_90": 0,
    "90_plus": 0,
  };

  const today = new Date();

  const defaulterListForExport: any[] = [];

  pendingInvoices.forEach((inv) => {
    const diffTime = Math.abs(
      today.getTime() - new Date(inv.dueDate).getTime(),
    );
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    // Only count if overdue
    if (new Date(inv.dueDate) < today) {
      const balance = parseFloat(inv.balanceAmount);

      defaulterListForExport.push({
        Invoice: inv.invoiceNumber,
        Student: mappedStudents[inv.studentId]?.name || "Unknown",
        AdmissionNo: mappedStudents[inv.studentId]?.admissionNumber || "N/A",
        DueDate: new Date(inv.dueDate).toLocaleDateString(),
        OverdueDays: diffDays,
        Balance: balance,
      });

      if (diffDays <= 30) ageingBuckets["0_30"] += balance;
      else if (diffDays <= 60) ageingBuckets["31_60"] += balance;
      else if (diffDays <= 90) ageingBuckets["61_90"] += balance;
      else ageingBuckets["90_plus"] += balance;
    }
  });

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white dark:bg-card p-6 rounded-3xl border border-gray-200 dark:border-border/40 shadow-sm">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Fee Reports & Analytics
          </h1>
          <p className="text-sm text-gray-500 dark:text-muted-foreground mt-1">
            Monitor daily collections, aging defaulter queues, and fiscal recovery ledgers.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <ExportButton
            data={defaulterListForExport}
            filename="Defaulter_List.xlsx"
          />
          <QuickActionBar userRole={ctx.role} />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Collections Overview */}
        <div className="bg-white dark:bg-card p-6 rounded-xl shadow border border-gray-200 dark:border-border/40">
          <h2 className="text-lg font-semibold mb-4">
            Recent Daily Collections
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-gray-200 dark:border-border/40 text-gray-500">
                  <th className="pb-3">Date</th>
                  <th className="pb-3 text-right">Total Collected (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-border/40">
                {dailyCollectionData.map(([date, amount]) => (
                  <tr
                    key={date}
                    className="hover:bg-gray-50 dark:hover:bg-muted/30"
                  >
                    <td className="py-3">{date}</td>
                    <td className="py-3 text-right font-medium text-green-600">
                      {amount.toFixed(2)}
                    </td>
                  </tr>
                ))}
                {dailyCollectionData.length === 0 && (
                  <tr>
                    <td colSpan={2} className="py-8 text-center text-gray-500">
                      No collections recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Ageing Buckets */}
        <div className="bg-white dark:bg-card p-6 rounded-xl shadow border border-gray-200 dark:border-border/40">
          <h2 className="text-lg font-semibold mb-4">
            Defaulter Ageing Buckets
          </h2>
          <div className="space-y-4">
            <div className="flex justify-between items-center p-3 border rounded-lg">
              <span className="font-medium text-muted-foreground">
                0 - 30 Days Overdue
              </span>
              <span className="text-lg font-bold text-red-500">
                ₹{ageingBuckets["0_30"].toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between items-center p-3 border rounded-lg">
              <span className="font-medium text-muted-foreground">
                31 - 60 Days Overdue
              </span>
              <span className="text-lg font-bold text-red-600">
                ₹{ageingBuckets["31_60"].toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between items-center p-3 border rounded-lg">
              <span className="font-medium text-muted-foreground">
                61 - 90 Days Overdue
              </span>
              <span className="text-lg font-bold text-red-700">
                ₹{ageingBuckets["61_90"].toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between items-center p-3 border rounded-lg">
              <span className="font-medium text-muted-foreground">
                90+ Days Overdue
              </span>
              <span className="text-lg font-bold text-red-800 dark:text-red-900">
                ₹{ageingBuckets["90_plus"].toFixed(2)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
