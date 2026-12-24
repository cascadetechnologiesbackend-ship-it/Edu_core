import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import {
  getBackendServerAuth,
  serverTrpcQuery,
} from "@/lib/serverApiClient";

const STAFF_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "ACCOUNTANT",
] as const;

const APPROVER_ROLES = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const;

export async function requireAccountingPage(
  routePath: string,
  allowedRoles: readonly string[] = STAFF_ROLES,
) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) {
    redirect("/login");
  }
  const user = authRes.user;
  if (!allowedRoles.includes(user.role)) {
    const fallback =
      user.role === "ACCOUNTANT"
        ? "/school/fees-dashboard"
        : user.role === "TEACHER"
          ? "/teacher/dashboard"
          : user.role === "PARENT"
            ? "/parent/dashboard"
            : user.role === "STUDENT"
              ? "/student/dashboard"
              : user.role === "DRIVER"
                ? "/driver/dashboard"
                : "/dashboard";
    redirect(fallback);
  }
  const access = assertRouteAccess(user.role, routePath, {
    id: user.id,
    email: user.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/school/fees-dashboard");
  return {
    ctx: {
      userId: user.id,
      email: user.email,
      role: user.role,
      schoolId: authRes.school.id,
    },
    school: authRes.school,
  };
}

export async function loadVouchersPageData(routePath: string) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadVouchersPage", { routePath });
}

export async function loadApprovalsPageData(routePath: string) {
  await requireAccountingPage(routePath, APPROVER_ROLES);
  return await serverTrpcQuery<any>("accounting.loadApprovalsPage", { routePath });
}

export async function loadDayBookPageData(
  routePath: string,
  startDate?: string,
  endDate?: string,
) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadDayBookPage", {
    routePath,
    ...(startDate !== undefined ? { startDate } : {}),
    ...(endDate !== undefined ? { endDate } : {}),
  });
}

export async function loadCoaDirectoryPageData(routePath: string) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadCoaDirectoryPage", { routePath });
}

export async function loadVendorsPageData(routePath: string) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadVendorsPage", { routePath });
}

export async function loadCostCentresPageData(routePath: string) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadCostCentresPage", { routePath });
}

export async function loadBudgetsPageData(routePath: string, ayId?: string) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadBudgetsPage", {
    routePath,
    ...(ayId !== undefined ? { ayId } : {}),
  });
}

export async function loadLedgerPageData(
  routePath: string,
  accountId: string,
  startDate?: string,
  endDate?: string,
) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadLedgerPage", {
    routePath,
    accountId,
    ...(startDate !== undefined ? { startDate } : {}),
    ...(endDate !== undefined ? { endDate } : {}),
  });
}

export async function loadSubLedgersPageData(routePath: string) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadSubLedgersPage", { routePath });
}

export async function loadBrsPageData(routePath: string, bankAccountId?: string) {
  await requireAccountingPage(routePath, [
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ]);
  return await serverTrpcQuery<any>("accounting.loadBrsPage", {
    routePath,
    ...(bankAccountId !== undefined ? { bankAccountId } : {}),
  });
}

export async function loadReportsPageData(
  routePath: string,
  startDate?: string,
  endDate?: string,
) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadReportsPage", {
    routePath,
    ...(startDate !== undefined ? { startDate } : {}),
    ...(endDate !== undefined ? { endDate } : {}),
  });
}

export async function loadReceiptsPaymentsPageData(
  routePath: string,
  startDate?: string,
  endDate?: string,
) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadReceiptsPaymentsPage", {
    routePath,
    ...(startDate !== undefined ? { startDate } : {}),
    ...(endDate !== undefined ? { endDate } : {}),
  });
}

export async function loadYearEndClosingPageData(routePath: string) {
  await requireAccountingPage(routePath, [
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  return await serverTrpcQuery<any>("accounting.loadYearEndClosingPage", {
    routePath,
  });
}

export async function loadVoucherAuditPageData(routePath: string) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadVoucherAuditPage", {
    routePath,
  });
}

export async function loadChequesPageData(routePath: string) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadChequesPage", { routePath });
}

export async function loadPettyCashPageData(routePath: string) {
  await requireAccountingPage(routePath);
  return await serverTrpcQuery<any>("accounting.loadPettyCashPage", { routePath });
}
