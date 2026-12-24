import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { buildBackendApp } from "../http";
import { signSessionToken } from "@/lib/auth/sessionToken";
import { withPlatformContext, withTenant } from "@schoolmitra/database/tenant";
import {
  feePayments,
  paymentGatewayLogs,
  roles,
  students,
  userRoles,
  users,
} from "@schoolmitra/database/schema";

interface TestActor {
  id: string;
  email: string;
  schoolId: string;
  role: string;
  sessionVersion: number;
}

describe("Checkpoint 5: Fastify Fees & Tally-Grade Accounting RBAC, Tenant Isolation, Razorpay Webhook & PDF Streaming", () => {
  let app: FastifyInstance;
  let schoolAAdmin: TestActor | null = null;
  let schoolBAdmin: TestActor | null = null;
  let schoolATeacher: TestActor | null = null;
  let schoolAParent: TestActor | null = null;
  let schoolAPaymentId: string | null = null;
  let schoolAStudentId: string | null = null;

  let schoolBId = "22222222-2222-4222-8222-222222222222";
  let schoolBStudentId = "33333333-3333-4333-8333-333333333333";
  let schoolBPaymentId = "44444444-4444-4444-8444-444444444444";
  const foreignVoucherId = "55555555-5555-4555-8555-555555555555";

  const webhookSecret = "cp5_test_webhook_secret_key_001";
  const prevWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

  beforeAll(async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;
    app = await buildBackendApp();
    await app.ready();

    const adminRows = await withPlatformContext(async (tx) => {
      return await tx
        .select({
          id: users.id,
          email: users.email,
          schoolId: users.schoolId,
          sessionVersion: users.sessionVersion,
          roleName: roles.name,
        })
        .from(users)
        .innerJoin(userRoles, eq(userRoles.userId, users.id))
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(
          and(
            eq(users.isActive, true),
            isNotNull(users.schoolId),
            eq(roles.name, "SCHOOL_ADMIN"),
          ),
        )
        .limit(1);
    });

    const foundAdmin = adminRows[0];
    if (foundAdmin && foundAdmin.schoolId) {
      schoolAAdmin = {
        id: foundAdmin.id,
        email: foundAdmin.email,
        schoolId: foundAdmin.schoolId,
        role: foundAdmin.roleName,
        sessionVersion: foundAdmin.sessionVersion ?? 1,
      };

      const [tRows, pRows, adminBRows, pmtARows, stuARows, pmtBRows, stuBRows] =
        await withPlatformContext(async (tx) => {
          const teachers = await tx
            .select({
              id: users.id,
              email: users.email,
              schoolId: users.schoolId,
              sessionVersion: users.sessionVersion,
              roleName: roles.name,
            })
            .from(users)
            .innerJoin(userRoles, eq(userRoles.userId, users.id))
            .innerJoin(roles, eq(userRoles.roleId, roles.id))
            .where(
              and(
                eq(users.isActive, true),
                eq(users.schoolId, foundAdmin.schoolId!),
                eq(roles.name, "TEACHER"),
              ),
            )
            .limit(1);

          const parents = await tx
            .select({
              id: users.id,
              email: users.email,
              schoolId: users.schoolId,
              sessionVersion: users.sessionVersion,
              roleName: roles.name,
            })
            .from(users)
            .innerJoin(userRoles, eq(userRoles.userId, users.id))
            .innerJoin(roles, eq(userRoles.roleId, roles.id))
            .where(
              and(
                eq(users.isActive, true),
                eq(users.schoolId, foundAdmin.schoolId!),
                eq(roles.name, "PARENT"),
              ),
            )
            .limit(1);

          const adminsB = await tx
            .select({
              id: users.id,
              email: users.email,
              schoolId: users.schoolId,
              sessionVersion: users.sessionVersion,
              roleName: roles.name,
            })
            .from(users)
            .innerJoin(userRoles, eq(userRoles.userId, users.id))
            .innerJoin(roles, eq(userRoles.roleId, roles.id))
            .where(
              and(
                eq(users.isActive, true),
                isNotNull(users.schoolId),
                ne(users.schoolId, foundAdmin.schoolId!),
                eq(roles.name, "SCHOOL_ADMIN"),
              ),
            )
            .limit(1);

          const pmtsA = await tx
            .select({ id: feePayments.id })
            .from(feePayments)
            .where(eq(feePayments.schoolId, foundAdmin.schoolId!))
            .limit(1);

          const stusA = await tx
            .select({ id: students.id })
            .from(students)
            .where(eq(students.schoolId, foundAdmin.schoolId!))
            .limit(1);

          const pmtsB = await tx
            .select({ id: feePayments.id, schoolId: feePayments.schoolId })
            .from(feePayments)
            .where(ne(feePayments.schoolId, foundAdmin.schoolId!))
            .limit(1);

          const stusB = await tx
            .select({ id: students.id, schoolId: students.schoolId })
            .from(students)
            .where(ne(students.schoolId, foundAdmin.schoolId!))
            .limit(1);

          return [teachers, parents, adminsB, pmtsA, stusA, pmtsB, stusB];
        });

      if (tRows[0] && tRows[0].schoolId) {
        schoolATeacher = {
          id: tRows[0].id,
          email: tRows[0].email,
          schoolId: tRows[0].schoolId,
          role: tRows[0].roleName,
          sessionVersion: tRows[0].sessionVersion ?? 1,
        };
      }
      if (pRows[0] && pRows[0].schoolId) {
        schoolAParent = {
          id: pRows[0].id,
          email: pRows[0].email,
          schoolId: pRows[0].schoolId,
          role: pRows[0].roleName,
          sessionVersion: pRows[0].sessionVersion ?? 1,
        };
      }
      if (adminBRows[0] && adminBRows[0].schoolId) {
        schoolBAdmin = {
          id: adminBRows[0].id,
          email: adminBRows[0].email,
          schoolId: adminBRows[0].schoolId,
          role: adminBRows[0].roleName,
          sessionVersion: adminBRows[0].sessionVersion ?? 1,
        };
        schoolBId = adminBRows[0].schoolId;
      }

      schoolAPaymentId = pmtARows[0]?.id ?? null;
      schoolAStudentId = stuARows[0]?.id ?? null;

      if (pmtBRows[0]) {
        schoolBPaymentId = pmtBRows[0].id;
        schoolBId = pmtBRows[0].schoolId;
      }
      if (stuBRows[0]) {
        schoolBStudentId = stuBRows[0].id;
        schoolBId = stuBRows[0].schoolId;
      }
    }
  });

  afterAll(async () => {
    if (prevWebhookSecret === undefined) {
      delete process.env.RAZORPAY_WEBHOOK_SECRET;
    } else {
      process.env.RAZORPAY_WEBHOOK_SECRET = prevWebhookSecret;
    }
    await app?.close();
  });

  async function makeAuthHeader(actor: TestActor) {
    const token = await signSessionToken({
      id: actor.id,
      email: actor.email,
      schoolId: actor.schoolId,
      role: actor.role,
      sessionVersion: actor.sessionVersion,
    });
    return { authorization: `Bearer ${token}` };
  }

  it("rejects unauthenticated requests across Fees, Accounting, Razorpay, Receipt PDF, and Export endpoints with 401", async () => {
    const [r1, r2, r3, r4, r5, r6, r7] = await Promise.all([
      app.inject({ method: "GET", url: "/trpc/fees.getFeesDashboardPage" }),
      app.inject({
        method: "POST",
        url: "/trpc/fees.processCounterCollection",
        payload: { json: { studentId: schoolBStudentId, items: [], paymentMethod: "CASH" } },
      }),
      app.inject({
        method: "GET",
        url: `/trpc/accounting.loadVouchersPage?input=${encodeURIComponent(
          JSON.stringify({ json: { routePath: "/accountant/vouchers" } }),
        )}`,
      }),
      app.inject({
        method: "POST",
        url: "/trpc/accounting.approveVoucher",
        payload: { json: { voucherId: foreignVoucherId } },
      }),
      app.inject({
        method: "POST",
        url: "/api/razorpay/order",
        payload: { invoiceId: "inv_1", amount: 1000 },
      }),
      app.inject({
        method: "GET",
        url: `/api/receipt/${schoolBPaymentId}`,
      }),
      app.inject({
        method: "GET",
        url: "/api/accounting/export?report=day-book&format=csv",
      }),
    ]);

    expect(r1.statusCode).toBe(401);
    expect(r2.statusCode).toBe(401);
    expect(r3.statusCode).toBe(401);
    expect(r4.statusCode).toBe(401);
    expect(r5.statusCode).toBe(401);
    expect(r6.statusCode).toBe(401);
    expect(r7.statusCode).toBe(401);
  });

  it("enforces financial RBAC (403) on TEACHER & PARENT for fee collection, concessions, refunds, accounting writes & exports", async () => {
    const nonFinanceActors = [schoolATeacher, schoolAParent].filter(Boolean) as TestActor[];
    expect(nonFinanceActors.length).toBeGreaterThan(0);

    for (const actor of nonFinanceActors) {
      const headers = await makeAuthHeader(actor);

      const [rCollect, rDecide, rApproveRefund, rProcessRefund, rVoucher, rExpApprove, rExport] =
        await Promise.all([
          app.inject({
            method: "POST",
            url: "/trpc/fees.processCounterCollection",
            headers,
            payload: {
              json: {
                studentId: schoolAStudentId ?? schoolBStudentId,
                items: [{ invoiceId: foreignVoucherId, amountPaid: 500 }],
                paymentMethod: "CASH",
              },
            },
          }),
          app.inject({
            method: "POST",
            url: "/trpc/fees.decideConcession",
            headers,
            payload: {
              json: {
                concessionId: foreignVoucherId,
                decision: "APPROVED",
              },
            },
          }),
          app.inject({
            method: "POST",
            url: "/trpc/fees.approveFeeRefund",
            headers,
            payload: { json: { refundId: foreignVoucherId } },
          }),
          app.inject({
            method: "POST",
            url: "/trpc/fees.processFeeRefund",
            headers,
            payload: { json: { refundId: foreignVoucherId } },
          }),
          app.inject({
            method: "POST",
            url: "/trpc/accounting.createManualVoucher",
            headers,
            payload: {
              json: {
                voucherType: "JOURNAL",
                voucherDate: "2026-12-23",
                narration: "Unauthorized journal",
                lines: [],
              },
            },
          }),
          app.inject({
            method: "POST",
            url: "/trpc/accounting.approveExpenseVoucher",
            headers,
            payload: { json: { voucherId: foreignVoucherId } },
          }),
          app.inject({
            method: "GET",
            url: "/api/accounting/export?report=day-book&format=csv",
            headers,
          }),
        ]);

      expect(rCollect.statusCode).toBe(403);
      expect(rDecide.statusCode).toBe(403);
      expect(rApproveRefund.statusCode).toBe(403);
      expect(rProcessRefund.statusCode).toBe(403);
      expect(rVoucher.statusCode).toBe(403);
      expect(rExpApprove.statusCode).toBe(403);
      expect(rExport.statusCode).toBe(403);
    }
  });

  it("blocks cross-tenant access on Fees & Accounting even with spoofed x-tenant-id header", async () => {
    if (!schoolAAdmin) return;
    const spoofHeaders = {
      ...(await makeAuthHeader(schoolAAdmin)),
      "x-tenant-id": schoolBId,
    };

    const [cardRes, invRes, voucherApproveRes, receiptCrossRes] = await Promise.all([
      app.inject({
        method: "GET",
        url: `/trpc/fees.getStudentFeeCard?input=${encodeURIComponent(
          JSON.stringify({ json: { studentId: schoolBStudentId } }),
        )}`,
        headers: spoofHeaders,
      }),
      app.inject({
        method: "GET",
        url: `/trpc/fees.getStudentInvoices?input=${encodeURIComponent(
          JSON.stringify({ json: { studentId: schoolBStudentId } }),
        )}`,
        headers: spoofHeaders,
      }),
      app.inject({
        method: "POST",
        url: "/trpc/accounting.approveVoucher",
        headers: spoofHeaders,
        payload: { json: { voucherId: foreignVoucherId } },
      }),
      app.inject({
        method: "GET",
        url: `/api/receipt/${schoolBPaymentId}`,
        headers: spoofHeaders,
      }),
    ]);

    if (cardRes.statusCode === 200) {
      expect(cardRes.json()?.result?.data?.json?.success).toBe(false);
    } else {
      expect([403, 404]).toContain(cardRes.statusCode);
    }

    if (invRes.statusCode === 200) {
      const invJson = invRes.json()?.result?.data?.json;
      expect(invJson?.invoices ?? []).toHaveLength(0);
    } else {
      expect([403, 404]).toContain(invRes.statusCode);
    }

    expect([400, 403, 404]).toContain(voucherApproveRes.statusCode);
    expect([403, 404]).toContain(receiptCrossRes.statusCode);
  });

  it("verifies Razorpay webhook HMAC-SHA256 over exact untouched raw body and deduplicates retries", async () => {
    // 1. Missing / invalid signature rejected with 400
    const missingSigRes = await app.inject({
      method: "POST",
      url: "/api/webhooks/razorpay",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ event: "payment.captured" }),
    });
    expect(missingSigRes.statusCode).toBe(400);

    const invalidSigRes = await app.inject({
      method: "POST",
      url: "/api/webhooks/razorpay",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": "0000000000000000000000000000000000000000000000000000000000000000",
      },
      payload: JSON.stringify({ event: "payment.captured" }),
    });
    expect(invalidSigRes.statusCode).toBe(400);

    if (!schoolAAdmin) return;

    // 2. Insert a temporary paymentGatewayLogs row for School A, test raw non-compact JSON + duplicate event ID
    const tempOrderId = `order_cp5_test_${Date.now()}`;
    const eventId = `evt_cp5_dup_${Date.now()}`;
    let tempLogId: string | null = null;

    try {
      const [inserted] = await withTenant(schoolAAdmin!.schoolId, async (tx) =>
        tx
          .insert(paymentGatewayLogs)
          .values({
            schoolId: schoolAAdmin!.schoolId,
            gateway: "RAZORPAY",
            gatewayOrderId: tempOrderId,
            amount: "100.00",
            status: "CREATED",
            webhookPayload: JSON.stringify({ test: true }),
          })
          .returning({ id: paymentGatewayLogs.id }),
      );
      tempLogId = inserted?.id ?? null;
      expect(tempLogId).toBeTruthy();

      // Non-compact spacing proves Fastify hashes exact raw wire bytes BEFORE JSON.parse
      const rawBody = `{ "event":  "payment.authorized",   "payload": { "payment": { "entity": { "id": "pay_cp5_1", "order_id": "${tempOrderId}", "method": "upi" } } } }`;
      const rawSig = crypto
        .createHmac("sha256", webhookSecret)
        .update(Buffer.from(rawBody, "utf8"))
        .digest("hex");

      const firstRes = await app.inject({
        method: "POST",
        url: "/api/webhooks/razorpay",
        headers: {
          "content-type": "application/json",
          "x-razorpay-signature": rawSig,
          "x-razorpay-event-id": eventId,
        },
        payload: rawBody,
      });
      expect(firstRes.statusCode).toBe(200);
      expect(firstRes.json()).toMatchObject({ success: true, status: "ATTEMPTED" });

      // Duplicate delivery with identical event ID must be deduplicated cleanly
      const secondRes = await app.inject({
        method: "POST",
        url: "/api/webhooks/razorpay",
        headers: {
          "content-type": "application/json",
          "x-razorpay-signature": rawSig,
          "x-razorpay-event-id": eventId,
        },
        payload: rawBody,
      });
      expect(secondRes.statusCode).toBe(200);
      expect(secondRes.json()).toMatchObject({
        success: true,
        deduplicated: true,
      });
    } finally {
      if (tempLogId) {
        await withTenant(schoolAAdmin!.schoolId, async (tx) =>
          tx.delete(paymentGatewayLogs).where(eq(paymentGatewayLogs.id, tempLogId!)),
        );
      }
    }
  });

  it("streams real PDF receipt bytes for authorized tenant and blocks TEACHER / unrelated PARENT / School B admin on GET /api/receipt/:id", async () => {
    if (!schoolAAdmin) return;

    const targetPaymentId = schoolAPaymentId ?? schoolBPaymentId;

    if (schoolBAdmin) {
      const crossTenantReceiptRes = await app.inject({
        method: "GET",
        url: `/api/receipt/${targetPaymentId}`,
        headers: await makeAuthHeader(schoolBAdmin),
      });
      expect([403, 404]).toContain(crossTenantReceiptRes.statusCode);
    }

    if (schoolAParent) {
      const unrelatedParentReceiptRes = await app.inject({
        method: "GET",
        url: `/api/receipt/${targetPaymentId}`,
        headers: await makeAuthHeader(schoolAParent),
      });
      expect([403, 404]).toContain(unrelatedParentReceiptRes.statusCode);
    }

    const adminHeaders = await makeAuthHeader(schoolAAdmin);
    if (schoolAPaymentId) {
      const okRes = await app.inject({
        method: "GET",
        url: `/api/receipt/${schoolAPaymentId}`,
        headers: adminHeaders,
      });
      expect(okRes.statusCode).toBe(200);
      expect(okRes.headers["content-type"]).toContain("application/pdf");
      expect(okRes.headers["content-disposition"]).toContain("attachment");
      expect(okRes.rawPayload.subarray(0, 5).toString("utf8")).toBe("%PDF-");

      if (schoolATeacher) {
        const teacherRes = await app.inject({
          method: "GET",
          url: `/api/receipt/${schoolAPaymentId}`,
          headers: await makeAuthHeader(schoolATeacher),
        });
        expect(teacherRes.statusCode).toBe(403);
      }
    }

    const exportRes = await app.inject({
      method: "GET",
      url: "/api/accounting/export?report=day-book&format=csv",
      headers: adminHeaders,
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers["content-type"]).toContain("text/csv");
    expect(exportRes.headers["content-disposition"]).toContain("attachment");
  });
});
