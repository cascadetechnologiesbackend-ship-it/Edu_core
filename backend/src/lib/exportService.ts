import ExcelJS from "exceljs";
import { toPaise, fromPaise } from "./feeAssignmentEngine";

/**
 * Neutralizes spreadsheet formula injection (CSV/XLSX) on text cells.
 */
export function sanitizeForSpreadsheet(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

export function escapeXml(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface TallyExportAccount {
  code: string;
  name: string;
  type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
  subGroup?: string | null | undefined;
}

export interface TallyExportCostCentre {
  code: string;
  name: string;
  category?: string | undefined;
}

export interface TallyExportVoucher {
  voucherNumber: string;
  voucherType: string;
  voucherDate: string; // YYYY-MM-DD
  narration: string;
  status: string;
  lines: Array<{
    accountName: string;
    debitAmount: string;
    creditAmount: string;
    costCentreName?: string | null | undefined;
  }>;
}

function mapTallyGroup(type: TallyExportAccount["type"]): string {
  switch (type) {
    case "ASSET":
      return "Current Assets";
    case "LIABILITY":
      return "Current Liabilities";
    case "EQUITY":
      return "Capital Account";
    case "REVENUE":
      return "Direct Incomes";
    case "EXPENSE":
      return "Indirect Expenses";
  }
}

/**
 * Pure function mapping Chart of Accounts and POSTED vouchers (including posted reversals)
 * to Tally XML (`TALLY EXPORT`). Enforces Debit negative / Credit positive in `ALLLEDGERENTRIES.LIST`,
 * validates per-voucher balance in BigInt paise, XML-escapes all fields, and omits any PII.
 */
export function generateTallyXml(params: {
  schoolName: string;
  accounts: TallyExportAccount[];
  vouchers: TallyExportVoucher[];
  costCentres?: TallyExportCostCentre[] | undefined;
}): string {
  const postedVouchers = params.vouchers.filter((v) => v.status === "POSTED");

  const costCentreMessages = (params.costCentres || [])
    .map(
      (cc) => `        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <COSTCENTRE NAME="${escapeXml(cc.name)}" ACTION="Create">
            <NAME>${escapeXml(cc.name)}</NAME>
            <CATEGORY>Primary Cost Category</CATEGORY>
            <ADDITIONALNAME>${escapeXml(cc.code)}</ADDITIONALNAME>
          </COSTCENTRE>
        </TALLYMESSAGE>`,
    )
    .join("\n");

  const ledgerMessages = params.accounts
    .map(
      (acc) => `        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(acc.name)}" ACTION="Create">
            <NAME>${escapeXml(acc.name)}</NAME>
            <PARENT>${escapeXml(acc.subGroup?.trim() || mapTallyGroup(acc.type))}</PARENT>
            <ADDITIONALNAME>${escapeXml(acc.code)}</ADDITIONALNAME>
          </LEDGER>
        </TALLYMESSAGE>`,
    )
    .join("\n");

  const voucherMessages = postedVouchers
    .map((v) => {
      let signedSumPaise = 0n;
      const tallyDate = v.voucherDate.replace(/-/g, "");
      const entriesXml = v.lines
        .map((line) => {
          const drPaise = toPaise(line.debitAmount);
          const crPaise = toPaise(line.creditAmount);
          const isDebit = drPaise > 0n;
          const absPaise = isDebit ? drPaise : crPaise;
          // Tally convention: Debit = negative (-amt), ISDEEMEDPOSITIVE = Yes; Credit = positive (+amt), No
          const signedPaise = isDebit ? -absPaise : absPaise;
          signedSumPaise += signedPaise;
          const signedFormatted = isDebit
            ? `-${fromPaise(absPaise)}`
            : fromPaise(absPaise);

          const ccXml = line.costCentreName
            ? `\n              <CATEGORYALLOCATIONS.LIST>
                <CATEGORY>Primary Cost Category</CATEGORY>
                <COSTCENTREALLOCATIONS.LIST>
                  <NAME>${escapeXml(line.costCentreName)}</NAME>
                  <AMOUNT>${signedFormatted}</AMOUNT>
                </COSTCENTREALLOCATIONS.LIST>
              </CATEGORYALLOCATIONS.LIST>`
            : "";

          return `            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(line.accountName)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${isDebit ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
              <AMOUNT>${signedFormatted}</AMOUNT>${ccXml}
            </ALLLEDGERENTRIES.LIST>`;
        })
        .join("\n");

      if (signedSumPaise !== 0n) {
        throw new Error(
          `Tally export aborted: voucher ${v.voucherNumber} is unbalanced (${signedSumPaise.toString()} paise).`,
        );
      }

      return `        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="${escapeXml(v.voucherType)}" ACTION="Create">
            <DATE>${escapeXml(tallyDate)}</DATE>
            <VOUCHERTYPENAME>${escapeXml(v.voucherType)}</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(v.voucherNumber)}</VOUCHERNUMBER>
            <NARRATION>${escapeXml(v.narration)}</NARRATION>
${entriesXml}
          </VOUCHER>
        </TALLYMESSAGE>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(params.schoolName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
${costCentreMessages ? `${costCentreMessages}\n` : ""}${ledgerMessages}
${voucherMessages}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

export function exportRowsToCsv(
  title: string,
  filterSummary: string,
  headers: string[],
  rows: Array<Array<string | number>>,
): string {
  const csvCell = (val: string | number) => {
    const safe =
      typeof val === "number" ? String(val) : sanitizeForSpreadsheet(val);
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = [
    csvCell(title),
    csvCell(`Filters: ${filterSummary}`),
    headers.map(csvCell).join(","),
    ...rows.map((r) => r.map(csvCell).join(",")),
  ];
  return lines.join("\n");
}

export async function exportRowsToXlsx(
  title: string,
  filterSummary: string,
  headers: string[],
  rows: Array<Array<string | number>>,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Report");
  ws.addRow([sanitizeForSpreadsheet(title)]);
  ws.addRow([sanitizeForSpreadsheet(`Filters: ${filterSummary}`)]);
  ws.addRow(headers.map((h) => sanitizeForSpreadsheet(h)));
  for (const r of rows) {
    ws.addRow(
      r.map((cell) =>
        typeof cell === "number" ? cell : sanitizeForSpreadsheet(cell),
      ),
    );
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
