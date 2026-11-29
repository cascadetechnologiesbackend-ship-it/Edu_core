"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import {
  approveFullDataExportJob,
  cancelDataExportJob,
  estimateSchoolDataExport,
  getExportDownloadUrl,
  prepareRetryDataExportJob,
  requestDataExportJob,
} from "@schoolmitra/backend/lib/dataExportService";
import { launchDataExportJobInBackground } from "@schoolmitra/backend/workers/dataExportWorker";
import type { DataExportMode } from "@schoolmitra/backend/lib/schoolArchiveExporter";

async function requireExportAccess(allowedRoles: ("SUPER_ADMIN" | "SCHOOL_ADMIN" | "PRINCIPAL")[]) {
  const ctx = await requireAuth(allowedRoles);
  const access = assertRouteAccess(ctx.role, "/settings/data-export", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const school = await requireSchool(ctx);
  return {
    school,
    actor: {
      userId: ctx.userId,
      role: ctx.role,
      email: ctx.email,
    },
  };
}

export async function estimateExportAction(scopeYears: "ALL" | string[]) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  return estimateSchoolDataExport(school.id, scopeYears, actor);
}

export async function requestAndStartExportAction(input: {
  mode: DataExportMode;
  purpose?: string;
  scopeYears: "ALL" | string[];
}) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  const res = await requestDataExportJob(school.id, input, actor);

  if (!res.success) {
    return res;
  }

  // SAFE jobs enter QUEUED immediately; FULL jobs wait in PENDING_APPROVAL for Principal
  if (res.job.status === "QUEUED") {
    launchDataExportJobInBackground(res.job.id, school.id);
  }

  revalidatePath("/settings/data-export");
  return res;
}

export async function approveFullExportAction(jobId: string) {
  const { school, actor } = await requireExportAccess(["SUPER_ADMIN", "PRINCIPAL"]);
  const updated = await approveFullDataExportJob(school.id, jobId, actor);

  launchDataExportJobInBackground(updated.id, school.id);
  revalidatePath("/settings/data-export");
  return updated;
}

export async function retryResumeExportAction(jobId: string) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  const queued = await prepareRetryDataExportJob(school.id, jobId, actor);
  launchDataExportJobInBackground(queued.id, school.id);
  revalidatePath("/settings/data-export");
  return queued;
}

export async function cancelExportJobAction(jobId: string) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  const cancelled = await cancelDataExportJob(school.id, jobId, actor);
  revalidatePath("/settings/data-export");
  return cancelled;
}

export async function getExportDownloadAction(jobId: string) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  return getExportDownloadUrl(school.id, jobId, actor);
}
