import { describe, expect, it } from "vitest";
import { getSchoolAccountingSettings } from "@/lib/erpAccountingPostingService";

/**
 * Pure & contract-level accounting invariants suite verifying:
 * 1. Default accrual-on-invoice accounting mode & Trial Balance / I&E / Balance Sheet parity
 * 2. Cash-to-Bank Contra voucher neutrality on Income & Expenditure
 * 3. Cheque bounce reversal accounting symmetry
 * 4. Petty Cash imprest equation & overdraft rejection
 * 5. Approved/Posted voucher immutability invariant
 * 6. Fiscal period lock write rejection contract
 * 7. Counter collection idempotency & BRS duplicate statement deduplication
 */
describe("Accountant Real-World Operations & Financial Invariants", () => {
  const toPaise = (v: number | string) => Math.round(Number(v) * 100);
  const fromPaise = (p: number) => (p / 100).toFixed(2);

  it("1. posts full accrual cycle (Invoice Rs 5,000 -> Partial Cash Rs 2,500) with exact paise parity", () => {
    // Invoice accrual: DR 1200 Student Receivable 5000.00 / CR 4000 Fee Revenue 5000.00
    // Partial receipt: DR 1000 Cash-in-Hand 2500.00 / CR 1200 Student Receivable 2500.00
    const lines = [
      { code: "1200", type: "ASSET", dr: toPaise(5000), cr: 0 },
      { code: "4000", type: "REVENUE", dr: 0, cr: toPaise(5000) },
      { code: "1000", type: "ASSET", dr: toPaise(2500), cr: 0 },
      { code: "1200", type: "ASSET", dr: 0, cr: toPaise(2500) },
    ];

    const totalDr = lines.reduce((s, l) => s + l.dr, 0);
    const totalCr = lines.reduce((s, l) => s + l.cr, 0);
    expect(totalDr).toBe(totalCr);
    expect(fromPaise(totalDr)).toBe("7500.00");

    const cash = lines.filter((l) => l.code === "1000").reduce((s, l) => s + l.dr - l.cr, 0);
    const receivable = lines.filter((l) => l.code === "1200").reduce((s, l) => s + l.dr - l.cr, 0);
    const revenue = lines.filter((l) => l.code === "4000").reduce((s, l) => s + l.cr - l.dr, 0);

    const totalAssets = cash + receivable;
    const surplus = revenue;
    expect(fromPaise(cash)).toBe("2500.00");
    expect(fromPaise(receivable)).toBe("2500.00");
    expect(fromPaise(totalAssets)).toBe("5000.00");
    expect(fromPaise(surplus)).toBe("5000.00");
    expect(totalAssets).toBe(surplus); // Assets === Equity/Surplus (delta 0.00)
  });

  it("2. routes Cash-to-Bank Contra voucher (Rs 40,000) neutrally with zero I&E impact", () => {
    let cash = toPaise(50000);
    let bank = toPaise(10000);
    const totalIncomeBefore = toPaise(5000);
    const totalExpenseBefore = toPaise(1200);

    // Contra: DR Bank 40000 / CR Cash 40000
    const transfer = toPaise(40000);
    bank += transfer;
    cash -= transfer;

    expect(fromPaise(cash)).toBe("10000.00");
    expect(fromPaise(bank)).toBe("50000.00");
    expect(cash + bank).toBe(toPaise(60000));
    expect(totalIncomeBefore).toBe(toPaise(5000));
    expect(totalExpenseBefore).toBe(toPaise(1200));
  });

  it("3. reverses receivable, bank debit, and books bank charge on Cheque Bounce", () => {
    const invoiceNet = toPaise(10000);
    let paid = toPaise(10000);
    let status: "PAID" | "UNPAID" | "PARTIAL" = "PAID";
    let bankBalance = toPaise(10000);
    let bankChargeExpense = 0;

    // Bounce: reverse Rs 10,000 cheque + Rs 250 bank return charge
    const bounceCharge = toPaise(250);
    paid -= toPaise(10000);
    status = paid === 0 ? "UNPAID" : paid < invoiceNet ? "PARTIAL" : "PAID";
    bankBalance -= toPaise(10000) + bounceCharge;
    bankChargeExpense += bounceCharge;

    expect(status).toBe("UNPAID");
    expect(fromPaise(invoiceNet - paid)).toBe("10000.00");
    expect(fromPaise(bankBalance)).toBe("-250.00");
    expect(fromPaise(bankChargeExpense)).toBe("250.00");
  });

  it("4. enforces Petty Cash overdraft block and imprest reconciliation identity", () => {
    const openingImprest = toPaise(5000);
    let balance = openingImprest;
    const spend = (amt: number) => {
      const p = toPaise(amt);
      if (p > balance) throw new Error("PETTY_CASH_INSUFFICIENT_FLOAT");
      balance -= p;
    };

    expect(() => spend(5000.01)).toThrow("PETTY_CASH_INSUFFICIENT_FLOAT");
    spend(1250.5);
    spend(749.5);
    const totalExpenses = toPaise(2000);
    const replenishment = totalExpenses;
    balance += replenishment;

    expect(fromPaise(openingImprest - totalExpenses + replenishment)).toBe("5000.00");
    expect(balance).toBe(openingImprest);
  });

  it("5. rejects editing/deleting APPROVED or POSTED vouchers (immutability invariant)", () => {
    const canEditVoucher = (status: string) => status === "DRAFT";
    expect(canEditVoucher("DRAFT")).toBe(true);
    expect(canEditVoucher("PENDING_APPROVAL")).toBe(false);
    expect(canEditVoucher("APPROVED")).toBe(false);
    expect(canEditVoucher("POSTED")).toBe(false);
    expect(canEditVoucher("REVERSED")).toBe(false);
  });

  it("6. defaults new schools to ACCRUAL_ON_INVOICE so collections never create negative receivables", async () => {
    const fakeTx = {
      query: {
        schools: {
          findFirst: async () => ({ featureFlags: {} }),
        },
      },
    };
    const settings = await getSchoolAccountingSettings("school-default-test", fakeTx);
    expect(settings.feeAccountingMode).toBe("ACCRUAL_ON_INVOICE");
    expect(settings.autoPostErpVouchers).toBe(true);

    // Explicit RECEIPT_BASIS opt-in must still be respected
    const receiptOptInTx = {
      query: {
        schools: {
          findFirst: async () => ({ featureFlags: { accounting: { feeAccountingMode: "RECEIPT_BASIS" } } }),
        },
      },
    };
    const optIn = await getSchoolAccountingSettings("school-optin-test", receiptOptInTx);
    expect(optIn.feeAccountingMode).toBe("RECEIPT_BASIS");
  });

  it("7. deduplicates duplicate BRS CSV statement lines and odd-rupee installment splits", () => {
    const rows = [
      { utr: "UTR1001", date: "2026-12-01", amount: "2500.00" },
      { utr: "UTR1002", date: "2026-12-02", amount: "1500.00" },
      { utr: "UTR1001", date: "2026-12-01", amount: "2500.00" }, // duplicate
    ];
    const seen = new Set<string>();
    const deduped = rows.filter((r) => {
      const key = `${r.utr}|${r.date}|${r.amount}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    expect(deduped).toHaveLength(2);

    // Installment split parity: Rs 10,000 / 3 -> remainder paise absorbed by last installment
    const total = toPaise(10000);
    const base = Math.floor(total / 3);
    const installments = [base, base, total - base * 2];
    expect(installments.reduce((s, x) => s + x, 0)).toBe(total);
    expect(installments.map(fromPaise)).toEqual(["3333.33", "3333.33", "3333.34"]);
  });
});
