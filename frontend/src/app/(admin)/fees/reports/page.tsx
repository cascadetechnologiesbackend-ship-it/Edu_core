import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { ExportButton } from "./ExportButton";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";

export const dynamic = "force-dynamic";

export default async function FeeReportsPage() {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");

  const reportData = await serverTrpcQuery<{
    userRole: string;
    dailyCollectionData: Array<[string, number]>;
    ageingBuckets: {
      "0_30": number;
      "31_60": number;
      "61_90": number;
      "90_plus": number;
    };
    defaulterListForExport: Array<{
      Invoice: string;
      Student: string;
      AdmissionNo: string;
      DueDate: string;
      OverdueDays: number;
      Balance: number;
    }>;
  } | null>("fees.getFeeReportsPage");

  if (!reportData) return <div>No active academic year found.</div>;

  const { dailyCollectionData, ageingBuckets, defaulterListForExport } = reportData;
  const ctx = { role: reportData.userRole || session.user.role };

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={ctx.role} />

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
