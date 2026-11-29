import { db, withPlatformContext, withTenant } from "@/db";
import { feeInvoices, paymentGatewayLogs, studentFamilyMembers, students } from "@/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { createGatewayOrder, isRazorpayEmulatorConfigured } from "@/lib/razorpayGateway";

export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const {
      invoiceId,
      invoiceIds,
      amount,
      allocations: requestedAllocations,
      bankAccountId,
    } = body || {};

    const targetInvoiceIds: string[] = Array.from(
      new Set(
        [
          ...(Array.isArray(invoiceIds) ? invoiceIds : []),
          ...(typeof invoiceId === "string" && invoiceId ? [invoiceId] : []),
        ].filter((id): id is string => typeof id === "string" && id.trim().length > 0),
      ),
    );

    if (targetInvoiceIds.length === 0 || !amount) {
      return NextResponse.json(
        { error: "Missing invoiceId or amount" },
        { status: 400 },
      );
    }

    const userSchoolId = (session.user as any).schoolId;
    const isSuperAdmin = session.user.role === "SUPER_ADMIN";
    if (!isSuperAdmin && (!userSchoolId || typeof userSchoolId !== "string")) {
      return NextResponse.json({ error: "Forbidden: tenant school scope required" }, { status: 403 });
    }

    let invoicesList: any[] = [];
    if (targetInvoiceIds.length === 1) {
      const singleId = targetInvoiceIds[0]!;
      const single = userSchoolId
        ? await withTenant(userSchoolId, (tx) =>
            tx.query.feeInvoices.findFirst({
              where: eq(feeInvoices.id, singleId),
            }),
          )
        : await withPlatformContext((tx) =>
            tx.query.feeInvoices.findFirst({
              where: eq(feeInvoices.id, singleId),
            }),
          );
      if (single) invoicesList = [single];
    } else {
      invoicesList = userSchoolId
        ? await withTenant(userSchoolId, (tx) =>
            tx.query.feeInvoices.findMany({
              where: inArray(feeInvoices.id, targetInvoiceIds),
            }),
          )
        : await withPlatformContext((tx) =>
            tx.query.feeInvoices.findMany({
              where: inArray(feeInvoices.id, targetInvoiceIds),
            }),
          );
    }

    if (invoicesList.length !== targetInvoiceIds.length) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    const primaryInvoice = invoicesList[0]!;
    const schoolIdSet = new Set(invoicesList.map((inv) => inv.schoolId));
    if (schoolIdSet.size !== 1) {
      return NextResponse.json(
        { error: "All invoices in a payment order must belong to the same school" },
        { status: 400 },
      );
    }

    if (!isSuperAdmin && primaryInvoice.schoolId !== userSchoolId) {
      return NextResponse.json({ error: "Forbidden: cross-tenant access denied" }, { status: 403 });
    }

    const uniqueStudentIds = Array.from(new Set(invoicesList.map((inv) => inv.studentId)));

    if (session.user.role === "PARENT") {
      const hasParentAccess = await withTenant(primaryInvoice.schoolId, async (tx) => {
        for (const studentId of uniqueStudentIds) {
          const student = await tx.query.students.findFirst({
            where: eq(students.id, studentId),
          });
          if (!student) return false;
          if (student.primaryParentUserId === session.user.id) continue;
          if (tx.query?.studentFamilyMembers?.findFirst) {
            const fam = await tx.query.studentFamilyMembers.findFirst({
              where: and(
                eq(studentFamilyMembers.schoolId, primaryInvoice.schoolId),
                eq(studentFamilyMembers.studentId, student.id),
                eq(studentFamilyMembers.userId, session.user.id),
              ),
            });
            if (fam) continue;
          }
          return false;
        }
        return true;
      });
      if (!hasParentAccess) {
        return NextResponse.json({ error: "Forbidden: invoice does not belong to your ward" }, { status: 403 });
      }
    } else if (session.user.role === "STUDENT") {
      const hasStudentAccess = await withTenant(primaryInvoice.schoolId, async (tx) => {
        for (const studentId of uniqueStudentIds) {
          const student = await tx.query.students.findFirst({
            where: eq(students.id, studentId),
          });
          if (!student || student.userId !== session.user.id) return false;
        }
        return true;
      });
      if (!hasStudentAccess) {
        return NextResponse.json({ error: "Forbidden: invoice does not belong to your student account" }, { status: 403 });
      }
    }

    // Verify amount is valid and within combined outstanding balance
    const reqAmount = parseFloat(amount);
    const totalBalance = invoicesList.reduce(
      (sum, inv) => sum + Math.max(0, parseFloat(inv.balanceAmount || "0")),
      0,
    );
    if (isNaN(reqAmount) || reqAmount <= 0 || reqAmount > totalBalance + 0.01) {
      return NextResponse.json({ error: "Invalid payment amount requested" }, { status: 400 });
    }

    // Validate if keys exist
    if (
      !process.env.RAZORPAY_KEY_ID ||
      process.env.RAZORPAY_KEY_ID === "change-me"
    ) {
      return NextResponse.json({ error: "Payment Gateway not configured" }, { status: 500 });
    }

    // Amount in paise
    const amountInPaise = Math.round(reqAmount * 100);

    // Build deterministic per-invoice allocations (paise)
    const computedAllocations: Array<{ invoiceId: string; amountPaise: number }> = [];
    if (
      Array.isArray(requestedAllocations) &&
      requestedAllocations.length > 0 &&
      requestedAllocations.length === targetInvoiceIds.length
    ) {
      let sumPaise = 0;
      for (const item of requestedAllocations) {
        const inv = invoicesList.find((row) => row.id === item?.invoiceId);
        const itemPaise = Math.round(Number(item?.amount || 0) * 100);
        const maxPaise = inv ? Math.round(parseFloat(inv.balanceAmount || "0") * 100) + 1 : 0;
        if (!inv || itemPaise <= 0 || itemPaise > maxPaise) {
          return NextResponse.json({ error: "Invalid invoice allocation requested" }, { status: 400 });
        }
        computedAllocations.push({ invoiceId: inv.id, amountPaise: itemPaise });
        sumPaise += itemPaise;
      }
      if (Math.abs(sumPaise - amountInPaise) > 2) {
        return NextResponse.json({ error: "Invoice allocation total mismatches order amount" }, { status: 400 });
      }
    } else if (invoicesList.length === 1) {
      computedAllocations.push({ invoiceId: primaryInvoice.id, amountPaise: amountInPaise });
    } else {
      const sorted = [...invoicesList].sort((a, b) => {
        const dueA = a.dueDate ? new Date(a.dueDate).getTime() : 0;
        const dueB = b.dueDate ? new Date(b.dueDate).getTime() : 0;
        return dueA !== dueB ? dueA - dueB : String(a.id).localeCompare(String(b.id));
      });
      let remaining = amountInPaise;
      for (let i = 0; i < sorted.length && remaining > 0; i++) {
        const inv = sorted[i]!;
        const balPaise = Math.max(0, Math.round(parseFloat(inv.balanceAmount || "0") * 100));
        const isLast = i === sorted.length - 1;
        const apply = isLast ? remaining : Math.min(remaining, balPaise);
        if (apply > 0) {
          computedAllocations.push({ invoiceId: inv.id, amountPaise: apply });
          remaining -= apply;
        }
      }
    }

    const receiptLabel =
      invoicesList.length === 1
        ? `RCPT_${primaryInvoice.invoiceNumber}`
        : `RCPT_GRP_${primaryInvoice.invoiceNumber}_${invoicesList.length}`;

    const order = await createGatewayOrder({
      amountPaise: amountInPaise,
      currency: "INR",
      receipt: receiptLabel,
      ...(isRazorpayEmulatorConfigured() || targetInvoiceIds.length > 1
        ? {
            notes: {
              schoolId: primaryInvoice.schoolId,
              invoiceId: primaryInvoice.id,
              invoiceCount: String(targetInvoiceIds.length),
            },
          }
        : {}),
    });

    const initialMetadata = {
      invoiceIds: targetInvoiceIds,
      allocations: computedAllocations,
      ...(typeof bankAccountId === "string" && bankAccountId ? { bankAccountId } : {}),
      initiatedByUserId: session.user.id,
      initiatedByRole: session.user.role,
    };

    await withTenant(primaryInvoice.schoolId, (tx) =>
      tx.insert(paymentGatewayLogs).values({
        schoolId: primaryInvoice.schoolId,
        feeInvoiceId: primaryInvoice.id,
        gateway: "RAZORPAY",
        gatewayOrderId: order.id,
        amount: reqAmount.toFixed(2),
        currency: "INR",
        status: "CREATED",
        webhookPayload: JSON.stringify(initialMetadata),
      }),
    );

    return NextResponse.json(order);
  } catch (error: any) {
    console.error("Razorpay Order Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
