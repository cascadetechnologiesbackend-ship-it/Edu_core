import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { PayrollClientWrapper } from "./PayrollClientWrapper";
import type {
  ProcessedPayrollRecord,
  SalaryTemplateConfig,
} from "@/lib/payrollEngine";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Monthly Payroll Run & Salary Templates | SchoolMitra ERP",
  description:
    "Indian statutory payroll calculations, PF/ESI/PT deductions, LWP adjustments, and loan recoveries.",
};

export default async function MonthlyPayrollRunPage() {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id) redirect("/login");
  if (!authData.user.schoolId) redirect("/super-admin/dashboard");

  const access = assertRouteAccess(authData.user.role, "/hr/payroll", {
    id: authData.user.id,
    email: authData.user.email,
    schoolId: authData.user.schoolId,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await serverTrpcQuery<{
    initialRecords: ProcessedPayrollRecord[];
    templates: (SalaryTemplateConfig & { id: string; name: string })[];
    monthLabel: string;
  }>("hr.getPayrollRunPageData");

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <PayrollClientWrapper
        initialRecords={data.initialRecords}
        templates={data.templates}
        monthLabel={data.monthLabel}
      />
    </div>
  );
}
