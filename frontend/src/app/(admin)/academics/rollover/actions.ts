"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { rolloverConfigSchema } from "@schoolmitra/validators";
import {
  executeRolloverRun,
  exportUdiseProgressionXlsx,
  runRolloverDryRun,
  runRolloverReadyCheck,
} from "@schoolmitra/backend/lib/rolloverEngine";
import { withTenant } from "@/db";
import { rolloverRuns, rolloverStudentDecisions, students } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { requestDataExportJob } from "@schoolmitra/backend/lib/dataExportService";
import { runDataExportJob } from "@schoolmitra/backend/workers/dataExportWorker";

export async function runReadyCheckAction(fromYearId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/academics/rollover", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const school = await requireSchool(ctx);
  return runRolloverReadyCheck(school.id, fromYearId);
}

export async function runRolloverDryRunAction(
  fromYearId: string,
  config: {
    toYearLabel: string;
    startDate: string;
    endDate: string;
    feeUpliftPercent: number;
    successiveSchoolUdiseCode?: string | null;
  },
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/academics/rollover", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const parsed = rolloverConfigSchema.parse(config);
  const school = await requireSchool(ctx);
  const run = await runRolloverDryRun(school.id, fromYearId, parsed, {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  });
  revalidatePath("/academics/rollover");
  revalidatePath("/principal/rollover-approvals");
  return run;
}

export async function executeRolloverFromConsoleAction(runId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"]);
  const school = await requireSchool(ctx);
  const res = await executeRolloverRun(school.id, runId, {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  });
  revalidatePath("/academics/rollover");
  revalidatePath("/principal/rollover-approvals");
  return res;
}

export async function downloadUdiseProgressionXlsxAction(runId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/academics/rollover", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const school = await requireSchool(ctx);
  const rows = await withTenant(school.id, async (tx) => {
    const decisions = await tx.query.rolloverStudentDecisions.findMany({
      where: eq(rolloverStudentDecisions.runId, runId),
    });
    const stuRows = await tx.query.students.findMany({
      where: eq(students.schoolId, school.id),
      columns: {
        id: true,
        admissionNumber: true,
        penNumber: true,
        apaarId: true,
        apaarConsentStatus: true,
      },
    });
    const stuMap = new Map(stuRows.map((s) => [s.id, s]));
    return decisions.map((d) => {
      const s = stuMap.get(d.studentId);
      const consentedApaar =
        s?.apaarConsentStatus === "GRANTED"
          ? s.apaarId
          : null;
      return {
        admissionNumber: s?.admissionNumber || d.studentId,
        penNumber: s?.penNumber || null,
        apaarIdIfConsented: consentedApaar,
        udiseProgressionCode: d.udiseProgressionCode,
        udiseProgressionStatus: d.udiseProgressionStatus,
        attendanceDaysInSession: d.attendanceDaysInSession ?? null,
        finalMarksPercentage:
          d.finalMarksPercentage !== null
            ? Number(d.finalMarksPercentage)
            : null,
      };
    });
  });

  const buf = await exportUdiseProgressionXlsx(rows);
  return buf.toString("base64");
}

export async function createPreRolloverSnapshotAction(runId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/academics/rollover", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const school = await requireSchool(ctx);
  const reqRes = await requestDataExportJob(
    school.id,
    {
      mode: "SAFE",
      scopeYears: "ALL",
      purpose: "Pre-rollover school archive snapshot",
      rolloverRunId: runId,
    },
    { userId: ctx.userId, role: ctx.role, email: ctx.email },
  );
  if (!reqRes.success) {
    throw new Error(`EXPORT_IN_PROGRESS: Active job ${reqRes.activeJobId}`);
  }

  const runResult = await runDataExportJob(reqRes.job.id, school.id);
  if (runResult.status !== "COMPLETED" || !runResult.checksumSha256) {
    throw new Error(`Snapshot finished with status ${runResult.status}.`);
  }

  await withTenant(school.id, async (tx) => {
    const existing = await tx.query.rolloverRuns.findFirst({
      where: and(eq(rolloverRuns.id, runId), eq(rolloverRuns.schoolId, school.id)),
    });
    const prevCfg = ((existing?.config as Record<string, unknown>) || {});
    await tx
      .update(rolloverRuns)
      .set({
        config: {
          ...prevCfg,
          snapshotJobId: reqRes.job.id,
          snapshotChecksum: runResult.checksumSha256,
        },
        updatedAt: new Date(),
      })
      .where(and(eq(rolloverRuns.id, runId), eq(rolloverRuns.schoolId, school.id)));
  });

  revalidatePath("/academics/rollover");
  revalidatePath("/principal/rollover-approvals");
  return {
    jobId: reqRes.job.id,
    checksumSha256: runResult.checksumSha256,
  };
}
