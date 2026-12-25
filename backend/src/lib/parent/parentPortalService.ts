import { createHash, randomInt, timingSafeEqual } from "crypto";
import { ephemeralDelete, ephemeralGet, ephemeralSet } from "@/lib/security/ephemeralStore";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@schoolmitra/database";
import {
  academicYears,
  auditLogs,
  classes,
  consentPurposes,
  consentRecords,
  dpdpGrievances,
  examAdmitCardHolds,
  examAdmitCardSettings,
  examRoomAllocations,
  examSchedules,
  examSeatings,
  exams,
  feeInvoices,
  feePayments,
  markEntries,
  notices,
  parentFeedCards,
  reportCardSetups,
  reportCards,
  resultHolds,
  resultSettings,
  resultSnapshots,
  rightsRequests,
  schools,
  sections,
  studentAttendance,
  studentDocuments,
  studentFamilyMembers,
  students,
  users,
} from "@schoolmitra/database/schema";
import { getStudentAdvanceBalance } from "@/lib/advanceFeesEngine";
import { insertTenantAuditLogSafely } from "@/lib/auditLogger";
import { decryptData } from "@/lib/encryption";
import { resolveResultVisibility } from "@/lib/gradeEngine";
import { evaluateHallTicketEligibility } from "@/lib/hallTicketEligibility";
import { resolveParentWards } from "@/lib/parentEventEngine/resolveParentWards";
import { fetchParentStudentFeeLedger } from "@/lib/parentStudentFeeLedger";
import { getClientRequestContext } from "@/lib/requestContext";
import { sendSMS } from "@/lib/sms";
import { getCachedSession, requireAuth, requireSchool } from "@/lib/serverAuth";
import { withTenant } from "@/lib/tenant";
import { assertConsent } from "@/server/middleware/consent";

const ADMIN_PREVIEW_ROLES = [
  "ADMIN",
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
];

function safeDecrypt(val?: string | null, fallback = ""): string {
  if (!val) return fallback;
  try {
    return decryptData(val) || fallback;
  } catch {
    return val;
  }
}

const DEFAULT_CONSENT_PURPOSES = [
  {
    id: "admission_data",
    purposeId: "admission_data",
    labelEn: "Admission & Enrolment Data",
    labelHi: "प्रवेश और नामांकन डेटा",
    descriptionEn:
      "Collection and processing of student details for official enrolment.",
    descriptionHi:
      "आधिकारिक नामांकन के लिए छात्र विवरण का संग्रह और प्रसंस्करण।",
    mandatory: true,
  },
  {
    id: "academic_records",
    purposeId: "academic_records",
    labelEn: "Academic Records & Report Cards",
    labelHi: "शैक्षणिक अभिलेख और रिपोर्ट कार्ड",
    descriptionEn:
      "Maintaining marks, grades, and academic progression records.",
    descriptionHi:
      "अंक, ग्रेड और शैक्षणिक प्रगति के रिकॉर्ड बनाए रखना।",
    mandatory: true,
  },
  {
    id: "attendance",
    purposeId: "attendance",
    labelEn: "Daily Attendance Tracking",
    labelHi: "दैनिक उपस्थिति ट्रैकिंग",
    descriptionEn:
      "Tracking daily attendance for school records and student safety.",
    descriptionHi:
      "स्कूल रिकॉर्ड और छात्र सुरक्षा के लिए दैनिक उपस्थिति की निगरानी।",
    mandatory: true,
  },
  {
    id: "communications",
    purposeId: "communications",
    labelEn: "SMS & WhatsApp Updates",
    labelHi: "एसएमएस और व्हाट्सएप अपडेट",
    descriptionEn:
      "Receiving circulars, notices, fee receipts, and emergency alerts.",
    descriptionHi:
      "परिपत्र, नोटिस, शुल्क रसीदें और आपातकालीन अलर्ट प्राप्त करना।",
    mandatory: false,
  },
  {
    id: "photos_media",
    purposeId: "photos_media",
    labelEn: "School Publications & Media",
    labelHi: "स्कूल प्रकाशन और मीडिया",
    descriptionEn:
      "Celebrating achievements in annual magazines, newsletter, and school website.",
    descriptionHi:
      "वार्षिक पत्रिका, समाचार पत्र और स्कूल वेबसाइट में उपलब्धियों का प्रदर्शन।",
    mandatory: false,
  },
];

// ─── Portal Fee Dashboard (/portal) ──────────────────────────────────────────
export async function getPortalFeesPageDataForActor(studentIdParam?: string) {
  const ctx = await requireAuth();
  const schoolId = ctx.schoolId;
  if (!schoolId) return { unauthenticated: true as const };

  const myStudents = await resolveParentWards(
    { role: ctx.role, userId: ctx.userId },
    schoolId,
    studentIdParam,
  );
  if (myStudents.length === 0) {
    return { unauthenticated: false as const, restricted: true as const };
  }

  const classIds = Array.from(
    new Set(myStudents.map((s) => s.currentClassId).filter(Boolean)),
  ) as string[];
  const sectionIds = Array.from(
    new Set(myStudents.map((s) => s.currentSectionId).filter(Boolean)),
  ) as string[];

  return await withTenant(schoolId, async (tx) => {
    const [studentClasses, studentSections, parentNotices] = await Promise.all([
      classIds.length > 0
        ? tx.query.classes.findMany({ where: inArray(classes.id, classIds) })
        : Promise.resolve([]),
      sectionIds.length > 0
        ? tx.query.sections.findMany({ where: inArray(sections.id, sectionIds) })
        : Promise.resolve([]),
      myStudents[0]?.schoolId
        ? tx.query.notices.findMany({
            where: and(
              eq(notices.schoolId, myStudents[0].schoolId),
              eq(notices.isPublished, true),
              eq(notices.audienceType, "PARENTS"),
            ),
            orderBy: [desc(notices.publishedAt)],
            limit: 5,
          })
        : Promise.resolve([]),
    ]);

    const welcomeNotice = parentNotices.find((n) => {
      const filter = n.audienceFilter as any;
      return (
        filter?.targetParentUserId === ctx.userId ||
        myStudents.some((s) => s.id === filter?.studentId) ||
        !filter?.targetParentUserId
      );
    });

    const reqCtx = getClientRequestContext();
    const allInvoices: any[] = [];
    const allPayments: any[] = [];
    let totalAdvanceBalancePaise = 0;

    for (const student of myStudents) {
      await insertTenantAuditLogSafely({
        schoolId: student.schoolId,
        userId: ctx.userId,
        userEmail: ctx.email || "unknown@parent",
        userRole: "PARENT",
        action: "READ",
        tableName: "fee_invoices",
        recordId: student.id,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: { note: "Parent viewed student fee ledger" },
      });

      const [studentInvoices, studentPayments] = await Promise.all([
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, student.schoolId),
            eq(feeInvoices.studentId, student.id),
          ),
          with: { feeStructure: { with: { feeHead: true } } },
          orderBy: [desc(feeInvoices.dueDate)],
        }),
        tx.query.feePayments.findMany({
          where: and(
            eq(feePayments.schoolId, student.schoolId),
            eq(feePayments.studentId, student.id),
            eq(feePayments.isCancelled, false),
          ),
          orderBy: [desc(feePayments.paymentDate)],
        }),
      ]);

      allInvoices.push(...studentInvoices.map((i) => ({ ...i, student })));
      allPayments.push(...studentPayments.map((p) => ({ ...p, student })));

      try {
        const adv = await getStudentAdvanceBalance(student.schoolId, student.id, tx);
        totalAdvanceBalancePaise += Math.round((adv.creditBalance || 0) * 100);
      } catch {}
    }

    const totalAdvanceBalance = totalAdvanceBalancePaise / 100;
    const pendingInvoices = allInvoices.filter((i) =>
      ["PENDING", "PARTIAL", "OVERDUE"].includes(i.status),
    );

    return {
      unauthenticated: false as const,
      restricted: false as const,
      myStudents,
      studentClasses,
      studentSections,
      welcomeNotice: welcomeNotice || null,
      allInvoices,
      allPayments,
      pendingInvoices,
      totalAdvanceBalance,
      parentUserEmail: ctx.email || "",
      parentUserName: ctx.email ? ctx.email.split("@")[0] || "Parent" : "Parent",
    };
  });
}

// ─── Portal Admit Cards (/portal/admit-cards) ────────────────────────────────
export async function getPortalAdmitCardsDataForActor(studentIdParam?: string) {
  const session = await getCachedSession();
  if (!session?.user?.id) return { unauthenticated: true as const, cards: [] };

  const userId = session.user.id;
  const role = session.user.role as string;
  const isPrivileged = [
    "ADMIN",
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "TEACHER",
    "ACCOUNTANT",
  ].includes(role);
  const userSchoolId = session.user.schoolId;

  return await withTenant(userSchoolId || "", async (tx) => {
    let myStudents = await tx.query.students.findMany({
      where: and(
        eq(students.primaryParentUserId, userId),
        eq(students.isActive, true),
        userSchoolId ? eq(students.schoolId, userSchoolId) : undefined,
      ),
    });

    if (myStudents.length === 0 && role === "PARENT" && userSchoolId) {
      const links = await tx.query.studentFamilyMembers.findMany({
        where: eq(studentFamilyMembers.userId, userId),
        columns: { studentId: true },
      });
      const linkedIds = links.map((l) => l.studentId);
      if (linkedIds.length > 0) {
        myStudents = await tx.query.students.findMany({
          where: and(
            eq(students.schoolId, userSchoolId),
            inArray(students.id, linkedIds),
            eq(students.isActive, true),
          ),
        });
      }
    }

    if (myStudents.length === 0 && role === "STUDENT") {
      myStudents = await tx.query.students.findMany({
        where: and(
          eq(students.userId, userId),
          eq(students.isActive, true),
          userSchoolId ? eq(students.schoolId, userSchoolId) : undefined,
        ),
      });
    }

    if (myStudents.length === 0 && isPrivileged && studentIdParam) {
      const preview = await tx.query.students.findFirst({
        where: and(
          eq(students.id, studentIdParam),
          eq(students.isActive, true),
          userSchoolId ? eq(students.schoolId, userSchoolId) : undefined,
        ),
      });
      if (preview) myStudents = [preview];
    }

    if (myStudents.length === 0) {
      return { unauthenticated: false as const, restricted: true as const, cards: [] };
    }

    const cards: any[] = [];
    const reqCtx = getClientRequestContext();

    for (const st of myStudents) {
      await insertTenantAuditLogSafely({
        schoolId: st.schoolId,
        userId,
        userEmail: session.user.email || "unknown@portal",
        userRole: role || "PARENT",
        action: "READ",
        tableName: "exam_admit_card_settings",
        recordId: st.id,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: { note: "Student/Parent viewed admit card portal" },
      });

      const school = await tx.query.schools.findFirst({
        where: eq(schools.id, st.schoolId),
      });
      const studentFullName =
        `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim() ||
        "Student";
      let className = "Unassigned";
      if (st.currentClassId) {
        const cls = await tx.query.classes.findFirst({
          where: eq(classes.id, st.currentClassId),
        });
        if (cls) className = cls.displayName;
      }

      const activeYear = await tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, st.schoolId),
          eq(academicYears.isActive, true),
        ),
      });
      if (!activeYear) continue;

      const [activeExams, invoices] = await Promise.all([
        tx.query.exams.findMany({
          where: and(
            eq(exams.schoolId, st.schoolId),
            eq(exams.academicYearId, activeYear.id),
          ),
          orderBy: (t, { desc: descFn }) => [descFn(t.startDate)],
        }),
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, st.schoolId),
            eq(feeInvoices.studentId, st.id),
            isNull(feeInvoices.deletedAt),
          ),
          columns: { balanceAmount: true, status: true },
        }),
      ]);

      let dueAmountPaise = 0;
      for (const inv of invoices) {
        if (inv.status === "CANCELLED" || inv.status === "WAIVED") continue;
        const balPaise = Math.round(parseFloat(inv.balanceAmount || "0") * 100);
        if (balPaise > 0) dueAmountPaise += balPaise;
      }
      const dueAmount = dueAmountPaise / 100;

      for (const ex of activeExams) {
        const [settings, activeHolds, eligibility, publishedAllocs, studentSeats] =
          await Promise.all([
            tx.query.examAdmitCardSettings.findFirst({
              where: and(
                eq(examAdmitCardSettings.schoolId, st.schoolId),
                eq(examAdmitCardSettings.examId, ex.id),
              ),
            }),
            tx.query.examAdmitCardHolds.findMany({
              where: and(
                eq(examAdmitCardHolds.schoolId, st.schoolId),
                eq(examAdmitCardHolds.examId, ex.id),
                eq(examAdmitCardHolds.studentId, st.id),
                isNull(examAdmitCardHolds.releasedAt),
              ),
            }),
            evaluateHallTicketEligibility(st.schoolId, st.id, ex.id, {
              persistHolds: false,
            }).catch(() => null),
            tx.query.examRoomAllocations.findMany({
              where: and(
                eq(examRoomAllocations.schoolId, st.schoolId),
                eq(examRoomAllocations.examId, ex.id),
                eq(examRoomAllocations.isCurrent, true),
                eq(examRoomAllocations.status, "PUBLISHED"),
              ),
              columns: { scheduleId: true, roomId: true },
            }),
            tx.query.examSeatings.findMany({
              where: and(
                eq(examSeatings.schoolId, st.schoolId),
                eq(examSeatings.examId, ex.id),
                eq(examSeatings.studentId, st.id),
                eq(examSeatings.isCurrent, true),
              ),
              with: { room: true },
            }),
          ]);

        const hold = activeHolds[0] ?? null;
        const publishedKeys = new Set(
          publishedAllocs.map((a) => `${a.scheduleId}:${a.roomId}`),
        );
        const seatBySchedule = new Map<
          string,
          { roomCode: string; seatNumber: string; hallTicketNumber: string }
        >();
        for (const s of studentSeats) {
          if (!publishedKeys.has(`${s.scheduleId}:${s.roomId}`)) continue;
          seatBySchedule.set(s.scheduleId, {
            roomCode: s.room?.code || "Room",
            seatNumber: s.seatNumber,
            hallTicketNumber: s.hallTicketNumber,
          });
        }
        const hasPublishedSeating = seatBySchedule.size > 0;

        let schedulesList: any[] = [];
        if (st.currentClassId) {
          const rawSchedules = await tx.query.examSchedules.findMany({
            where: and(
              eq(examSchedules.schoolId, st.schoolId),
              eq(examSchedules.examId, ex.id),
              eq(examSchedules.classId, st.currentClassId),
            ),
            with: { subject: true },
            orderBy: (t, { asc: ascFn }) => [ascFn(t.examDate), ascFn(t.startTime)],
          });
          schedulesList = rawSchedules.map((sc) => {
            const seat = seatBySchedule.get(sc.id);
            return {
              subjectName: sc.subject?.name || "Subject",
              subjectCode: sc.subject?.code || "",
              date: sc.examDate,
              startTime: sc.startTime,
              endTime: sc.durationMinutes
                ? `${Math.floor(sc.durationMinutes / 60)}h ${sc.durationMinutes % 60}m`
                : "",
              room: seat?.roomCode || sc.roomNumber,
              seatNumber: seat?.seatNumber ?? null,
              hallTicketNumber: seat?.hallTicketNumber ?? null,
            };
          });
        }

        const effectiveBlocked = eligibility
          ? !eligibility.eligible
          : Boolean(hold);
        const effectiveHoldReason = eligibility
          ? eligibility.blockedReasons.join("; ") || hold?.reason || null
          : hold?.reason || null;

        cards.push({
          student: {
            id: st.id,
            name: studentFullName,
            rollNumber: st.rollNumber,
            admissionNumber: st.admissionNumber,
            className,
          },
          school: {
            name: school?.name || "School",
            board: school?.board || "CBSE",
            address: school?.address || "School Campus",
            city: school?.city || "",
          },
          exam: {
            id: ex.id,
            name: ex.name,
            startDate: ex.startDate ? new Date(ex.startDate).toISOString() : "",
            endDate: ex.endDate ? new Date(ex.endDate).toISOString() : "",
          },
          settings: settings
            ? {
                availableFrom: settings.availableFrom
                  ? new Date(settings.availableFrom).toISOString()
                  : null,
                availableUntil: settings.availableUntil
                  ? new Date(settings.availableUntil).toISOString()
                  : null,
                feeLockMode: settings.feeLockMode as "OFF" | "SOFT" | "HARD",
                feeLockThresholdAmount: settings.feeLockThresholdAmount || "0",
                instructions: settings.instructions,
                examCentre: settings.examCentre,
                reportingTime: settings.reportingTime,
              }
            : null,
          isHeld: effectiveBlocked,
          holdReason: effectiveHoldReason,
          dueAmount,
          attendancePercentage: eligibility?.attendancePercentage ?? null,
          watermarkTexts: eligibility?.watermarkTexts ?? [],
          hasPublishedSeating,
          pdfDownloadUrl: `/api/admit-cards/${st.id}/${ex.id}/pdf`,
          schedules: schedulesList,
        });
      }
    }

    return { unauthenticated: false as const, restricted: false as const, cards };
  });
}

// ─── Portal Report Cards (/portal/report-cards) ──────────────────────────────
export async function getPortalReportCardsDataForActor(studentIdParam?: string) {
  const session = await getCachedSession();
  if (!session?.user?.id) {
    return { unauthenticated: true as const, studentReports: [] };
  }

  const userId = session.user.id;
  const userRole = (session.user.role as string) || "PARENT";
  const userSchoolId = session.user.schoolId;
  const isPrivileged = [
    "ADMIN",
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "TEACHER",
  ].includes(userRole);
  const now = new Date();

  return await withTenant(userSchoolId || "", async (tx) => {
    let myStudents = await tx.query.students.findMany({
      where: and(
        eq(students.primaryParentUserId, userId),
        eq(students.isActive, true),
        userSchoolId ? eq(students.schoolId, userSchoolId) : undefined,
      ),
    });

    if (myStudents.length === 0 && userRole === "PARENT" && userSchoolId) {
      const links = await tx.query.studentFamilyMembers.findMany({
        where: eq(studentFamilyMembers.userId, userId),
        columns: { studentId: true },
      });
      const linkedIds = links.map((l) => l.studentId);
      if (linkedIds.length > 0) {
        myStudents = await tx.query.students.findMany({
          where: and(
            eq(students.schoolId, userSchoolId),
            inArray(students.id, linkedIds),
            eq(students.isActive, true),
          ),
        });
      }
    }

    if (myStudents.length === 0 && userRole === "STUDENT") {
      myStudents = await tx.query.students.findMany({
        where: and(
          eq(students.userId, userId),
          eq(students.isActive, true),
          userSchoolId ? eq(students.schoolId, userSchoolId) : undefined,
        ),
      });
    }

    if (myStudents.length === 0 && isPrivileged && studentIdParam) {
      const previewStudent = await tx.query.students.findFirst({
        where: and(
          eq(students.id, studentIdParam),
          eq(students.isActive, true),
          userSchoolId ? eq(students.schoolId, userSchoolId) : undefined,
        ),
      });
      if (previewStudent) myStudents = [previewStudent];
    }

    if (myStudents.length === 0) {
      return {
        unauthenticated: false as const,
        restricted: true as const,
        studentReports: [],
      };
    }

    const reqCtx = getClientRequestContext();
    const studentReports: any[] = [];

    for (const st of myStudents) {
      await insertTenantAuditLogSafely({
        schoolId: st.schoolId,
        userId,
        userEmail: session.user.email || "unknown@portal",
        userRole,
        action: "READ",
        tableName: "result_snapshots",
        recordId: st.id,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: { note: "Parent/Student accessed report card portal" },
      });

      try {
        const rcCards = await tx.query.parentFeedCards.findMany({
          where: and(
            eq(parentFeedCards.studentId, st.id),
            eq(parentFeedCards.cardType, "ReportCardCard"),
          ),
        });
        for (const card of rcCards) {
          await tx
            .update(parentFeedCards)
            .set({
              dismissedAt: now,
              payload: sql`jsonb_set(COALESCE(${parentFeedCards.payload}, '{}'::jsonb), '{viewedAt}', ${JSON.stringify(now.toISOString())}::jsonb)`,
              updatedAt: now,
            })
            .where(eq(parentFeedCards.id, card.id));
        }
      } catch {}

      let className = "Standard / Class";
      if (st.currentClassId) {
        const cls = await tx.query.classes.findFirst({
          where: eq(classes.id, st.currentClassId),
        });
        if (cls) className = cls.displayName;
      }

      const [invoices, rawSnapshots, legacyCards] = await Promise.all([
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, st.schoolId),
            eq(feeInvoices.studentId, st.id),
            isNull(feeInvoices.deletedAt),
          ),
          columns: { balanceAmount: true, status: true },
        }),
        tx.query.resultSnapshots.findMany({
          where: and(
            eq(resultSnapshots.schoolId, st.schoolId),
            eq(resultSnapshots.studentId, st.id),
            eq(resultSnapshots.isCurrent, true),
          ),
          with: { setup: true },
          orderBy: (t, { desc: descFn }) => [descFn(t.frozenAt)],
        }),
        tx.query.reportCards.findMany({
          where: and(
            eq(reportCards.schoolId, st.schoolId),
            eq(reportCards.studentId, st.id),
          ),
          with: { exam: true },
          orderBy: (t, { desc: descFn }) => [descFn(t.generatedAt)],
        }),
      ]);

      let dueAmountPaise = 0;
      for (const inv of invoices) {
        if (inv.status === "CANCELLED" || inv.status === "WAIVED") continue;
        const balPaise = Math.round(parseFloat(inv.balanceAmount || "0") * 100);
        if (balPaise > 0) dueAmountPaise += balPaise;
      }
      const dueAmount = dueAmountPaise / 100;

      const evaluatedSnapshots = await Promise.all(
        rawSnapshots.map(async (snap) => {
          const [settings, hold] = await Promise.all([
            tx.query.resultSettings.findFirst({
              where: and(
                eq(resultSettings.schoolId, st.schoolId),
                eq(resultSettings.setupId, snap.setupId),
              ),
            }),
            tx.query.resultHolds.findFirst({
              where: and(
                eq(resultHolds.schoolId, st.schoolId),
                eq(resultHolds.setupId, snap.setupId),
                eq(resultHolds.studentId, st.id),
              ),
            }),
          ]);
          const feeThreshold = parseFloat(settings?.feeLockThresholdAmount || "0");
          const isHardFeeBlocked =
            settings?.feeLockMode === "HARD" && dueAmount > feeThreshold;
          const isSoftFeeWarning =
            settings?.feeLockMode === "SOFT" && dueAmount > feeThreshold;
          const visibility = resolveResultVisibility({
            isPublished: !settings?.withholdAll,
            scheduledPublishAt: settings?.releaseAt ?? null,
            feeBlocked: isHardFeeBlocked,
            adminHold: Boolean(hold),
            adminHoldReason: hold?.reason ?? null,
          });
          return {
            id: snap.id,
            version: snap.version,
            frozenAt: snap.frozenAt,
            setupName: snap.setup?.name || "Term Evaluation",
            payload: snap.payload,
            gateStatus: {
              isAllowed: visibility.isVisible,
              isWithheld: visibility.status === "UNPUBLISHED",
              isScheduled: visibility.status === "SCHEDULED",
              releaseAt: settings?.releaseAt ?? null,
              isHold: visibility.status === "WITHHELD_ADMIN",
              holdReason: hold?.reason ?? null,
              isHardFeeBlocked,
              isSoftFeeWarning,
            },
          };
        }),
      );

      const studentName =
        `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim() ||
        "Student";

      studentReports.push({
        student: { ...st, studentName },
        className,
        dueAmount,
        snapshots: evaluatedSnapshots,
        legacyCards,
      });
    }

    return {
      unauthenticated: false as const,
      restricted: false as const,
      studentReports,
    };
  });
}

// ─── Portal Consent & Rights Pages ───────────────────────────────────────────
export async function getPortalConsentPageDataForActor() {
  const session = await getCachedSession();
  if (!session?.user?.id) return { unauthenticated: true as const };

  const parentUserId = session.user.id;
  const schoolId = session.user.schoolId;
  if (!schoolId) return { unauthenticated: false as const, restricted: true as const };

  const myStudents = await resolveParentWards(
    { role: session.user.role, userId: parentUserId },
    schoolId,
  );
  if (myStudents.length === 0) {
    return { unauthenticated: false as const, restricted: true as const };
  }

  const { purposes, latestRecords } = await withTenant(schoolId, async (tx) => {
    const dbPurposes = await tx.query.consentPurposes.findMany({
      where: eq(consentPurposes.isActive, true),
    });
    const activePurposes =
      dbPurposes.length > 0 ? dbPurposes : DEFAULT_CONSENT_PURPOSES;

    const records: any[] = [];
    for (const student of myStudents) {
      for (const p of activePurposes) {
        const rec = await tx.query.consentRecords.findFirst({
          where: and(
            eq(consentRecords.schoolId, schoolId),
            eq(consentRecords.studentId, student.id),
            eq(consentRecords.purposeId, p.purposeId),
          ),
          orderBy: (t: any, { desc: descFn }: any) => [descFn(t.grantedAt)],
        });
        if (rec) records.push(rec);
      }
    }
    return { purposes: activePurposes, latestRecords: records };
  });

  return {
    unauthenticated: false as const,
    restricted: false as const,
    studentsWithNames: myStudents.map((s) => ({
      ...s,
      displayName: s.fullName || "Student",
    })),
    purposes,
    latestRecords,
  };
}

export async function getPortalRightsPageDataForActor() {
  const session = await getCachedSession();
  if (!session?.user?.id) return { unauthenticated: true as const };

  const parentUserId = session.user.id;
  const schoolId = session.user.schoolId;
  if (!schoolId) return { unauthenticated: false as const, restricted: true as const };

  const myStudents = await resolveParentWards(
    { role: session.user.role, userId: parentUserId },
    schoolId,
  );
  if (myStudents.length === 0) {
    return { unauthenticated: false as const, restricted: true as const };
  }

  const { requests, grievances } = await withTenant(schoolId, async (tx) => {
    const [reqs, grieves] = await Promise.all([
      tx.query.rightsRequests.findMany({
        where: and(
          eq(rightsRequests.schoolId, schoolId),
          eq(rightsRequests.requestedByUserId, parentUserId),
        ),
        orderBy: [desc(rightsRequests.createdAt)],
      }),
      tx.query.dpdpGrievances.findMany({
        where: and(
          eq(dpdpGrievances.schoolId, schoolId),
          eq(dpdpGrievances.submittedByUserId, parentUserId),
        ),
        orderBy: [desc(dpdpGrievances.createdAt)],
      }),
    ]);
    return { requests: reqs, grievances: grieves };
  });

  return {
    unauthenticated: false as const,
    restricted: false as const,
    studentsWithNames: myStudents.map((s) => ({
      ...s,
      displayName: s.fullName || "Student",
    })),
    requests,
    grievances,
  };
}

// ─── Portal Actions (OTP Consent, Rights, Grievances, SAR, Docs) ────────────
export async function generateConsentChangeOtpForActor(
  studentId: string,
  purposeId: string,
) {
  try {
    const session = await getCachedSession();
    if (!session?.user?.id) return { success: false, message: "Unauthorized" };

    const schoolId = session.user.schoolId;
    let parentMobile = (session.user as any).phone || "";
    if (!parentMobile && schoolId) {
      await withTenant(schoolId, async (tx) => {
        const u = await tx.query.users.findFirst({
          where: eq(users.id, session.user.id),
          columns: { mobileEncrypted: true },
        });
        if (u?.mobileEncrypted) {
          parentMobile = safeDecrypt(u.mobileEncrypted);
        }
      });
    }
    if (!parentMobile) {
      return {
        success: false,
        message: "No registered mobile number found for your guardian account.",
      };
    }

    const generatedOtp = randomInt(100000, 1000000).toString();
    const otpHash = createHash("sha256")
      .update(`${session.user.id}:${studentId}:${purposeId}:${generatedOtp}`)
      .digest("hex");
    await ephemeralSet(
      `dpdp-otp:${session.user.id}:${studentId}:${purposeId}`,
      JSON.stringify({ hash: otpHash, expiresAt: Date.now() + 5 * 60 * 1000, attempts: 0 }),
      5 * 60,
    );

    const sent = await sendSMS(
      parentMobile,
      `Your OTP for changing DPDP consent for purpose ${purposeId} is: ${generatedOtp}`,
    );
    if (!sent) {
      return { success: false, message: "Failed to dispatch SMS via gateway" };
    }

    return {
      success: true,
      message: "OTP sent successfully to your registered mobile number",
    };
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function submitConsentChangeForActor(input: {
  studentId: string;
  purposeId: string;
  granted: boolean;
  otpCode: string;
  withdrawalReason?: string | undefined;
}) {
  try {
    const session = await getCachedSession();
    if (!session?.user?.id) return { success: false, message: "Unauthorized" };
    if (!/^\d{6}$/.test(input.otpCode)) {
      return {
        success: false,
        message: "Invalid OTP code entered: must be a 6-digit code.",
      };
    }
    const schoolId = session.user.schoolId;
    if (!schoolId) return { success: false, message: "Missing school context" };

    const parentUserId = session.user.id;
    const isAdmin = ADMIN_PREVIEW_ROLES.includes(session.user.role);
    const now = new Date();
    const reqCtx = getClientRequestContext();
    const processingHaltedAt = !input.granted ? now : null;

    return await withTenant(schoolId, async (tx) => {
      const studentRecord = await tx.query.students.findFirst({
        where: and(
          eq(students.id, input.studentId),
          eq(students.schoolId, schoolId),
        ),
      });
      if (!studentRecord) return { success: false, message: "Ward record not found" };

      if (!isAdmin && studentRecord.primaryParentUserId !== parentUserId) {
        const familyLink = await tx.query.studentFamilyMembers.findFirst({
          where: and(
            eq(studentFamilyMembers.studentId, studentRecord.id),
            eq(studentFamilyMembers.userId, parentUserId),
          ),
        });
        if (!familyLink) {
          return {
            success: false,
            message: "Forbidden: student is not registered under your account",
          };
        }
      }

      const otpKey = `dpdp-otp:${parentUserId}:${input.studentId}:${input.purposeId}`;
      const rawOtp = await ephemeralGet(otpKey);
      const otpRecord = rawOtp
        ? (JSON.parse(rawOtp) as { hash: string; expiresAt: number; attempts: number })
        : null;
      if (!otpRecord || Date.now() > otpRecord.expiresAt) {
        await ephemeralDelete(otpKey);
        return {
          success: false,
          message: "OTP has expired or was not requested. Please request a new OTP.",
        };
      }
      otpRecord.attempts += 1;
      if (otpRecord.attempts > 5) {
        await ephemeralDelete(otpKey);
        return {
          success: false,
          message: "Too many invalid OTP attempts. Please request a new OTP.",
        };
      }
      await ephemeralSet(
        otpKey,
        JSON.stringify(otpRecord),
        Math.max(1, Math.ceil((otpRecord.expiresAt - Date.now()) / 1000)),
      );
      const candidateHash = createHash("sha256")
        .update(
          `${parentUserId}:${input.studentId}:${input.purposeId}:${input.otpCode.trim()}`,
        )
        .digest("hex");
      if (
        !timingSafeEqual(
          Buffer.from(candidateHash, "hex"),
          Buffer.from(otpRecord.hash, "hex"),
        )
      ) {
        return { success: false, message: "Invalid OTP code. Please try again." };
      }
      await ephemeralDelete(otpKey);

      if (!input.granted) {
        await tx
          .update(consentRecords)
          .set({
            withdrawnAt: now,
            withdrawalReason: input.withdrawalReason || "Withdrawn by parent",
            processingHaltedAt,
          })
          .where(
            and(
              eq(consentRecords.schoolId, schoolId),
              eq(consentRecords.studentId, input.studentId),
              eq(consentRecords.purposeId, input.purposeId),
              isNull(consentRecords.withdrawnAt),
            ),
          );
      }

      await tx.insert(consentRecords).values({
        schoolId,
        studentId: input.studentId,
        parentUserId,
        purposeId: input.purposeId,
        privacyNoticeVersion: "1.0",
        granted: input.granted,
        method: "web_form",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent || "Parent Web Portal",
        otpVerified: true,
        grantedAt: now,
        withdrawnAt: !input.granted ? now : null,
        withdrawalReason: input.withdrawalReason || null,
        processingHaltedAt,
        createdAt: now,
      });

      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function raiseRightsRequestForActor(input: {
  studentId: string;
  requestType: "ACCESS" | "CORRECTION" | "ERASURE" | "NOMINATION";
  description: string;
}) {
  try {
    const session = await getCachedSession();
    if (!session?.user?.id) return { success: false, message: "Unauthorized" };
    const schoolId = session.user.schoolId;
    if (!schoolId) return { success: false, message: "Missing school context" };

    const parentUserId = session.user.id;
    const isAdmin = ADMIN_PREVIEW_ROLES.includes(session.user.role);
    const now = new Date();
    const dueAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const ticket = `RR-${now.getFullYear()}-${randomInt(10000, 100000)}`;

    return await withTenant(schoolId, async (tx) => {
      const studentRecord = await tx.query.students.findFirst({
        where: and(
          eq(students.id, input.studentId),
          eq(students.schoolId, schoolId),
        ),
      });
      if (!studentRecord) return { success: false, message: "Ward record not found" };

      if (!isAdmin && studentRecord.primaryParentUserId !== parentUserId) {
        const familyLink = await tx.query.studentFamilyMembers.findFirst({
          where: and(
            eq(studentFamilyMembers.studentId, studentRecord.id),
            eq(studentFamilyMembers.userId, parentUserId),
          ),
        });
        if (!familyLink) {
          return {
            success: false,
            message: "Forbidden: student is not registered under your account",
          };
        }
      }

      await tx.insert(rightsRequests).values({
        ticketNumber: ticket,
        schoolId,
        studentId: input.studentId,
        requestedByUserId: parentUserId,
        requestType: input.requestType,
        description: input.description,
        status: "SUBMITTED",
        dueAt,
        createdAt: now,
        updatedAt: now,
      });

      return { success: true, ticketNumber: ticket };
    });
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function raiseGrievanceTicketForActor(input: {
  subject: string;
  description: string;
}) {
  try {
    const session = await getCachedSession();
    if (!session?.user?.id) return { success: false, message: "Unauthorized" };
    const schoolId = session.user.schoolId;
    if (!schoolId) return { success: false, message: "Missing school context" };

    const now = new Date();
    const dueAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const ticket = `GR-${now.getFullYear()}-${randomInt(10000, 100000)}`;

    return await withTenant(schoolId, async (tx) => {
      await tx.insert(dpdpGrievances).values({
        ticketNumber: ticket,
        schoolId,
        submittedByUserId: session.user.id,
        subject: input.subject,
        description: input.description,
        status: "SUBMITTED",
        dueAt,
        createdAt: now,
        updatedAt: now,
      });
      return { success: true, ticketNumber: ticket };
    });
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function fetchStudentCompleteDataForActor(studentId: string) {
  try {
    const session = await getCachedSession();
    if (!session?.user?.id) return { success: false, message: "Unauthorized" };
    const schoolId = session.user.schoolId;
    if (!schoolId) return { success: false, message: "Missing school context" };

    const parentUserId = session.user.id;
    const isAdmin = ADMIN_PREVIEW_ROLES.includes(session.user.role);

    return await withTenant(schoolId, async (tx) => {
      const studentRecord = await tx.query.students.findFirst({
        where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
      });
      if (!studentRecord) return { success: false, message: "Student not found" };

      if (!isAdmin && studentRecord.primaryParentUserId !== parentUserId) {
        const familyLink = await tx.query.studentFamilyMembers.findFirst({
          where: and(
            eq(studentFamilyMembers.studentId, studentRecord.id),
            eq(studentFamilyMembers.userId, parentUserId),
          ),
        });
        if (!familyLink) {
          return { success: false, message: "Access denied: unauthorized parent" };
        }
      }

      await assertConsent(studentRecord.id, "academic_records", tx);

      const reqCtx = getClientRequestContext();
      await tx.insert(auditLogs).values({
        schoolId,
        userId: parentUserId,
        userEmail: session.user.email || "unknown@parent",
        userRole: session.user.role,
        action: "READ",
        tableName: "students",
        recordId: studentRecord.id,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: { action: "SUBJECT_ACCESS_REQUEST" },
      });

      const [family, attendance, marks, invoices, payments] = await Promise.all([
        tx.query.studentFamilyMembers.findMany({
          where: eq(studentFamilyMembers.studentId, studentId),
        }),
        tx.query.studentAttendance.findMany({
          where: eq(studentAttendance.studentId, studentId),
          orderBy: (t: any, { desc: descFn }: any) => [descFn(t.attendanceDate)],
          limit: 50,
        }),
        tx.query.markEntries.findMany({
          where: eq(markEntries.studentId, studentId),
          with: { subject: true, exam: true },
          limit: 50,
        }),
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, schoolId),
            eq(feeInvoices.studentId, studentId),
          ),
          limit: 50,
        }),
        tx.query.feePayments.findMany({
          where: and(
            eq(feePayments.schoolId, schoolId),
            eq(feePayments.studentId, studentId),
            eq(feePayments.isCancelled, false),
          ),
          limit: 50,
        }),
      ]);

      return {
        success: true,
        data: {
          studentInfo: {
            id: studentRecord.id,
            admissionNumber: studentRecord.admissionNumber,
            firstName: safeDecrypt(studentRecord.firstNameEncrypted),
            middleName: safeDecrypt(studentRecord.middleNameEncrypted),
            lastName: safeDecrypt(studentRecord.lastNameEncrypted),
            dateOfBirth: studentRecord.dateOfBirth
              ? new Date(studentRecord.dateOfBirth).toLocaleDateString()
              : "",
            gender: studentRecord.gender,
            bloodGroup: studentRecord.bloodGroup,
            category: studentRecord.category,
            nationality: studentRecord.nationality,
            aadhaarLast4: studentRecord.aadhaarLast4,
            apaarId: studentRecord.apaarId,
            isActive: studentRecord.isActive,
            admissionDate: studentRecord.admissionDate
              ? new Date(studentRecord.admissionDate).toLocaleDateString()
              : "",
          },
          family: family.map((f: any) => ({
            relation: f.relation,
            name: safeDecrypt(f.nameEncrypted),
            mobile: safeDecrypt(f.mobileEncrypted),
            occupation: safeDecrypt(f.occupationEncrypted),
            isPrimaryEmergencyContact: f.isEmergencyContact,
          })),
          recentAttendance: attendance.map((a: any) => ({
            date: a.attendanceDate
              ? new Date(a.attendanceDate).toLocaleDateString()
              : "",
            status: a.status,
            remarks: a.remarks,
          })),
          recentAcademicMarks: marks.map((m: any) => ({
            examLabel: m.exam?.name || "Unknown Exam",
            subject: m.subject?.name || "Unknown Subject",
            marksObtained: m.marksObtained,
            maxMarks: m.maxMarks,
            isAbsent: m.isAbsent,
          })),
          recentInvoices: invoices.map((i: any) => ({
            invoiceId: i.id,
            invoiceNumber: i.invoiceNumber,
            term: i.term,
            dueDate: i.dueDate ? new Date(i.dueDate).toLocaleDateString() : "",
            grossAmount: i.grossAmount,
            discountAmount: i.discountAmount,
            balanceAmount: i.balanceAmount,
            status: i.status,
            isAvailableForPayment:
              ["PENDING", "PARTIAL", "OVERDUE"].includes(i.status) &&
              parseFloat(i.balanceAmount || "0") > 0,
          })),
          recentPayments: payments.map((p: any) => ({
            paymentId: p.id,
            receiptNumber: p.receiptNumber,
            amountPaid: p.amountPaid,
            paymentDate: p.paymentDate
              ? new Date(p.paymentDate).toLocaleDateString()
              : "",
            paymentMethod: p.paymentMethod,
            transactionReference: p.transactionReference,
            receiptUrl: `/api/receipt/${p.id}`,
            receiptAvailable: true,
          })),
        },
      };
    });
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function getParentStudentFeeLedgerForActor(studentId: string) {
  try {
    const session = await getCachedSession();
    if (!session?.user?.id) return { success: false, message: "Unauthorized" };
    const schoolId = session.user.schoolId || "";
    const isAdmin = ADMIN_PREVIEW_ROLES.includes(session.user.role);

    const ledger = await withTenant(schoolId, async (tx) => {
      return await fetchParentStudentFeeLedger(
        tx as any,
        schoolId,
        studentId,
        session.user.id,
        isAdmin,
      );
    });
    if (!ledger) return { success: false, message: "Ward record not found" };
    return { success: true, data: ledger };
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function checkParentConsentStatusForActor() {
  try {
    const session = await getCachedSession();
    if (!session?.user?.id) return { success: false, needsConsent: false };

    const parentUserId = session.user.id;
    const isParentRole = session.user.role === "PARENT";
    const isAdmin = ADMIN_PREVIEW_ROLES.includes(session.user.role);
    if (!isParentRole && !isAdmin) return { success: true, needsConsent: false };

    const schoolId = session.user.schoolId;
    if (!schoolId) {
      return { success: true, needsConsent: false, reason: "NO_SCHOOL_CONTEXT" };
    }

    const myWards = await resolveParentWards(
      { role: session.user.role, userId: parentUserId },
      schoolId,
    );
    if (myWards.length === 0) {
      return { success: true, needsConsent: false, reason: "NO_STUDENTS" };
    }

    return await withTenant(schoolId, async (tx) => {
      const dbPurposes = await tx.query.consentPurposes.findMany({
        where: eq(consentPurposes.isActive, true),
      });
      const purposes =
        dbPurposes.length > 0
          ? dbPurposes.map((p: any) => ({
              id: p.purposeId,
              purposeId: p.purposeId,
              labelEn: p.labelEn,
              labelHi: p.labelHi,
              descriptionEn: p.descriptionEn,
              descriptionHi: p.descriptionHi,
              mandatory: p.mandatory,
            }))
          : DEFAULT_CONSENT_PURPOSES;

      const mandatoryPurposes = purposes.filter((p: any) => p.mandatory);
      let needsConsent = false;
      const studentsRequiringConsent: Array<{
        id: string;
        admissionNumber: string;
        displayName: string;
      }> = [];

      for (const student of myWards) {
        const records = await tx.query.consentRecords.findMany({
          where: and(
            eq(consentRecords.schoolId, schoolId),
            eq(consentRecords.studentId, student.id),
            eq(consentRecords.parentUserId, parentUserId),
          ),
        });
        const grantedPurposes = new Set(
          records
            .filter((r: any) => r.granted && !r.withdrawnAt)
            .map((r: any) => r.purposeId),
        );
        const hasAllMandatory = mandatoryPurposes.every((mp: any) =>
          grantedPurposes.has(mp.purposeId),
        );
        if (!hasAllMandatory || records.length === 0) {
          needsConsent = true;
          studentsRequiringConsent.push({
            id: student.id,
            admissionNumber: student.admissionNumber,
            displayName: student.fullName || "Student",
          });
        }
      }

      return {
        success: true,
        needsConsent,
        students: studentsRequiringConsent,
        purposes,
        privacyNoticeVersion: "1.0",
      };
    });
  } catch (error: any) {
    return { success: false, needsConsent: false, message: error?.message };
  }
}

export async function submitParentLoginConsentForActor(input: {
  consents: Array<{ studentId: string; purposeId: string; granted: boolean }>;
}) {
  try {
    const session = await getCachedSession();
    if (!session?.user?.id) return { success: false, message: "Unauthorized" };
    if (!input.consents || input.consents.length === 0) {
      return { success: false, message: "No consents provided" };
    }

    const parentUserId = session.user.id;
    const schoolId = session.user.schoolId;
    if (!schoolId) return { success: false, message: "No school context found" };

    const now = new Date();
    const reqCtx = getClientRequestContext();
    const isAdmin = ADMIN_PREVIEW_ROLES.includes(session.user.role);
    let recordedCount = 0;

    await withTenant(schoolId, async (tx) => {
      for (const item of input.consents) {
        const student = await tx.query.students.findFirst({
          where: and(
            eq(students.id, item.studentId),
            eq(students.schoolId, schoolId),
          ),
        });
        if (!student) continue;

        if (!isAdmin && student.primaryParentUserId !== parentUserId) {
          const familyLink = await tx.query.studentFamilyMembers.findFirst({
            where: and(
              eq(studentFamilyMembers.studentId, student.id),
              eq(studentFamilyMembers.userId, parentUserId),
            ),
          });
          if (!familyLink) continue;
        }

        if (!item.granted) {
          await tx
            .update(consentRecords)
            .set({
              withdrawnAt: now,
              withdrawalReason: "Declined during parent login consent opt-in",
              processingHaltedAt: now,
            })
            .where(
              and(
                eq(consentRecords.schoolId, schoolId),
                eq(consentRecords.studentId, student.id),
                eq(consentRecords.purposeId, item.purposeId),
                isNull(consentRecords.withdrawnAt),
              ),
            );
        }

        await tx.insert(consentRecords).values({
          schoolId,
          studentId: student.id,
          parentUserId,
          purposeId: item.purposeId,
          privacyNoticeVersion: "1.0",
          granted: item.granted,
          method: "web_form",
          ipAddress: reqCtx.ipAddress,
          userAgent: reqCtx.userAgent || "Parent Companion App - Login Opt-In",
          otpVerified: false,
          grantedAt: now,
          withdrawnAt: !item.granted ? now : null,
          createdAt: now,
        });
        recordedCount++;
      }
    });

    if (recordedCount === 0) {
      return {
        success: false,
        message: "No authorized student consent records were updated.",
      };
    }
    return { success: true, count: recordedCount };
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function uploadParentStudentDocumentForActor(input: {
  studentId: string;
  documentType: string;
  s3Key: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
}) {
  try {
    const session = await getCachedSession();
    if (!session?.user?.id) return { success: false, message: "Unauthorized" };
    const schoolId = session.user.schoolId;
    if (!schoolId) return { success: false, message: "Missing school context" };
    const isAdmin = ADMIN_PREVIEW_ROLES.includes(session.user.role);

    return await withTenant(schoolId, async (tx) => {
      const student = await tx.query.students.findFirst({
        where: and(
          eq(students.id, input.studentId),
          eq(students.schoolId, schoolId),
        ),
      });
      if (!student) return { success: false, message: "Student record not found" };

      if (!isAdmin && student.primaryParentUserId !== session.user.id) {
        const familyLink = await tx.query.studentFamilyMembers.findFirst({
          where: and(
            eq(studentFamilyMembers.studentId, student.id),
            eq(studentFamilyMembers.userId, session.user.id),
          ),
        });
        if (!familyLink) {
          return {
            success: false,
            message: "Forbidden: You are not authorized for this student",
          };
        }
      }

      await tx.insert(studentDocuments).values({
        studentId: student.id,
        schoolId,
        documentType: input.documentType,
        s3Key: input.s3Key,
        originalFileName: input.fileName,
        mimeType: input.mimeType,
        fileSizeBytes: input.fileSizeBytes,
        uploadedById: session.user.id,
        isVerified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return { success: true };
    });
  } catch (error: any) {
    return { success: false, message: error?.message };
  }
}

export async function fetchParentStudentDocumentsForActor(studentId?: string) {
  try {
    const session = await getCachedSession();
    if (!session?.user?.id) {
      return { success: false, message: "Unauthorized", students: [], documents: [] };
    }
    const parentUserId = session.user.id;
    const isAdmin = ADMIN_PREVIEW_ROLES.includes(session.user.role);
    const schoolId = session.user.schoolId;
    if (!schoolId) {
      return {
        success: false,
        message: "School context required",
        students: [],
        documents: [],
      };
    }

    const myWards = await resolveParentWards(
      { role: session.user.role, userId: parentUserId },
      schoolId,
      studentId,
    );
    const studentsFormatted = myWards.map((s) => ({
      id: s.id,
      admissionNumber: s.admissionNumber,
      displayName: s.fullName,
    }));

    const targetStudentId = studentId || myWards[0]?.id;
    if (!targetStudentId) {
      return { success: true, students: [], documents: [] };
    }

    const targetStudent = myWards.find((s) => s.id === targetStudentId);
    if (!targetStudent && !isAdmin) {
      return {
        success: false,
        message: "Unauthorized access to student documents",
        students: studentsFormatted,
        documents: [],
      };
    }

    return await withTenant(schoolId, async (tx) => {
      const docs = await tx.query.studentDocuments.findMany({
        where: and(
          eq(studentDocuments.studentId, targetStudentId),
          eq(studentDocuments.schoolId, schoolId),
        ),
        orderBy: (t: any, { desc: descFn }: any) => [descFn(t.createdAt)],
      });
      return {
        success: true,
        students: studentsFormatted,
        selectedStudentId: targetStudentId,
        documents: docs.map((d: any) => ({
          id: d.id,
          documentType: d.documentType,
          originalFileName: d.originalFileName,
          mimeType: d.mimeType,
          fileSizeBytes: d.fileSizeBytes,
          isVerified: d.isVerified,
          createdAt: d.createdAt,
        })),
      };
    });
  } catch (error: any) {
    return {
      success: false,
      message: error?.message,
      students: [],
      documents: [],
    };
  }
}
