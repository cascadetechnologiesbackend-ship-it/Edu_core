import type { SchoolBoard } from "./examBoardBlueprints";

export interface StatePackDefinition {
  stateCode: string;
  stateName: string;
  boardDisplayName: string;
  examPattern: "SSLC" | "SSC" | "HSC" | "MADHYAMIK";
  statePortalIdLabel: string;
  regionalLanguage: string;
  tcFooterBilingual: string;
  marksheetFooterBilingual: string;
}

export const STATE_PACK_CATALOG: Record<string, StatePackDefinition> = {
  KA: {
    stateCode: "KA",
    stateName: "Karnataka",
    boardDisplayName: "KSEAB (Karnataka School Examination and Assessment Board)",
    examPattern: "SSLC",
    statePortalIdLabel: "Karnataka SATS Student ID",
    regionalLanguage: "Kannada",
    tcFooterBilingual: "Verified under KSEAB / Karnataka SATS Norms",
    marksheetFooterBilingual: "KSEAB SSLC / PUC Assessment Record",
  },
  MH: {
    stateCode: "MH",
    stateName: "Maharashtra",
    boardDisplayName: "MSBSHSE (Maharashtra State Board)",
    examPattern: "SSC",
    statePortalIdLabel: "SARAL Student ID",
    regionalLanguage: "Marathi",
    tcFooterBilingual: "Verified under MSBSHSE / SARAL Norms",
    marksheetFooterBilingual: "MSBSHSE SSC / HSC Assessment Record",
  },
  TN: {
    stateCode: "TN",
    stateName: "Tamil Nadu",
    boardDisplayName: "TNDGE (Tamil Nadu Directorate of Government Examinations)",
    examPattern: "SSLC",
    statePortalIdLabel: "EMIS Student ID",
    regionalLanguage: "Tamil",
    tcFooterBilingual: "Verified under TNDGE / EMIS Norms",
    marksheetFooterBilingual: "TNDGE SSLC / HSC Assessment Record",
  },
  UP: {
    stateCode: "UP",
    stateName: "Uttar Pradesh",
    boardDisplayName: "UPMSP (Uttar Pradesh Madhyamik Shiksha Parishad)",
    examPattern: "HSC",
    statePortalIdLabel: "UPMSP Registration ID",
    regionalLanguage: "Hindi",
    tcFooterBilingual: "UPMSP / यू.पी. बोर्ड द्वारा प्रमाणित",
    marksheetFooterBilingual: "UPMSP High School / Intermediate Record",
  },
  GJ: {
    stateCode: "GJ",
    stateName: "Gujarat",
    boardDisplayName: "GSEB (Gujarat Secondary and Higher Secondary Education Board)",
    examPattern: "SSC",
    statePortalIdLabel: "Gujarat Child Tracking UID",
    regionalLanguage: "Gujarati",
    tcFooterBilingual: "Verified under GSEB Norms",
    marksheetFooterBilingual: "GSEB SSC / HSC Assessment Record",
  },
  WB: {
    stateCode: "WB",
    stateName: "West Bengal",
    boardDisplayName: "WBBSE / WBCHSE (West Bengal Board)",
    examPattern: "MADHYAMIK",
    statePortalIdLabel: "Banglar Shiksha Student Code",
    regionalLanguage: "Bengali",
    tcFooterBilingual: "Verified under WBBSE / Banglar Shiksha Norms",
    marksheetFooterBilingual: "WBBSE Madhyamik / HS Record",
  },
};

export function getStatePack(stateCode: string): StatePackDefinition | null {
  return STATE_PACK_CATALOG[stateCode.trim().toUpperCase()] ?? null;
}

export interface BoardOnboardingValidationInput {
  board: SchoolBoard;
  udiseCode?: string | null;
  affiliationNumber?: string | null;
  stateCode?: string | null;
}

export function validateBoardOnboardingInput(
  input: BoardOnboardingValidationInput,
): { valid: boolean; errors: string[]; statePack: StatePackDefinition | null } {
  const errors: string[] = [];
  const udise = (input.udiseCode || "").trim();
  if (!/^\d{11}$/.test(udise)) {
    errors.push("11-digit UDISE+ school code is required.");
  }

  if (input.board === "STATE_BOARD") {
    const code = (input.stateCode || "").trim().toUpperCase();
    if (!code) {
      errors.push("State code is required when board is STATE_BOARD.");
    }
    const pack = code ? getStatePack(code) : null;
    return { valid: errors.length === 0, errors, statePack: pack };
  }

  const aff = (input.affiliationNumber || "").trim();
  if (!aff) {
    errors.push(`Affiliation number is required for ${input.board}.`);
  }

  return { valid: errors.length === 0, errors, statePack: null };
}
