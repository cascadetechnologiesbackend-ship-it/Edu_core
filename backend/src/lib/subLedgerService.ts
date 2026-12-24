import { withTenant } from "@schoolmitra/database";
import {
  accountingVendors,
  feeInvoices,
  rteReimbursementClaims,
  students,
  vouchers,
} from "@schoolmitra/database/schema";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { decryptData } from "@/lib/encryption";
import { toPaise, fromPaise } from "./feeAssignmentEngine";
import { getCarriedFromYearIdsByStudent } from "./feeCarryForwardService";

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) || "";
  } catch {
    return "";
  }
}

export interface SubLedgerPartyRow {
  partyId: string;
  partyType: "STUDENT" | "GOVERNMENT_RTE" | "VENDOR";
  partyLabel: string;
  referenceCode: string;
  bucket0_30: string;
  bucket31_60: string;
  bucket61_90: string;
  bucket90Plus: string;
  totalOutstanding: string;
  items: Array<{
    documentId: string;
    documentNumber: string;
    dueDate: string;
    ageDays: number;
    amount: string;
  }>;
}

function getBucket(ageDays: number): "0_30" | "31_60" | "61_90" | "90_PLUS" {
  if (ageDays <= 30) return "0_30";
  if (ageDays <= 60) return "31_60";
  if (ageDays <= 90) return "61_90";
  return "90_PLUS";
}

/**
 * Returns Student Debtors, GOVERNMENT_RTE Receivables, and Vendor Creditors with aging buckets.
 * DPDP Privacy Guard: explicitly omits aadhaarLast4, medical, and CWSN screening attributes.
 */
export async function getSubLedgerReport(
  schoolId: string,
  asOfDateIso: string = new Date().toISOString().slice(0, 10),
) {
  const asOfMs = new Date(`${asOfDateIso}T00:00:00.000Z`).getTime();

  return withTenant(schoolId, async (tx) => {
    const [invoices, studentRows, rteClaims, vendorVouchers, carriedFromYearsMap, vendorMasters] =
      await Promise.all([
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, schoolId),
            isNull(feeInvoices.deletedAt),
            inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
          ),
          columns: {
            id: true,
            invoiceNumber: true,
            studentId: true,
            academicYearId: true,
            dueDate: true,
            balanceAmount: true,
          },
        }),
        // DPDP: fetch only non-sensitive identity columns (never aadhaarLast4 / medical / cwsn)
        tx.query.students.findMany({
          where: eq(students.schoolId, schoolId),
          columns: {
            id: true,
            admissionNumber: true,
            firstNameEncrypted: true,
            lastNameEncrypted: true,
          },
        }),
        tx.query.rteReimbursementClaims.findMany({
          where: and(
            eq(rteReimbursementClaims.schoolId, schoolId),
            ne(rteReimbursementClaims.claimStatus, "SETTLED"),
          ),
        }),
        tx.query.vouchers.findMany({
          where: and(
            eq(vouchers.schoolId, schoolId),
            eq(vouchers.status, "POSTED"),
            eq(vouchers.partyType, "VENDOR"),
            inArray(vouchers.voucherType, ["PURCHASE", "PAYMENT", "CREDIT_NOTE", "DEBIT_NOTE"]),
          ),
        }),
        getCarriedFromYearIdsByStudent(schoolId, tx),
        typeof tx.query?.accountingVendors?.findMany === "function"
          ? tx.query.accountingVendors.findMany({
              where: and(
                eq(accountingVendors.schoolId, schoolId),
                isNull(accountingVendors.deletedAt),
              ),
            })
          : Promise.resolve([]),
      ]);

    const vendorMap = new Map<string, any>(
      (vendorMasters || []).map((v: any) => [v.id, v]),
    );

    const studentMap = new Map(
      studentRows.map((s) => [
        s.id,
        {
          admissionNumber: s.admissionNumber,
          name: `${safeDecrypt(s.firstNameEncrypted)} ${safeDecrypt(s.lastNameEncrypted)}`.trim() || "Student",
        },
      ]),
    );

    const debtorMap = new Map<
      string,
      {
        partyId: string;
        partyLabel: string;
        referenceCode: string;
        b0: bigint;
        b31: bigint;
        b61: bigint;
        b90: bigint;
        items: SubLedgerPartyRow["items"];
      }
    >();

    for (const inv of invoices) {
      if (
        inv.academicYearId &&
        carriedFromYearsMap.get(inv.studentId)?.has(inv.academicYearId)
      ) {
        continue;
      }
      const balPaise = toPaise(inv.balanceAmount || "0");
      if (balPaise <= 0n) continue;
      const st = studentMap.get(inv.studentId);
      const dueIso = inv.dueDate.toISOString().slice(0, 10);
      const ageDays = Math.max(
        0,
        Math.floor((asOfMs - inv.dueDate.getTime()) / 86400000),
      );
      const bucket = getBucket(ageDays);

      let entry = debtorMap.get(inv.studentId);
      if (!entry) {
        entry = {
          partyId: inv.studentId,
          partyLabel: st?.name || "Student",
          referenceCode: st?.admissionNumber || "—",
          b0: 0n,
          b31: 0n,
          b61: 0n,
          b90: 0n,
          items: [],
        };
        debtorMap.set(inv.studentId, entry);
      }

      if (bucket === "0_30") entry.b0 += balPaise;
      else if (bucket === "31_60") entry.b31 += balPaise;
      else if (bucket === "61_90") entry.b61 += balPaise;
      else entry.b90 += balPaise;

      entry.items.push({
        documentId: inv.id,
        documentNumber: inv.invoiceNumber,
        dueDate: dueIso,
        ageDays,
        amount: fromPaise(balPaise),
      });
    }

    const debtors: SubLedgerPartyRow[] = Array.from(debtorMap.values()).map((d) => ({
      partyId: d.partyId,
      partyType: "STUDENT",
      partyLabel: d.partyLabel,
      referenceCode: d.referenceCode,
      bucket0_30: fromPaise(d.b0),
      bucket31_60: fromPaise(d.b31),
      bucket61_90: fromPaise(d.b61),
      bucket90Plus: fromPaise(d.b90),
      totalOutstanding: fromPaise(d.b0 + d.b31 + d.b61 + d.b90),
      items: d.items,
    }));

    // GOVERNMENT_RTE receivables
    const rteReceivables: SubLedgerPartyRow[] = rteClaims
      .filter((c) => toPaise(c.tuitionExemptedAmount) > 0n)
      .map((c) => {
        const st = studentMap.get(c.studentId);
        const amtPaise = toPaise(c.tuitionExemptedAmount);
        const ageDays = Math.max(
          0,
          Math.floor((asOfMs - c.createdAt.getTime()) / 86400000),
        );
        const bucket = getBucket(ageDays);
        return {
          partyId: c.studentId,
          partyType: "GOVERNMENT_RTE",
          partyLabel: `State RTE Claim — ${st?.name || "Student"}`,
          referenceCode: st?.admissionNumber || c.academicYearId.slice(0, 8),
          bucket0_30: bucket === "0_30" ? fromPaise(amtPaise) : "0.00",
          bucket31_60: bucket === "31_60" ? fromPaise(amtPaise) : "0.00",
          bucket61_90: bucket === "61_90" ? fromPaise(amtPaise) : "0.00",
          bucket90Plus: bucket === "90_PLUS" ? fromPaise(amtPaise) : "0.00",
          totalOutstanding: fromPaise(amtPaise),
          items: [
            {
              documentId: c.id,
              documentNumber: `RTE-${c.id.slice(0, 8).toUpperCase()}`,
              dueDate: c.createdAt.toISOString().slice(0, 10),
              ageDays,
              amount: fromPaise(amtPaise),
            },
          ],
        };
      });

    // Creditors (PURCHASE increases payable, PAYMENT settles payable)
    const creditorMap = new Map<
      string,
      {
        partyId: string;
        b0: bigint;
        b31: bigint;
        b61: bigint;
        b90: bigint;
        items: SubLedgerPartyRow["items"];
      }
    >();

    for (const v of vendorVouchers) {
      const partyKey = v.partyId || "GENERAL_VENDOR";
      const amtPaise = toPaise(v.amount);
      const signedPaise =
        v.voucherType === "PURCHASE" || v.voucherType === "CREDIT_NOTE"
          ? amtPaise
          : -amtPaise;
      const ageDays = Math.max(
        0,
        Math.floor(
          (asOfMs - new Date(`${v.voucherDate}T00:00:00.000Z`).getTime()) /
            86400000,
        ),
      );
      const bucket = getBucket(ageDays);

      let entry = creditorMap.get(partyKey);
      if (!entry) {
        entry = {
          partyId: partyKey,
          b0: 0n,
          b31: 0n,
          b61: 0n,
          b90: 0n,
          items: [],
        };
        creditorMap.set(partyKey, entry);
      }

      if (bucket === "0_30") entry.b0 += signedPaise;
      else if (bucket === "31_60") entry.b31 += signedPaise;
      else if (bucket === "61_90") entry.b61 += signedPaise;
      else entry.b90 += signedPaise;

      entry.items.push({
        documentId: v.id,
        documentNumber: v.voucherNumber,
        dueDate: v.voucherDate,
        ageDays,
        amount: fromPaise(signedPaise),
      });
    }

    const creditors: SubLedgerPartyRow[] = Array.from(creditorMap.values())
      .map((c) => {
        const vendor = vendorMap.get(c.partyId);
        const openingP = vendor ? toPaise(vendor.openingBalance || "0") : 0n;
        const b90Total = c.b90 + openingP;
        const total = c.b0 + c.b31 + c.b61 + b90Total;
        return {
          partyId: c.partyId,
          partyType: "VENDOR" as const,
          partyLabel:
            c.partyId === "GENERAL_VENDOR"
              ? "General Vendors"
              : vendor
              ? `${vendor.name} (${vendor.vendorCode})`
              : `Vendor ${c.partyId.slice(0, 8)}`,
          referenceCode: vendor
            ? vendor.gstin || vendor.pan || vendor.vendorCode
            : c.partyId.slice(0, 8).toUpperCase(),
          bucket0_30: fromPaise(c.b0 > 0n ? c.b0 : 0n),
          bucket31_60: fromPaise(c.b31 > 0n ? c.b31 : 0n),
          bucket61_90: fromPaise(c.b61 > 0n ? c.b61 : 0n),
          bucket90Plus: fromPaise(b90Total > 0n ? b90Total : 0n),
          totalOutstanding: fromPaise(total > 0n ? total : 0n),
          items: c.items,
        };
      })
      .filter((c) => toPaise(c.totalOutstanding) > 0n);

    return {
      asOfDate: asOfDateIso,
      debtors,
      rteReceivables,
      creditors,
    };
  });
}
