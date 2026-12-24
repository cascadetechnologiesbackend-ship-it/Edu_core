import {
  exams,
  examSchedules,
  examRoomAllocations,
  examSeatings,
  examAdmitCardSettings,
  students,
  studentDocuments,
  classes,
  sections,
  schools,
} from "@schoolmitra/database/schema";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { withTenant, type TenantTransaction } from "./tenant";
import { decryptData } from "./encryption";
import { getPresignedDownloadUrl } from "./storage";
import {
  formatConsentedApaarForHallTicket,
  type HallTicketPDFData,
  type HallTicketPaperRow,
} from "./pdf/HallTicketPDF";
import { SeatingError } from "./examSeatingEngine";
import type { HallTicketEligibilityResult } from "./hallTicketEligibility";
import { getBoardIdentityForClass } from "./boardProfileService";

export type BatchHallTicketDataEntry =
  | { ok: true; data: HallTicketPDFData }
  | {
      ok: false;
      errorCode: "STUDENT_NOT_FOUND" | "SEATING_NOT_PUBLISHED";
      message: string;
    };

function decryptStudentFullName(
  firstEnc: string | null,
  middleEnc: string | null,
  lastEnc: string | null,
): string {
  const f = (decryptData(firstEnc) || firstEnc || "").trim();
  const m = middleEnc ? (decryptData(middleEnc) || middleEnc || "").trim() : "";
  const l = (decryptData(lastEnc) || lastEnc || "").trim();
  return [f, m, l].filter(Boolean).join(" ") || "Student";
}

async function safePresign(key: string | null | undefined): Promise<string | null> {
  if (!key) return null;
  try {
    return await getPresignedDownloadUrl(key, 900);
  } catch {
    return null;
  }
}

/**
 * Batched assembler for Hall Ticket PDF data.
 * Enforces published seating presence (`SEATING_NOT_PUBLISHED` when 0 published seatings exist),
 * APAAR consent visibility (`GRANTED` only), WP12a "UNKNOWN" defaults, and signed S3 media URLs.
 */
export async function assembleHallTicketPdfDataBatch(params: {
  schoolId: string;
  examId: string;
  studentIds: string[];
  eligibilityByStudent?: Map<string, HallTicketEligibilityResult> | undefined;
  tx?: TenantTransaction | undefined;
}): Promise<Map<string, BatchHallTicketDataEntry>> {
  const { schoolId, examId, studentIds, eligibilityByStudent, tx } = params;
  const uniqueIds = Array.from(new Set(studentIds.filter(Boolean)));
  const output = new Map<string, BatchHallTicketDataEntry>();
  if (uniqueIds.length === 0) return output;

  const run = async (scopedDb: TenantTransaction) => {
    const [schoolRow, examRow, settingsRow, studentRows, seatingRows, publishedAllocRows, photoDocs] =
      await Promise.all([
        scopedDb.query.schools.findFirst({
          where: eq(schools.id, schoolId),
          columns: {
            id: true,
            name: true,
            address: true,
            city: true,
            udiseCode: true,
            board: true,
            logoS3Key: true,
          },
        }),
        scopedDb.query.exams.findFirst({
          where: and(
            eq(exams.id, examId),
            eq(exams.schoolId, schoolId),
            isNull(exams.deletedAt),
          ),
          with: {
            examType: true,
            academicYear: true,
          },
        }),
        scopedDb.query.examAdmitCardSettings.findFirst({
          where: and(
            eq(examAdmitCardSettings.schoolId, schoolId),
            eq(examAdmitCardSettings.examId, examId),
          ),
        }),
        scopedDb.query.students.findMany({
          where: and(
            eq(students.schoolId, schoolId),
            inArray(students.id, uniqueIds),
            isNull(students.deletedAt),
          ),
        }),
        scopedDb.query.examSeatings.findMany({
          where: and(
            eq(examSeatings.schoolId, schoolId),
            eq(examSeatings.examId, examId),
            inArray(examSeatings.studentId, uniqueIds),
            eq(examSeatings.isCurrent, true),
          ),
          with: {
            schedule: { with: { subject: true } },
            room: true,
          },
        }),
        scopedDb.query.examRoomAllocations.findMany({
          where: and(
            eq(examRoomAllocations.schoolId, schoolId),
            eq(examRoomAllocations.examId, examId),
            eq(examRoomAllocations.isCurrent, true),
            eq(examRoomAllocations.status, "PUBLISHED"),
          ),
          columns: {
            scheduleId: true,
            roomId: true,
          },
        }),
        scopedDb.query.studentDocuments.findMany({
          where: and(
            eq(studentDocuments.schoolId, schoolId),
            inArray(studentDocuments.studentId, uniqueIds),
            inArray(studentDocuments.documentType, [
              "PASSPORT_PHOTO",
              "STUDENT_PHOTO",
              "AADHAAR_PHOTO",
            ]),
            isNull(studentDocuments.deletedAt),
          ),
          orderBy: [desc(studentDocuments.createdAt)],
          columns: {
            studentId: true,
            s3Key: true,
          },
        }),
      ]);

    if (!examRow) {
      throw new SeatingError("EXAM_NOT_FOUND", "Exam not found in this school.", 404);
    }

    const publishedKeys = new Set(
      publishedAllocRows.map((a) => `${a.scheduleId}:${a.roomId}`),
    );
    const schoolLogoUrl = await safePresign(schoolRow?.logoS3Key);

    const photoKeyByStudent = new Map<string, string>();
    for (const d of photoDocs) {
      if (!photoKeyByStudent.has(d.studentId) && d.s3Key) {
        photoKeyByStudent.set(d.studentId, d.s3Key);
      }
    }

    const seatingsByStudent = new Map<string, typeof seatingRows>();
    for (const s of seatingRows) {
      if (!publishedKeys.has(`${s.scheduleId}:${s.roomId}`)) continue;
      const list = seatingsByStudent.get(s.studentId) ?? [];
      list.push(s);
      seatingsByStudent.set(s.studentId, list);
    }

    const [classRows, sectionRows] = await Promise.all([
      scopedDb.query.classes.findMany({
        where: eq(classes.schoolId, schoolId),
        columns: { id: true, displayName: true },
      }),
      scopedDb.query.sections.findMany({
        where: eq(sections.schoolId, schoolId),
        columns: { id: true, name: true },
      }),
    ]);
    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
    const sectionMap = new Map(sectionRows.map((s) => [s.id, s.name]));

    const studentMap = new Map(studentRows.map((s) => [s.id, s]));
    const generatedAtIso = new Date().toISOString();

    for (const sid of uniqueIds) {
      const stu = studentMap.get(sid);
      if (!stu) {
        output.set(sid, {
          ok: false,
          errorCode: "STUDENT_NOT_FOUND",
          message: "Student not found in this school.",
        });
        continue;
      }

      const publishedSeats = (seatingsByStudent.get(sid) ?? []).slice().sort((a, b) => {
        const da = a.schedule?.examDate || "";
        const dbDate = b.schedule?.examDate || "";
        if (da !== dbDate) return da.localeCompare(dbDate);
        return (a.schedule?.startTime || "").localeCompare(
          b.schedule?.startTime || "",
        );
      });

      if (publishedSeats.length === 0) {
        output.set(sid, {
          ok: false,
          errorCode: "SEATING_NOT_PUBLISHED",
          message: "SEATING_NOT_PUBLISHED: Published exam seating is not yet available for this student.",
        });
        continue;
      }

      const papers: HallTicketPaperRow[] = publishedSeats.map((s) => ({
        scheduleId: s.scheduleId,
        examDate: s.schedule?.examDate || "TBD",
        startTime: s.schedule?.startTime || "TBD",
        durationMinutes: s.schedule?.durationMinutes ?? 180,
        subjectName: s.schedule?.subject?.name || "Subject",
        subjectCode: s.schedule?.subject?.code ?? null,
        roomCode: s.room?.code || "ROOM",
        roomName: s.room?.name || "Room",
        seatNumber: s.seatNumber,
        hallTicketNumber: s.hallTicketNumber,
        requiresGroundFloor: s.requiresGroundFloor,
        compensatoryMinutes: s.compensatoryMinutes,
        cwsnAccommodationNote: s.cwsnAccommodationNote ?? null,
      }));

      const photoKey = stu.photoS3Key || photoKeyByStudent.get(sid) || null;
      const photoUrl =
        settingsRow?.showPhoto === false ? null : await safePresign(photoKey);

      const eligibility = eligibilityByStudent?.get(sid);
      const watermarkText =
        eligibility && eligibility.watermarkTexts.length > 0
          ? eligibility.watermarkTexts.join(" | ")
          : null;

      const boardIdentity = await getBoardIdentityForClass(
        schoolId,
        stu.currentClassId,
        tx,
      );

      output.set(sid, {
        ok: true,
        data: {
          school: {
            id: schoolRow?.id || schoolId,
            name: schoolRow?.name || "SchoolMitra Campus",
            address: schoolRow?.address ?? null,
            city: schoolRow?.city ?? null,
            udiseCode:
              boardIdentity.udiseCode !== "UNKNOWN"
                ? boardIdentity.udiseCode
                : schoolRow?.udiseCode ?? null,
            board: boardIdentity.board,
            affiliationCode: boardIdentity.affiliationCode,
            logoUrl: schoolLogoUrl,
          },
          exam: {
            id: examRow.id,
            name: examRow.name,
            examTypeName: examRow.examType?.name || "Examination",
            academicYearLabel: examRow.academicYear?.label || "Academic Year",
            isBoardExam: examRow.isBoardExam,
          },
          settings: {
            examCentre: settingsRow?.examCentre ?? schoolRow?.name ?? null,
            reportingTime: settingsRow?.reportingTime ?? "08:30 AM",
            instructions: settingsRow?.instructions ?? null,
            showPhoto: settingsRow?.showPhoto ?? true,
            showSignature: settingsRow?.showSignature ?? true,
            signatories: Array.isArray(settingsRow?.signatories)
              ? (settingsRow.signatories as { title: string; name?: string }[])
              : [],
          },
          student: {
            id: stu.id,
            name: decryptStudentFullName(
              stu.firstNameEncrypted,
              stu.middleNameEncrypted,
              stu.lastNameEncrypted,
            ),
            admissionNumber: stu.admissionNumber,
            studentIdentifier: stu.studentIdentifier ?? null,
            penNumber: stu.penNumber ?? null,
            apaarId: formatConsentedApaarForHallTicket({
              apaarId: stu.apaarId,
              apaarConsentStatus: stu.apaarConsentStatus,
              apaarIdStatus: stu.apaarIdStatus,
            }),
            rollNumber: stu.rollNumber ?? null,
            boardRollNumber: stu.boardRollNumber ?? null,
            className:
              (stu.currentClassId && classMap.get(stu.currentClassId)) ||
              "Class",
            sectionName:
              (stu.currentSectionId && sectionMap.get(stu.currentSectionId)) ||
              null,
            photoUrl,
          },
          papers,
          watermarkText,
          generatedAtIso,
        },
      });
    }

    return output;
  };

  if (tx) {
    return await run(tx);
  }
  return await withTenant(schoolId, run);
}

/**
 * Single-student Hall Ticket PDF data loader.
 * Fails closed with SeatingError("SEATING_NOT_PUBLISHED") if no published seating exists.
 */
export async function assembleHallTicketPdfData(params: {
  schoolId: string;
  examId: string;
  studentId: string;
  eligibility?: HallTicketEligibilityResult | undefined;
  tx?: TenantTransaction | undefined;
}): Promise<HallTicketPDFData> {
  const eligMap = params.eligibility
    ? new Map([[params.studentId, params.eligibility]])
    : undefined;
  const map = await assembleHallTicketPdfDataBatch({
    schoolId: params.schoolId,
    examId: params.examId,
    studentIds: [params.studentId],
    eligibilityByStudent: eligMap,
    tx: params.tx,
  });

  const entry = map.get(params.studentId);
  if (!entry) {
    throw new SeatingError(
      "SEATING_NOT_PUBLISHED",
      "Published exam seating does not exist for this student yet.",
      409,
    );
  }
  if (!entry.ok) {
    if (entry.errorCode === "STUDENT_NOT_FOUND") {
      throw new SeatingError("INVALID_ROOMS", entry.message, 404);
    }
    throw new SeatingError("SEATING_NOT_PUBLISHED", entry.message, 409);
  }
  return entry.data;
}
