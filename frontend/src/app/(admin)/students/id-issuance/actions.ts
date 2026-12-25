import { trpcMutation, trpcQuery } from "@/lib/apiClient";
import type {
  ApaarFailureReason,
  GuardianIdTypeValue,
  GuardianRelationshipValue,
  RollBatchPolicy,
  SchoolIdentitySettings,
} from "@schoolmitra/validators";

export interface SdmsSectionReadiness {
  key: "GENERAL" | "ENROLMENT" | "FACILITY" | "VOCATIONAL";
  label: string;
  applicable: boolean;
  ready: boolean;
  missingFields: string[];
}

export interface SdmsReadinessScore {
  scorePercent: number;
  completedSections: number;
  totalApplicableSections: number;
  sections: SdmsSectionReadiness[];
}

export interface SectionStudentIdentityRow {
  id: string;
  admissionNumber: string;
  studentIdentifier: string | null;
  studentName: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string | null;
  gender: string;
  aadhaarLast4: string | null;
  aadhaarNameMatch: boolean | null;
  aadhaarDobMatch: boolean | null;
  aadhaarGenderMatch: boolean | null;
  penNumber: string | null;
  penStatus: "MISSING" | "PENDING_SDMS_IMPORT" | "VERIFIED" | "DUPLICATE_FLAGGED";
  stateStudentCode: string | null;
  udiseEnrolledUnder: string | null;
  sdmsProfileSyncAt: string | null;
  rollNumber: string | null;
  rollNumberStatus: "PROVISIONAL" | "FINAL";
  apaarId: string | null;
  apaarIdStatus:
    | "NOT_REQUESTED"
    | "PENDING"
    | "CONSENT_PENDING"
    | "CONSENT_REFUSED"
    | "DEMOGRAPHIC_MISMATCH"
    | "PENDING_UDISE"
    | "GENERATED"
    | "MANUAL_OVERRIDE"
    | "NOGEN"
    | "WITHDRAWN"
    | "FAILED";
  apaarConsentStatus: "NOT_COLLECTED" | "GRANTED" | "OPTED_OUT";
  apaarConsentChoice: "OPTION_A_CONSENT" | "OPTION_B_REFUSED" | "WITHDRAWN" | null;
  latestConsentChannel?: "PARENT_PWA_OTP" | "PAPER" | null;
  hasParentMismatchFlag?: boolean;
  apaarConsentDate: string | null;
  thirdPartyServicesOptIn: boolean;
  isSelfConsent: boolean;
  consentingGuardianName: string | null;
  guardianIdType: string | null;
  withdrawnAt: string | null;
  dpoNotifiedAt: string | null;
  apaarNotes: string | null;
  sdmsReadiness: SdmsReadinessScore;
  proposedRollNumber: string | null;
  rollChanged: boolean;
}

export interface StaleSectionSummary {
  sectionId: string;
  classId: string;
  className: string;
  gradeLevel: string;
  sectionName: string;
  studentCount: number;
  provisionalCount: number;
  missingRollCount: number;
  missingStudentIdCount: number;
  missingPenCount: number;
  consentPendingCount: number;
  demographicMismatchCount: number;
  pendingUdiseCount: number;
  apaarPendingCount: number;
  isStale: boolean;
  staleReason: string | null;
  activeBatch: {
    id: string;
    status: "DRAFT" | "APPROVED";
    policy: "ALPHABETICAL_APPEND" | "ALPHABETICAL_RENUMBER";
    cutoffDate: string;
    previewHash: string;
    totalCount: number;
    changedCount: number;
  } | null;
}

export interface MissingIdQueueItem {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  classId: string | null;
  sectionId: string | null;
  className: string;
  sectionName: string;
  admissionDate: string;
}

export interface PenVerificationQueueItem {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  className: string;
  sectionName: string;
  gradeLevel: string;
  penNumber: string | null;
  penStatus: "MISSING" | "PENDING_SDMS_IMPORT" | "VERIFIED" | "DUPLICATE_FLAGGED";
  stateStudentCode: string | null;
  udiseEnrolledUnder: string | null;
}

export interface ConsentAndParityQueueItem {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  className: string;
  sectionName: string;
  dateOfBirth: string | null;
  aadhaarLast4: string | null;
  aadhaarNameMatch: boolean | null;
  aadhaarDobMatch: boolean | null;
  aadhaarGenderMatch: boolean | null;
  apaarConsentStatus: "NOT_COLLECTED" | "GRANTED" | "OPTED_OUT";
  apaarConsentChoice: "OPTION_A_CONSENT" | "OPTION_B_REFUSED" | "WITHDRAWN" | null;
  apaarIdStatus: string;
  apaarNotes: string | null;
}

export interface ApaarPendingQueueItem {
  studentId: string;
  admissionNumber: string;
  studentIdentifier: string | null;
  studentName: string;
  classId: string | null;
  sectionId: string | null;
  className: string;
  sectionName: string;
  aadhaarLast4: string | null;
  penNumber: string | null;
  penStatus: "MISSING" | "PENDING_SDMS_IMPORT" | "VERIFIED" | "DUPLICATE_FLAGGED";
  aadhaarNameMatch: boolean | null;
  aadhaarDobMatch: boolean | null;
  aadhaarGenderMatch: boolean | null;
  apaarId: string | null;
  apaarIdStatus:
    | "NOT_REQUESTED"
    | "PENDING"
    | "CONSENT_PENDING"
    | "CONSENT_REFUSED"
    | "DEMOGRAPHIC_MISMATCH"
    | "PENDING_UDISE"
    | "GENERATED"
    | "MANUAL_OVERRIDE"
    | "NOGEN"
    | "WITHDRAWN"
    | "FAILED";
  apaarConsentStatus: "NOT_COLLECTED" | "GRANTED" | "OPTED_OUT";
  apaarNotes: string | null;
  sdmsReadinessPercent: number;
}

export interface ActiveBatchClientSummary {
  id: string;
  status: "DRAFT" | "APPROVED";
  policy: RollBatchPolicy;
  cutoffDate: string;
  previewHash: string;
  assignments: Array<{
    studentId: string;
    oldRollNumber: string | null;
    newRollNumber: string;
  }>;
}

export interface IdIssuanceWorkspaceData {
  schoolId: string;
  schoolName: string;
  schoolUdiseCode: string | null;
  hasAcademicYear: boolean;
  academicYear: { id: string; label: string } | null;
  settings: SchoolIdentitySettings;
  policy: "APPEND" | "RENUMBER";
  sections: StaleSectionSummary[];
  missingIdQueue: MissingIdQueueItem[];
  penVerificationQueue: PenVerificationQueueItem[];
  consentAndParityQueue: ConsentAndParityQueueItem[];
  apaarPendingQueue: ApaarPendingQueueItem[];
  optedOutCount: number;
  withdrawnCount: number;
  selectedSectionId: string | null;
  selectedRoster: {
    section: {
      id: string;
      name: string;
      classId: string;
      className: string;
      gradeLevel: string;
    } | null;
    activeBatch: ActiveBatchClientSummary | null;
    students: SectionStudentIdentityRow[];
  } | null;
}

function toFailResult(err: any, fallback: string) {
  return {
    success: false as const,
    errorCode: err?.code || "BAD_REQUEST",
    error: err?.message || fallback,
  };
}

export async function refreshIdIssuanceWorkspaceAction(options?: {
  academicYearId?: string;
  sectionId?: string;
}): Promise<
  | { success: true; workspace: IdIssuanceWorkspaceData }
  | { success: false; error: string }
> {
  try {
    const workspace = await trpcQuery<IdIssuanceWorkspaceData>(
      "identity.getWorkspace",
      options ?? {},
    );
    return { success: true, workspace };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to load ID issuance console right now.",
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
  try {
    const data = await trpcQuery<any>("identity.getSectionRoster", {
      academicYearId,
      sectionId,
    });
    return { success: true, ...data };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to load section roster right now.",
    };
  }
}

export async function previewRollBatchAction(input: {
  academicYearId: string;
  classId: string;
  sectionId: string;
  cutoffDate: string;
  policy: RollBatchPolicy;
}): Promise<any> {
  try {
    return await trpcMutation("identity.previewRollBatch", input);
  } catch (err: any) {
    return toFailResult(err, "Unable to preview roll numbers right now.");
  }
}

export async function approveRollBatchAction(batchId: string): Promise<any> {
  try {
    return await trpcMutation("identity.approveRollBatch", { batchId });
  } catch (err: any) {
    return toFailResult(err, "Unable to approve roll batch right now.");
  }
}

export async function commitRollBatchAction(batchId: string): Promise<any> {
  try {
    return await trpcMutation("identity.commitRollBatch", { batchId });
  } catch (err: any) {
    return toFailResult(err, "Unable to commit roll numbers right now.");
  }
}

export async function generateStudentIdAction(
  studentId: string,
  forceRegenerate?: boolean,
): Promise<any> {
  try {
    return await trpcMutation("identity.generateStudentId", {
      studentId,
      ...(forceRegenerate !== undefined ? { forceRegenerate } : {}),
    });
  } catch (err: any) {
    return toFailResult(err, "Unable to generate student ID right now.");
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
  try {
    return await trpcMutation<any>("identity.generateMissingStudentIds", {
      studentIds,
    });
  } catch (err: any) {
    return {
      success: false,
      generatedCount: 0,
      skippedCount: 0,
      error: err?.message || "Unable to generate missing student IDs right now.",
    };
  }
}

export async function recordPenAction(input: {
  studentId: string;
  penNumber: string;
  stateStudentCode?: string;
  udiseEnrolledUnder?: string;
  udiseTransferStatus?:
    | "NOT_APPLICABLE"
    | "WAITING_PREVIOUS_SCHOOL_DROPBOX"
    | "READY_FOR_IMPORT"
    | "IMPORTED_IN_UDISE";
  notes?: string;
}): Promise<any> {
  try {
    return await trpcMutation("identity.recordPen", input);
  } catch (err: any) {
    return toFailResult(err, "Unable to save PEN right now.");
  }
}

export async function syncAadhaarParityAction(input: {
  studentId: string;
  nameAsPerAadhaar: string;
  dobAsPerAadhaar: string;
  genderAsPerAadhaar: "MALE" | "FEMALE" | "OTHER";
  syncSchoolRecord: boolean;
  confirmedFirstName?: string;
  confirmedLastName?: string;
}): Promise<any> {
  try {
    return await trpcMutation("students.syncAadhaarParity", input);
  } catch (err: any) {
    return toFailResult(err, "Unable to sync Aadhaar demographic parity.");
  }
}

export async function overridePenAction(input: {
  studentId: string;
  penNumber: string;
  reason: string;
}): Promise<any> {
  try {
    return await trpcMutation("identity.overridePen", input);
  } catch (err: any) {
    return toFailResult(err, "Unable to override PEN right now.");
  }
}

export async function recordApaarConsentAction(input: {
  studentId: string;
  consentChoice: "OPTION_A_CONSENT" | "OPTION_B_REFUSED";
  thirdPartyServicesOptIn?: boolean | undefined;
  isSelfConsent?: boolean | undefined;
  consentingGuardianName: string;
  guardianRelationship: GuardianRelationshipValue;
  guardianIdType: GuardianIdTypeValue;
  guardianIdLast4?: string | undefined;
  bilingualLanguageCode?: string | undefined;
  signedAt?: string | undefined;
  signedPlace?: string | undefined;
  signedDocumentS3Key?: string | undefined;
}): Promise<any> {
  try {
    return await trpcMutation("identity.recordApaarConsent", input);
  } catch (err: any) {
    return toFailResult(
      err,
      "Unable to save APAAR Annexure-1 consent right now.",
    );
  }
}

export async function withdrawApaarConsentAction(input: {
  studentId: string;
  withdrawalReason: string;
}): Promise<any> {
  try {
    return await trpcMutation("identity.withdrawApaarConsent", input);
  } catch (err: any) {
    return toFailResult(err, "Unable to withdraw APAAR consent right now.");
  }
}

export async function getAnnexure1HtmlAction(
  studentId: string,
  language: "en" | "hi" | "both" = "both",
): Promise<
  { success: true; html: string } | { success: false; error: string }
> {
  try {
    const res = await trpcQuery<{ html: string }>("identity.getAnnexure1Html", {
      studentId,
      language,
    });
    return { success: true, html: res.html };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to build Annexure-1 form right now.",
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
}): Promise<any> {
  try {
    return await trpcMutation("identity.updateDemographicMatch", input);
  } catch (err: any) {
    return toFailResult(err, "Unable to update Aadhaar parity right now.");
  }
}

export async function getCorrectionSlipHtmlAction(
  studentId: string,
): Promise<
  { success: true; html: string } | { success: false; error: string }
> {
  try {
    const res = await trpcQuery<{ html: string }>(
      "identity.getCorrectionSlipHtml",
      { studentId },
    );
    return { success: true, html: res.html };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to build correction slip right now.",
    };
  }
}

export async function requestApaarAction(studentId: string): Promise<any> {
  try {
    return await trpcMutation("identity.requestApaar", { studentId });
  } catch (err: any) {
    return toFailResult(err, "Unable to request APAAR generation right now.");
  }
}

export async function recordApaarAction(input: {
  studentId: string;
  outcome: "GENERATED" | "NOGEN" | "FAILED" | "DEMOGRAPHIC_MISMATCH";
  apaarId?: string;
  failureReason?: ApaarFailureReason;
  notes?: string;
}): Promise<any> {
  try {
    return await trpcMutation("identity.recordApaar", input);
  } catch (err: any) {
    return toFailResult(err, "Unable to record APAAR outcome right now.");
  }
}

export async function overrideApaarAction(input: {
  studentId: string;
  apaarId: string;
  notes: string;
}): Promise<any> {
  try {
    return await trpcMutation("identity.overrideApaar", input);
  } catch (err: any) {
    return toFailResult(err, "Unable to perform APAAR override right now.");
  }
}

export async function exportSdmsWorkbookAction(filters?: {
  sectionId?: string;
  academicYearId?: string;
}): Promise<
  | { success: true; xlsxBase64: string; filename: string }
  | { success: false; error: string }
> {
  try {
    const res = await trpcQuery<{ xlsxBase64: string; filename: string }>(
      "identity.exportSdmsWorkbook",
      filters ?? {},
    );
    return {
      success: true,
      xlsxBase64: res.xlsxBase64,
      filename: res.filename,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to export SDMS workbook right now.",
    };
  }
}

export async function exportSdmsCsvAction(filters?: {
  sectionId?: string;
  academicYearId?: string;
}): Promise<
  { success: true; csv: string; filename: string } | { success: false; error: string }
> {
  try {
    const res = await trpcQuery<{ csv: string }>(
      "identity.exportSdmsCsv",
      filters ?? {},
    );
    const today = new Date().toISOString().slice(0, 10);
    return {
      success: true,
      csv: res.csv,
      filename: `udise-sdms-roster-${today}.csv`,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unable to export SDMS CSV right now.",
    };
  }
}

export async function importSdmsReconciliationAction(input: {
  fileType: "XLSX" | "CSV";
  fileContentBase64?: string;
  csvText?: string;
  allowOverrideGenerated?: boolean;
}): Promise<any> {
  try {
    return await trpcMutation("identity.importSdmsReconciliation", input);
  } catch (err: any) {
    return {
      success: false,
      totalRows: 0,
      updatedCount: 0,
      skippedCount: 0,
      errors: [],
      error: err?.message || "Unable to import SDMS sheet right now.",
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
  try {
    const res = await trpcQuery<{ pdfBase64: string; totalCards: number }>(
      "identity.exportIdCardsPdf",
      filters ?? {},
    );
    return {
      success: true,
      pdfBase64: res.pdfBase64,
      totalCards: res.totalCards,
      filename: `student-id-cards-cbse-${new Date().toISOString().slice(0, 10)}.pdf`,
    };
  } catch (err: any) {
    return {
      success: false,
      error:
        err?.message || "Unable to generate student ID cards PDF right now.",
    };
  }
}

export async function updateSchoolIdentitySettingsAction(
  input: Partial<SchoolIdentitySettings>,
): Promise<
  | { success: true; settings: SchoolIdentitySettings }
  | { success: false; error: string }
> {
  try {
    const res = await trpcMutation<{
      success: true;
      settings: SchoolIdentitySettings;
    }>("identity.updateSettings", input);
    return res;
  } catch (err: any) {
    return {
      success: false,
      error:
        err?.message || "Unable to update school identity policy right now.",
    };
  }
}
