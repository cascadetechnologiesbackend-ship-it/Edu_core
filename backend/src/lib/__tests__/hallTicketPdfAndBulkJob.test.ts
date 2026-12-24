import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "crypto";
import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { withTenant } from "@schoolmitra/database";
import {
  exams,
  examSchedules,
  examAdmitCardSettings,
  examAdmitCardHolds,
  examRoomAllocations,
  examSeatings,
  hallTicketJobs,
  studentAttendance,
  rooms,
  classes,
  sections,
  subjects,
  students,
} from "@schoolmitra/database/schema";
import { eq, inArray } from "drizzle-orm";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";
import { encryptData } from "../encryption";
import {
  formatConsentedApaarForHallTicket,
  HallTicketPDF,
} from "../pdf/HallTicketPDF";
import { assembleHallTicketPdfData } from "../hallTicketPdfData";
import { allocateSeating, publishSeating } from "../examSeatingEngine";
import {
  executeBulkHallTicketRun,
  requeueFailedHallTicketRows,
  detectAndRecoverStuckHallTicketJobs,
  getHallTicketZipPresignedUrl,
} from "../bulkGenerationEngine";
import { recordAttendanceCondonation } from "../hallTicketEligibility";
import { inspectZipEntries } from "../zipPacker";

// Capture S3 uploads cleanly in memory so bulk ZIP entries can be verified regardless of S3 creds
const { uploadedZipBuffers } = vi.hoisted(() => ({
  uploadedZipBuffers: new Map<string, Buffer>(),
}));

vi.mock("../storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../storage")>();
  return {
    ...actual,
    uploadBufferToS3: vi.fn(async (key: string, body: Buffer) => {
      uploadedZipBuffers.set(key, body);
      return key;
    }),
    getPresignedDownloadUrl: vi.fn(async (key: string, expiresIn = 3600) => {
      return `https://mock-s3.local/${encodeURIComponent(key)}?X-Amz-Expires=${expiresIn}`;
    }),
  };
});

describe("WP4: HallTicketPDF, APAAR Consent Privacy, SEATING_NOT_PUBLISHED, Bulk ZIP & Retry Complete Rebuild", () => {
  const schoolId = ISOLATION_IDS.schoolA.id;
  const academicYearId = ISOLATION_IDS.schoolA.academicYearId;
  const principalActor = {
    userId: ISOLATION_IDS.schoolA.adminUserId,
    email: ISOLATION_IDS.schoolA.adminEmail,
    role: "PRINCIPAL",
  };

  const tag = Math.random().toString(36).slice(2, 7).toUpperCase();
  const examId = crypto.randomUUID();
  const classId = crypto.randomUUID();
  const secId = crypto.randomUUID();
  const subjId = crypto.randomUUID();
  const scheduleId = crypto.randomUUID();
  const roomId = crypto.randomUUID();
  const stuConsentedId = crypto.randomUUID();
  const stuOptedOutId = crypto.randomUUID();
  const stuUnpublishedId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const stuckJobId = crypto.randomUUID();
  const createdStudentIds = [stuConsentedId, stuOptedOutId];

  beforeAll(async () => {
    await seedIsolationSchools();

    await withTenant(schoolId, async (tx) => {
      await tx.insert(classes).values({
        id: classId,
        schoolId,
        academicYearId,
        gradeLevel: "CLASS_9",
        displayName: `Class 9-${tag}`,
        sortOrder: 89,
        isActive: true,
      });
      await tx.insert(sections).values({
        id: secId,
        schoolId,
        classId,
        name: "A",
        capacity: 40,
        isActive: true,
      });
      await tx.insert(subjects).values({
        id: subjId,
        schoolId,
        name: `Hindi ${tag}`,
        code: `HIN${tag}`,
        subjectType: "THEORY",
        isActive: true,
      });
      await tx.insert(rooms).values({
        id: roomId,
        schoolId,
        code: `HT${tag}`,
        name: "Hall Ticket Room",
        floor: 0,
        capacity: 30,
        roomType: "CLASSROOM",
        isWheelchairAccessible: true,
        isExamUsable: true,
        isActive: true,
      });
      await tx.insert(exams).values({
        id: examId,
        schoolId,
        academicYearId,
        examTypeId: ISOLATION_IDS.schoolA.examTypeId,
        name: `Annual Exam ${tag}`,
        startDate: new Date("2026-12-22T00:00:00Z"),
        endDate: new Date("2026-12-30T00:00:00Z"),
        isBoardExam: false,
      });
      await tx.insert(examAdmitCardSettings).values({
        schoolId,
        examId,
        isReleased: true,
        feeLockMode: "OFF",
        attendanceLockMode: "HARD",
        minAttendancePct: "75.00",
        examCentre: "Campus Hall A",
        reportingTime: "08:45 AM",
      });
      await tx.insert(examSchedules).values({
        id: scheduleId,
        schoolId,
        examId,
        classId,
        subjectId: subjId,
        examDate: "2026-12-22",
        startTime: "09:30",
        durationMinutes: 180,
        maxMarks: "100.00",
        passingMarks: "33.00",
      });

      const stuDefs = [
        {
          id: stuConsentedId,
          adm: `HT-${tag}-01`,
          roll: "1",
          pen: "20011223344",
          apaarId: "998877665544",
          apaarConsentStatus: "GRANTED" as const,
          apaarIdStatus: "GENERATED" as const,
          cwsn: true,
          daysPresent: 90,
          daysWorking: 100,
        },
        {
          id: stuOptedOutId,
          adm: `HT-${tag}-02`,
          roll: "2",
          pen: "20011223355",
          apaarId: null,
          apaarConsentStatus: "OPTED_OUT" as const,
          apaarIdStatus: "CONSENT_REFUSED" as const,
          cwsn: false,
          daysPresent: 20, // <75%, initially held until condoned!
          daysWorking: 100,
        },
      ];

      for (const sd of stuDefs) {
        await tx.insert(students).values({
          id: sd.id,
          schoolId,
          academicYearId,
          admissionNumber: sd.adm,
          studentIdentifier: `SM-26-${tag}-${sd.roll}`,
          firstNameEncrypted: encryptData("आदित्य"),
          lastNameEncrypted: encryptData(sd.roll),
          dateOfBirth: new Date("2011-04-12T00:00:00Z"),
          gender: "MALE",
          category: "GENERAL",
          admissionDate: new Date("2026-04-01T00:00:00Z"),
          currentClassId: classId,
          currentSectionId: secId,
          rollNumber: sd.roll,
          penNumber: sd.pen,
          apaarId: sd.apaarId,
          apaarConsentStatus: sd.apaarConsentStatus,
          apaarIdStatus: sd.apaarIdStatus,
          isCwsn: sd.cwsn,
          cwsnCompensatoryMinutesPerHour: sd.cwsn ? 20 : 0,
          previousSchoolDaysPresent: sd.daysPresent,
          previousSchoolWorkingDays: sd.daysWorking,
          isActive: true,
        });
      }
    });
  });

  afterAll(async () => {
    await withTenant(schoolId, async (tx) => {
      await tx.delete(hallTicketJobs).where(eq(hallTicketJobs.examId, examId));
      await tx.delete(examSeatings).where(eq(examSeatings.examId, examId));
      await tx.delete(examRoomAllocations).where(eq(examRoomAllocations.examId, examId));
      await tx.delete(examAdmitCardHolds).where(eq(examAdmitCardHolds.examId, examId));
      await tx.delete(examAdmitCardSettings).where(eq(examAdmitCardSettings.examId, examId));
      await tx.delete(examSchedules).where(eq(examSchedules.examId, examId));
      await tx.delete(exams).where(eq(exams.id, examId));
      await tx.delete(students).where(inArray(students.id, createdStudentIds));
      await tx.delete(rooms).where(eq(rooms.id, roomId));
      await tx.delete(sections).where(eq(sections.id, secId));
      await tx.delete(classes).where(eq(classes.id, classId));
      await tx.delete(subjects).where(eq(subjects.id, subjId));
    });
  });

  it("enforces APAAR consent visibility helper and fails closed with SEATING_NOT_PUBLISHED before seating publish", async () => {
    expect(
      formatConsentedApaarForHallTicket({
        apaarId: "998877665544",
        apaarConsentStatus: "GRANTED",
        apaarIdStatus: "GENERATED",
      }),
    ).toBe("998877665544");

    expect(
      formatConsentedApaarForHallTicket({
        apaarId: "998877665544",
        apaarConsentStatus: "OPTED_OUT",
        apaarIdStatus: "OPTED_OUT",
      }),
    ).toBeNull();

    // Zero published seatings yet -> fails closed with SEATING_NOT_PUBLISHED
    await expect(
      assembleHallTicketPdfData({
        schoolId,
        examId,
        studentId: stuConsentedId,
      }),
    ).rejects.toMatchObject({ code: "SEATING_NOT_PUBLISHED" });

    await expect(
      assembleHallTicketPdfData({
        schoolId,
        examId,
        studentId: stuOptedOutId,
      }),
    ).rejects.toMatchObject({ code: "SEATING_NOT_PUBLISHED" });

    await expect(
      assembleHallTicketPdfData({
        schoolId,
        examId,
        studentId: stuUnpublishedId,
      }),
    ).rejects.toMatchObject({ code: "INVALID_ROOMS" });
  });

  it("renders valid HallTicketPDF using local NotoSansDevanagari fonts after seating publish", async () => {
    await allocateSeating({
      schoolId,
      examId,
      scheduleId,
      roomAssignments: [{ roomId }],
      actor: principalActor,
    });
    await publishSeating({ schoolId, examId, scheduleId, actor: principalActor });

    const consentedData = await assembleHallTicketPdfData({
      schoolId,
      examId,
      studentId: stuConsentedId,
    });

    expect(consentedData.school.udiseCode).toBe(ISOLATION_IDS.schoolA.udise);
    expect(consentedData.school.affiliationCode).toBe("UNKNOWN");
    expect(consentedData.student.apaarId).toBe("998877665544");
    expect(consentedData.student.penNumber).toBe("20011223344");
    expect(consentedData.papers).toHaveLength(1);

    const pdfBuf = await renderToBuffer(
      React.createElement(HallTicketPDF, {
        data: consentedData,
      }) as unknown as React.ReactElement<any>,
    );
    expect(Buffer.from(pdfBuf).subarray(0, 5).toString("utf8")).toBe("%PDF-");
    expect(pdfBuf.byteLength).toBeGreaterThan(2000);
  });

  it("executes chunked bulk Hall Ticket ZIP run, isolates held student, clears hold via Principal condonation, and requeues into complete updated class ZIP", async () => {
    await withTenant(schoolId, async (tx) => {
      await tx.insert(hallTicketJobs).values([
        {
          id: jobId,
          schoolId,
          examId,
          classId,
          status: "QUEUED",
          requestedById: principalActor.userId,
        },
        {
          id: stuckJobId,
          schoolId,
          examId,
          classId,
          status: "PROCESSING",
          requestedById: principalActor.userId,
          updatedAt: new Date(Date.now() - 30 * 60 * 1000),
        },
      ]);
    });

    const firstRun = await executeBulkHallTicketRun({
      jobId,
      schoolId,
      examId,
      classId,
      chunkSize: 1,
      mockPdfContent: true,
    });

    expect(firstRun.status).toBe("DONE");
    expect(firstRun.totalStudents).toBe(2);
    expect(firstRun.processedCount).toBe(1);
    expect(firstRun.failedCount).toBe(1);

    const firstZip = uploadedZipBuffers.get(firstRun.zipS3Key!);
    expect(firstZip).toBeDefined();
    const firstEntries = inspectZipEntries(firstZip!);
    expect(firstEntries).toHaveLength(1);
    expect(firstEntries[0]!.name).toContain(`HT-${tag}-01`);

    const signedUrl = await getHallTicketZipPresignedUrl(jobId, schoolId, 3600);
    expect(signedUrl).toContain("X-Amz-Expires=3600");

    // Condone low-attendance student and retry -> MUST rebuild complete 2-student class ZIP
    await recordAttendanceCondonation({
      schoolId,
      examId,
      studentId: stuOptedOutId,
      condonationStatus: "SCHOOL_INTERNAL_APPROVED",
      condonationReason: "Principal approved medical condonation",
      actor: principalActor,
    });

    const retryRun = await requeueFailedHallTicketRows(jobId, schoolId, {
      mockPdfContent: true,
    });
    expect(retryRun.status).toBe("DONE");
    expect(retryRun.processedCount).toBe(2);
    expect(retryRun.failedCount).toBe(0);

    const rebuiltZip = uploadedZipBuffers.get(retryRun.zipS3Key!);
    const rebuiltEntries = inspectZipEntries(rebuiltZip!);
    expect(rebuiltEntries).toHaveLength(2);
    expect(rebuiltEntries.some((n) => n.name.includes(`HT-${tag}-01`))).toBe(true);
    expect(rebuiltEntries.some((n) => n.name.includes(`HT-${tag}-02`))).toBe(true);

    // Stuck job recovery resets old PROCESSING job to FAILED
    const recovered = await detectAndRecoverStuckHallTicketJobs({
      schoolId,
      timeoutMinutes: 15,
    });
    expect(recovered).toBeGreaterThanOrEqual(1);
  });
});
