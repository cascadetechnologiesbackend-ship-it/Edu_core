/**
 * Canonical CSV parsing and spreadsheet formula-injection sanitization utilities.
 * Shared across @schoolmitra/backend (UDISE+ SDMS import/export) and @schoolmitra/frontend.
 */

export function normalizeCsvHeader(header: string): string {
  return (header || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Prevents CSV/XLSX formula injection by prefixing values starting with
 * '=', '+', '-', '@', '\t', or '\r' with a single quote (').
 */
export function sanitizeForSpreadsheet(
  value: string | number | null | undefined,
): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (!str) return "";
  const firstChar = str.charAt(0);
  if (
    firstChar === "=" ||
    firstChar === "+" ||
    firstChar === "-" ||
    firstChar === "@" ||
    firstChar === "\t" ||
    firstChar === "\r"
  ) {
    return `'${str}`;
  }
  return str;
}

export function toCsvCell(value: string | number | null | undefined): string {
  const safe = sanitizeForSpreadsheet(value);
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Parses raw CSV text into raw headers and keyed string row objects.
 * Supports CRLF/LF newlines and RFC-4180 escaped double quotes.
 */
export function parseCsvText(csvText: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const cleanText = csvText.replace(/^\uFEFF/, "").trim();
  if (!cleanText) return { headers: [], rows: [] };

  const lines = cleanText
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };

  const parseLine = (line: string): string[] => {
    const result: string[] = [];
    let current = "";
    let insideQuote = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (insideQuote && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          insideQuote = !insideQuote;
        }
      } else if (char === "," && !insideQuote) {
        result.push(current.trim());
        current = "";
      } else {
        current += char;
      }
    }
    result.push(current.trim());
    return result;
  };

  const rawHeaders = parseLine(lines[0] || "");
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const rawValues = parseLine(lines[i] || "");
    const rowObj: Record<string, string> = {};
    for (let h = 0; h < rawHeaders.length; h++) {
      const header = rawHeaders[h] || `col_${h}`;
      rowObj[header] = rawValues[h] || "";
    }
    rows.push(rowObj);
  }

  return { headers: rawHeaders, rows };
}
