import { NextResponse } from "next/server";
import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import crypto from "crypto";
import { auth } from "@/lib/auth";
import { withTenant } from "@/lib/tenant";
import { hasExamPermission } from "@/lib/examPermissions";
import { logExamIsolationViolation } from "@/lib/examIsolation";
import { evaluateHallTicketEligibility } from "@/lib/hallTicketEligibility";
import { assembleHallTicketPdfData } from "@/lib/hallTicketPdfData";
import { HallTicketPDF } from "@/lib/pdf/HallTicketPDF";
import { SeatingError } from "@/lib/examSeatingEngine";
import {
  students,
  studentFamilyMembers,
  examAdmitCardSettings,
  auditLogs,
} from "@/db/schema";
import { and, eq, isNull } from "drizzle-orm";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _req: Request,
  { params }: { params: { studentId: string; examId: string } },
) {
  const traceId = crypto.randomUUID();

  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { studentId, examId } = params;
    if (!UUID_REGEX.test(studentId) || !UUID_REGEX.test(examId)) {
      return NextResponse.json(
        { error: "Invalid studentId or examId", code: "INVALID_PARAMS" },
        { status: 400 },
      );
    }

    const userRole = String(session.user.role || "");
    const userSchoolId = session.user.schoolId ? String(session.user.schoolId) : null;
    if (!userSchoolId) {
      return NextResponse.json(
        { error: "Forbidden: tenant school scope required" },
        { status: 403 },
      );
    }

    const stu = await withTenant(userSchoolId, async (tx) => {
      return await tx.query.students.findFirst({
        where: and(
          eq(students.id, studentId),
          eq(students.schoolId, userSchoolId),
          isNull(students.deletedAt),
        ),
        columns: {
          id: true,
          schoolId: true,
          userId: true,
          primaryParentUserId: true,
          admissionNumber: true,
        },
      });
    });

    if (!stu) {
      await logExamIsolationViolation({
        schoolId: userSchoolId,
        userId: session.user.id,
        userEmail: session.user.email,
        userRole,
        action: "READ",
        tableName: "students",
        recordId: studentId,
        purposeId: "cross_tenant_hall_ticket_attempt",
        metadata: { examId, traceId },
      });
      return NextResponse.json(
        { error: "Forbidden or student not found in this school" },
        { status: 403 },
      );
    }

    // Strict RBAC & Ownership Check
    if (userRole === "STUDENT") {
      if (stu.userId !== session.user.id) {
        return NextResponse.json(
          { error: "Forbidden: Students can only download their own hall ticket." },
          { status: 403 },
        );
      }
    } else if (userRole === "PARENT") {
      const isPrimary = stu.primaryParentUserId === session.user.id;
      let isLinkedFamily = isPrimary;
      if (!isLinkedFamily) {
        const famLink = await withTenant(userSchoolId, async (tx) => {
          return await tx.query.studentFamilyMembers.findFirst({
            where: and(
              eq(studentFamilyMembers.schoolId, userSchoolId),
              eq(studentFamilyMembers.studentId, stu.id),
              eq(studentFamilyMembers.userId, session.user.id),
            ),
            columns: { id: true },
          });
        });
        isLinkedFamily = Boolean(famLink);
      }
      if (!isLinkedFamily) {
        return NextResponse.json(
          { error: "Forbidden: Student is not linked to this parent account." },
          { status: 403 },
        );
      }
    } else if (!hasExamPermission(userRole, "exam.admit_card.view")) {
      return NextResponse.json(
        { error: "Forbidden: Insufficient permissions to view hall tickets." },
        { status: 403 },
      );
    }

    // Parents/Students require released admit card settings
    if (userRole === "STUDENT" || userRole === "PARENT") {
      const settingsRow = await withTenant(userSchoolId, async (tx) => {
        return await tx.query.examAdmitCardSettings.findFirst({
          where: and(
            eq(examAdmitCardSettings.schoolId, userSchoolId),
            eq(examAdmitCardSettings.examId, examId),
          ),
          columns: { isReleased: true, availableFrom: true, availableUntil: true },
        });
      });

      const now = new Date();
      if (
        !settingsRow?.isReleased ||
        (settingsRow.availableFrom && now < new Date(settingsRow.availableFrom)) ||
        (settingsRow.availableUntil && now > new Date(settingsRow.availableUntil))
      ) {
        return NextResponse.json(
          {
            error: "Admit cards have not been released for this exam.",
            code: "ADMIT_CARD_NOT_RELEASED",
          },
          { status: 403 },
        );
      }
    }

    // Eligibility Gate A (Fees) + Gate B (75% Cumulative Attendance) + Manual Holds
    const eligibility = await evaluateHallTicketEligibility(
      userSchoolId,
      studentId,
      examId,
      { persistHolds: false },
    );

    if (!eligibility.eligible) {
      return NextResponse.json(
        {
          error: "Hall ticket blocked by eligibility hold",
          code: "HALL_TICKET_HELD",
          blockedCategories: eligibility.blockedCategories,
          reasons: eligibility.blockedReasons,
          attendancePercentage: eligibility.attendancePercentage,
        },
        { status: 403 },
      );
    }

    // Fail closed with SEATING_NOT_PUBLISHED if 0 published seatings exist
    let pdfData;
    try {
      pdfData = await assembleHallTicketPdfData({
        schoolId: userSchoolId,
        examId,
        studentId,
        eligibility,
      });
    } catch (err) {
      if (err instanceof SeatingError && err.code === "SEATING_NOT_PUBLISHED") {
        return NextResponse.json(
          {
            error: err.message,
            code: "SEATING_NOT_PUBLISHED",
          },
          { status: 409 },
        );
      }
      throw err;
    }

    const pdfBuffer = await renderToBuffer(<HallTicketPDF data={pdfData} />);

    // Audit READ download
    await withTenant(userSchoolId, async (tx) => {
      await tx.insert(auditLogs).values({
        userId: session.user.id,
        userEmail: session.user.email || "user@schoolmitra.internal",
        userRole,
        schoolId: userSchoolId,
        action: "READ",
        tableName: "exam_seatings",
        recordId: studentId,
        purposeId: "hall_ticket_pdf_download",
        ipAddress: "0.0.0.0",
        userAgent: "HallTicketPdfApi",
        metadata: {
          examId,
          papersCount: pdfData.papers.length,
          watermarkText: pdfData.watermarkText ?? null,
        },
      });
    });

    const safeAdm = stu.admissionNumber.replace(/[^a-zA-Z0-9_-]/g, "");
    return new NextResponse(Buffer.from(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="HallTicket_${safeAdm}.pdf"`,
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (err) {
    console.error(`[HallTicketPdfApi] traceId=${traceId}`, err);
    return NextResponse.json(
      { error: "Unable to generate Hall Ticket PDF.", traceId },
      { status: 500 },
    );
  }
}
