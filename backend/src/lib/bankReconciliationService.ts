import crypto from "crypto";
import ExcelJS from "exceljs";
import { withTenant } from "@/db";
import {
  accountLedgerTransactions,
  bankAccounts,
  bankReconciliationItems,
  auditLogs,
} from "@/db/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { toPaise, fromPaise } from "./feeAssignmentEngine";

export interface ParsedStatementLine {
  statementDate: string; // YYYY-MM-DD
  reference: string | null;
  description: string;
  amount: string;
  direction: "CREDIT" | "DEBIT";
}

/**
 * Deterministic per-day occurrence hash so two legitimate identical-amount deposits on the
 * same day receive distinct hashes (#0, #1) while overlapping statement re-uploads deduplicate cleanly.
 */
export function computeStatementLineHash(
  line: ParsedStatementLine,
  occurrenceIndex: number,
): string {
  const payload = `${line.statementDate}|${line.direction}|${line.amount}|${(line.reference || "").trim()}|${line.description.trim()}|${occurrenceIndex}`;
  return crypto.createHash("sha256").update(payload).digest("hex");
}

export async function parseBankStatementBuffer(
  buffer: Buffer,
  filename: string,
): Promise<ParsedStatementLine[]> {
  const lines: ParsedStatementLine[] = [];
  const lower = filename.toLowerCase();

  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) return [];

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const dateRaw = String(row.getCell(1).value ?? "").trim();
      const desc = String(row.getCell(2).value ?? "").trim();
      const ref = String(row.getCell(3).value ?? "").trim() || null;
      const amtRaw = Number(row.getCell(4).value ?? 0);
      const dirRaw = String(row.getCell(5).value ?? "CREDIT").trim().toUpperCase();
      if (!dateRaw || !desc || !Number.isFinite(amtRaw) || amtRaw <= 0) return;

      const parsedDate = new Date(dateRaw);
      const isoDate = Number.isNaN(parsedDate.getTime())
        ? dateRaw.slice(0, 10)
        : parsedDate.toISOString().slice(0, 10);

      lines.push({
        statementDate: isoDate,
        description: desc,
        reference: ref,
        amount: fromPaise(toPaise(amtRaw)),
        direction: dirRaw === "DEBIT" ? "DEBIT" : "CREDIT",
      });
    });
    return lines;
  }

  // CSV fallback: date,description,reference,amount,direction
  const text = buffer.toString("utf8");
  const rows = text.split(/\r?\n/).filter((r) => r.trim().length > 0);
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i]!.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    if (cols.length < 4) continue;
    const [dateRaw, desc, ref, amtStr, dirRaw] = cols;
    const amtPaise = toPaise(amtStr || "0");
    if (!dateRaw || !desc || amtPaise <= 0n) continue;
    lines.push({
      statementDate: dateRaw.slice(0, 10),
      description: desc,
      reference: ref || null,
      amount: fromPaise(amtPaise),
      direction: (dirRaw || "CREDIT").toUpperCase() === "DEBIT" ? "DEBIT" : "CREDIT",
    });
  }
  return lines;
}

export async function importBankStatementLines(
  schoolId: string,
  bankAccountId: string,
  parsedLines: ParsedStatementLine[],
) {
  return withTenant(schoolId, async (tx) => {
    const bank = await tx.query.bankAccounts.findFirst({
      where: and(
        eq(bankAccounts.id, bankAccountId),
        eq(bankAccounts.schoolId, schoolId),
      ),
      columns: { id: true },
    });
    if (!bank) throw new Error("Bank account not found.");

    const occurrenceCounter = new Map<string, number>();
    const values = parsedLines.map((line) => {
      const baseKey = `${line.statementDate}|${line.direction}|${line.amount}|${(line.reference || "").trim()}|${line.description.trim()}`;
      const occ = occurrenceCounter.get(baseKey) || 0;
      occurrenceCounter.set(baseKey, occ + 1);
      return {
        schoolId,
        bankAccountId,
        statementDate: line.statementDate,
        reference: line.reference,
        description: line.description,
        amount: line.amount,
        direction: line.direction,
        statementLineHash: computeStatementLineHash(line, occ),
      };
    });

    if (values.length === 0) return { importedCount: 0, skippedCount: 0 };

    const inserted = await tx
      .insert(bankReconciliationItems)
      .values(values)
      .onConflictDoNothing()
      .returning({ id: bankReconciliationItems.id });

    return {
      importedCount: inserted.length,
      skippedCount: values.length - inserted.length,
    };
  });
}

/**
 * Auto-matches unmatched statement lines against UNRECONCILED ledger transactions for the same
 * bankAccountId within +/- 3 days using inverted bank/book sides:
 * - Statement CREDIT <-> Book DEBIT (debitAccountId IS NOT NULL)
 * - Statement DEBIT  <-> Book CREDIT (creditAccountId IS NOT NULL)
 */
export async function autoMatchBankStatementItems(
  schoolId: string,
  bankAccountId: string,
  actorUserId: string,
) {
  return withTenant(schoolId, async (tx) => {
    const [unmatchedItems, unreconciledLedger] = await Promise.all([
      tx.query.bankReconciliationItems.findMany({
        where: and(
          eq(bankReconciliationItems.schoolId, schoolId),
          eq(bankReconciliationItems.bankAccountId, bankAccountId),
          isNull(bankReconciliationItems.ledgerTransactionId),
        ),
        orderBy: [asc(bankReconciliationItems.statementDate)],
      }),
      tx.query.accountLedgerTransactions.findMany({
        where: and(
          eq(accountLedgerTransactions.schoolId, schoolId),
          eq(accountLedgerTransactions.bankAccountId, bankAccountId),
          eq(accountLedgerTransactions.bankReconciliationStatus, "UNRECONCILED"),
        ),
        orderBy: [asc(accountLedgerTransactions.transactionDate)],
      }),
    ]);

    const usedLedgerIds = new Set<string>();
    let matchedCount = 0;
    const now = new Date();

    for (const item of unmatchedItems) {
      const itemPaise = toPaise(item.amount);
      const itemMs = new Date(`${item.statementDate}T00:00:00.000Z`).getTime();
      const expectedBookSide = item.direction === "CREDIT" ? "DEBIT" : "CREDIT";

      const candidate = unreconciledLedger.find((l) => {
        if (usedLedgerIds.has(l.id)) return false;
        if (l.bankAccountId !== bankAccountId) return false;
        if (toPaise(l.amount) !== itemPaise) return false;
        if (expectedBookSide === "DEBIT" && (!l.debitAccountId || l.transactionType !== "DEBIT")) {
          return false;
        }
        if (expectedBookSide === "CREDIT" && (!l.creditAccountId || l.transactionType !== "CREDIT")) {
          return false;
        }
        const ledgerDayMs = new Date(
          `${l.transactionDate.toISOString().slice(0, 10)}T00:00:00.000Z`,
        ).getTime();
        const diffDays = Math.abs(itemMs - ledgerDayMs) / 86400000;
        return diffDays <= 3;
      });

      if (!candidate) continue;
      usedLedgerIds.add(candidate.id);

      await tx
        .update(bankReconciliationItems)
        .set({
          ledgerTransactionId: candidate.id,
          matchedAt: now,
          matchedById: actorUserId,
          updatedAt: now,
        })
        .where(
          and(
            eq(bankReconciliationItems.id, item.id),
            eq(bankReconciliationItems.schoolId, schoolId),
          ),
        );

      await tx
        .update(accountLedgerTransactions)
        .set({
          bankReconciliationStatus: "RECONCILED",
          bankReconciledAt: now,
          bankReconciledById: actorUserId,
          bankStatementRef: item.reference || item.description.slice(0, 80),
        })
        .where(
          and(
            eq(accountLedgerTransactions.id, candidate.id),
            eq(accountLedgerTransactions.schoolId, schoolId),
          ),
        );

      matchedCount++;
    }

    return { matchedCount };
  });
}

export async function manualMatchBankStatementItem(
  schoolId: string,
  itemId: string,
  ledgerTransactionId: string,
  actorUserId: string,
) {
  return withTenant(schoolId, async (tx) => {
    const item = await tx.query.bankReconciliationItems.findFirst({
      where: and(
        eq(bankReconciliationItems.id, itemId),
        eq(bankReconciliationItems.schoolId, schoolId),
      ),
    });
    if (!item) throw new Error("Statement item not found.");

    const ledger = await tx.query.accountLedgerTransactions.findFirst({
      where: and(
        eq(accountLedgerTransactions.id, ledgerTransactionId),
        eq(accountLedgerTransactions.schoolId, schoolId),
      ),
    });
    if (!ledger) throw new Error("Ledger transaction not found.");
    if (ledger.bankAccountId !== item.bankAccountId) {
      throw new Error("Ledger transaction does not belong to this bank account.");
    }

    const now = new Date();
    await tx
      .update(bankReconciliationItems)
      .set({
        ledgerTransactionId,
        matchedAt: now,
        matchedById: actorUserId,
        updatedAt: now,
      })
      .where(
        and(
          eq(bankReconciliationItems.id, itemId),
          eq(bankReconciliationItems.schoolId, schoolId),
        ),
      );

    await tx
      .update(accountLedgerTransactions)
      .set({
        bankReconciliationStatus: "RECONCILED",
        bankReconciledAt: now,
        bankReconciledById: actorUserId,
        bankStatementRef: item.reference || item.description.slice(0, 80),
      })
      .where(
        and(
          eq(accountLedgerTransactions.id, ledgerTransactionId),
          eq(accountLedgerTransactions.schoolId, schoolId),
        ),
      );

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actorUserId,
      userEmail: "accountant@schoolmitra.internal",
      userRole: "ACCOUNTANT",
      action: "WRITE",
      tableName: "bank_reconciliation_items",
      recordId: itemId,
      purposeId: "brs_manual_match",
      ipAddress: "0.0.0.0",
      userAgent: "BankReconciliationService",
      metadata: { ledgerTransactionId },
    });

    return { matched: true };
  });
}

export async function getBrsReport(schoolId: string, bankAccountId: string) {
  return withTenant(schoolId, async (tx) => {
    const [bank, statementItems, ledgerRows] = await Promise.all([
      tx.query.bankAccounts.findFirst({
        where: and(
          eq(bankAccounts.id, bankAccountId),
          eq(bankAccounts.schoolId, schoolId),
        ),
      }),
      tx.query.bankReconciliationItems.findMany({
        where: and(
          eq(bankReconciliationItems.schoolId, schoolId),
          eq(bankReconciliationItems.bankAccountId, bankAccountId),
        ),
        orderBy: [asc(bankReconciliationItems.statementDate)],
      }),
      tx.query.accountLedgerTransactions.findMany({
        where: and(
          eq(accountLedgerTransactions.schoolId, schoolId),
          eq(accountLedgerTransactions.bankAccountId, bankAccountId),
        ),
        orderBy: [asc(accountLedgerTransactions.transactionDate)],
      }),
    ]);

    let statementNetPaise = 0n;
    let reconciledStatementPaise = 0n;
    for (const s of statementItems) {
      const p = toPaise(s.amount);
      statementNetPaise += s.direction === "CREDIT" ? p : -p;
      if (s.ledgerTransactionId) {
        reconciledStatementPaise += s.direction === "CREDIT" ? p : -p;
      }
    }

    const unreconciledLedger = ledgerRows.filter(
      (l) => l.bankReconciliationStatus === "UNRECONCILED",
    );
    const unmatchedStatement = statementItems.filter((s) => !s.ledgerTransactionId);

    return {
      bankAccount: bank || null,
      statementBalance: fromPaise(statementNetPaise),
      reconciledTotal: fromPaise(reconciledStatementPaise),
      unreconciledLedgerItems: unreconciledLedger,
      unmatchedStatementItems: unmatchedStatement,
      allStatementItems: statementItems,
    };
  });
}
