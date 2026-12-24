import { DetectedPII, PIIType, scanPII } from "./scanner";

export type RedactionMode = "MASK_PARTIAL" | "REDACT_FULL";

export interface RedactOptions {
  mode?: RedactionMode | undefined;
  types?: PIIType[] | undefined;
}

export interface RedactionResult {
  redactedText: string;
  detectedPII: DetectedPII[];
  redactedCount: number;
}

export function redactPII(
  text: string,
  options: RedactOptions = {},
): RedactionResult {
  if (!text || typeof text !== "string") {
    return { redactedText: "", detectedPII: [], redactedCount: 0 };
  }

  const mode = options.mode || "MASK_PARTIAL";
  const targetTypes = options.types ? new Set(options.types) : null;
  const detectedPII = scanPII(text);
  const toRedact = targetTypes
    ? detectedPII.filter((d) => targetTypes.has(d.type))
    : detectedPII;

  if (toRedact.length === 0) {
    return { redactedText: text, detectedPII, redactedCount: 0 };
  }

  const sorted = [...toRedact].sort((a, b) => b.startIndex - a.startIndex);
  let result = text;
  for (const item of sorted) {
    const mask = getReplacementString(item.raw, item.type, mode);
    result =
      result.substring(0, item.startIndex) +
      mask +
      result.substring(item.endIndex);
  }

  return { redactedText: result, detectedPII, redactedCount: toRedact.length };
}

function getReplacementString(
  raw: string,
  type: PIIType,
  mode: RedactionMode,
): string {
  if (mode === "REDACT_FULL") {
    return `[REDACTED_${type}]`;
  }
  switch (type) {
    case "AADHAAR": {
      const digits = raw.replace(/\D/g, "");
      return `XXXX-XXXX-${digits.slice(-4)}`;
    }
    case "PAN": {
      const clean = raw.trim();
      return clean.length === 10
        ? `XXXXX${clean.slice(5, 9)}X`
        : "XXXX-PAN-XXXX";
    }
    case "CREDIT_CARD": {
      const digits = raw.replace(/\D/g, "");
      return `XXXX-XXXX-XXXX-${digits.slice(-4)}`;
    }
    case "INDIAN_PHONE": {
      const digits = raw.replace(/\D/g, "");
      return `XXXXXX${digits.slice(-4)}`;
    }
    case "EMAIL": {
      const parts = raw.split("@");
      const user = parts[0];
      const domain = parts[1];
      if (parts.length === 2 && user && domain) {
        if (user.length <= 2) return `${user.charAt(0)}***@${domain}`;
        return `${user.charAt(0)}***${user.charAt(user.length - 1)}@${domain}`;
      }
      return "x***@domain.com";
    }
    case "IFSC":
      return `${raw.trim().slice(0, 4)}000****`;
    case "UPI_ID": {
      const parts = raw.split("@");
      const handle = parts[0];
      const provider = parts[1];
      if (parts.length === 2 && handle && provider) {
        const masked = handle.length > 2 ? `${handle.slice(0, 2)}***` : "***";
        return `${masked}@${provider}`;
      }
      return "***@upi";
    }
    case "PASSPORT":
    case "VOTER_ID":
      return `XXXXX${raw.trim().slice(-3)}`;
    case "SPDI_HEALTH":
      return "[CONFIDENTIAL_HEALTH_DATA]";
    case "SPDI_CASTE_RELIGION":
      return "[CONFIDENTIAL_CATEGORY_DATA]";
    default:
      return `[MASKED_${type}]`;
  }
}
