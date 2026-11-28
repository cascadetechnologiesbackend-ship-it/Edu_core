"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { schools } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { getClientRequestContext } from "@/lib/requestContext";
import { logger } from "@/lib/logger";
import {
  updateSchoolIdentitySettings,
} from "@/lib/schoolIdentitySettings";
import {
  RollNumberService,
  type PreviewBatchResult,
  type ApproveBatchResult,
  type CommitBatchResult,
  type SectionStudentIdentityRow,
} from "@/lib/rollNumberService";
import {
  StudentIdService,
  type GenerateStudentIdResult,
} from "@/lib/studentIdService";
import {
  PenService,
  type RecordPenResult,
} from "@/lib/penService";
import {
  ApaarConsentService,
  type RecordApaarConsentInput,
  type RecordApaarConsentResult,
  type WithdrawApaarConsentResult,
} from "@/lib/apaarConsentService";
import {
  ApaarIdService,
  type RequestApaarResult,
  type RecordApaarResult,
  type OverrideApaarResult,
  type RecordApaarInput,
} from "@/lib/apaarIdService";
import {
  SdmsReconciliationService,
  type ImportSdmsReconciliationResult,
} from "@/lib/sdmsReconciliationService";
import {
  loadIdIssuanceWorkspace,
  type ActiveBatchClientSummary,
  type IdIssuanceWorkspaceData,
} from "./workspaceLoader";
import type {
  Role,
  RollBatchPolicy,
  SchoolIdentitySettings,
} from "@schoolmitra/validators";

const CONSOLE_ROLES: readonly Role[] = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
];

async function resolveSchoolId(
  ctx: Awaited<ReturnType<typeof requireAuth>>,
): Promise<string> {
  if (ctx.schoolId) {
    const school = await requireSchool(ctx);
    return school.id;
  }
  if (ctx.role === "SUPER_ADMIN") {
    const activeSchool = await db.query.schools.findFirst({
      where: eq(schools.isActive, true),
      columns: { id: true },
    });
    if (activeSchool?.id) return activeSchool.id;
  }
  throw new Error("School context could not be resolved.");
}

function buildActor(ctx: Awaited<ReturnType<typeof requireAuth>>) {
  return {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  };
}

function revalidateIdentityPaths() {
  try {
    revalidatePath("/students/id-issuance");
    revalidatePath("/principal/id-issuance");
    revalidatePath("/students");
  } catch {
    // No-op in non-Next test runtime
  }
}

export async function refreshIdIssuanceWorkspaceAction(options?: {
  academicYearId?: string;
  sectionId?: string;
}): Promise<
  | { success: true; workspace: IdIssuanceWorkspaceData }
  | { success: false; error: string }
> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const workspace = await loadIdIssuanceWorkspace(schoolId, options);
    return { success: true, workspace };
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] refreshIdIssuanceWorkspaceAction failed",
    );
    return {
      success: false,
      error: `Unable to load ID issuance console right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function loadSectionIdentityRosterAction(
  academicYearId: string,
  sectionId: string,
): Promise<
  | {
      success: true;
      section: {
        id: string;
        name: string;
        classId: string;
        className: string;
        gradeLevel: string;
      } | null;
      activeBatch: ActiveBatchClientSummary | null;
      students: SectionStudentIdentityRow[];
    }
  | { success: false; error: string }
> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const data = await RollNumberService.getSectionIdentityRoster(
      schoolId,
      academicYearId,
      sectionId,
    );
    return { success: true, ...data };
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] loadSectionIdentityRosterAction failed",
    );
    return {
      success: false,
      error: `Unable to load section roster right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function previewRollBatchAction(input: {
  academicYearId: string;
  classId: string;
  sectionId: string;
  cutoffDate: string;
  policy: RollBatchPolicy;
}): Promise<PreviewBatchResult | { success: false; errorCode: string; error: string }> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await RollNumberService.previewBatch(
      schoolId,
      input,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] previewRollBatchAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to preview roll numbers right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function approveRollBatchAction(
  batchId: string,
): Promise<ApproveBatchResult | { success: false; errorCode: string; error: string }> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await RollNumberService.approveBatch(
      schoolId,
      batchId,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] approveRollBatchAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to approve roll batch right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function commitRollBatchAction(
  batchId: string,
): Promise<CommitBatchResult | { success: false; errorCode: string; error: string }> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await RollNumberService.commitBatch(
      schoolId,
      batchId,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] commitRollBatchAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to commit roll numbers right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function generateStudentIdAction(
  studentId: string,
  forceRegenerate?: boolean,
): Promise<GenerateStudentIdResult | { success: false; errorCode: string; error: string }> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await StudentIdService.generate(
      schoolId,
      studentId,
      buildActor(ctx),
      { forceRegenerate },
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] generateStudentIdAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to generate student ID right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function generateMissingStudentIdsAction(
  studentIds: string[],
): Promise<{
  success: boolean;
  generatedCount: number;
  skippedCount: number;
  error?: string | undefined;
}> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await StudentIdService.generateMissing(
      schoolId,
      studentIds,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] generateMissingStudentIdsAction failed",
    );
    return {
      success: false,
      generatedCount: 0,
      skippedCount: 0,
      error: `Unable to generate missing student IDs right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function recordPenAction(input: {
  studentId: string;
  penNumber: string;
  stateStudentCode?: string;
  udiseEnrolledUnder?: string;
  notes?: string;
}): Promise<RecordPenResult | { success: false; errorCode: string; error: string }> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await PenService.recordPen(
      schoolId,
      input,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] recordPenAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to save PEN right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function overridePenAction(input: {
  studentId: string;
  penNumber: string;
  reason: string;
}): Promise<RecordPenResult | { success: false; errorCode: string; error: string }> {
  const ctx = await requireAuth(["PRINCIPAL"] as const);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await PenService.overridePen(
      schoolId,
      input,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] overridePenAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to override PEN right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function recordApaarConsentAction(
  input: RecordApaarConsentInput,
): Promise<
  RecordApaarConsentResult | { success: false; errorCode: string; error: string }
> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await ApaarConsentService.recordApaarConsent(
      schoolId,
      input,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] recordApaarConsentAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to save APAAR Annexure-1 consent right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function withdrawApaarConsentAction(input: {
  studentId: string;
  withdrawalReason: string;
}): Promise<
  | WithdrawApaarConsentResult
  | { success: false; errorCode: string; error: string }
> {
  const ctx = await requireAuth(["PRINCIPAL"] as const);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await ApaarConsentService.withdrawApaarConsent(
      schoolId,
      input,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] withdrawApaarConsentAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to withdraw APAAR consent right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function getAnnexure1HtmlAction(
  studentId: string,
  language: "en" | "hi" | "both" = "both",
): Promise<{ success: true; html: string } | { success: false; error: string }> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const html = await ApaarConsentService.buildAnnexure1FormHtml(
      schoolId,
      studentId,
      language,
    );
    if (!html) return { success: false, error: "Student not found." };
    return { success: true, html };
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] getAnnexure1HtmlAction failed",
    );
    return {
      success: false,
      error: `Unable to build Annexure-1 form right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function updateDemographicMatchAction(input: {
  studentId: string;
  aadhaarNameMatch: boolean;
  aadhaarDobMatch: boolean;
  aadhaarGenderMatch: boolean;
  aadhaarLast4?: string;
  udiseEnrolledUnder?: string;
  stateStudentCode?: string;
  notes?: string;
}): Promise<
  | { success: true; studentId: string; allMatched: boolean; apaarIdStatus: string }
  | { success: false; errorCode: string; error: string }
> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await ApaarIdService.updateDemographicMatch(
      schoolId,
      input,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] updateDemographicMatchAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to update Aadhaar parity right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function getCorrectionSlipHtmlAction(
  studentId: string,
): Promise<{ success: true; html: string } | { success: false; error: string }> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const html = await ApaarIdService.buildDemographicCorrectionSlipHtml(
      schoolId,
      studentId,
    );
    if (!html) return { success: false, error: "Student not found." };
    return { success: true, html };
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] getCorrectionSlipHtmlAction failed",
    );
    return {
      success: false,
      error: `Unable to build correction slip right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function requestApaarAction(
  studentId: string,
): Promise<RequestApaarResult | { success: false; errorCode: string; error: string }> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await ApaarIdService.requestApaar(
      schoolId,
      studentId,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] requestApaarAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to request APAAR generation right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function recordApaarAction(
  input: RecordApaarInput,
): Promise<RecordApaarResult | { success: false; errorCode: string; error: string }> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await ApaarIdService.recordApaar(
      schoolId,
      input,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] recordApaarAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to record APAAR outcome right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function overrideApaarAction(input: {
  studentId: string;
  apaarId: string;
  notes: string;
}): Promise<OverrideApaarResult | { success: false; errorCode: string; error: string }> {
  const ctx = await requireAuth(["PRINCIPAL"] as const);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await ApaarIdService.overrideApaar(
      schoolId,
      input,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.success) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] overrideApaarAction failed",
    );
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to perform APAAR override right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function exportSdmsWorkbookAction(filters?: {
  sectionId?: string;
  academicYearId?: string;
}): Promise<
  | { success: true; xlsxBase64: string; filename: string }
  | { success: false; error: string }
> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const buf = await SdmsReconciliationService.exportSdmsWorkbookBuffer(
      schoolId,
      filters,
    );
    const today = new Date().toISOString().slice(0, 10);
    return {
      success: true,
      xlsxBase64: buf.toString("base64"),
      filename: `udise-sdms-reconciliation-${today}.xlsx`,
    };
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] exportSdmsWorkbookAction failed",
    );
    return {
      success: false,
      error: `Unable to export SDMS workbook right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function exportSdmsCsvAction(filters?: {
  sectionId?: string;
  academicYearId?: string;
}): Promise<
  | { success: true; csv: string; filename: string }
  | { success: false; error: string }
> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const csv = await SdmsReconciliationService.exportSdmsCsv(schoolId, filters);
    const today = new Date().toISOString().slice(0, 10);
    return {
      success: true,
      csv,
      filename: `udise-sdms-roster-${today}.csv`,
    };
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] exportSdmsCsvAction failed",
    );
    return {
      success: false,
      error: `Unable to export SDMS CSV right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function importSdmsReconciliationAction(input: {
  fileType: "XLSX" | "CSV";
  fileContentBase64?: string;
  csvText?: string;
  allowOverrideGenerated?: boolean;
}): Promise<ImportSdmsReconciliationResult> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await SdmsReconciliationService.importSdmsReconciliation(
      schoolId,
      {
        fileType: input.fileType,
        fileContentBase64: input.fileContentBase64,
        csvText: input.csvText,
      },
      buildActor(ctx),
      { allowOverrideGenerated: input.allowOverrideGenerated },
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (res.updatedCount > 0) revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] importSdmsReconciliationAction failed",
    );
    return {
      success: false,
      totalRows: 0,
      updatedCount: 0,
      skippedCount: 0,
      errors: [],
      error: `Unable to import SDMS sheet right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function exportIdCardsPdfAction(filters?: {
  sectionId?: string;
  academicYearId?: string;
}): Promise<
  | { success: true; pdfBase64: string; totalCards: number; filename: string }
  | { success: false; error: string }
> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const res = await SdmsReconciliationService.generateIdCardsPdfBuffer(
      schoolId,
      filters,
    );
    if (!res) {
      return { success: false, error: "School not found." };
    }
    return {
      success: true,
      pdfBase64: res.pdfBase64,
      totalCards: res.totalCards,
      filename: `student-id-cards-cbse-${new Date().toISOString().slice(0, 10)}.pdf`,
    };
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] exportIdCardsPdfAction failed",
    );
    return {
      success: false,
      error: `Unable to generate student ID cards PDF right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}

export async function updateSchoolIdentitySettingsAction(
  input: Partial<SchoolIdentitySettings>,
): Promise<
  | { success: true; settings: SchoolIdentitySettings }
  | { success: false; error: string }
> {
  const ctx = await requireAuth(CONSOLE_ROLES);
  try {
    const schoolId = await resolveSchoolId(ctx);
    const reqCtx = getClientRequestContext();
    const res = await updateSchoolIdentitySettings(
      schoolId,
      input,
      buildActor(ctx),
      { ipAddress: reqCtx.ipAddress, userAgent: reqCtx.userAgent },
    );
    if (!res.success) {
      return { success: false, error: res.error };
    }
    revalidateIdentityPaths();
    return res;
  } catch (err) {
    const traceId = crypto.randomUUID();
    logger.error(
      { traceId, err },
      "[id-issuance/actions] updateSchoolIdentitySettingsAction failed",
    );
    return {
      success: false,
      error: `Unable to update school identity policy right now (Ref: ${traceId.slice(0, 8)}).`,
    };
  }
}
