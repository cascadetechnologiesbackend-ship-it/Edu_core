import crypto from "crypto";
import ExcelJS from "exceljs";
import { withTenant } from "@schoolmitra/database";
import {
  auditLogs,
  boardRegistrations,
  boardResultImports,
  domainEvents,
  reportCardSetups,
  studentClassHistory,
  students,
  uploadedMarksheets,
} from "@schoolmitra/database/schema";
import { and, eq, sql } from "drizzle-orm";
import { computeSearchHash } from "@/lib/encryption";
import { evaluateBoardPassPolicy } from "./boardPassPolicy";
import type { SchoolBoard } from "./examBoardBlueprints";

export interface ParsedExternalResultRow {
  rollNumber?: string | undefined;
  penNumber?: string | undefined;
  candidateName: string;
  dateOfBirth: string; // YYYY-MM-DD
  percentage: number;
  failedCount: number;
  resultStatus: "PASS" | "COMPARTMENT" | "DETAINED";
}

export async function parseBoardResultFile(
  buffer: Buffer,
  filename: string,
): Promise<ParsedExternalResultRow[]> {
  const rows: ParsedExternalResultRow[] = [];
  const lower = filename.toLowerCase();

  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const rollNumber = String(row.getCell(1).value ?? "").trim() || undefined;
      const penNumber = String(row.getCell(2).value ?? "").trim() || undefined;
      const candidateName = String(row.getCell(3).value ?? "").trim();
      const dob = String(row.getCell(4).value ?? "").trim().slice(0, 10);
      const percentage = Number(row.getCell(5).value ?? 0);
      const failedCount = Number(row.getCell(6).value ?? 0);
      const statusRaw = String(row.getCell(7).value ?? "PASS").trim().toUpperCase();
      if (!candidateName) return;
      rows.push({
        rollNumber,
        penNumber,
        candidateName,
        dateOfBirth: dob,
        percentage,
        failedCount,
        resultStatus:
          statusRaw === "COMPARTMENT"
            ? "COMPARTMENT"
            : statusRaw === "DETAINED" || statusRaw === "FAIL"
              ? "DETAINED"
              : "PASS",
      });
    });
    return rows;
  }

  const lines = buffer
    .toString("utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i]!.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    if (cols.length < 5) continue;
    const [rollNumber, penNumber, candidateName, dob, pctStr, failStr, statusRaw] =
      cols;
    if (!candidateName) continue;
    rows.push({
      rollNumber: rollNumber || undefined,
      penNumber: penNumber || undefined,
      candidateName,
      dateOfBirth: (dob || "").slice(0, 10),
      percentage: Number(pctStr || 0),
      failedCount: Number(failStr || 0),
      resultStatus:
        (statusRaw || "").toUpperCase() === "COMPARTMENT"
          ? "COMPARTMENT"
          : (statusRaw || "").toUpperCase() === "DETAINED"
            ? "DETAINED"
            : "PASS",
    });
  }
  return rows;
}

export async function stageBoardResultImport(
  schoolId: string,
  academicYearId: string,
  classId: string,
  fileName: string,
  parsedRows: ParsedExternalResultRow[],
  mapping: Record<string, string> = {},
) {
  return withTenant(schoolId, async (tx) => {
    const batchId = `IMP-${Date.now().toString(36).toUpperCase()}-${crypto
      .randomBytes(2)
      .toString("hex")
      .toUpperCase()}`;

    const [created] = await tx
      .insert(boardResultImports)
      .values({
        schoolId,
        academicYearId,
        classId,
        importBatchId: batchId,
        fileName,
        status: "PARSED",
        mapping,
        parsedPayload: parsedRows as unknown as Array<Record<string, unknown>>,
        errorLog: [],
      })
      .returning();

    return created;
  });
}

/**
 * Commits staged external board results into `student_class_history.notes` +
 * `uploaded_marksheets` linkage, and auto-flags COMPARTMENT students for
 * `CLASS_X_SECOND_BOARD` or `CLASS_XII_SUPPLEMENTARY` registration.
 * Strictly restricted to PRINCIPAL | SUPER_ADMIN and locked via SELECT ... FOR UPDATE.
 */
export async function commitBoardResultImport(
  schoolId: string,
  importId: string,
  board: SchoolBoard,
  gradeNumber: number,
  actor: { userId: string; email: string; role: string },
) {
  if (actor.role !== "PRINCIPAL" && actor.role !== "SUPER_ADMIN") {
    throw new Error(
      "Only PRINCIPAL or SUPER_ADMIN can commit external board results.",
    );
  }

  return withTenant(schoolId, async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`,
    );

    const lockRes = await tx.execute(sql`
      SELECT "id", "status", "academic_year_id", "class_id", "file_name", "import_batch_id", "parsed_payload"
      FROM "board_result_imports"
      WHERE "id" = ${importId} AND "school_id" = ${schoolId}
      FOR UPDATE
    `);
    const imp = ((lockRes.rows || lockRes)[0] ?? undefined) as
      | {
          id: string;
          status: string;
          academic_year_id: string;
          class_id: string;
          file_name: string;
          import_batch_id: string;
          parsed_payload: unknown;
        }
      | undefined;
    if (!imp) throw new Error("Board result import batch not found.");
    if (imp.status === "COMMITTED") {
      throw new Error("This board result import batch has already been committed.");
    }

    const payload = (imp.parsed_payload || []) as ParsedExternalResultRow[];
    const classStudents = await tx.query.students.findMany({
      where: and(
        eq(students.schoolId, schoolId),
        eq(students.currentClassId, imp.class_id),
      ),
      columns: {
        id: true,
        boardRollNumber: true,
        penNumber: true,
        dateOfBirth: true,
        firstNameSearchHash: true,
        lastNameSearchHash: true,
        currentSectionId: true,
      },
    });

    const activeSetup = await tx.query.reportCardSetups.findFirst({
      where: and(
        eq(reportCardSetups.schoolId, schoolId),
        eq(reportCardSetups.academicYearId, imp.academic_year_id),
      ),
      columns: { id: true },
    });

    const errors: Array<{ row: number; reason: string }> = [];
    let committedCount = 0;
    let compartmentFlaggedCount = 0;
    const now = new Date();

    for (let idx = 0; idx < payload.length; idx++) {
      const row = payload[idx]!;
      const nameParts = row.candidateName.trim().split(/\s+/).filter(Boolean);
      const firstNameHash = computeSearchHash(nameParts[0] || row.candidateName);

      const matched = classStudents.find((s) => {
        const idMatch =
          (row.rollNumber && s.boardRollNumber === row.rollNumber) ||
          (row.penNumber && s.penNumber === row.penNumber);
        if (!idMatch) return false;
        const dobMatch =
          !row.dateOfBirth ||
          !s.dateOfBirth ||
          s.dateOfBirth.toISOString().slice(0, 10) === row.dateOfBirth;
        const hashMatch =
          !s.firstNameSearchHash || s.firstNameSearchHash === firstNameHash;
        return dobMatch && hashMatch;
      });

      if (!matched) {
        errors.push({
          row: idx + 1,
          reason: `No student parity match for ${row.candidateName}`,
        });
        continue;
      }

      const policyEval = evaluateBoardPassPolicy({
        board,
        gradeNumber,
        subjects: [
          {
            subjectCode: "AGG",
            obtainedMarks: row.percentage,
            maxMarks: 100,
          },
        ],
      });

      const finalResult =
        row.resultStatus === "COMPARTMENT" || row.failedCount > 0
          ? row.resultStatus
          : policyEval.result;

      const noteLine = `[Board Result ${imp.import_batch_id}] ${board} Roll=${row.rollNumber || "N/A"} Result=${finalResult} (${row.percentage}%)`;

      const existingHistory = await tx.query.studentClassHistory.findFirst({
        where: and(
          eq(studentClassHistory.studentId, matched.id),
          eq(studentClassHistory.academicYearId, imp.academic_year_id),
        ),
      });

      if (existingHistory) {
        await tx
          .update(studentClassHistory)
          .set({
            notes: existingHistory.notes
              ? `${existingHistory.notes}\n${noteLine}`
              : noteLine,
            updatedAt: now,
          })
          .where(eq(studentClassHistory.id, existingHistory.id));
      } else {
        await tx.insert(studentClassHistory).values({
          studentId: matched.id,
          schoolId,
          academicYearId: imp.academic_year_id,
          classId: imp.class_id,
          sectionId: matched.currentSectionId || imp.class_id,
          notes: noteLine,
        });
      }

      if (activeSetup) {
        await tx
          .insert(uploadedMarksheets)
          .values({
            schoolId,
            setupId: activeSetup.id,
            studentId: matched.id,
            s3Key: `board-results/${imp.import_batch_id}/${matched.id}.json`,
            originalFilename: imp.file_name,
            mimeType: "application/json",
            fileSizeBytes: JSON.stringify(row).length,
            uploadedById: actor.userId,
          })
          .onConflictDoNothing();
      }

      if (finalResult === "COMPARTMENT") {
        const compType =
          gradeNumber >= 12
            ? ("CLASS_XII_SUPPLEMENTARY" as const)
            : ("CLASS_X_SECOND_BOARD" as const);

        await tx
          .insert(boardRegistrations)
          .values({
            schoolId,
            academicYearId: imp.academic_year_id,
            classId: imp.class_id,
            studentId: matched.id,
            board,
            registrationType: compType,
            status: "DATA_PREPARED",
            boardRollNumber: matched.boardRollNumber ?? row.rollNumber ?? null,
            penNumberSnapshot: matched.penNumber ?? row.penNumber ?? null,
          })
          .onConflictDoNothing();
        compartmentFlaggedCount++;
      }

      committedCount++;
    }

    await tx
      .update(boardResultImports)
      .set({
        status: "COMMITTED",
        errorLog: errors,
        committedById: actor.userId,
        committedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(boardResultImports.id, importId),
          eq(boardResultImports.schoolId, schoolId),
        ),
      );

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "principal@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "board_result_imports",
      recordId: importId,
      purposeId: "board_result_commit",
      ipAddress: "0.0.0.0",
      userAgent: "BoardResultImportService",
      metadata: {
        importBatchId: imp.import_batch_id,
        committedCount,
        compartmentFlaggedCount,
        errorCount: errors.length,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: importId,
      eventType: "BoardResultsCommittedEvent",
      payload: {
        schoolId,
        importId,
        committedCount,
        compartmentFlaggedCount,
      },
      status: "PENDING",
    });

    return { committedCount, compartmentFlaggedCount, errors };
  });
}
