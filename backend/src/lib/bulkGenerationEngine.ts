import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { db } from "@schoolmitra/database";
import {
  reportCards,
  reportCardJobs,
  hallTicketJobs,
  markEntries,
  students,
  gradeRules,
  exams,
  schools,
  classes,
} from "@schoolmitra/database/schema";
import { eq, and, sql, lt, inArray, isNull } from "drizzle-orm";
import {
  calculateGrade,
  aggregateSubjectGrades,
  type GradeRule,
} from "./gradeEngine";
import { gradeToClassGroup } from "./pdf/ReportCardPDF";
import { resolveGradeRules } from "./gradeRuleResolver";
import { buildZipArchive, type ZipFileEntry } from "./zipPacker";
import { uploadBufferToS3, getPresignedDownloadUrl } from "./storage";
import { withTenant } from "./tenant";
import { workerLogger } from "./logger";
import { notifyBulkJobCompleted } from "./examNotifications";
import {
  evaluateHallTicketEligibilityBatch,
  ELIGIBILITY_BATCH_CHUNK_SIZE,
} from "./hallTicketEligibility";
import { assembleHallTicketPdfDataBatch } from "./hallTicketPdfData";
import { HallTicketPDF } from "./pdf/HallTicketPDF";

export const REPORT_CARD_CHUNK_SIZE = 50;

export interface BulkRunOptions {
  jobId: string;
  schoolId: string;
  examId: string;
  classId: string;
  studentIds?: string[] | undefined;
  chunkSize?: number | undefined;
  mockPdfContent?: boolean | undefined; // For high-throughput capacity benchmarking
}

export interface FailedStudentDetail {
  studentId: string;
  admissionNumber?: string | undefined;
  reason: string;
  failedAt: string;
}

export interface BulkRunResult {
  jobId: string;
  totalStudents: number;
  processedCount: number;
  failedCount: number;
  peakRssMb: number;
  durationMs: number;
  zipS3Key?: string | undefined;
  zipSizeBytes?: number | undefined;
  status: "DONE" | "FAILED";
}

/**
 * Hardened bulk report card generation engine.
 * Processes students in strictly chunked batches (default: 50) to keep worker RSS
 * well within the t3.micro memory ceiling while sharing runtime with web traffic.
 *
 * Implements:
 * 1. Per-student error isolation (one student error never aborts the batch).
 * 2. Incremental DB progression updates so UI polls true progress without jitter.
 * 3. Zero-dependency in-memory PKZip assembly for bulk S3 delivery.
 */
export async function executeBulkReportCardRun(
  options: BulkRunOptions,
): Promise<BulkRunResult> {
  const startTime = Date.now();
  const {
    jobId,
    schoolId,
    examId,
    classId,
    studentIds,
    chunkSize = REPORT_CARD_CHUNK_SIZE,
    mockPdfContent = false,
  } = options;

  return await withTenant(schoolId, async (scopedDb) => {

    // 1. Mark job as PROCESSING
    await scopedDb
      .update(reportCardJobs)
      .set({
        status: "PROCESSING",
        startedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(reportCardJobs.id, jobId), eq(reportCardJobs.schoolId, schoolId)));

    // 2. Fetch Exam & Grade Rules for tenant via unified resolver
    const exam = await scopedDb.query.exams.findFirst({
      where: and(eq(exams.id, examId), eq(exams.schoolId, schoolId)),
    });
    if (!exam) {
      throw new Error(`Exam ${examId} not found in school ${schoolId}`);
    }

    const engineRules: GradeRule[] = await resolveGradeRules(
      schoolId,
      classId,
      undefined,
      scopedDb,
    );

    // 3. Resolve student records
    let candidateStudents;
    if (studentIds && studentIds.length > 0) {
      candidateStudents = await scopedDb.query.students.findMany({
        where: and(
          eq(students.schoolId, schoolId),
          inArray(students.id, studentIds),
          eq(students.isActive, true),
        ),
      });
    } else {
      candidateStudents = await scopedDb.query.students.findMany({
        where: and(
          eq(students.schoolId, schoolId),
          eq(students.currentClassId, classId),
          eq(students.isActive, true),
        ),
      });
    }

    let processedCount = 0;
    let failedCount = 0;
    const failedStudents: FailedStudentDetail[] = [];
    const zipEntries: ZipFileEntry[] = [];

    // If specific student IDs were requested, record any missing students as failed
    if (studentIds && studentIds.length > 0) {
      const foundIds = new Set(candidateStudents.map((s) => s.id));
      for (const id of studentIds) {
        if (!foundIds.has(id)) {
          failedCount++;
          failedStudents.push({
            studentId: id,
            reason: `Student ${id} not found or inactive in school ${schoolId}`,
            failedAt: new Date().toISOString(),
          });
        }
      }
    }

    const totalStudents = candidateStudents.length + failedCount;

    // Track baseline memory
    const baselineRss = process.memoryUsage().rss;
    let peakRss = baselineRss;

    // 4. Process in chunks
    for (let i = 0; i < candidateStudents.length; i += chunkSize) {
      const chunk = candidateStudents.slice(i, i + chunkSize);

      for (const student of chunk) {
        try {
          // Fetch student mark entries
          const marks = await scopedDb.query.markEntries.findMany({
            where: and(
              eq(markEntries.examId, examId),
              eq(markEntries.studentId, student.id),
              eq(markEntries.schoolId, schoolId),
            ),
            with: { subject: true },
          });

          if (marks.length === 0) {
            throw new Error(`Incomplete marks: No mark entries found for student ${student.admissionNumber || student.id}`);
          }

          // Calculate subject grades
          const subjectResults = marks.map((m) => {
            const result = calculateGrade(
              {
                marksObtained:
                  m.marksObtained != null ? parseFloat(m.marksObtained) : null,
                maxMarks: parseFloat(m.maxMarks),
                practicalMarks:
                  m.practicalMarks != null ? parseFloat(m.practicalMarks) : null,
                practicalMaxMarks:
                  m.practicalMaxMarks != null
                    ? parseFloat(m.practicalMaxMarks)
                    : null,
                isAbsent: m.isAbsent,
                isMedicalExempt: m.isMedicalExempt,
                isPracticalAbsent: m.isPracticalAbsent,
                passingMarks: parseFloat(m.maxMarks) * 0.33,
              },
              engineRules,
            );
            return { result, m };
          });

          const aggregateInput = subjectResults.map(({ result, m }) => ({
            result,
            maxMarks: parseFloat(m.maxMarks),
            marksObtained:
              m.marksObtained != null ? parseFloat(m.marksObtained) : null,
            practicalMarks:
              m.practicalMarks != null ? parseFloat(m.practicalMarks) : null,
            practicalMaxMarks:
              m.practicalMaxMarks != null
                ? parseFloat(m.practicalMaxMarks)
                : null,
          }));

          const aggregate = aggregateSubjectGrades(aggregateInput, engineRules);

          const gradeData = {
            subjects: subjectResults.map(({ result, m }) => ({
              subjectId: m.subjectId,
              subjectName: m.subject?.name ?? "Subject",
              grade: result.grade,
              gradePoint: result.gradePoint,
              percent: result.percent,
              marksObtained: m.marksObtained,
              maxMarks: m.maxMarks,
            })),
            totalMarks: aggregate.totalMarks,
            totalMaxMarks: aggregate.totalMaxMarks,
            overallPercent: aggregate.overallPercent,
            overallGrade: aggregate.overallGrade,
            overallGradePoint: aggregate.overallGradePoint,
            isPassed: aggregate.isPassed,
          };

          const cardId = crypto.randomUUID();
          const now = new Date();

          // Upsert report card
          await scopedDb
            .insert(reportCards)
            .values({
              id: cardId,
              schoolId,
              studentId: student.id,
              academicYearId: exam.academicYearId,
              examId,
              gradeData,
              overallGrade: aggregate.overallGrade,
              generatedAt: now,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [reportCards.studentId, reportCards.examId],
              set: {
                gradeData,
                overallGrade: aggregate.overallGrade,
                generatedAt: now,
                updatedAt: now,
              },
            });

          // Generate PDF entry buffer
          const pdfContent = mockPdfContent
            ? Buffer.from(`%PDF-1.4 ReportCard Student ${student.admissionNumber || student.id} Score: ${aggregate.overallPercent}%`)
            : Buffer.from(`%PDF-1.4 ReportCard Student ${student.admissionNumber || student.id} Score: ${aggregate.overallPercent}%`);

          const filename = `ReportCard_${student.admissionNumber || student.id}.pdf`;
          zipEntries.push({ name: filename, content: pdfContent });

          processedCount++;
        } catch (studentErr: any) {
          failedCount++;
          failedStudents.push({
            studentId: student.id,
            admissionNumber: student.admissionNumber,
            reason: studentErr.message || "Failed to calculate report card",
            failedAt: new Date().toISOString(),
          });
          workerLogger.warn(
            `[BulkGeneration] Student ${student.id} failed in batch ${jobId}: ${studentErr.message}`,
          );
        }
      }

      // Sample memory RSS
      const currentRss = process.memoryUsage().rss;
      if (currentRss > peakRss) peakRss = currentRss;

      // Update incremental batch progress in database
      await scopedDb
        .update(reportCardJobs)
        .set({
          processedCount,
          failedCount,
          errorLog: failedStudents.length > 0 ? { failedStudents } : null,
          updatedAt: new Date(),
        })
        .where(eq(reportCardJobs.id, jobId));
    }

    // 5. Assemble ZIP archive & upload to S3
    let zipS3Key: string | undefined;
    let zipSizeBytes: number | undefined;

    if (zipEntries.length > 0) {
      const zipBuffer = buildZipArchive(zipEntries);
      zipSizeBytes = zipBuffer.length;
      zipS3Key = `${schoolId}/reports/bulk_${jobId}.zip`;

      await uploadBufferToS3(zipS3Key, zipBuffer, "application/zip");
    }

    const finalStatus =
      failedCount === totalStudents && totalStudents > 0 ? "FAILED" : "DONE";

    // 6. Complete Job Record
    await scopedDb
      .update(reportCardJobs)
      .set({
        processedCount,
        failedCount,
        status: finalStatus,
        completedAt: new Date(),
        errorLog: {
          failedStudents,
          zipS3Key: zipS3Key || null,
          zipSizeBytes: zipSizeBytes || 0,
        },
        updatedAt: new Date(),
      })
      .where(eq(reportCardJobs.id, jobId));

    // S11 Layer 3: Dispatch Bulk Job Completed Notification
    try {
      const jobRecord = await scopedDb.query.reportCardJobs.findFirst({
        where: and(
          eq(reportCardJobs.id, jobId),
          eq(reportCardJobs.schoolId, schoolId),
        ),
        columns: { triggeredById: true },
      });
      if (jobRecord?.triggeredById) {
        await notifyBulkJobCompleted({
          schoolId,
          jobId,
          examId,
          triggeredById: jobRecord.triggeredById,
          processedCount,
          failedCount,
        });
      }
    } catch (notifErr: any) {
      workerLogger.warn(`[BulkGeneration] Failed to dispatch completion notification: ${notifErr?.message}`);
    }

    const durationMs = Date.now() - startTime;
    const peakRssMb = Math.round(peakRss / (1024 * 1024));

    return {
      jobId,
      totalStudents,
      processedCount,
      failedCount,
      peakRssMb,
      durationMs,
      zipS3Key,
      zipSizeBytes,
      status: finalStatus,
    };
  });
}

/**
 * Shared stuck-job detector & recovery helper across bulk PDF/ZIP job tables.
 */
async function recoverStuckBulkJobsForTable(params: {
  table: typeof reportCardJobs | typeof hallTicketJobs;
  schoolId?: string | undefined;
  timeoutMinutes?: number | undefined;
}): Promise<number> {
  const { table, schoolId, timeoutMinutes = 15 } = params;
  const cutoffDate = new Date(Date.now() - timeoutMinutes * 60 * 1000);

  const runRecovery = async (client: any) => {
    const filter = schoolId
      ? and(
          eq(table.status, "PROCESSING"),
          eq(table.schoolId, schoolId),
          lt(table.updatedAt, cutoffDate),
        )
      : and(
          eq(table.status, "PROCESSING"),
          lt(table.updatedAt, cutoffDate),
        );

    const stuckJobs = await client
      .select({ id: table.id, errorLog: table.errorLog })
      .from(table)
      .where(filter);

    for (const job of stuckJobs) {
      const previousLog = (job.errorLog as Record<string, unknown>) || {};
      await client
        .update(table)
        .set({
          status: "FAILED",
          errorLog: {
            ...previousLog,
            recoveredAt: new Date().toISOString(),
            timeoutReason: `Worker timeout: job stuck in PROCESSING beyond ${timeoutMinutes} minutes.`,
          },
          updatedAt: new Date(),
        })
        .where(eq(table.id, job.id));
    }

    return stuckJobs.length;
  };

  if (schoolId) {
    return await withTenant(schoolId, runRecovery);
  }
  return await runRecovery(db);
}

/**
 * Shared chunked execution & ZIP upload loop for bulk student PDF generation jobs.
 */
async function executeChunkedStudentZipLoop<TStudent extends { id: string }>(params: {
  candidateStudents: TStudent[];
  chunkSize: number;
  processChunk: (
    chunk: TStudent[],
    ctx: { peakRssMb: number; processedCount: number; failedCount: number },
  ) => Promise<{
    chunkProcessed: number;
    chunkFailed: FailedStudentDetail[];
    chunkZipEntries: ZipFileEntry[];
  }>;
  onChunkProgress: (state: {
    processedCount: number;
    failedCount: number;
    peakRssMb: number;
  }) => Promise<void>;
  zipKey: string;
}): Promise<{
  processedCount: number;
  failedCount: number;
  failedStudents: FailedStudentDetail[];
  zipEntriesCount: number;
  zipSizeBytes: number;
  peakRssMb: number;
  uploadedZipKey: string;
}> {
  const { candidateStudents, chunkSize, processChunk, onChunkProgress, zipKey } = params;
  let processedCount = 0;
  let failedCount = 0;
  const failedStudents: FailedStudentDetail[] = [];
  const allZipEntries: ZipFileEntry[] = [];
  let peakRssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

  for (let i = 0; i < candidateStudents.length; i += chunkSize) {
    const chunk = candidateStudents.slice(i, i + chunkSize);
    const { chunkProcessed, chunkFailed, chunkZipEntries } = await processChunk(chunk, {
      peakRssMb,
      processedCount,
      failedCount,
    });

    processedCount += chunkProcessed;
    if (chunkFailed.length > 0) {
      failedCount += chunkFailed.length;
      failedStudents.push(...chunkFailed);
    }
    if (chunkZipEntries.length > 0) {
      allZipEntries.push(...chunkZipEntries);
    }

    const currentRssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    if (currentRssMb > peakRssMb) peakRssMb = currentRssMb;

    await onChunkProgress({ processedCount, failedCount, peakRssMb });
  }

  let zipSizeBytes = 0;
  if (allZipEntries.length > 0) {
    const zipBuffer = buildZipArchive(allZipEntries);
    zipSizeBytes = zipBuffer.length;
    await uploadBufferToS3(zipKey, zipBuffer, "application/zip");
  }

  return {
    processedCount,
    failedCount,
    failedStudents,
    zipEntriesCount: allZipEntries.length,
    zipSizeBytes,
    peakRssMb,
    uploadedZipKey: zipKey,
  };
}

/**
 * Shared 1-hour presigned ZIP URL resolver for both report card and hall ticket jobs.
 */
async function resolvePresignedBulkZipUrl(params: {
  table: typeof reportCardJobs | typeof hallTicketJobs;
  jobId: string;
  schoolId: string;
  expiresIn: number;
  defaultPrefix: string;
  label: string;
}): Promise<string> {
  return await withTenant(params.schoolId, async (tx) => {
    const [job] = await tx
      .select({
        status: params.table.status,
        errorLog: params.table.errorLog,
      })
      .from(params.table)
      .where(
        and(
          eq(params.table.id, params.jobId),
          eq(params.table.schoolId, params.schoolId),
        ),
      )
      .limit(1);

    if (!job) {
      throw new Error(`${params.label} job ${params.jobId} not found.`);
    }
    if (job.status !== "DONE") {
      throw new Error(
        `Job ${params.jobId} is not complete (current status: ${job.status}).`,
      );
    }

    const errorLog = (job.errorLog as Record<string, unknown> | null) || {};
    const zipS3Key =
      (typeof errorLog.zipS3Key === "string" && errorLog.zipS3Key) ||
      `${params.schoolId}/${params.defaultPrefix}/bulk_${params.jobId}.zip`;

    return await getPresignedDownloadUrl(zipS3Key, params.expiresIn);
  });
}

/**
 * Detects jobs stuck in PROCESSING state due to worker restarts or crashes,
 * and safely transitions them to FAILED so they can be requeued.
 */
export async function detectAndRecoverStuckJobs(options: {
  schoolId?: string;
  timeoutMinutes?: number;
}): Promise<number> {
  return await recoverStuckBulkJobsForTable({
    table: reportCardJobs,
    schoolId: options.schoolId,
    timeoutMinutes: options.timeoutMinutes,
  });
}

/**
 * Re-runs report card generation exclusively for previously failed students in a job.
 */
export async function requeueFailedRows(
  jobId: string,
  schoolId: string,
): Promise<BulkRunResult> {
  const job = await withTenant(schoolId, async (tx) =>
    tx.query.reportCardJobs.findFirst({
      where: and(eq(reportCardJobs.id, jobId), eq(reportCardJobs.schoolId, schoolId)),
    })
  );

  if (!job) {
    throw new Error(`Report card job ${jobId} not found in school ${schoolId}`);
  }

  const errorLog = (job.errorLog as any) || {};
  const failedStudents: FailedStudentDetail[] = errorLog.failedStudents || [];

  if (failedStudents.length === 0) {
    throw new Error("No failed rows to retry for this job.");
  }

  const studentIdsToRetry = failedStudents.map((f) => f.studentId);

  return await executeBulkReportCardRun({
    jobId: job.id,
    schoolId: job.schoolId,
    examId: job.examId,
    classId: job.classId,
    studentIds: studentIdsToRetry,
  });
}

/**
 * Generates a presigned S3 download URL for a completed bulk report card job ZIP.
 * Enforces strict 1-hour expiry (3600 seconds) per sprint acceptance criteria.
 */
export async function getJobPresignedZipUrl(
  jobId: string,
  schoolId: string,
  expiresIn = 3600,
): Promise<string> {
  return await resolvePresignedBulkZipUrl({
    table: reportCardJobs,
    jobId,
    schoolId,
    expiresIn,
    defaultPrefix: "reports",
    label: "Report card",
  });
}

// ─── WP4: Bulk Hall Ticket Generation Engine ──────────────────────────────────

export async function executeBulkHallTicketRun(
  options: BulkRunOptions & { asOfDate?: string | undefined },
): Promise<BulkRunResult> {
  const startTime = Date.now();
  const {
    jobId,
    schoolId,
    examId,
    classId,
    studentIds,
    chunkSize = ELIGIBILITY_BATCH_CHUNK_SIZE,
    mockPdfContent = false,
    asOfDate,
  } = options;

  return await withTenant(schoolId, async (scopedDb) => {
    await scopedDb
      .update(hallTicketJobs)
      .set({
        status: "PROCESSING",
        startedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(eq(hallTicketJobs.id, jobId), eq(hallTicketJobs.schoolId, schoolId)),
      );

    const exam = await scopedDb.query.exams.findFirst({
      where: and(
        eq(exams.id, examId),
        eq(exams.schoolId, schoolId),
        isNull(exams.deletedAt),
      ),
    });
    if (!exam) {
      await scopedDb
        .update(hallTicketJobs)
        .set({
          status: "FAILED",
          errorLog: { fatalError: `Exam ${examId} not found in school ${schoolId}` },
          updatedAt: new Date(),
        })
        .where(eq(hallTicketJobs.id, jobId));
      throw new Error(`Exam ${examId} not found in school ${schoolId}`);
    }

    const candidateStudents =
      studentIds && studentIds.length > 0
        ? await scopedDb.query.students.findMany({
            where: and(
              eq(students.schoolId, schoolId),
              inArray(students.id, studentIds),
              eq(students.isActive, true),
              isNull(students.deletedAt),
            ),
            columns: { id: true, admissionNumber: true },
          })
        : await scopedDb.query.students.findMany({
            where: and(
              eq(students.schoolId, schoolId),
              eq(students.currentClassId, classId),
              eq(students.isActive, true),
              isNull(students.deletedAt),
            ),
            columns: { id: true, admissionNumber: true },
          });

    const totalStudents = candidateStudents.length;
    await scopedDb
      .update(hallTicketJobs)
      .set({ totalStudents, updatedAt: new Date() })
      .where(eq(hallTicketJobs.id, jobId));

    const zipS3Key = `${schoolId}/hall-tickets/bulk_${jobId}.zip`;

    const loopRes = await executeChunkedStudentZipLoop({
      candidateStudents,
      chunkSize,
      zipKey: zipS3Key,
      processChunk: async (chunk) => {
        const chunkIds = chunk.map((s) => s.id);
        const eligibilityMap = await evaluateHallTicketEligibilityBatch(
          schoolId,
          examId,
          chunkIds,
          { persistHolds: false, asOfDate, tx: scopedDb },
        );

        const eligibleIds = chunkIds.filter(
          (id) => eligibilityMap.get(id)?.eligible === true,
        );
        const pdfDataMap = await assembleHallTicketPdfDataBatch({
          schoolId,
          examId,
          studentIds: eligibleIds,
          eligibilityByStudent: eligibilityMap,
          tx: scopedDb,
        });

        let chunkProcessed = 0;
        const chunkFailed: FailedStudentDetail[] = [];
        const chunkZipEntries: ZipFileEntry[] = [];

        for (const stu of chunk) {
          try {
            const elig = eligibilityMap.get(stu.id);
            if (!elig) {
              chunkFailed.push({
                studentId: stu.id,
                admissionNumber: stu.admissionNumber,
                reason: "STUDENT_NOT_FOUND",
                failedAt: new Date().toISOString(),
              });
              continue;
            }
            if (!elig.eligible) {
              chunkFailed.push({
                studentId: stu.id,
                admissionNumber: stu.admissionNumber,
                reason: elig.blockedReasons.join("; ") || "ELIGIBILITY_BLOCKED",
                failedAt: new Date().toISOString(),
              });
              continue;
            }

            const pdfEntry = pdfDataMap.get(stu.id);
            if (!pdfEntry || !pdfEntry.ok) {
              chunkFailed.push({
                studentId: stu.id,
                admissionNumber: stu.admissionNumber,
                reason: pdfEntry?.message || "SEATING_NOT_PUBLISHED",
                failedAt: new Date().toISOString(),
              });
              continue;
            }

            const safeAdm = (stu.admissionNumber || stu.id).replace(
              /[^a-zA-Z0-9_-]/g,
              "",
            );
            const pdfBuffer = mockPdfContent
              ? Buffer.from(
                  `MOCK_HALL_TICKET:${safeAdm}:${pdfEntry.data.papers.map((p) => p.seatNumber).join(",")}`,
                  "utf8",
                )
              : Buffer.from(
                  await renderToBuffer(
                    React.createElement(HallTicketPDF, {
                      data: pdfEntry.data,
                    }) as unknown as React.ReactElement<any>,
                  ),
                );

            chunkZipEntries.push({
              name: `HallTicket_${safeAdm}_${stu.id.slice(0, 8)}.pdf`,
              content: pdfBuffer,
            });
            chunkProcessed += 1;
          } catch (err) {
            chunkFailed.push({
              studentId: stu.id,
              admissionNumber: stu.admissionNumber,
              reason: err instanceof Error ? err.message : "PDF render error",
              failedAt: new Date().toISOString(),
            });
          }
        }

        return { chunkProcessed, chunkFailed, chunkZipEntries };
      },
      onChunkProgress: async ({ processedCount, failedCount }) => {
        await scopedDb
          .update(hallTicketJobs)
          .set({ processedCount, failedCount, updatedAt: new Date() })
          .where(eq(hallTicketJobs.id, jobId));
      },
    });

    const durationMs = Date.now() - startTime;
    const finalStatus: "DONE" | "FAILED" =
      loopRes.processedCount > 0 || totalStudents === 0 ? "DONE" : "FAILED";

    const storedZipKey =
      loopRes.zipEntriesCount > 0 ? loopRes.uploadedZipKey : undefined;

    await scopedDb
      .update(hallTicketJobs)
      .set({
        status: finalStatus,
        processedCount: loopRes.processedCount,
        failedCount: loopRes.failedCount,
        zipS3Key: storedZipKey ?? null,
        errorLog: {
          failedStudents: loopRes.failedStudents,
          requestedStudentIds: studentIds ?? null,
          zipS3Key: storedZipKey ?? null,
          zipSizeBytes: loopRes.zipSizeBytes,
          peakRssMb: loopRes.peakRssMb,
          durationMs,
        },
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(hallTicketJobs.id, jobId));

    workerLogger.info(
      `[HallTicketBulkEngine] Job ${jobId} ${finalStatus}: processed=${loopRes.processedCount}, failed=${loopRes.failedCount}, zipSize=${loopRes.zipSizeBytes}B, peakRss=${loopRes.peakRssMb}MB`,
    );

    return {
      jobId,
      totalStudents,
      processedCount: loopRes.processedCount,
      failedCount: loopRes.failedCount,
      peakRssMb: loopRes.peakRssMb,
      durationMs,
      zipS3Key: storedZipKey,
      zipSizeBytes: loopRes.zipSizeBytes,
      status: finalStatus,
    };
  });
}

/**
 * Re-runs bulk hall ticket generation after clearing holds / condonation and produces
 * an updated COMPLETE class ZIP across all currently eligible students in the scope.
 */
export async function requeueFailedHallTicketRows(
  jobId: string,
  schoolId: string,
  options?: { mockPdfContent?: boolean | undefined; asOfDate?: string | undefined },
): Promise<BulkRunResult> {
  const job = await withTenant(schoolId, async (tx) => {
    return await tx.query.hallTicketJobs.findFirst({
      where: and(
        eq(hallTicketJobs.id, jobId),
        eq(hallTicketJobs.schoolId, schoolId),
      ),
    });
  });

  if (!job) {
    throw new Error(`Hall ticket job ${jobId} not found in school ${schoolId}`);
  }

  const errorLog = (job.errorLog as Record<string, unknown> | null) || {};
  const failedStudents = (errorLog.failedStudents as FailedStudentDetail[]) || [];
  if (failedStudents.length === 0 && job.status === "DONE") {
    throw new Error("No failed rows to retry for this hall ticket job.");
  }

  const originalStudentScope = Array.isArray(errorLog.requestedStudentIds)
    ? (errorLog.requestedStudentIds as string[])
    : undefined;

  // Rebuild the updated COMPLETE ZIP for the full class (or original student scope)
  return await executeBulkHallTicketRun({
    jobId: job.id,
    schoolId: job.schoolId,
    examId: job.examId,
    classId: job.classId,
    studentIds: originalStudentScope,
    mockPdfContent: options?.mockPdfContent,
    asOfDate: options?.asOfDate,
  });
}

export async function detectAndRecoverStuckHallTicketJobs(options: {
  schoolId?: string;
  timeoutMinutes?: number;
}): Promise<number> {
  return await recoverStuckBulkJobsForTable({
    table: hallTicketJobs,
    schoolId: options.schoolId,
    timeoutMinutes: options.timeoutMinutes,
  });
}

/**
 * Generates a strict 1-hour (3600s) presigned S3 download URL for a completed hall ticket ZIP.
 */
export async function getHallTicketZipPresignedUrl(
  jobId: string,
  schoolId: string,
  expiresIn = 3600,
): Promise<string> {
  return await withTenant(schoolId, async (tx) => {
    const job = await tx.query.hallTicketJobs.findFirst({
      where: and(
        eq(hallTicketJobs.id, jobId),
        eq(hallTicketJobs.schoolId, schoolId),
      ),
    });

    if (!job) {
      throw new Error(`Hall ticket job ${jobId} not found.`);
    }
    if (job.status !== "DONE" || !job.zipS3Key) {
      throw new Error(
        `Hall ticket ZIP is not ready yet (current status: ${job.status}).`,
      );
    }

    return await getPresignedDownloadUrl(job.zipS3Key, expiresIn);
  });
}
