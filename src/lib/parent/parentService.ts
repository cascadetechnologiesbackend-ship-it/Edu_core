import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import {
  classes,
  events,
  feeInstallmentPlans,
  feeInvoices,
  feePayments,
  feeQueries,
  gpsPings,
  noticeAcknowledgments,
  notices,
  parentFeedCards,
  parentTeacherMessages,
  paymentGatewayLogs,
  persons,
  profileChangeRequests,
  ptmBookings,
  ptmEvents,
  ptmSlots,
  reportCards,
  roles,
  routeStops,
  routes,
  sections,
  staff,
  stopChangeRequests,
  studentAttendance,
  studentBusPasses,
  studentDocumentRequests,
  studentDocuments,
  studentFamilyMembers,
  studentLeaveRequests,
  students,
  userRoles,
  users,
  vehicles,
} from "@schoolmitra/database/schema";
import { decryptData, encryptData } from "@/lib/encryption";
import {
  calculatePaymentAllocation,
  type InvoiceAllocationTarget,
} from "@/lib/feeAllocationEngine";
import { assembleAcademicSnapshot } from "@/lib/parentEventEngine/academicSnapshotAssembler";
import {
  computeBusTracking,
  isInsideCommuteWindow,
} from "@/lib/parentEventEngine/busEta";
import {
  deriveParentFeed,
  mergeMultiWardFeeds,
} from "@/lib/parentEventEngine/deriveParentFeed";
import {
  formatProfileChangeSummary,
  validateDocumentUpload,
  validateProfileChangePayload,
} from "@/lib/parentEventEngine/documentProfileEngine";
import { syncParentFeedCards } from "@/lib/parentEventEngine/feedPersistence";
import { dispatchParentNotification } from "@/lib/parentEventEngine/notificationMatrix";
import {
  resolveParentWards,
  type ParentWard,
} from "@/lib/parentEventEngine/resolveParentWards";
import type {
  AttendanceSnapshot,
  BusPassSnapshot,
  DerivedFeedCard,
  FeeQuerySnapshot,
  GpsPingSnapshot,
  HomeworkSnapshot,
  InvoiceSnapshot,
  LeaveRequestSnapshot,
  NoticeSnapshot,
  ParentDataSnapshot,
  ReportCardSnapshot,
  RouteStopSnapshot,
  UnreadMessageSnapshot,
  UpcomingEventSnapshot,
  WeeklyDigestSnapshot,
} from "@/lib/parentEventEngine/types";
import { scanContentForPII } from "@/lib/pii/scanEnforcement";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { withTenant } from "@/lib/tenant";
import { calculateAttendanceMetrics } from "@/lib/utils";

const PARENT_ALLOWED_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "PARENT",
] as const;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeDecrypt(val?: string | null, fallback = ""): string {
  if (!val) return fallback;
  try {
    return decryptData(val) || fallback;
  } catch {
    return val;
  }
}

async function isParentAuthorizedForStudent(
  tx: any,
  schoolId: string,
  userId: string,
  role: string,
  studentId: string,
): Promise<{ exists: boolean; authorized: boolean }> {
  const student = await tx.query.students.findFirst({
    where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
    columns: { id: true, primaryParentUserId: true },
  });
  if (!student) {
    return { exists: false, authorized: false };
  }
  if (role !== "PARENT") {
    return { exists: true, authorized: true };
  }
  if (student.primaryParentUserId === userId) {
    return { exists: true, authorized: true };
  }
  const familyLink = await tx.query.studentFamilyMembers.findFirst({
    where: and(
      eq(studentFamilyMembers.studentId, studentId),
      eq(studentFamilyMembers.userId, userId),
    ),
    columns: { id: true },
  });
  return { exists: true, authorized: Boolean(familyLink) };
}

function normalizePersistedFeedCard(
  row: typeof parentFeedCards.$inferSelect,
  wardName?: string,
): DerivedFeedCard {
  const payloadObj =
    row.payload && typeof row.payload === "object"
      ? (row.payload as Record<string, any>)
      : {};
  return {
    id: row.id,
    studentId: row.studentId,
    cardType: row.cardType as DerivedFeedCard["cardType"],
    tier: row.tier as DerivedFeedCard["tier"],
    priority: row.priority,
    title: row.title as { en: string; hi: string },
    summary: row.summary as { en: string; hi: string },
    payload: payloadObj,
    activatedAt: row.activatedAt,
    expiresAt: row.expiresAt,
    wardName:
      wardName ??
      (typeof payloadObj.wardName === "string" ? payloadObj.wardName : undefined),
    isPinned:
      typeof payloadObj.isPinned === "boolean"
        ? payloadObj.isPinned
        : row.tier === "T1_action_required",
  };
}

// ─── 1. Parent Dashboard Page Data ───────────────────────────────────────────
export async function getParentDashboardDataForActor(input?: {
  studentId?: string | undefined;
  locale?: string | undefined;
}) {
  const ctx = await requireAuth(PARENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const now = new Date();

  const wards = await resolveParentWards(ctx, school.id, input?.studentId);
  if (wards.length === 0) {
    return {
      empty: true as const,
      isPreviewNonParent: ctx.role !== "PARENT",
      locale: input?.locale || "en",
    };
  }

  const availableStudents: Array<{
    id: string;
    name: string;
    className: string;
    sectionName: string;
    admissionNumber: string;
    avatarUrl: string | null;
    classTeacherName: string | null | undefined;
    classTeacherDesignation: string | null | undefined;
    attendanceRate?: number | undefined;
  }> = wards.map((w) => ({
    id: w.id,
    name: w.fullName,
    className: w.className || "Class",
    sectionName: w.sectionName || "",
    admissionNumber: w.admissionNumber,
    avatarUrl: w.photoS3Key,
    classTeacherName: w.classTeacherName,
    classTeacherDesignation: w.classTeacherDesignation,
  }));

  const selectedStudentId = input?.studentId || wards[0]!.id;
  const currentStudentRow =
    wards.find((s) => s.id === selectedStudentId) || wards[0]!;
  const currentStudent = availableStudents.find(
    (s) => s.id === currentStudentRow.id,
  )!;

  async function fetchStudentSnapshot(
    tx: any,
    targetStudentRow: ParentWard,
    studentDisplayName: string,
  ): Promise<{ snapshot: ParentDataSnapshot; attendanceRate30d: number }> {
    const cutoff30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const attRows = await tx.query.studentAttendance.findMany({
      where: and(
        eq(studentAttendance.studentId, targetStudentRow.id),
        gte(studentAttendance.attendanceDate, cutoff30d),
      ),
      orderBy: [desc(studentAttendance.attendanceDate)],
    });

    const todayStr = now.toISOString().split("T")[0]!;
    const todayAtt = attRows.find(
      (r: any) =>
        new Date(r.attendanceDate).toISOString().split("T")[0] === todayStr,
    );

    const attendanceToday: AttendanceSnapshot | undefined = todayAtt
      ? {
          status: todayAtt.status as any,
          markedAt: todayAtt.createdAt || now,
          remarks: todayAtt.remarks,
        }
      : undefined;

    const attMetrics = calculateAttendanceMetrics(attRows);
    const attRate = attMetrics.rateRatio;

    const feeTermNames: Record<string, string> = {
      MONTHLY: "Monthly Fee",
      QUARTERLY: "Quarterly Fee",
      HALF_YEARLY: "Half-Yearly Fee",
      ANNUAL: "Annual Fee",
      ONE_TIME: "One-Time Fee",
    };

    const invRows = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.studentId, targetStudentRow.id),
        eq(feeInvoices.schoolId, school.id),
      ),
      orderBy: [desc(feeInvoices.dueDate)],
    });
    const invoiceIds = invRows.map((i: any) => i.id);

    const [recentPayments, recentLogs] =
      invoiceIds.length > 0
        ? await Promise.all([
            tx.query.feePayments.findMany({
              where: and(
                eq(feePayments.schoolId, school.id),
                inArray(feePayments.feeInvoiceId, invoiceIds),
              ),
              orderBy: [
                desc(feePayments.paymentDate),
                desc(feePayments.createdAt),
              ],
            }),
            tx.query.paymentGatewayLogs.findMany({
              where: and(
                eq(paymentGatewayLogs.schoolId, school.id),
                inArray(paymentGatewayLogs.feeInvoiceId, invoiceIds),
                eq(paymentGatewayLogs.status, "PAID"),
              ),
              orderBy: [
                desc(paymentGatewayLogs.updatedAt),
                desc(paymentGatewayLogs.createdAt),
              ],
            }),
          ])
        : [[], []];

    const paymentByInvoice = new Map<
      string,
      { status: string; paidAt: Date | string; amount?: number; receiptNumber?: string }
    >();
    for (const p of recentPayments) {
      if (!paymentByInvoice.has(p.feeInvoiceId)) {
        paymentByInvoice.set(p.feeInvoiceId, {
          status: "PAID",
          paidAt: p.paymentDate || p.createdAt,
          amount: Number(p.amountPaid || 0),
          ...(p.receiptNumber ? { receiptNumber: p.receiptNumber } : {}),
        });
      }
    }
    for (const l of recentLogs) {
      if (l.feeInvoiceId && !paymentByInvoice.has(l.feeInvoiceId)) {
        paymentByInvoice.set(l.feeInvoiceId, {
          status: "PAID",
          paidAt: l.updatedAt || l.createdAt,
          amount: Number(l.amount || 0),
          ...(l.gatewayPaymentId ? { receiptNumber: l.gatewayPaymentId } : {}),
        });
      }
    }

    const invoiceSnaps: InvoiceSnapshot[] = invRows.map((inv: any) => {
      const lastPayment = paymentByInvoice.get(inv.id);
      return {
        id: inv.id,
        termName: (inv.term && feeTermNames[inv.term]) || "School Term",
        status: inv.status as any,
        dueDate: inv.dueDate,
        balanceAmount: Number(inv.balanceAmount || 0),
        lateFeeAmount: Number(inv.lateFeeAmount || 0),
        reminderSentFlags: {
          d7: Boolean(inv.reminderSentD7),
          d15: Boolean(inv.reminderSentD15),
          d30: Boolean(inv.reminderSentD30),
        },
        ...(lastPayment ? { lastPayment } : {}),
      };
    });

    const academicSnapshot = await assembleAcademicSnapshot(tx, {
      schoolId: school.id,
      studentId: targetStudentRow.id,
      currentClassId: targetStudentRow.currentClassId,
      currentSectionId: targetStudentRow.currentSectionId,
      now,
    });
    const homeworkSnaps: HomeworkSnapshot[] = academicSnapshot.homework;

    const [rcRows, existingRcCard] = await Promise.all([
      tx.query.reportCards.findMany({
        where: and(
          eq(reportCards.studentId, targetStudentRow.id),
          eq(reportCards.schoolId, school.id),
          isNotNull(reportCards.generatedAt),
        ),
        orderBy: [desc(reportCards.generatedAt)],
        limit: 2,
      }),
      tx.query.parentFeedCards.findFirst({
        where: and(
          eq(parentFeedCards.studentId, targetStudentRow.id),
          eq(parentFeedCards.cardType, "ReportCardCard"),
        ),
      }),
    ]);

    let viewedTimestamp: Date | undefined;
    if (existingRcCard?.dismissedAt) {
      viewedTimestamp = existingRcCard.dismissedAt;
    } else if (existingRcCard && (existingRcCard.payload as any)?.viewedAt) {
      viewedTimestamp = new Date((existingRcCard.payload as any).viewedAt);
    }

    const prevAverage =
      rcRows.length > 1 && rcRows[1]
        ? Number((rcRows[1].gradeData as any)?.percentage || 0)
        : null;

    const reportCardSnaps: ReportCardSnapshot[] = [];
    if (rcRows.length > 0 && rcRows[0]) {
      const latestRc = rcRows[0];
      reportCardSnaps.push({
        id: latestRc.id,
        termName: "Term Report",
        publishedAt: latestRc.generatedAt || latestRc.createdAt || now,
        averageScore: Number((latestRc.gradeData as any)?.percentage || 0),
        previousAverageScore: prevAverage,
        ...(viewedTimestamp ? { viewedAt: viewedTimestamp } : {}),
      });
    }

    const bp = await tx.query.studentBusPasses.findFirst({
      where: and(
        eq(studentBusPasses.studentId, targetStudentRow.id),
        eq(studentBusPasses.schoolId, school.id),
        eq(studentBusPasses.isActive, true),
      ),
    });

    let busPassSnap: BusPassSnapshot | undefined;
    let routeStopsSnap: RouteStopSnapshot[] = [];
    let latestBusPingSnap: GpsPingSnapshot | undefined;

    if (bp) {
      const [stops, routeRow] = await Promise.all([
        tx.query.routeStops.findMany({
          where: and(
            eq(routeStops.routeId, bp.routeId),
            eq(routeStops.schoolId, school.id),
          ),
          orderBy: (t: any, { asc: ascFn }: any) => [ascFn(t.stopOrder)],
        }),
        tx.query.routes.findFirst({
          where: and(eq(routes.id, bp.routeId), eq(routes.schoolId, school.id)),
        }),
      ]);

      const myStop = stops.find((s: any) => s.id === bp.routeStopId);
      const stopCoords =
        myStop?.gpsLatitude && myStop?.gpsLongitude
          ? {
              lat: Number(myStop.gpsLatitude),
              lng: Number(myStop.gpsLongitude),
            }
          : undefined;

      busPassSnap = {
        isActive: true,
        routeId: bp.routeId,
        routeName: routeRow?.routeName || "School Bus Route",
        stopId: bp.routeStopId,
        stopName: myStop?.stopName || "Bus Stop",
        stopOrder: myStop?.stopOrder ?? 1,
        ...(stopCoords ? { stopCoords } : {}),
      };

      routeStopsSnap = stops.map((s: any) => ({
        id: s.id,
        stopOrder: s.stopOrder,
        lat: Number(s.gpsLatitude || 0),
        lng: Number(s.gpsLongitude || 0),
        name: s.stopName,
        ...(s.estimatedArrivalTime ? { estimatedTime: s.estimatedArrivalTime } : {}),
      }));

      if (routeRow?.vehicleId) {
        const pingRow = await tx.query.gpsPings.findFirst({
          where: eq(gpsPings.vehicleId, routeRow.vehicleId),
          orderBy: [desc(gpsPings.recordedAt)],
        });
        if (pingRow) {
          latestBusPingSnap = {
            lat: Number(pingRow.latitude),
            lng: Number(pingRow.longitude),
            speed: Number(pingRow.speed || 0),
            recordedAt: pingRow.recordedAt,
          };
        }
      }
    }

    const cutoff72h = new Date(now.getTime() - 72 * 60 * 60 * 1000);
    const [noticeRows, ackRows] = await Promise.all([
      tx.query.notices.findMany({
        where: and(
          eq(notices.schoolId, school.id),
          or(gte(notices.publishedAt, cutoff72h), eq(notices.isPinned, true)),
          or(isNull(notices.expiresAt), gt(notices.expiresAt, now)),
        ),
        orderBy: [desc(notices.isPinned), desc(notices.publishedAt)],
        limit: 5,
      }),
      tx.query.noticeAcknowledgments.findMany({
        where: and(
          eq(noticeAcknowledgments.schoolId, school.id),
          eq(noticeAcknowledgments.parentUserId, ctx.userId),
        ),
      }),
    ]);

    const ackMap = new Map<string, Date>();
    for (const a of ackRows) ackMap.set(a.noticeId, a.acknowledgedAt);

    const noticeSnaps: NoticeSnapshot[] = noticeRows.map((n: any) => ({
      id: n.id,
      title: n.title,
      contentPreview: n.content?.slice(0, 100) || "",
      publishedAt: n.publishedAt || now,
      isPinned: Boolean(n.isPinned),
      requiresAcknowledgment: Boolean(n.requiresAcknowledgment),
      acknowledgedAt: ackMap.get(n.id) || null,
      ...(n.expiresAt ? { expiresAt: n.expiresAt } : {}),
    }));

    const eventCutoff7d = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const eventRows = await tx.query.events.findMany({
      where: and(
        eq(events.schoolId, school.id),
        gte(events.startDate, now),
        lte(events.startDate, eventCutoff7d),
      ),
      orderBy: [asc(events.startDate)],
      limit: 3,
    });

    const eventSnaps: UpcomingEventSnapshot[] = [];
    for (const e of eventRows) {
      if (e.eventType === "PTM") {
        const ptmEventRow = await tx.query.ptmEvents.findFirst({
          where: and(
            eq(ptmEvents.eventId, e.id),
            eq(ptmEvents.schoolId, school.id),
            or(
              isNull(ptmEvents.classId),
              targetStudentRow.currentClassId
                ? eq(ptmEvents.classId, targetStudentRow.currentClassId)
                : undefined,
            ),
          ),
        });
        let ptmBookingSnap: UpcomingEventSnapshot["booking"] = null;
        let bookingWindowSnap: UpcomingEventSnapshot["bookingWindow"] = null;
        if (ptmEventRow) {
          bookingWindowSnap = {
            opensAt: ptmEventRow.bookingOpensAt,
            closesAt: ptmEventRow.bookingClosesAt,
            isOpen:
              now >= ptmEventRow.bookingOpensAt &&
              now <= ptmEventRow.bookingClosesAt,
          };
          const [activeBooking] = await tx
            .select({
              id: ptmBookings.id,
              slotId: ptmBookings.slotId,
              status: ptmBookings.status,
              teacherNote: ptmBookings.teacherNote,
              startAt: ptmSlots.startAt,
              endAt: ptmSlots.endAt,
              teacherFirstNameEncrypted: staff.firstNameEncrypted,
              teacherLastNameEncrypted: staff.lastNameEncrypted,
            })
            .from(ptmBookings)
            .innerJoin(ptmSlots, eq(ptmBookings.slotId, ptmSlots.id))
            .leftJoin(staff, eq(ptmSlots.teacherUserId, staff.userId))
            .where(
              and(
                eq(ptmBookings.ptmEventId, ptmEventRow.id),
                eq(ptmBookings.studentId, targetStudentRow.id),
                eq(ptmBookings.schoolId, school.id),
                eq(ptmBookings.status, "BOOKED"),
              ),
            )
            .limit(1);

          if (activeBooking) {
            const full = `${safeDecrypt(activeBooking.teacherFirstNameEncrypted)} ${safeDecrypt(activeBooking.teacherLastNameEncrypted)}`.trim();
            ptmBookingSnap = {
              id: activeBooking.id,
              slotId: activeBooking.slotId,
              startAt: activeBooking.startAt,
              endAt: activeBooking.endAt,
              status: activeBooking.status as "BOOKED",
              teacherName: full || "Class Teacher",
              teacherNote: activeBooking.teacherNote,
            };
          }
        }
        eventSnaps.push({
          id: e.id,
          title: e.title,
          eventType: e.eventType,
          startDate: e.startDate,
          endDate: e.endDate,
          venue: ptmEventRow?.venue || e.description,
          ptmEventId: ptmEventRow?.id || null,
          bookingWindow: bookingWindowSnap,
          booking: ptmBookingSnap,
        });
      } else {
        eventSnaps.push({
          id: e.id,
          title: e.title,
          eventType: e.eventType,
          startDate: e.startDate,
          endDate: e.endDate,
          venue: e.description,
        });
      }
    }

    let unreadMessageSnaps: UnreadMessageSnapshot[] = [];
    if (ctx.role === "PARENT") {
      const msgRows = await tx.query.parentTeacherMessages.findMany({
        where: and(
          eq(parentTeacherMessages.schoolId, school.id),
          eq(parentTeacherMessages.studentId, targetStudentRow.id),
          eq(parentTeacherMessages.recipientUserId, ctx.userId),
          eq(parentTeacherMessages.isRead, false),
        ),
        orderBy: [desc(parentTeacherMessages.createdAt)],
        limit: 3,
      });
      const teacherUserIds: string[] = Array.from(
        new Set(
          msgRows
            .map((m: any) => m.senderUserId)
            .filter((id: any): id is string => typeof id === "string" && id.length > 0),
        ),
      );
      const staffProfiles =
        teacherUserIds.length > 0
          ? await tx.query.staff.findMany({
              where: and(
                eq(staff.schoolId, school.id),
                inArray(staff.userId, teacherUserIds),
              ),
            })
          : [];
      const staffNameMap = new Map<string, string>();
      for (const s of staffProfiles) {
        if (s.userId) {
          const fullName = `${safeDecrypt(s.firstNameEncrypted)} ${safeDecrypt(s.lastNameEncrypted)}`.trim();
          if (fullName) staffNameMap.set(s.userId, fullName);
        }
      }
      unreadMessageSnaps = msgRows.map((m: any) => ({
        threadId: m.parentMessageId || m.id,
        teacherName:
          (m.senderUserId && staffNameMap.get(m.senderUserId)) || "Class Teacher",
        lastMessagePreview: m.content?.slice(0, 80) || "",
        sentAt: m.createdAt,
      }));
    }

    const [leaveRows, fqRows] = await Promise.all([
      tx.query.studentLeaveRequests.findMany({
        where: and(
          eq(studentLeaveRequests.schoolId, school.id),
          eq(studentLeaveRequests.studentId, targetStudentRow.id),
        ),
        orderBy: [desc(studentLeaveRequests.createdAt)],
        limit: 5,
      }),
      tx.query.feeQueries.findMany({
        where: and(
          eq(feeQueries.schoolId, school.id),
          eq(feeQueries.studentId, targetStudentRow.id),
        ),
        orderBy: [desc(feeQueries.createdAt)],
        limit: 5,
      }),
    ]);

    const leaveRequestSnaps: LeaveRequestSnapshot[] = leaveRows.map((lr: any) => ({
      id: lr.id,
      leaveType: lr.leaveType,
      startDate: lr.startDate,
      endDate: lr.endDate,
      reason: lr.reason,
      status: lr.status,
      decidedAt: lr.decidedAt,
      decisionNote: lr.decisionNote,
    }));

    const fqResponderIds = Array.from(
      new Set(fqRows.map((q: any) => q.answeredByUserId).filter(Boolean) as string[]),
    );
    const fqResponders =
      fqResponderIds.length > 0
        ? await tx.query.users.findMany({
            where: and(
              eq(users.schoolId, school.id),
              inArray(users.id, fqResponderIds),
            ),
          })
        : [];
    const fqResponderMap = new Map<string, string>();
    for (const u of fqResponders) {
      fqResponderMap.set(u.id, u.email || "School Staff");
    }

    const feeQuerySnaps: FeeQuerySnapshot[] = fqRows.map((fq: any) => ({
      id: fq.id,
      invoiceId: fq.invoiceId,
      category: fq.category,
      message: fq.message,
      status: fq.status,
      createdAt: fq.createdAt,
      answer: fq.answer,
      answeredAt: fq.answeredAt,
      escalatedAt: fq.escalatedAt,
      answeredByName: fq.answeredByUserId
        ? fqResponderMap.get(fq.answeredByUserId) || null
        : null,
      termName:
        invoiceSnaps.find((inv) => inv.id === fq.invoiceId)?.termName ||
        "School Fee",
    }));

    let weeklyDigestSnap: WeeklyDigestSnapshot | undefined;
    const dayOfWeek = now.getDay();
    const hour = now.getHours();
    if ((dayOfWeek === 1 && hour >= 8) || dayOfWeek === 2) {
      const diffDays = dayOfWeek - 1 + 7;
      const lastMon = new Date(now);
      lastMon.setDate(now.getDate() - diffDays);
      const lastSun = new Date(lastMon);
      lastSun.setDate(lastMon.getDate() + 6);
      const weekLabel = `${lastMon.toLocaleDateString("en-IN", { month: "short", day: "numeric" })} - ${lastSun.toLocaleDateString("en-IN", { month: "short", day: "numeric" })}`;
      const gradedCount = homeworkSnaps.filter((h) => Boolean(h.submission?.grade)).length;
      const hasOverdue = invoiceSnaps.some((i) => i.status === "OVERDUE");
      const dueSoonInv = invoiceSnaps.find(
        (i) => i.status === "PENDING" || i.status === "PARTIAL",
      );
      const balanceAmount = invoiceSnaps.reduce(
        (sum, inv) => sum + (inv.balanceAmount || 0),
        0,
      );
      weeklyDigestSnap = {
        weekLabel,
        attendanceDays: Math.min(5, Math.round((attRate || 1) * 5)),
        totalSchoolDays: 5,
        homeworkGradedCount: gradedCount,
        feesStatus: hasOverdue ? "OVERDUE" : dueSoonInv ? "DUE_SOON" : "UP_TO_DATE",
        balanceAmount: balanceAmount > 0 ? balanceAmount : undefined,
        upcomingEventsCount: eventSnaps.length,
        upcomingEventSummary: eventSnaps[0]?.title || undefined,
      };
    }

    const snapshot: ParentDataSnapshot = {
      studentName: studentDisplayName,
      attendanceToday,
      invoices: invoiceSnaps,
      homework: homeworkSnaps,
      classwork: academicSnapshot.classwork,
      syllabusCoverage: academicSnapshot.syllabusCoverage,
      curriculumProgress: academicSnapshot.curriculumProgress,
      upcomingAssessments: academicSnapshot.upcomingAssessments,
      reportCards: reportCardSnaps,
      busPass: busPassSnap,
      routeStops: routeStopsSnap,
      latestBusPing: latestBusPingSnap,
      notices: noticeSnaps,
      upcomingEvents: eventSnaps,
      unreadMessages: unreadMessageSnaps,
      leaveRequests: leaveRequestSnaps,
      feeQueries: feeQuerySnaps,
      weeklyDigest: weeklyDigestSnap,
    };

    return { snapshot, attendanceRate30d: attRate };
  }

  let initialCards: DerivedFeedCard[] = [];
  const isAllWards = selectedStudentId === "all" && wards.length > 1;

  await withTenant(school.id, async (tx) => {
    if (isAllWards) {
      const wardFeeds = [];
      for (const row of wards) {
        const wardOpt = availableStudents.find((s) => s.id === row.id)!;
        const wardName = wardOpt.name.split(" ")[0] || "Child";
        const { snapshot, attendanceRate30d } = await fetchStudentSnapshot(
          tx,
          row,
          wardOpt.name,
        );
        wardOpt.attendanceRate = attendanceRate30d;
        const cards = deriveParentFeed(row.id, now, snapshot, { wardName });
        await syncParentFeedCards(school.id, row.id, cards, tx);
        wardFeeds.push({ studentId: row.id, wardName, cards });
      }
      initialCards = mergeMultiWardFeeds(wardFeeds, now);
    } else {
      const wardOpt = availableStudents.find((s) => s.id === currentStudentRow.id)!;
      const rawWardName =
        availableStudents.length > 1 ? wardOpt.name.split(" ")[0] : undefined;
      const { snapshot, attendanceRate30d } = await fetchStudentSnapshot(
        tx,
        currentStudentRow,
        wardOpt.name,
      );
      wardOpt.attendanceRate = attendanceRate30d;
      initialCards = deriveParentFeed(
        currentStudentRow.id,
        now,
        snapshot,
        rawWardName ? { wardName: rawWardName } : undefined,
      );
      await syncParentFeedCards(school.id, currentStudentRow.id, initialCards, tx);
    }
  });

  const displayStudent = isAllWards
    ? {
        id: "all",
        name: input?.locale === "hi" ? "सभी बच्चे" : "All Children",
        className: `${availableStudents.length} Students`,
        sectionName: "",
        admissionNumber: "MULTI",
        attendanceRate:
          availableStudents.length > 0
            ? availableStudents.reduce(
                (sum, s) => sum + (s.attendanceRate ?? 1),
                0,
              ) / availableStudents.length
            : undefined,
      }
    : currentStudent;

  return {
    empty: false as const,
    initialCards,
    currentStudent: displayStudent,
    availableStudents,
    locale: input?.locale || "en",
    tenantScope: { schoolId: school.id, userId: ctx.userId, role: ctx.role },
  };
}

// ─── 2. Parent Feed REST Endpoints (/api/parent/feed) ────────────────────────
export async function getParentFeedForActor(studentIdParam?: string | null) {
  const ctx = await requireAuth(PARENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  const studentId = studentIdParam?.trim() || null;

  if (!studentId || (studentId !== "all" && !UUID_REGEX.test(studentId))) {
    return { status: 400 as const, error: "Valid studentId is required" };
  }

  const now = new Date();
  return await withTenant(school.id, async (tx) => {
    if (studentId === "all") {
      if (ctx.role !== "PARENT") {
        return {
          status: 400 as const,
          error: "studentId=all is restricted to parent accounts",
        };
      }
      const wards = await resolveParentWards(
        { role: ctx.role, userId: ctx.userId },
        school.id,
        null,
        tx,
      );
      if (wards.length === 0) {
        return { status: 200 as const, cards: [] as DerivedFeedCard[] };
      }
      const wardIds = wards.map((w) => w.id);
      const wardFirstNameById = new Map(
        wards.map((w) => [w.id, w.fullName.split(" ")[0] || w.firstName || "Child"]),
      );
      const rows = await tx.query.parentFeedCards.findMany({
        where: and(
          inArray(parentFeedCards.studentId, wardIds),
          gt(parentFeedCards.expiresAt, now),
          isNull(parentFeedCards.dismissedAt),
        ),
        orderBy: [
          asc(parentFeedCards.tier),
          desc(parentFeedCards.priority),
          desc(parentFeedCards.activatedAt),
        ],
      });
      const grouped = wards.map((w) => ({
        studentId: w.id,
        wardName: wardFirstNameById.get(w.id),
        cards: rows
          .filter((r) => r.studentId === w.id)
          .map((r) => normalizePersistedFeedCard(r, wardFirstNameById.get(w.id))),
      }));
      return { status: 200 as const, cards: mergeMultiWardFeeds(grouped, now) };
    }

    if (ctx.role === "PARENT") {
      const check = await isParentAuthorizedForStudent(
        tx,
        school.id,
        ctx.userId,
        ctx.role,
        studentId,
      );
      if (!check.exists) return { status: 404 as const, error: "Student not found" };
      if (!check.authorized) {
        return { status: 403 as const, error: "Access denied to this student record" };
      }
    } else {
      const student = await tx.query.students.findFirst({
        where: and(eq(students.id, studentId), eq(students.schoolId, school.id)),
        columns: { id: true },
      });
      if (!student) return { status: 404 as const, error: "Student not found" };
    }

    const rows = await tx.query.parentFeedCards.findMany({
      where: and(
        eq(parentFeedCards.studentId, studentId),
        gt(parentFeedCards.expiresAt, now),
        isNull(parentFeedCards.dismissedAt),
      ),
      orderBy: [
        asc(parentFeedCards.tier),
        desc(parentFeedCards.priority),
        desc(parentFeedCards.activatedAt),
      ],
    });
    return {
      status: 200 as const,
      cards: rows.map((r) => normalizePersistedFeedCard(r)),
    };
  });
}

export async function dismissParentFeedCardForActor(input: {
  studentId?: string;
  cardId?: string;
  cardType?: string;
}) {
  const ctx = await requireAuth(PARENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);
  if (!input.studentId) {
    return { status: 400 as const, error: "studentId is required" };
  }

  const now = new Date();
  return await withTenant(school.id, async (tx) => {
    const check = await isParentAuthorizedForStudent(
      tx,
      school.id,
      ctx.userId,
      ctx.role,
      input.studentId!,
    );
    if (!check.exists) return { status: 404 as const, error: "Student not found" };
    if (!check.authorized) {
      return { status: 403 as const, error: "Access denied to this student record" };
    }

    const condition = input.cardType
      ? and(
          eq(parentFeedCards.studentId, input.studentId!),
          eq(parentFeedCards.cardType, input.cardType),
        )
      : input.cardId
        ? and(
            eq(parentFeedCards.studentId, input.studentId!),
            eq(parentFeedCards.id, input.cardId),
          )
        : null;

    if (condition) {
      await tx
        .update(parentFeedCards)
        .set({
          dismissedAt: now,
          payload: sql`jsonb_set(COALESCE(${parentFeedCards.payload}, '{}'::jsonb), '{viewedAt}', ${JSON.stringify(now.toISOString())}::jsonb)`,
          updatedAt: now,
        })
        .where(condition);
    }

    return { status: 200 as const, success: true, timestamp: now };
  });
}

// ─── 3. Parent Bus Tracking (/api/parent/bus) ────────────────────────────────
export async function getParentBusTrackingForActor(
  requestedStudentIdParam?: string | null,
) {
  const ctx = await requireAuth();
  const school = await requireSchool(ctx);
  const requestedStudentId = requestedStudentIdParam?.trim() || null;

  if (!requestedStudentId && ctx.role !== "PARENT") {
    return { status: 400 as const, error: "studentId is required" };
  }

  const now = new Date();
  const isCommute = isInsideCommuteWindow(now);

  return await withTenant(school.id, async (tx) => {
    let targetStudentId = requestedStudentId;

    if (!targetStudentId) {
      const wards = await resolveParentWards(
        { role: ctx.role, userId: ctx.userId },
        school.id,
        null,
        tx,
      );
      if (wards.length === 0) {
        return { status: 404 as const, error: "Student not found" };
      }
      targetStudentId = wards[0]!.id;
    } else {
      const check = await isParentAuthorizedForStudent(
        tx,
        school.id,
        ctx.userId,
        ctx.role,
        targetStudentId,
      );
      if (!check.exists) return { status: 404 as const, error: "Student not found" };
      if (!check.authorized) {
        return {
          status: 403 as const,
          error: "Access denied to this student record",
        };
      }
    }

    const pass = await tx.query.studentBusPasses.findFirst({
      where: and(
        eq(studentBusPasses.studentId, targetStudentId),
        eq(studentBusPasses.schoolId, school.id),
        eq(studentBusPasses.isActive, true),
      ),
    });

    if (!pass) {
      return { status: 200 as const, data: { hasBusPass: false } };
    }

    const [route, stops] = await Promise.all([
      tx.query.routes.findFirst({
        where: and(eq(routes.id, pass.routeId), eq(routes.schoolId, school.id)),
      }),
      tx.query.routeStops.findMany({
        where: and(
          eq(routeStops.routeId, pass.routeId),
          eq(routeStops.schoolId, school.id),
        ),
        orderBy: (t, { asc: ascFn }) => [ascFn(t.stopOrder)],
      }),
    ]);

    let vehicle: any = null;
    let latestPing: any = null;
    if (route?.vehicleId) {
      vehicle = await tx.query.vehicles.findFirst({
        where: and(eq(vehicles.id, route.vehicleId), eq(vehicles.schoolId, school.id)),
      });
      if (isCommute) {
        latestPing = await tx.query.gpsPings.findFirst({
          where: eq(gpsPings.vehicleId, route.vehicleId),
          orderBy: [desc(gpsPings.recordedAt)],
        });
      }
    }

    const mappedStops = stops.map((s) => ({
      id: s.id,
      stopOrder: s.stopOrder,
      lat: s.gpsLatitude ? Number(s.gpsLatitude) : 0,
      lng: s.gpsLongitude ? Number(s.gpsLongitude) : 0,
      name: s.stopName,
      estimatedTime: s.estimatedArrivalTime || undefined,
    }));

    let tracking: any = null;
    if (isCommute) {
      const pingSnapshot = latestPing
        ? {
            lat: Number(latestPing.latitude),
            lng: Number(latestPing.longitude),
            speed: Number(latestPing.speed || 0),
            recordedAt: latestPing.recordedAt,
          }
        : null;
      tracking = computeBusTracking(pingSnapshot, mappedStops, pass.routeStopId, now);
    }

    const designatedStop = stops.find((s) => s.id === pass.routeStopId) || null;

    return {
      status: 200 as const,
      data: {
        hasBusPass: true,
        isCommuteWindow: isCommute,
        passNumber: pass.passNumber,
        designatedStop: designatedStop
          ? {
              id: designatedStop.id,
              name: designatedStop.stopName,
              stopOrder: designatedStop.stopOrder,
              lat: designatedStop.gpsLatitude ? Number(designatedStop.gpsLatitude) : null,
              lng: designatedStop.gpsLongitude ? Number(designatedStop.gpsLongitude) : null,
              scheduledTime: designatedStop.estimatedArrivalTime,
            }
          : null,
        route: route
          ? { id: route.id, name: route.routeName, code: route.routeCode }
          : null,
        vehicle: vehicle
          ? {
              id: vehicle.id,
              busNumber: vehicle.busNumber,
              capacity: vehicle.capacity,
            }
          : null,
        stops: mappedStops,
        tracking,
        latestPing:
          isCommute && latestPing
            ? {
                lat: Number(latestPing.latitude),
                lng: Number(latestPing.longitude),
                speed: Number(latestPing.speed || 0),
                recordedAt: latestPing.recordedAt,
              }
            : null,
      },
    };
  });
}

// ─── 4. Parent Fees & Profile Page Data ──────────────────────────────────────
export async function getParentFeesPageDataForActor(input?: {
  studentId?: string | undefined;
  invoiceId?: string | undefined;
}) {
  const ctx = await requireAuth(PARENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  const studentRows = await resolveParentWards(ctx, school.id, input?.studentId);
  if (studentRows.length === 0) {
    return { empty: true as const };
  }

  const selectedStudentId = input?.studentId || studentRows[0]!.id;
  const currentStudent =
    studentRows.find((s) => s.id === selectedStudentId) || studentRows[0]!;

  const { invoices, payments, queries, siblingDetails, installmentPlans } =
    await withTenant(school.id, async (tx) => {
      const [invList, payList, queryList, installmentPlanList] = await Promise.all([
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.studentId, currentStudent.id),
            eq(feeInvoices.schoolId, school.id),
          ),
          orderBy: [desc(feeInvoices.dueDate)],
        }),
        tx.query.feePayments.findMany({
          where: and(
            eq(feePayments.studentId, currentStudent.id),
            eq(feePayments.schoolId, school.id),
            eq(feePayments.isCancelled, false),
          ),
          orderBy: [desc(feePayments.paymentDate)],
        }),
        tx.query.feeQueries.findMany({
          where: and(
            eq(feeQueries.studentId, currentStudent.id),
            eq(feeQueries.schoolId, school.id),
          ),
          orderBy: [desc(feeQueries.createdAt)],
        }),
        tx.query.feeInstallmentPlans.findMany({
          where: and(
            eq(feeInstallmentPlans.studentId, currentStudent.id),
            eq(feeInstallmentPlans.schoolId, school.id),
            inArray(feeInstallmentPlans.status, ["PENDING_APPROVAL", "ACTIVE"]),
          ),
          with: { items: true },
        }),
      ]);

      const siblings: Array<{
        studentId: string;
        studentName: string;
        admissionNumber: string;
        invoiceId: string;
        invoiceNumber: string;
        termName: string;
        balanceAmount: number;
        lateFeeAmount: number;
      }> = [];

      if (studentRows.length > 1) {
        const allStudentIds = studentRows.map((s) => s.id);
        const siblingInvs = await tx.query.feeInvoices.findMany({
          where: and(
            inArray(feeInvoices.studentId, allStudentIds),
            eq(feeInvoices.schoolId, school.id),
            or(
              eq(feeInvoices.status, "PENDING"),
              eq(feeInvoices.status, "PARTIAL"),
              eq(feeInvoices.status, "OVERDUE"),
            ),
          ),
          orderBy: [asc(feeInvoices.dueDate)],
        });
        for (const s of studentRows) {
          const studentInvs = siblingInvs.filter((inv) => inv.studentId === s.id);
          const sName = s.fullName || `Student ${s.admissionNumber}`;
          for (const inv of studentInvs) {
            const balPaise = Math.round(Number(inv.balanceAmount || 0) * 100);
            const latePaise = Math.round(Number(inv.lateFeeAmount || 0) * 100);
            siblings.push({
              studentId: s.id,
              studentName: sName,
              admissionNumber: s.admissionNumber,
              invoiceId: inv.id,
              invoiceNumber: inv.invoiceNumber || "Invoice",
              termName: (inv.term as string) || "Term Fee",
              balanceAmount: balPaise / 100,
              lateFeeAmount: latePaise / 100,
            });
          }
        }
      }

      return {
        invoices: invList,
        payments: payList,
        queries: queryList,
        siblingDetails: siblings,
        installmentPlans: installmentPlanList,
      };
    });

  return {
    empty: false as const,
    studentRows,
    currentStudent,
    studentDisplayName: currentStudent.fullName,
    invoices,
    payments,
    queries,
    siblingDetails,
    installmentPlans,
  };
}

export async function getParentProfilePageDataForActor(input?: {
  studentId?: string | undefined;
}) {
  const ctx = await requireAuth(PARENT_ALLOWED_ROLES);
  const school = await requireSchool(ctx);

  const allStudents = await resolveParentWards(ctx, school.id, input?.studentId);
  if (allStudents.length === 0) {
    return { empty: true as const };
  }

  const activeStudent =
    (input?.studentId
      ? allStudents.find((s) => s.id === input.studentId)
      : null) || allStudents[0]!;

  const data = await withTenant(school.id, async (tx) => {
    let className = "Class";
    let sectionName = "Section";
    if (activeStudent.currentClassId) {
      const cls = await tx.query.classes.findFirst({
        where: eq(classes.id, activeStudent.currentClassId),
        columns: { displayName: true },
      });
      if (cls?.displayName) className = cls.displayName;
    }
    if (activeStudent.currentSectionId) {
      const sec = await tx.query.sections.findFirst({
        where: eq(sections.id, activeStudent.currentSectionId),
        columns: { name: true },
      });
      if (sec?.name) sectionName = sec.name;
    }

    const attRows = await tx.query.studentAttendance.findMany({
      where: and(
        eq(studentAttendance.schoolId, school.id),
        eq(studentAttendance.studentId, activeStudent.id),
      ),
      orderBy: [desc(studentAttendance.attendanceDate)],
      limit: 30,
    });

    const attMetrics = calculateAttendanceMetrics(attRows);
    const recentLogs = attRows.slice(0, 7).map((a) => ({
      date: new Date(a.attendanceDate).toLocaleDateString([], {
        month: "short",
        day: "numeric",
      }),
      status: a.status,
      remarks: a.remarks,
    }));

    const pass = await tx.query.studentBusPasses.findFirst({
      where: and(
        eq(studentBusPasses.schoolId, school.id),
        eq(studentBusPasses.studentId, activeStudent.id),
        eq(studentBusPasses.isActive, true),
      ),
    });

    let busPassInfo: any = null;
    if (pass) {
      const [route, stop] = await Promise.all([
        tx.query.routes.findFirst({
          where: eq(routes.id, pass.routeId),
          columns: { routeName: true },
        }),
        tx.query.routeStops.findFirst({
          where: eq(routeStops.id, pass.routeStopId),
          columns: { stopName: true, estimatedArrivalTime: true },
        }),
      ]);
      busPassInfo = {
        routeName: route?.routeName || "Route",
        stopName: stop?.stopName || "Designated Stop",
        scheduledTime: stop?.estimatedArrivalTime || "07:30 AM",
      };
    }

    const invoices = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, school.id),
        eq(feeInvoices.studentId, activeStudent.id),
      ),
      orderBy: [desc(feeInvoices.dueDate)],
      limit: 7,
    });

    const totalPending = invoices
      .filter((i) => i.status !== "PAID" && i.status !== "WAIVED")
      .reduce((sum, i) => sum + (Number(i.balanceAmount) || 0), 0);

    const invoiceList = invoices.map((i) => ({
      id: i.id,
      termName: "Term Fee",
      amount: Number(i.netAmount) || 0,
      status: i.status,
      dueDate: new Date(i.dueDate).toLocaleDateString([], {
        month: "short",
        day: "numeric",
      }),
    }));

    const [guardianUser, guardianPerson, realDocs] = await Promise.all([
      tx.query.users.findFirst({
        where: eq(users.id, ctx.userId),
        columns: { email: true, mobileEncrypted: true },
      }),
      tx.query.persons.findFirst({
        where: and(eq(persons.userId, ctx.userId), isNull(persons.deletedAt)),
        columns: { firstNameEncrypted: true, lastNameEncrypted: true },
      }),
      tx.query.studentDocuments.findMany({
        where: and(
          eq(studentDocuments.schoolId, ctx.schoolId!),
          eq(studentDocuments.studentId, activeStudent.id),
          isNull(studentDocuments.deletedAt),
        ),
        columns: {
          id: true,
          documentType: true,
          originalFileName: true,
          isVerified: true,
          createdAt: true,
        },
        orderBy: (t, { desc }) => [desc(t.createdAt)],
        limit: 20,
      }),
    ]);

    const guardianFirst = guardianPerson?.firstNameEncrypted
      ? safeDecrypt(guardianPerson.firstNameEncrypted) || ""
      : "";
    const guardianLast = guardianPerson?.lastNameEncrypted
      ? safeDecrypt(guardianPerson.lastNameEncrypted) || ""
      : "";
    const guardianFullName = `${guardianFirst} ${guardianLast}`.trim();

    return {
      className,
      sectionName,
      attendanceSummary: {
        totalDays: attMetrics.totalDays,
        presentDays: attMetrics.attendedDays,
        absentDays: attMetrics.absentDays,
        lateDays: attMetrics.lateDays,
        recentLogs,
      },
      attendanceRate: attMetrics.ratePercent,
      busPassInfo,
      feesSummary: { totalPending, invoices: invoiceList },
      documentsSummary: {
        totalUploaded: realDocs.length,
        documents: realDocs.map((d) => ({
          id: d.id,
          title: d.originalFileName || d.documentType.replace(/_/g, " "),
          documentType: d.documentType,
          verified: Boolean(d.isVerified),
        })),
      },
      guardian: {
        name:
          guardianFullName ||
          (ctx.email ? ctx.email.split("@")[0]! : "Parent / Guardian"),
        email: guardianUser?.email || ctx.email || "",
        phone: guardianUser?.mobileEncrypted
          ? safeDecrypt(guardianUser.mobileEncrypted) || null
          : null,
      },
    };
  });

  return {
    empty: false as const,
    student: {
      id: activeStudent.id,
      fullName: activeStudent.fullName,
      admissionNumber: activeStudent.admissionNumber,
      rollNumber: activeStudent.rollNumber ?? null,
      className: data.className,
      sectionName: data.sectionName,
      attendanceRate: data.attendanceRate,
      bloodGroup: (activeStudent as any).bloodGroup || null,
      dateOfBirth: activeStudent.dateOfBirth
        ? new Date(activeStudent.dateOfBirth).toISOString()
        : null,
    },
    availableStudents: allStudents.map((s) => ({
      id: s.id,
      fullName: s.fullName,
      className: s.className || data.className,
    })),
    ...data,
  };
}

// ─── 5. Unified Parent Workflows (/parent/more) ──────────────────────────────
export async function getUnifiedParentWorkflowsForActor(filterStudentId?: string) {
  try {
    const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);

    const resolvedWards = await resolveParentWards(
      ctx,
      school.id,
      filterStudentId && filterStudentId !== "all" ? filterStudentId : undefined,
    );
    if (resolvedWards.length === 0) {
      return { success: true, items: [], wards: [] };
    }

    const wardMap = new Map<string, string>(
      resolvedWards.map((w) => [w.id, w.fullName]),
    );
    const wardsList = resolvedWards.map((w) => ({ id: w.id, name: w.fullName }));

    let targetStudentIds = resolvedWards.map((w) => w.id);
    if (filterStudentId && filterStudentId !== "all") {
      targetStudentIds = targetStudentIds.filter((id) => id === filterStudentId);
    }

    return await withTenant(school.id, async (tx) => {
      if (targetStudentIds.length === 0) {
        return { success: true, items: [], wards: wardsList };
      }

      const [
        leaveRows,
        feeQueryRows,
        stopChangeRows,
        docRows,
        profileChangeRows,
        ptmRows,
      ] = await Promise.all([
        tx.query.studentLeaveRequests.findMany({
          where: and(
            eq(studentLeaveRequests.schoolId, school.id),
            inArray(studentLeaveRequests.studentId, targetStudentIds),
          ),
          orderBy: [desc(studentLeaveRequests.createdAt)],
        }),
        tx.query.feeQueries.findMany({
          where: and(
            eq(feeQueries.schoolId, school.id),
            inArray(feeQueries.studentId, targetStudentIds),
          ),
          orderBy: [desc(feeQueries.createdAt)],
        }),
        tx.query.stopChangeRequests.findMany({
          where: and(
            eq(stopChangeRequests.schoolId, school.id),
            inArray(stopChangeRequests.studentId, targetStudentIds),
          ),
          orderBy: [desc(stopChangeRequests.createdAt)],
        }),
        tx.query.studentDocumentRequests.findMany({
          where: and(
            eq(studentDocumentRequests.schoolId, school.id),
            inArray(studentDocumentRequests.studentId, targetStudentIds),
          ),
          orderBy: [desc(studentDocumentRequests.createdAt)],
        }),
        tx.query.profileChangeRequests.findMany({
          where: and(
            eq(profileChangeRequests.schoolId, school.id),
            inArray(profileChangeRequests.studentId, targetStudentIds),
          ),
          orderBy: [desc(profileChangeRequests.createdAt)],
        }),
        tx.query.ptmBookings.findMany({
          where: and(
            eq(ptmBookings.schoolId, school.id),
            inArray(ptmBookings.studentId, targetStudentIds),
          ),
          orderBy: [desc(ptmBookings.createdAt)],
        }),
      ]);

      const items: Array<{
        id: string;
        type: "leave" | "fee_query" | "stop_change" | "document" | "profile" | "ptm";
        typeName: string;
        studentId: string;
        studentName: string;
        title: string;
        description: string;
        status: string;
        statusCategory: "PENDING" | "APPROVED" | "REJECTED";
        note?: string | null | undefined;
        createdAt: string;
        actionLabel?: string | undefined;
        actionHref?: string | undefined;
      }> = [];

      for (const lr of leaveRows) {
        const startStr = new Date(lr.startDate).toLocaleDateString("en-IN", {
          month: "short",
          day: "numeric",
        });
        const endStr = new Date(lr.endDate).toLocaleDateString("en-IN", {
          month: "short",
          day: "numeric",
        });
        items.push({
          id: lr.id,
          type: "leave",
          typeName: "Leave Request",
          studentId: lr.studentId,
          studentName: wardMap.get(lr.studentId) || "Student",
          title: `Leave: ${startStr} - ${endStr}`,
          description: lr.reason,
          status: lr.status,
          statusCategory:
            lr.status === "APPROVED"
              ? "APPROVED"
              : lr.status === "REJECTED"
                ? "REJECTED"
                : "PENDING",
          note: lr.decisionNote,
          createdAt: new Date(lr.createdAt).toISOString(),
          actionLabel: "View Details",
          actionHref: "/parent/more/leave",
        });
      }

      for (const fq of feeQueryRows) {
        items.push({
          id: fq.id,
          type: "fee_query",
          typeName: "Fee Query",
          studentId: fq.studentId,
          studentName: wardMap.get(fq.studentId) || "Student",
          title: `Fee Query: ${fq.category}`,
          description: fq.message,
          status: fq.status,
          statusCategory:
            fq.status === "RESOLVED" || fq.status === "ANSWERED"
              ? "APPROVED"
              : "PENDING",
          note: fq.answer,
          createdAt: new Date(fq.createdAt).toISOString(),
          actionLabel: "Pay & Review",
          actionHref: "/parent/fees",
        });
      }

      for (const scr of stopChangeRows) {
        items.push({
          id: scr.id,
          type: "stop_change",
          typeName: "Bus Stop Change",
          studentId: scr.studentId,
          studentName: wardMap.get(scr.studentId) || "Student",
          title: `Stop Change: ${scr.reason}`,
          description: scr.effectiveDate
            ? `Effective from ${new Date(scr.effectiveDate).toLocaleDateString("en-IN")}`
            : "Effective date pending",
          status: scr.status,
          statusCategory:
            scr.status === "APPROVED"
              ? "APPROVED"
              : scr.status === "REJECTED"
                ? "REJECTED"
                : "PENDING",
          note: scr.decisionNote,
          createdAt: new Date(scr.createdAt).toISOString(),
          actionLabel: "Bus Schedule",
          actionHref: "/parent/bus",
        });
      }

      for (const doc of docRows) {
        items.push({
          id: doc.id,
          type: "document",
          typeName: "Document Submission",
          studentId: doc.studentId,
          studentName: wardMap.get(doc.studentId) || "Student",
          title: `Document: ${doc.title}`,
          description: doc.description || doc.documentType,
          status: doc.status,
          statusCategory:
            doc.status === "VERIFIED"
              ? "APPROVED"
              : doc.status === "REJECTED"
                ? "REJECTED"
                : "PENDING",
          note: doc.verificationNote,
          createdAt: new Date(doc.createdAt).toISOString(),
          actionLabel: doc.status === "VERIFIED" ? "View Document" : "Upload Document",
          actionHref: "/parent/documents",
        });
      }

      for (const pcr of profileChangeRows) {
        items.push({
          id: pcr.id,
          type: "profile",
          typeName: "Profile Update",
          studentId: pcr.studentId,
          studentName: wardMap.get(pcr.studentId) || "Student",
          title: `Profile: ${pcr.field.toUpperCase()} Update`,
          description: `Requested update for student ${pcr.field} record`,
          status: pcr.status,
          statusCategory:
            pcr.status === "APPLIED"
              ? "APPROVED"
              : pcr.status === "REJECTED"
                ? "REJECTED"
                : "PENDING",
          note: pcr.verificationNote,
          createdAt: new Date(pcr.createdAt).toISOString(),
          actionLabel: "View Profile",
          actionHref: "/parent/profile",
        });
      }

      for (const pb of ptmRows) {
        items.push({
          id: pb.id,
          type: "ptm",
          typeName: "PTM Booking",
          studentId: pb.studentId,
          studentName: wardMap.get(pb.studentId) || "Student",
          title: "Parent-Teacher Meeting",
          description: pb.teacherNote || "Confirmed meeting slot",
          status: pb.status,
          statusCategory:
            pb.status === "BOOKED"
              ? "APPROVED"
              : pb.status === "CANCELLED"
                ? "REJECTED"
                : "PENDING",
          createdAt: new Date(pb.createdAt).toISOString(),
          actionLabel: "View Slot",
          actionHref: "/parent/dashboard",
        });
      }

      items.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      return { success: true, items, wards: wardsList };
    });
  } catch (err: any) {
    return { success: false, items: [], wards: [], error: err?.message };
  }
}

// ─── 6. Bus Stop Change Actions ──────────────────────────────────────────────
export async function requestStopChangeForActor(input: {
  studentId: string;
  busPassId: string;
  requestedStopId: string;
  reason: string;
}) {
  try {
    const ctx = await requireAuth(["PARENT", "SCHOOL_ADMIN", "SUPER_ADMIN"] as const);
    const school = await requireSchool(ctx);
    if (!input.reason?.trim()) {
      return { success: false, error: "A reason for the stop change is required." };
    }

    return await withTenant(school.id, async (tx) => {
      const check = await isParentAuthorizedForStudent(
        tx,
        school.id,
        ctx.userId,
        ctx.role,
        input.studentId,
      );
      if (!check.authorized) {
        return { success: false, error: "Forbidden: Not authorized for this student." };
      }

      const [pass] = await tx
        .select()
        .from(studentBusPasses)
        .where(
          and(
            eq(studentBusPasses.id, input.busPassId),
            eq(studentBusPasses.studentId, input.studentId),
            eq(studentBusPasses.schoolId, school.id),
            eq(studentBusPasses.isActive, true),
          ),
        );
      if (!pass) {
        return { success: false, error: "Active bus pass not found for student." };
      }

      const [newStop] = await tx
        .select()
        .from(routeStops)
        .where(
          and(
            eq(routeStops.id, input.requestedStopId),
            eq(routeStops.routeId, pass.routeId),
            eq(routeStops.schoolId, school.id),
          ),
        );
      if (!newStop) {
        return {
          success: false,
          error: "Requested stop does not belong to the student's assigned route.",
        };
      }

      const [inserted] = await tx
        .insert(stopChangeRequests)
        .values({
          schoolId: school.id,
          studentId: input.studentId,
          parentUserId: ctx.userId,
          busPassId: input.busPassId,
          requestedStopId: input.requestedStopId,
          reason: input.reason.trim(),
          status: "PENDING",
        })
        .returning();

      return { success: true, requestId: inserted?.id };
    });
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to submit stop change request.",
    };
  }
}

export async function getStopChangeRequestsForActor(studentId: string) {
  try {
    const ctx = await requireAuth([
      "PARENT",
      "SCHOOL_ADMIN",
      "TRANSPORT_MANAGER",
      "SUPER_ADMIN",
    ] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      if (ctx.role === "PARENT") {
        const check = await isParentAuthorizedForStudent(
          tx,
          school.id,
          ctx.userId,
          ctx.role,
          studentId,
        );
        if (!check.authorized) {
          return {
            success: false,
            requests: [],
            error: "Forbidden: Not authorized for this student.",
          };
        }
      }

      const rows = await tx
        .select({ req: stopChangeRequests, stop: routeStops })
        .from(stopChangeRequests)
        .leftJoin(routeStops, eq(stopChangeRequests.requestedStopId, routeStops.id))
        .where(
          and(
            eq(stopChangeRequests.studentId, studentId),
            eq(stopChangeRequests.schoolId, school.id),
          ),
        )
        .orderBy(desc(stopChangeRequests.createdAt));

      const requests = rows.map(({ req, stop }) => ({
        id: req.id,
        studentId: req.studentId,
        busPassId: req.busPassId,
        requestedStopId: req.requestedStopId,
        requestedStopName: stop?.stopName || "Requested Stop",
        reason: req.reason,
        status: req.status as "PENDING" | "APPROVED" | "REJECTED",
        effectiveDate: req.effectiveDate
          ? new Date(req.effectiveDate).toISOString()
          : null,
        decisionNote: req.decisionNote || null,
        decidedAt: req.decidedAt ? new Date(req.decidedAt).toISOString() : null,
        createdAt: req.createdAt
          ? new Date(req.createdAt).toISOString()
          : new Date().toISOString(),
      }));
      return { success: true, requests };
    });
  } catch (error: any) {
    return {
      success: false,
      requests: [],
      error: error?.message || "Failed to load requests.",
    };
  }
}

export async function decideStopChangeRequestForActor(input: {
  requestId: string;
  status: "APPROVED" | "REJECTED";
  effectiveDate?: string | undefined;
  decisionNote?: string | undefined;
}) {
  try {
    const ctx = await requireAuth([
      "TRANSPORT_MANAGER",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "SUPER_ADMIN",
    ] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      const [req] = await tx
        .select()
        .from(stopChangeRequests)
        .where(
          and(
            eq(stopChangeRequests.id, input.requestId),
            eq(stopChangeRequests.schoolId, school.id),
          ),
        );
      if (!req) return { success: false, error: "Stop change request not found." };

      const now = new Date();
      const effective = input.effectiveDate ? new Date(input.effectiveDate) : now;

      await tx
        .update(stopChangeRequests)
        .set({
          status: input.status,
          effectiveDate: input.status === "APPROVED" ? effective : null,
          decidedByUserId: ctx.userId,
          decisionNote: input.decisionNote?.trim() || null,
          decidedAt: now,
          updatedAt: now,
        })
        .where(eq(stopChangeRequests.id, req.id));

      if (input.status === "APPROVED" && effective.getTime() <= now.getTime()) {
        await tx
          .update(studentBusPasses)
          .set({ routeStopId: req.requestedStopId, updatedAt: now })
          .where(
            and(
              eq(studentBusPasses.id, req.busPassId),
              eq(studentBusPasses.schoolId, school.id),
            ),
          );
      }

      try {
        await dispatchParentNotification(
          school.id,
          {
            studentId: req.studentId,
            parentUserId: req.parentUserId,
            tier: "T2_informational",
            eventKind: "STOP_CHANGE_DECIDED",
            now,
            todayPushCountForParent: 0,
            previouslyDispatchedDedupeKeys: new Set(),
          },
          {
            title:
              input.status === "APPROVED"
                ? "Bus Stop Change Approved"
                : "Bus Stop Change Update",
            body:
              input.status === "APPROVED"
                ? "Your request to change bus stop has been approved."
                : `Your request was not approved: ${input.decisionNote || "Please contact transport manager."}`,
          },
        );
      } catch {}

      return { success: true };
    });
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to decide stop change request.",
    };
  }
}

// ─── 7. Document Requests Actions ────────────────────────────────────────────
export async function submitDocumentRequestForActor(input: {
  requestId: string;
  studentId: string;
  fileKey: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}) {
  try {
    const ctx = await requireAuth(["PARENT", "SCHOOL_ADMIN", "SUPER_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const validation = validateDocumentUpload({
      filename: input.filename,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
    });
    if (!validation.valid) return { success: false, error: validation.error };
    if (!input.fileKey?.trim()) return { success: false, error: "File key is required." };

    return await withTenant(school.id, async (tx) => {
      const check = await isParentAuthorizedForStudent(
        tx,
        school.id,
        ctx.userId,
        ctx.role,
        input.studentId,
      );
      if (!check.authorized) {
        return { success: false, error: "Forbidden: Not authorized for this student." };
      }

      const [req] = await tx
        .select()
        .from(studentDocumentRequests)
        .where(
          and(
            eq(studentDocumentRequests.id, input.requestId),
            eq(studentDocumentRequests.studentId, input.studentId),
            eq(studentDocumentRequests.schoolId, school.id),
          ),
        );
      if (!req) return { success: false, error: "Document request not found." };
      if (req.status === "VERIFIED") {
        return {
          success: false,
          error: "Document has already been verified and cannot be re-uploaded.",
        };
      }

      await tx
        .update(studentDocumentRequests)
        .set({
          status: "SUBMITTED",
          submittedS3Key: encryptData(input.fileKey),
          originalFileName: input.filename,
          mimeType: input.mimeType,
          fileSizeBytes: input.sizeBytes,
          verificationNote: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(studentDocumentRequests.id, input.requestId),
            eq(studentDocumentRequests.schoolId, school.id),
          ),
        );

      return { success: true, requestId: input.requestId };
    });
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to submit document." };
  }
}

export async function getDocumentRequestsForActor(studentId: string) {
  try {
    const ctx = await requireAuth(["PARENT", "SCHOOL_ADMIN", "SUPER_ADMIN"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      const check = await isParentAuthorizedForStudent(
        tx,
        school.id,
        ctx.userId,
        ctx.role,
        studentId,
      );
      if (!check.authorized) {
        return { success: false, error: "Forbidden: Not authorized for this student." };
      }

      const rows = await tx
        .select()
        .from(studentDocumentRequests)
        .where(
          and(
            eq(studentDocumentRequests.studentId, studentId),
            eq(studentDocumentRequests.schoolId, school.id),
          ),
        )
        .orderBy(desc(studentDocumentRequests.createdAt));

      const data = rows.map((r) => ({
        id: r.id,
        studentId: r.studentId,
        documentType: r.documentType,
        title: r.title,
        description: r.description,
        status: r.status as "PENDING" | "SUBMITTED" | "VERIFIED" | "REJECTED" | "EXPIRED",
        fileName: r.originalFileName,
        fileSizeBytes: r.fileSizeBytes,
        dueAt: r.dueAt ? new Date(r.dueAt).toISOString() : null,
        expiresAt: r.expiresAt ? new Date(r.expiresAt).toISOString() : null,
        rejectionReason: r.status === "REJECTED" ? r.verificationNote : null,
        verificationNote: r.verificationNote,
        uploadedAt: r.submittedS3Key ? new Date(r.updatedAt).toISOString() : null,
        verifiedAt: r.verifiedAt ? new Date(r.verifiedAt).toISOString() : null,
        createdAt: r.createdAt
          ? new Date(r.createdAt).toISOString()
          : new Date().toISOString(),
      }));
      return { success: true, data };
    });
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to fetch document requests.",
    };
  }
}

export async function verifyDocumentRequestForActor(input: {
  requestId: string;
  status: "VERIFIED" | "REJECTED";
  note?: string | undefined;
  expiresAt?: string | Date | undefined;
}) {
  try {
    const ctx = await requireAuth(["SCHOOL_ADMIN", "SUPER_ADMIN"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      const [req] = await tx
        .select()
        .from(studentDocumentRequests)
        .where(
          and(
            eq(studentDocumentRequests.id, input.requestId),
            eq(studentDocumentRequests.schoolId, school.id),
          ),
        );
      if (!req) return { success: false, error: "Document request not found." };

      await tx
        .update(studentDocumentRequests)
        .set({
          status: input.status,
          verificationNote: input.note || null,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          verifiedByUserId: ctx.userId,
          verifiedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(studentDocumentRequests.id, input.requestId),
            eq(studentDocumentRequests.schoolId, school.id),
          ),
        );

      const [student] = await tx
        .select({
          primaryParentUserId: students.primaryParentUserId,
          firstNameEncrypted: students.firstNameEncrypted,
        })
        .from(students)
        .where(and(eq(students.id, req.studentId), eq(students.schoolId, school.id)));

      if (student?.primaryParentUserId) {
        const studentFirstName = safeDecrypt(student.firstNameEncrypted, "Child");
        const isVerified = input.status === "VERIFIED";
        try {
          await dispatchParentNotification(
            school.id,
            {
              studentId: req.studentId,
              parentUserId: student.primaryParentUserId,
              tier: isVerified ? "T3_system_state" : "T2_informational",
              eventKind: isVerified ? "DOCUMENT_VERIFIED" : "DOCUMENT_REJECTED",
              todayPushCountForParent: 0,
              previouslyDispatchedDedupeKeys: new Set(),
            },
            {
              title: isVerified ? "Document Verified" : "Document Review Required",
              body: isVerified
                ? `The school has approved ${req.title} for ${studentFirstName}.`
                : `Uploaded ${req.title} for ${studentFirstName} was rejected: ${input.note || "Please re-upload."}`,
              data: { url: "/parent" },
            },
          );
        } catch {}
      }
      return { success: true };
    });
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to verify document request.",
    };
  }
}

// ─── 8. Fee Queries & Sibling Combined Allocation ────────────────────────────
export async function createFeeQueryForActor(input: {
  studentId: string;
  invoiceId: string;
  category: "BREAKDOWN" | "LATE_FEE" | "WAIVER_REQUEST" | "DOUBLE_PAYMENT" | "OTHER";
  message: string;
}) {
  try {
    const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    if (
      !input.studentId ||
      !input.invoiceId ||
      !input.category ||
      !input.message.trim()
    ) {
      return { success: false, error: "All query fields are required." };
    }

    return await withTenant(school.id, async (tx) => {
      const check = await isParentAuthorizedForStudent(
        tx,
        school.id,
        ctx.userId,
        ctx.role,
        input.studentId,
      );
      if (!check.authorized) {
        return {
          success: false,
          error: "Unauthorized: student is not your registered ward.",
        };
      }

      const invoice = await tx.query.feeInvoices.findFirst({
        where: and(
          eq(feeInvoices.id, input.invoiceId),
          eq(feeInvoices.studentId, input.studentId),
          eq(feeInvoices.schoolId, school.id),
        ),
      });
      if (!invoice) {
        return { success: false, error: "Selected invoice record was not found." };
      }

      const [inserted] = await tx
        .insert(feeQueries)
        .values({
          schoolId: school.id,
          studentId: input.studentId,
          invoiceId: input.invoiceId,
          parentUserId: ctx.userId,
          category: input.category as any,
          message: input.message.trim(),
          status: "OPEN",
        })
        .returning();

      return { success: true, query: inserted };
    });
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to create fee query." };
  }
}

export async function resolveFeeQueryForActor(queryId: string) {
  try {
    const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      const query = await tx.query.feeQueries.findFirst({
        where: and(eq(feeQueries.id, queryId), eq(feeQueries.schoolId, school.id)),
      });
      if (!query) return { success: false, error: "Query not found." };
      if (ctx.role === "PARENT" && query.parentUserId !== ctx.userId) {
        return { success: false, error: "Unauthorized access to this query." };
      }

      await tx
        .update(feeQueries)
        .set({ status: "RESOLVED", updatedAt: new Date() })
        .where(eq(feeQueries.id, queryId));

      return { success: true, message: "Fee query marked as resolved." };
    });
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to resolve fee query.",
    };
  }
}

export async function escalateFeeQueryForActor(queryId: string) {
  try {
    const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    const now = new Date();

    return await withTenant(school.id, async (tx) => {
      const query = await tx.query.feeQueries.findFirst({
        where: and(eq(feeQueries.id, queryId), eq(feeQueries.schoolId, school.id)),
      });
      if (!query) return { success: false, error: "Query not found." };
      if (ctx.role === "PARENT" && query.parentUserId !== ctx.userId) {
        return { success: false, error: "Unauthorized access to this query." };
      }

      const principalRoleUser = await tx
        .select({ userId: userRoles.userId })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(and(eq(userRoles.schoolId, school.id), eq(roles.name, "PRINCIPAL")))
        .limit(1);

      await tx
        .update(feeQueries)
        .set({
          status: "ESCALATED",
          escalatedAt: now,
          escalatedToUserId: principalRoleUser[0]?.userId || null,
          updatedAt: now,
        })
        .where(eq(feeQueries.id, queryId));

      return {
        success: true,
        message: "Your query has been escalated to the Principal for executive review.",
      };
    });
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to escalate query.",
    };
  }
}

export async function prepareCombinedSiblingPaymentForActor(invoiceIds: string[]) {
  try {
    const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    if (!invoiceIds || invoiceIds.length === 0) {
      return { success: false, error: "No invoices selected for payment." };
    }

    return await withTenant(school.id, async (tx) => {
      const invoiceRows = await tx.query.feeInvoices.findMany({
        where: and(
          inArray(feeInvoices.id, invoiceIds),
          eq(feeInvoices.schoolId, school.id),
        ),
      });
      if (invoiceRows.length !== invoiceIds.length) {
        return { success: false, error: "One or more invoices were not found." };
      }

      if (ctx.role === "PARENT") {
        const studentIds = Array.from(new Set(invoiceRows.map((inv) => inv.studentId)));
        for (const sid of studentIds) {
          const check = await isParentAuthorizedForStudent(
            tx,
            school.id,
            ctx.userId,
            ctx.role,
            sid,
          );
          if (!check.authorized) {
            return {
              success: false,
              error: "Invoices do not belong to your verified wards.",
            };
          }
        }
      }

      const targets: InvoiceAllocationTarget[] = invoiceRows.map((inv) => ({
        id: inv.id,
        studentId: inv.studentId,
        invoiceNumber: inv.invoiceNumber || undefined,
        dueDate: inv.dueDate,
        balanceAmount: Number(inv.balanceAmount || 0),
        lateFeeAmount: Number(inv.lateFeeAmount || 0),
      }));

      const totalRequiredPaise = targets.reduce(
        (sum, t) => sum + Math.round((t.balanceAmount + t.lateFeeAmount) * 100),
        0,
      );
      const totalRequired = totalRequiredPaise / 100;
      const plan = calculatePaymentAllocation(targets, totalRequired);

      return { success: true, totalRequired, allocationPlan: plan };
    });
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to prepare sibling payment.",
    };
  }
}

// ─── 9. Leave Requests Actions ───────────────────────────────────────────────
export async function applyStudentLeaveForActor(
  studentId: string,
  input: {
    leaveType: "CASUAL" | "SICK" | "EMERGENCY" | "OTHER";
    startDate: string;
    endDate: string;
    reason: string;
    attachmentS3Key?: string | undefined;
  },
) {
  const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  if (!input.startDate || !input.endDate || !input.reason?.trim()) {
    return {
      success: false,
      error: "Please provide start date, end date, and reason for leave.",
    };
  }

  const start = new Date(input.startDate);
  const end = new Date(input.endDate);
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    return { success: false, error: "Invalid date format." };
  }
  if (start > end) {
    return { success: false, error: "End date must be on or after start date." };
  }

  return await withTenant(school.id, async (tx) => {
    const check = await isParentAuthorizedForStudent(
      tx,
      school.id,
      ctx.userId,
      ctx.role,
      studentId,
    );
    if (!check.authorized) {
      return {
        success: false,
        error: "You are not authorized to submit leave for this student.",
      };
    }

    const overlapping = await tx
      .select({ id: studentLeaveRequests.id })
      .from(studentLeaveRequests)
      .where(
        and(
          eq(studentLeaveRequests.studentId, studentId),
          eq(studentLeaveRequests.schoolId, school.id),
          inArray(studentLeaveRequests.status, ["PENDING", "APPROVED"]),
          sql`${studentLeaveRequests.startDate} <= ${end}`,
          sql`${studentLeaveRequests.endDate} >= ${start}`,
        ),
      );
    if (overlapping.length >= 2) {
      return {
        success: false,
        error: "Maximum of 2 active or overlapping leave requests already exist for these dates.",
      };
    }

    const piiCheck = await scanContentForPII({
      schoolId: school.id,
      actorUserId: ctx.userId,
      surface: "parent.leave.request",
      sourceTable: "student_leave_requests",
      text: input.reason.trim(),
      isRelaxedHighWarn: true,
    });
    if (piiCheck.decision === "BLOCKED") {
      return {
        success: false,
        error: `Submission blocked due to critical personal data (${piiCheck.detectedTypes.join(", ")}). Please remove this information before submitting.`,
        piiBlocked: true,
        detectedTypes: piiCheck.detectedTypes,
      };
    }

    const [inserted] = await tx
      .insert(studentLeaveRequests)
      .values({
        schoolId: school.id,
        studentId,
        requestedByParentUserId: ctx.userId,
        leaveType: input.leaveType,
        startDate: start,
        endDate: end,
        reason: input.reason.trim(),
        attachmentS3Key: input.attachmentS3Key || null,
        status: "PENDING",
      })
      .returning({ id: studentLeaveRequests.id });

    return {
      success: true,
      leaveRequestId: inserted?.id,
      message: "Leave application submitted successfully.",
    };
  });
}

export async function cancelStudentLeaveForActor(leaveRequestId: string) {
  const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  const now = new Date();

  return await withTenant(school.id, async (tx) => {
    const [req] = await tx
      .select()
      .from(studentLeaveRequests)
      .where(
        and(
          eq(studentLeaveRequests.id, leaveRequestId),
          eq(studentLeaveRequests.schoolId, school.id),
        ),
      )
      .limit(1);
    if (!req) return { success: false, error: "Leave request not found." };
    if (ctx.role === "PARENT" && req.requestedByParentUserId !== ctx.userId) {
      return { success: false, error: "Unauthorized to cancel this leave request." };
    }
    if (req.status !== "PENDING") {
      return {
        success: false,
        error: `Cannot cancel a leave request that is already ${req.status}.`,
      };
    }
    if (now > new Date(req.startDate)) {
      return {
        success: false,
        error: "Leave has already commenced and cannot be cancelled.",
      };
    }

    await tx
      .update(studentLeaveRequests)
      .set({ status: "CANCELLED_BY_PARENT", updatedAt: now })
      .where(
        and(
          eq(studentLeaveRequests.id, leaveRequestId),
          eq(studentLeaveRequests.schoolId, school.id),
        ),
      );
    return { success: true, message: "Leave request cancelled." };
  });
}

export async function getStudentLeaveRequestsForActor(studentId: string) {
  const ctx = await requireAuth([
    "PARENT",
    "TEACHER",
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
  ] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    if (ctx.role === "PARENT") {
      const check = await isParentAuthorizedForStudent(
        tx,
        school.id,
        ctx.userId,
        ctx.role,
        studentId,
      );
      if (!check.authorized) {
        throw new Error("FORBIDDEN: Not authorized to view leave requests for this student.");
      }
    }

    const rows = await tx
      .select({
        id: studentLeaveRequests.id,
        leaveType: studentLeaveRequests.leaveType,
        startDate: studentLeaveRequests.startDate,
        endDate: studentLeaveRequests.endDate,
        reason: studentLeaveRequests.reason,
        status: studentLeaveRequests.status,
        decidedAt: studentLeaveRequests.decidedAt,
        decisionNote: studentLeaveRequests.decisionNote,
        createdAt: studentLeaveRequests.createdAt,
        decidedByUserId: studentLeaveRequests.decidedByUserId,
      })
      .from(studentLeaveRequests)
      .where(
        and(
          eq(studentLeaveRequests.studentId, studentId),
          eq(studentLeaveRequests.schoolId, school.id),
        ),
      )
      .orderBy(desc(studentLeaveRequests.createdAt));

    const teacherIds = rows.map((r) => r.decidedByUserId).filter(Boolean) as string[];
    const staffRows =
      teacherIds.length > 0
        ? await tx
            .select({
              userId: staff.userId,
              firstNameEncrypted: staff.firstNameEncrypted,
              lastNameEncrypted: staff.lastNameEncrypted,
            })
            .from(staff)
            .where(and(eq(staff.schoolId, school.id), inArray(staff.userId, teacherIds)))
        : [];
    const teacherNameMap = new Map<string, string>();
    for (const s of staffRows) {
      if (s.userId) {
        teacherNameMap.set(
          s.userId,
          `${safeDecrypt(s.firstNameEncrypted, "Teacher")} ${safeDecrypt(s.lastNameEncrypted)}`.trim() ||
            "Class Teacher",
        );
      }
    }

    return rows.map((r) => ({
      ...r,
      teacherName: r.decidedByUserId
        ? teacherNameMap.get(r.decidedByUserId) || "Class Teacher"
        : null,
    }));
  });
}

// ─── 10. Notice Acknowledgment Actions ───────────────────────────────────────
export async function acknowledgeNoticeForActor(
  noticeId: string,
  source: "FEED" | "PORTAL" = "FEED",
) {
  try {
    const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    if (!noticeId) return { success: false, error: "Notice ID is required." };

    return await withTenant(school.id, async (tx) => {
      const [notice] = await tx
        .select()
        .from(notices)
        .where(and(eq(notices.id, noticeId), eq(notices.schoolId, school.id)));
      if (!notice) return { success: false, error: "Notice not found." };

      const [existing] = await tx
        .select()
        .from(noticeAcknowledgments)
        .where(
          and(
            eq(noticeAcknowledgments.noticeId, noticeId),
            eq(noticeAcknowledgments.parentUserId, ctx.userId),
          ),
        );
      if (existing) {
        return {
          success: true,
          acknowledgedAt: existing.acknowledgedAt
            ? new Date(existing.acknowledgedAt).toISOString()
            : new Date().toISOString(),
          alreadyAcknowledged: true,
        };
      }

      const [inserted] = await tx
        .insert(noticeAcknowledgments)
        .values({
          schoolId: school.id,
          noticeId,
          parentUserId: ctx.userId,
          source,
        })
        .returning();

      return {
        success: true,
        acknowledgedAt: inserted?.acknowledgedAt
          ? new Date(inserted.acknowledgedAt).toISOString()
          : new Date().toISOString(),
        alreadyAcknowledged: false,
      };
    });
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to acknowledge notice.",
    };
  }
}

export async function getNoticeAcknowledgmentStatusForActor(noticeId: string) {
  try {
    const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    return await withTenant(school.id, async (tx) => {
      const [ack] = await tx
        .select()
        .from(noticeAcknowledgments)
        .where(
          and(
            eq(noticeAcknowledgments.noticeId, noticeId),
            eq(noticeAcknowledgments.parentUserId, ctx.userId),
          ),
        );
      return {
        acknowledged: Boolean(ack),
        acknowledgedAt: ack?.acknowledgedAt
          ? new Date(ack.acknowledgedAt).toISOString()
          : null,
        source: ack?.source || null,
      };
    });
  } catch {
    return { acknowledged: false, acknowledgedAt: null, source: null };
  }
}

// ─── 11. Profile Change Actions ──────────────────────────────────────────────
export async function requestProfileChangeForActor(input: {
  studentId: string;
  field: "address" | "phone" | "demographics" | "medical";
  newValue: Record<string, unknown> | string;
  reason?: string | undefined;
}) {
  try {
    const ctx = await requireAuth(["PARENT", "SCHOOL_ADMIN", "SUPER_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const validation = validateProfileChangePayload(input.field, input.newValue);
    if (!validation.valid) return { success: false, error: validation.error };

    return await withTenant(school.id, async (tx) => {
      const check = await isParentAuthorizedForStudent(
        tx,
        school.id,
        ctx.userId,
        ctx.role,
        input.studentId,
      );
      if (!check.exists) return { success: false, error: "Student not found." };
      if (!check.authorized) {
        return { success: false, error: "Forbidden: Not authorized for this student." };
      }

      const [student] = await tx
        .select()
        .from(students)
        .where(and(eq(students.id, input.studentId), eq(students.schoolId, school.id)));
      if (!student) return { success: false, error: "Student not found." };

      let oldValue: Record<string, unknown> = {};
      if (input.field === "address") {
        oldValue = {
          state: student.state || "",
          district: student.district || "",
          pincode: student.pincode || "",
        };
      } else if (input.field === "demographics") {
        oldValue = {
          bloodGroup: student.bloodGroup || "",
          gender: student.gender || "",
          motherTongue: student.motherTongue || "",
        };
      } else if (input.field === "medical") {
        oldValue = { bloodGroup: student.bloodGroup || "" };
      }

      const [inserted] = await tx
        .insert(profileChangeRequests)
        .values({
          schoolId: school.id,
          studentId: input.studentId,
          parentUserId: ctx.userId,
          field: input.field,
          oldValueEncrypted: encryptData(JSON.stringify(oldValue)),
          newValueEncrypted: encryptData(
            typeof input.newValue === "string"
              ? input.newValue
              : JSON.stringify(input.newValue),
          ),
          status: "PENDING",
        })
        .returning({ id: profileChangeRequests.id });

      return { success: true, requestId: inserted?.id };
    });
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to submit profile change request.",
    };
  }
}

export async function getProfileChangeRequestsForActor(studentId: string) {
  try {
    const ctx = await requireAuth(["PARENT", "SCHOOL_ADMIN", "SUPER_ADMIN"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      const check = await isParentAuthorizedForStudent(
        tx,
        school.id,
        ctx.userId,
        ctx.role,
        studentId,
      );
      if (!check.authorized) {
        return { success: false, error: "Forbidden: Not authorized for this student." };
      }

      const rows = await tx
        .select()
        .from(profileChangeRequests)
        .where(
          and(
            eq(profileChangeRequests.studentId, studentId),
            eq(profileChangeRequests.schoolId, school.id),
          ),
        )
        .orderBy(desc(profileChangeRequests.createdAt));

      const data = rows.map((r) => {
        let oldValue: Record<string, unknown> | string | null = null;
        let newValue: Record<string, unknown> | string = {};
        if (r.oldValueEncrypted) {
          try {
            const dec = safeDecrypt(r.oldValueEncrypted);
            oldValue = dec ? JSON.parse(dec) : null;
          } catch {}
        }
        if (r.newValueEncrypted) {
          try {
            const dec = safeDecrypt(r.newValueEncrypted);
            newValue = dec ? JSON.parse(dec) : dec ?? {};
          } catch {}
        }
        const decisionReason = r.verificationNote || null;
        const summary = formatProfileChangeSummary({
          id: r.id,
          studentId: r.studentId,
          field: r.field,
          oldValue,
          newValue,
          status: r.status as "PENDING" | "APPLIED" | "REJECTED",
          decisionReason,
          requestedAt: r.createdAt,
          decidedAt: r.decidedAt,
        });
        return {
          id: r.id,
          studentId: r.studentId,
          parentUserId: r.parentUserId,
          field: r.field,
          oldValue,
          newValue,
          status: r.status as "PENDING" | "APPLIED" | "REJECTED",
          decisionReason,
          summaryText: summary.summaryText,
          diffItems: summary.diffItems,
          decidedAt: r.decidedAt ? new Date(r.decidedAt).toISOString() : null,
          createdAt: r.createdAt
            ? new Date(r.createdAt).toISOString()
            : new Date().toISOString(),
        };
      });
      return { success: true, data };
    });
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to fetch profile change requests.",
    };
  }
}

export async function decideProfileChangeRequestForActor(input: {
  requestId: string;
  status: "APPLIED" | "REJECTED";
  reason?: string | undefined;
}) {
  try {
    const ctx = await requireAuth(["SCHOOL_ADMIN", "SUPER_ADMIN"] as const);
    const school = await requireSchool(ctx);

    return await withTenant(school.id, async (tx) => {
      const [req] = await tx
        .select()
        .from(profileChangeRequests)
        .where(
          and(
            eq(profileChangeRequests.id, input.requestId),
            eq(profileChangeRequests.schoolId, school.id),
          ),
        );
      if (!req) return { success: false, error: "Profile change request not found." };

      if (input.status === "APPLIED" && req.newValueEncrypted) {
        try {
          const dec = safeDecrypt(req.newValueEncrypted);
          if (dec) {
            const parsed = JSON.parse(dec);
            const updatePayload: Record<string, any> = { updatedAt: new Date() };
            if (parsed.state) updatePayload.state = String(parsed.state);
            if (parsed.district) updatePayload.district = String(parsed.district);
            if (parsed.pincode) updatePayload.pincode = String(parsed.pincode);
            if (parsed.bloodGroup) updatePayload.bloodGroup = String(parsed.bloodGroup);
            if (parsed.motherTongue) {
              updatePayload.motherTongue = String(parsed.motherTongue);
            }
            if (Object.keys(updatePayload).length > 1) {
              await tx
                .update(students)
                .set(updatePayload)
                .where(
                  and(eq(students.id, req.studentId), eq(students.schoolId, school.id)),
                );
            }
          }
        } catch {}
      }

      await tx
        .update(profileChangeRequests)
        .set({
          status: input.status,
          verificationNote: input.reason || null,
          verifiedByUserId: ctx.userId,
          decidedAt: new Date(),
        })
        .where(
          and(
            eq(profileChangeRequests.id, input.requestId),
            eq(profileChangeRequests.schoolId, school.id),
          ),
        );

      const [student] = await tx
        .select({
          primaryParentUserId: students.primaryParentUserId,
          firstNameEncrypted: students.firstNameEncrypted,
        })
        .from(students)
        .where(and(eq(students.id, req.studentId), eq(students.schoolId, school.id)));
      if (student?.primaryParentUserId) {
        const studentName = safeDecrypt(student.firstNameEncrypted, "Child");
        try {
          await dispatchParentNotification(
            school.id,
            {
              studentId: req.studentId,
              parentUserId: student.primaryParentUserId,
              tier: "T3_system_state",
              eventKind: "PROFILE_CHANGE_VERIFIED",
              todayPushCountForParent: 0,
              previouslyDispatchedDedupeKeys: new Set(),
            },
            {
              title:
                input.status === "APPLIED"
                  ? "Profile Details Updated"
                  : "Profile Request Reviewed",
              body:
                input.status === "APPLIED"
                  ? `Requested profile changes for ${studentName} have been applied.`
                  : `Profile change request for ${studentName} was reviewed: ${input.reason || "See details."}`,
              data: { url: "/parent" },
            },
          );
        } catch {}
      }

      return { success: true };
    });
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to decide profile change request.",
    };
  }
}

// ─── 12. PTM Booking Actions ─────────────────────────────────────────────────
export async function getAvailablePTMSlotsForActor(ptmEventId: string) {
  const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  const now = new Date();

  return await withTenant(school.id, async (tx) => {
    const [eventRow] = await tx
      .select({
        id: ptmEvents.id,
        eventId: ptmEvents.eventId,
        classId: ptmEvents.classId,
        teacherUserId: ptmEvents.teacherUserId,
        venue: ptmEvents.venue,
        bookingOpensAt: ptmEvents.bookingOpensAt,
        bookingClosesAt: ptmEvents.bookingClosesAt,
        slotMinutes: ptmEvents.slotMinutes,
        eventTitle: events.title,
        teacherEmail: users.email,
        teacherFirstNameEncrypted: staff.firstNameEncrypted,
        teacherLastNameEncrypted: staff.lastNameEncrypted,
      })
      .from(ptmEvents)
      .innerJoin(events, eq(ptmEvents.eventId, events.id))
      .innerJoin(users, eq(ptmEvents.teacherUserId, users.id))
      .leftJoin(staff, eq(ptmEvents.teacherUserId, staff.userId))
      .where(and(eq(ptmEvents.id, ptmEventId), eq(ptmEvents.schoolId, school.id)))
      .limit(1);

    if (!eventRow) return { success: false, error: "PTM event not found." };

    let resolvedTeacherName = "Class Teacher";
    if (eventRow.teacherFirstNameEncrypted) {
      const full = `${safeDecrypt(eventRow.teacherFirstNameEncrypted)} ${safeDecrypt(eventRow.teacherLastNameEncrypted)}`.trim();
      if (full) resolvedTeacherName = full;
    } else if (eventRow.teacherEmail) {
      resolvedTeacherName = eventRow.teacherEmail.split("@")[0] || "Class Teacher";
    }

    const slotRows = await tx
      .select({
        id: ptmSlots.id,
        startAt: ptmSlots.startAt,
        endAt: ptmSlots.endAt,
        status: ptmSlots.status,
        version: ptmSlots.version,
      })
      .from(ptmSlots)
      .where(
        and(
          eq(ptmSlots.ptmEventId, ptmEventId),
          eq(ptmSlots.schoolId, school.id),
          eq(ptmSlots.status, "FREE"),
        ),
      )
      .orderBy(asc(ptmSlots.startAt));

    return {
      success: true,
      event: {
        id: eventRow.id,
        eventId: eventRow.eventId,
        title: eventRow.eventTitle,
        venue: eventRow.venue,
        bookingOpensAt: new Date(eventRow.bookingOpensAt).toISOString(),
        bookingClosesAt: new Date(eventRow.bookingClosesAt).toISOString(),
        slotMinutes: eventRow.slotMinutes,
        teacherName: resolvedTeacherName,
        isOpen: now >= eventRow.bookingOpensAt && now <= eventRow.bookingClosesAt,
        isUpcoming: now < eventRow.bookingOpensAt,
        isClosed: now > eventRow.bookingClosesAt,
      },
      slots: slotRows.map((s) => ({
        id: s.id,
        startAt: new Date(s.startAt).toISOString(),
        endAt: new Date(s.endAt).toISOString(),
        status: s.status as "FREE",
        version: s.version,
      })),
    };
  });
}

export async function bookPTMSlotForActor(
  ptmEventId: string,
  slotId: string,
  studentId: string,
  expectedVersion: number,
) {
  const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  const now = new Date();

  return await withTenant(school.id, async (tx) => {
    const check = await isParentAuthorizedForStudent(
      tx,
      school.id,
      ctx.userId,
      ctx.role,
      studentId,
    );
    if (!check.authorized) {
      return {
        success: false,
        error: "You are not authorized to book for this student.",
      };
    }

    const [eventRow] = await tx
      .select()
      .from(ptmEvents)
      .where(and(eq(ptmEvents.id, ptmEventId), eq(ptmEvents.schoolId, school.id)))
      .limit(1);
    if (!eventRow) return { success: false, error: "PTM event not found." };
    if (now < eventRow.bookingOpensAt) {
      return {
        success: false,
        error: "Booking window is not yet open for this PTM event.",
      };
    }
    if (now > eventRow.bookingClosesAt) {
      return {
        success: false,
        error: "Booking window is closed for this PTM event.",
      };
    }

    const [existingParentBooking] = await tx
      .select({ id: ptmBookings.id })
      .from(ptmBookings)
      .where(
        and(
          eq(ptmBookings.ptmEventId, ptmEventId),
          eq(ptmBookings.parentUserId, ctx.userId),
          eq(ptmBookings.schoolId, school.id),
          eq(ptmBookings.status, "BOOKED"),
        ),
      )
      .limit(1);
    if (existingParentBooking) {
      return {
        success: false,
        error: "You already have an active booking for this PTM event.",
      };
    }

    const updatedSlots = await tx
      .update(ptmSlots)
      .set({ status: "BOOKED", version: expectedVersion + 1 })
      .where(
        and(
          eq(ptmSlots.id, slotId),
          eq(ptmSlots.ptmEventId, ptmEventId),
          eq(ptmSlots.schoolId, school.id),
          eq(ptmSlots.status, "FREE"),
          eq(ptmSlots.version, expectedVersion),
        ),
      )
      .returning({ id: ptmSlots.id });

    if (updatedSlots.length === 0) {
      return {
        success: false,
        conflict: true,
        error: "This slot was just booked by another parent. Please pick another time.",
      };
    }

    const [booking] = await tx
      .insert(ptmBookings)
      .values({
        schoolId: school.id,
        ptmEventId,
        slotId,
        studentId,
        parentUserId: ctx.userId,
        status: "BOOKED",
        bookedAt: now,
      })
      .returning({ id: ptmBookings.id });

    return {
      success: true,
      bookingId: booking?.id || "",
      message: "PTM slot booked successfully.",
    };
  });
}

export async function cancelPTMBookingForActor(bookingId: string) {
  const ctx = await requireAuth(["PARENT", "SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  const now = new Date();

  return await withTenant(school.id, async (tx) => {
    const [booking] = await tx
      .select({
        id: ptmBookings.id,
        slotId: ptmBookings.slotId,
        parentUserId: ptmBookings.parentUserId,
        status: ptmBookings.status,
        slotStartAt: ptmSlots.startAt,
      })
      .from(ptmBookings)
      .innerJoin(ptmSlots, eq(ptmBookings.slotId, ptmSlots.id))
      .where(and(eq(ptmBookings.id, bookingId), eq(ptmBookings.schoolId, school.id)))
      .limit(1);
    if (!booking) return { success: false, error: "Booking not found." };
    if (ctx.role === "PARENT" && booking.parentUserId !== ctx.userId) {
      return {
        success: false,
        error: "You are not authorized to cancel this booking.",
      };
    }
    if (booking.status !== "BOOKED") {
      return { success: false, error: "Only active booked slots can be cancelled." };
    }
    const diffHours =
      (booking.slotStartAt.getTime() - now.getTime()) / (1000 * 60 * 60);
    if (diffHours < 12) {
      return {
        success: false,
        error: "Bookings cannot be cancelled less than 12 hours before the meeting time.",
      };
    }

    await tx
      .update(ptmBookings)
      .set({ status: "CANCELLED", cancelledAt: now })
      .where(and(eq(ptmBookings.id, bookingId), eq(ptmBookings.schoolId, school.id)));

    await tx
      .update(ptmSlots)
      .set({ status: "FREE", version: sql`${ptmSlots.version} + 1` })
      .where(
        and(eq(ptmSlots.id, booking.slotId), eq(ptmSlots.schoolId, school.id)),
      );

    return {
      success: true,
      message: "Booking cancelled and slot returned to inventory.",
    };
  });
}
