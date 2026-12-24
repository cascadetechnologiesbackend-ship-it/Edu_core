export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import DpdpDashboardClient from "./DpdpDashboardClient";
import type { PiiIncidentRow } from "./PiiIncidentsView";

export const metadata = {
  title: "DPDP Compliance Centre | SchoolMitra ERP",
  description:
    "Administrative console for DPDP Act 2023 compliance audits, data purges, and consent coverage",
};

type DpdpPageResponse =
  | { allowed: false; redirectUrl: string }
  | {
      allowed: true;
      totalStudentsCount: number;
      consentMetrics: Array<{
        purposeId: string;
        labelEn: string;
        mandatory: boolean;
        grantedCount: number;
        percentage: number;
      }>;
      pendingRequests: Array<Record<string, any>>;
      pendingGrievances: Array<Record<string, any>>;
      softDeletedStudents: Array<Record<string, any>>;
      softDeletedStaff: Array<Record<string, any>>;
      vendors: Array<Record<string, any>>;
      breaches: Array<Record<string, any>>;
      logs: Array<Record<string, any>>;
      piiIncidents: PiiIncidentRow[];
    };

function toDate(val: unknown): Date {
  if (val instanceof Date) return val;
  if (typeof val === "string" || typeof val === "number") return new Date(val);
  return new Date();
}

function toNullableDate(val: unknown): Date | null {
  if (!val) return null;
  return toDate(val);
}

export default async function DpdpPage() {
  let data: DpdpPageResponse;
  try {
    data = await serverTrpcQuery<DpdpPageResponse>("adminOps.getDpdpDashboardData");
  } catch {
    redirect("/login");
  }

  if (!data.allowed) {
    redirect(data.redirectUrl || "/login");
  }

  const hydratedRequests = data.pendingRequests.map((r) => ({
    id: String(r.id),
    ticketNumber: String(r.ticketNumber),
    studentId: String(r.studentId),
    requestType: String(r.requestType),
    description: String(r.description),
    status: String(r.status),
    dueAt: toDate(r.dueAt),
    responseDetails: (r.responseDetails as string | null) ?? null,
    createdAt: toDate(r.createdAt),
  }));

  const hydratedGrievances = data.pendingGrievances.map((g) => ({
    id: String(g.id),
    ticketNumber: String(g.ticketNumber),
    subject: String(g.subject),
    description: String(g.description),
    status: String(g.status),
    dueAt: toDate(g.dueAt),
    resolutionDetails: (g.resolutionDetails as string | null) ?? null,
    createdAt: toDate(g.createdAt),
  }));

  const hydratedVendors = data.vendors.map((v) => ({
    id: String(v.id),
    vendorName: String(v.vendorName),
    vendorType: String(v.vendorType),
    dataShared: v.dataShared,
    purposeOfSharing: String(v.purposeOfSharing),
    dpaStatus: String(v.dpaStatus),
    dpaSignedAt: toNullableDate(v.dpaSignedAt),
    dpaExpiresAt: toNullableDate(v.dpaExpiresAt),
  }));

  const hydratedBreaches = data.breaches.map((b) => ({
    id: String(b.id),
    incidentReference: String(b.incidentReference),
    detectedAt: toDate(b.detectedAt),
    severity: String(b.severity),
    status: String(b.status),
    description: String(b.description),
    affectedRecordsCount: Number(b.affectedRecordsCount ?? 0),
    affectedDataCategories: b.affectedDataCategories,
    boardNotificationDeadline: toDate(b.boardNotificationDeadline),
    boardNotifiedAt: toNullableDate(b.boardNotifiedAt),
    parentsNotifiedAt: toNullableDate(b.parentsNotifiedAt),
  }));

  const hydratedLogs = data.logs.map((l) => ({
    id: String(l.id),
    userEmail: String(l.userEmail),
    userRole: String(l.userRole),
    action: String(l.action),
    tableName: String(l.tableName),
    recordId: (l.recordId as string | null) ?? null,
    createdAt: toDate(l.createdAt),
    ipAddress: String(l.ipAddress),
    userAgent: String(l.userAgent),
  }));

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground dark:text-white">
          DPDP Compliance Centre
        </h1>
        <p className="text-sm text-muted-foreground">
          Admin Console — Audit trails, consent coverage levels, SLA queues, and
          data retention schedules.
        </p>
      </div>

      <DpdpDashboardClient
        totalStudentsCount={data.totalStudentsCount}
        consentMetrics={data.consentMetrics}
        initialRequests={hydratedRequests}
        initialGrievances={hydratedGrievances}
        softDeletedStudents={data.softDeletedStudents}
        softDeletedStaff={data.softDeletedStaff}
        vendors={hydratedVendors}
        breaches={hydratedBreaches}
        auditLogs={hydratedLogs}
        initialPiiIncidents={data.piiIncidents}
      />
    </div>
  );
}
