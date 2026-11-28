import type { ApaarReportingStatusValue } from "./boardRegistrationService";

export interface DigiLockerAbcPayload {
  schemaVersion: "1.0";
  issuer: {
    schoolName: string;
    udiseCode: string;
    board: string;
    affiliationCode: string;
  };
  academicYear: string;
  student: {
    admissionNumber: string;
    penNumber: string | null;
    boardRollNumber: string | null;
    // Only populated when apaarReportingStatus === "PROVIDED"
    apaarId: string | null;
    abcAccountLinked: boolean;
  };
  assessment: {
    result: string;
    aggregatePercent: number;
    udiseProgressionCode: string;
  };
}

/**
 * Maps student assessment & identity metadata into DigiLocker / Academic Bank of Credits (ABC)
 * JSON payload. Enforces APAAR privacy: REFUSED/WITHDRAWN/NOGEN never emit apaarId or refusal status.
 */
export function buildDigiLockerAbcMetadata(params: {
  schoolName: string;
  udiseCode: string;
  board: string;
  affiliationCode: string;
  academicYear: string;
  admissionNumber: string;
  penNumber: string | null;
  boardRollNumber: string | null;
  apaarReportingStatus: ApaarReportingStatusValue;
  apaarIdSnapshot: string | null;
  result: string;
  aggregatePercent: number;
  udiseProgressionCode: string;
}): DigiLockerAbcPayload {
  const consentedApaar =
    params.apaarReportingStatus === "PROVIDED" &&
    params.apaarIdSnapshot &&
    /^\d{12}$/.test(params.apaarIdSnapshot.trim())
      ? params.apaarIdSnapshot.trim()
      : null;

  return {
    schemaVersion: "1.0",
    issuer: {
      schoolName: params.schoolName,
      udiseCode: params.udiseCode || "UNKNOWN",
      board: params.board || "UNKNOWN",
      affiliationCode: params.affiliationCode || "UNKNOWN",
    },
    academicYear: params.academicYear,
    student: {
      admissionNumber: params.admissionNumber,
      penNumber: params.penNumber,
      boardRollNumber: params.boardRollNumber,
      apaarId: consentedApaar,
      abcAccountLinked: Boolean(consentedApaar),
    },
    assessment: {
      result: params.result,
      aggregatePercent: params.aggregatePercent,
      udiseProgressionCode: params.udiseProgressionCode,
    },
  };
}
