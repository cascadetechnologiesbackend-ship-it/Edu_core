import { withTenant } from "@schoolmitra/database";
import {
  academicYears,
  classes,
  classSubjects,
  curriculumMappings,
  rolloverRuns,
  rolloverStudentDecisions,
  students,
  subjects,
} from "@schoolmitra/database/schema";
import { and, asc, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  saveClassSubjectLanguageConfig,
  upsertCurriculumMapping,
} from "@/lib/curriculumLanguageService";
import {
  listStreamsWithSubjects,
  upsertStreamWithSubjects,
} from "@/lib/streamManagementService";
import {
  executeRolloverRun,
  exportUdiseProgressionXlsx,
  runRolloverDryRun,
  runRolloverReadyCheck,
} from "@/lib/rolloverEngine";
import { requestDataExportJob } from "@/lib/dataExportService";
import { runDataExportJob } from "../../workers/dataExportWorker";
import type { AcademicsActor } from "./academicsAuthHelper";

const ADMIN_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);

function assertAdmin(actor: AcademicsActor) {
  if (!ADMIN_ROLES.has(actor.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }
}

export async function getCurriculumPageData(actor: AcademicsActor) {
  assertAdmin(actor);
  return await withTenant(actor.schoolId, async (tx) => {
    const [mappings, subjectRows, classRows, csRows] = await Promise.all([
      tx.query.curriculumMappings.findMany({
        where: eq(curriculumMappings.schoolId, actor.schoolId),
        orderBy: [
          asc(curriculumMappings.gradeLevel),
          asc(curriculumMappings.externalCode),
        ],
      }),
      tx.query.subjects.findMany({
        where: and(
          eq(subjects.schoolId, actor.schoolId),
          eq(subjects.isActive, true),
        ),
        orderBy: [asc(subjects.name)],
        columns: { id: true, name: true, code: true },
      }),
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, actor.schoolId), eq(classes.isActive, true)),
        orderBy: [asc(classes.sortOrder)],
        columns: { id: true, displayName: true, gradeLevel: true },
      }),
      tx.query.classSubjects.findMany({
        where: eq(classSubjects.schoolId, actor.schoolId),
        columns: {
          id: true,
          classId: true,
          subjectId: true,
          languageRole: true,
          medium: true,
          electiveBlockGroup: true,
        },
      }),
    ]);

    return { mappings, subjectRows, classRows, csRows };
  });
}

export async function upsertCurriculumMappingAction(
  actor: AcademicsActor,
  parsed: any,
) {
  assertAdmin(actor);
  return await upsertCurriculumMapping(actor.schoolId, parsed, {
    userId: actor.userId,
    email: actor.email,
    role: actor.role,
  });
}

export async function saveClassSubjectLanguageAction(
  actor: AcademicsActor,
  parsed: any,
) {
  assertAdmin(actor);
  return await saveClassSubjectLanguageConfig(actor.schoolId, parsed, {
    userId: actor.userId,
    email: actor.email,
    role: actor.role,
  });
}

export async function getStreamsPageData(actor: AcademicsActor) {
  assertAdmin(actor);
  const [streams, subjectRows] = await Promise.all([
    listStreamsWithSubjects(actor.schoolId),
    withTenant(actor.schoolId, async (tx) =>
      tx.query.subjects.findMany({
        where: and(
          eq(subjects.schoolId, actor.schoolId),
          eq(subjects.isActive, true),
        ),
        orderBy: [asc(subjects.name)],
        columns: { id: true, name: true, code: true },
      }),
    ),
  ]);
  return { streams, subjectRows };
}

export async function upsertStreamAction(actor: AcademicsActor, parsed: any) {
  assertAdmin(actor);
  return await upsertStreamWithSubjects(actor.schoolId, parsed, {
    userId: actor.userId,
    email: actor.email,
    role: actor.role,
  });
}

export async function getRolloverPageData(actor: AcademicsActor) {
  assertAdmin(actor);
  const data = await withTenant(actor.schoolId, async (tx) => {
    const [years, runs] = await Promise.all([
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, actor.schoolId),
      }),
      tx.query.rolloverRuns.findMany({
        where: eq(rolloverRuns.schoolId, actor.schoolId),
        orderBy: [desc(rolloverRuns.createdAt)],
      }),
    ]);
    const activeYear = years.find((y) => y.isActive) || years[0] || null;
    return { years, runs, activeYearId: activeYear?.id || null };
  });

  const readyCheck = data.activeYearId
    ? await runRolloverReadyCheck(actor.schoolId, data.activeYearId)
    : null;

  return {
    userRole: actor.role,
    activeYearId: data.activeYearId,
    runs: data.runs,
    initialReadyCheck: readyCheck,
  };
}

export async function runReadyCheck(actor: AcademicsActor, fromYearId: string) {
  assertAdmin(actor);
  return await runRolloverReadyCheck(actor.schoolId, fromYearId);
}

export async function runRolloverDryRunForActor(
  actor: AcademicsActor,
  fromYearId: string,
  config: any,
) {
  assertAdmin(actor);
  return await runRolloverDryRun(actor.schoolId, fromYearId, config, {
    userId: actor.userId,
    email: actor.email,
    role: actor.role,
  });
}

export async function executeRolloverForActor(
  actor: AcademicsActor,
  runId: string,
) {
  if (!["SUPER_ADMIN", "PRINCIPAL"].includes(actor.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only PRINCIPAL or SUPER_ADMIN can execute academic year rollover.",
    });
  }
  return await executeRolloverRun(actor.schoolId, runId, {
    userId: actor.userId,
    email: actor.email,
    role: actor.role,
  });
}

export async function downloadUdiseProgressionXlsxForActor(
  actor: AcademicsActor,
  runId: string,
) {
  assertAdmin(actor);
  const rows = await withTenant(actor.schoolId, async (tx) => {
    const [decisions, stuRows] = await Promise.all([
      tx.query.rolloverStudentDecisions.findMany({
        where: and(
          eq(rolloverStudentDecisions.schoolId, actor.schoolId),
          eq(rolloverStudentDecisions.runId, runId),
        ),
      }),
      tx.query.students.findMany({
        where: eq(students.schoolId, actor.schoolId),
        columns: {
          id: true,
          admissionNumber: true,
          penNumber: true,
          apaarId: true,
          apaarConsentStatus: true,
        },
      }),
    ]);

    const stuMap = new Map(stuRows.map((s) => [s.id, s]));
    return decisions.map((d) => {
      const s = stuMap.get(d.studentId);
      const consentedApaar = s?.apaarConsentStatus === "GRANTED" ? s.apaarId : null;
      return {
        admissionNumber: s?.admissionNumber || d.studentId,
        penNumber: s?.penNumber || null,
        apaarIdIfConsented: consentedApaar,
        udiseProgressionCode: d.udiseProgressionCode,
        udiseProgressionStatus: d.udiseProgressionStatus,
        attendanceDaysInSession: d.attendanceDaysInSession ?? null,
        finalMarksPercentage:
          d.finalMarksPercentage !== null ? Number(d.finalMarksPercentage) : null,
      };
    });
  });

  const buf = await exportUdiseProgressionXlsx(rows);
  return buf.toString("base64");
}

export async function createPreRolloverSnapshotForActor(
  actor: AcademicsActor,
  runId: string,
) {
  assertAdmin(actor);
  const reqRes = await requestDataExportJob(
    actor.schoolId,
    {
      mode: "SAFE",
      scopeYears: "ALL",
      purpose: "Pre-rollover school archive snapshot",
      rolloverRunId: runId,
    },
    { userId: actor.userId, role: actor.role, email: actor.email },
  );
  if (!reqRes.success) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `EXPORT_IN_PROGRESS: Active job ${reqRes.activeJobId}`,
    });
  }

  const runResult = await runDataExportJob(reqRes.job.id, actor.schoolId);
  if (runResult.status !== "COMPLETED" || !runResult.checksumSha256) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `Snapshot finished with status ${runResult.status}.`,
    });
  }

  await withTenant(actor.schoolId, async (tx) => {
    const existing = await tx.query.rolloverRuns.findFirst({
      where: and(
        eq(rolloverRuns.id, runId),
        eq(rolloverRuns.schoolId, actor.schoolId),
      ),
    });
    const prevCfg = (existing?.config as Record<string, unknown>) || {};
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
      .where(
        and(eq(rolloverRuns.id, runId), eq(rolloverRuns.schoolId, actor.schoolId)),
      );
  });

  return {
    jobId: reqRes.job.id,
    checksumSha256: runResult.checksumSha256,
  };
}
