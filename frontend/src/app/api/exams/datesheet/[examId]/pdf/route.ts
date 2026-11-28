import { NextResponse } from "next/server";
import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { and, asc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import {
  exams,
  examSchedules,
  classes,
  subjects,
  schools,
  academicYears,
} from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { verifyExamOwnership } from "@/lib/examIsolation";
import {
  DatesheetPDF,
  type DatesheetPDFData,
} from "@schoolmitra/backend/lib/pdf/generators/DatesheetPDF";
import { getBoardIdentityForClass } from "@schoolmitra/backend/lib/boardProfileService";

const ALLOWED_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
] as const;

export async function GET(
  req: Request,
  { params }: { params: { examId: string } },
) {
  try {
    const ctx = await requireAuth(ALLOWED_ROLES);
    const school = await requireSchool(ctx);
    const url = new URL(req.url);
    const classId = url.searchParams.get("classId");

    const verification = await verifyExamOwnership(
      school.id,
      params.examId,
      ctx,
      "datesheetPdfDownload",
    );
    if (!verification.success) {
      return NextResponse.json(
        { error: verification.message || "Forbidden" },
        { status: 403 },
      );
    }

    const pdfData = await withTenant(school.id, async (tx) => {
      const [exam, schoolRow] = await Promise.all([
        tx.query.exams.findFirst({
          where: and(eq(exams.id, params.examId), eq(exams.schoolId, school.id)),
        }),
        tx.query.schools.findFirst({
          where: eq(schools.id, school.id),
          columns: {
            id: true,
            name: true,
            address: true,
            udiseCode: true,
            board: true,
          },
        }),
      ]);

      if (!exam || !schoolRow) return null;

      const [yearRow, scheduleRows, classRows, subjectRows] = await Promise.all([
        tx.query.academicYears.findFirst({
          where: eq(academicYears.id, exam.academicYearId),
          columns: { label: true },
        }),
        tx.query.examSchedules.findMany({
          where: and(
            eq(examSchedules.schoolId, school.id),
            eq(examSchedules.examId, exam.id),
            ...(classId ? [eq(examSchedules.classId, classId)] : []),
          ),
          orderBy: [asc(examSchedules.examDate), asc(examSchedules.startTime)],
        }),
        tx.query.classes.findMany({
          where: eq(classes.schoolId, school.id),
          columns: { id: true, displayName: true },
        }),
        tx.query.subjects.findMany({
          where: eq(subjects.schoolId, school.id),
          columns: { id: true, name: true, code: true },
        }),
      ]);

      const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
      const subjMap = new Map(subjectRows.map((s) => [s.id, s]));

      const targetClassName = classId
        ? classMap.get(classId) || "Class"
        : "All Classes";

      const boardIdentity = await getBoardIdentityForClass(
        school.id,
        classId || null,
        tx,
      );

      const data: DatesheetPDFData = {
        school: {
          name: schoolRow.name,
          address: schoolRow.address,
          udiseCode:
            boardIdentity.udiseCode !== "UNKNOWN"
              ? boardIdentity.udiseCode
              : schoolRow.udiseCode?.trim() || "UNKNOWN",
          board: boardIdentity.board !== "UNKNOWN" ? boardIdentity.board : schoolRow.board,
          boardAffiliationCode: boardIdentity.affiliationCode,
        },
        exam: {
          id: exam.id,
          name: exam.name,
          examSeriesType: exam.examSeriesType,
          academicYearLabel: yearRow?.label || "",
          approvalStatus: exam.approvalStatus,
        },
        className: targetClassName,
        generatedAtIso: new Date().toISOString(),
        papers: scheduleRows.map((s) => {
          const dt = new Date(`${s.examDate}T12:00:00Z`);
          const dayName = dt.toLocaleDateString("en-US", {
            weekday: "short",
            timeZone: "UTC",
          });
          const subj = subjMap.get(s.subjectId);
          return {
            examDate: s.examDate,
            dayName,
            startTime: String(s.startTime).slice(0, 5),
            durationMinutes: s.durationMinutes,
            subjectCode: subj?.code || "SUBJ",
            subjectName: subj?.name || "Subject",
            roomNumber: s.roomNumber,
          };
        }),
      };

      return data;
    });

    if (!pdfData) {
      return NextResponse.json({ error: "Exam not found" }, { status: 404 });
    }

    const buffer = await renderToBuffer(
      React.createElement(DatesheetPDF, { data: pdfData }) as any,
    );

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="datesheet-${params.examId}.pdf"`,
      },
    });
  } catch (err: any) {
    if (err?.code === "FORBIDDEN" || err?.statusCode === 403) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json(
      { error: "Failed to generate datesheet PDF" },
      { status: 500 },
    );
  }
}
