import {
  withPlatformContext,
  withTenant,
  type TenantTransaction,
} from "./tenant";
import { decryptData } from "./encryption";
import {
  getSchoolIdentitySettings,
  type IdentityActor,
  type IdentityAuditContext,
} from "./schoolIdentitySettings";
import { assertValidAdmissionTransition } from "@schoolmitra/validators";
import {
  waitlist,
  admissionApplications,
  admissionWorkflowSteps,
  academicYears,
  classes,
  sections,
  students,
  schools,
  smsLogs,
  notices,
  userRoles,
  roles,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database";
import {
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  sql,
} from "drizzle-orm";

const ADMIN_OR_PRINCIPAL = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
const SYSTEM_WAITLIST_ACTOR_ID = "00000000-0000-0000-0000-000000000000";

export type WaitlistDisplayStatus = "WAITING" | "OFFERED" | "EXPIRED" | "ACCEPTED";

export interface WaitlistGradeSeatSummary {
  gradeLevel: string;
  totalCapacity: number;
  activeEnrolledCount: number;
  liveOffersCount: number;
  waitingCount: number;
  openSeats: number;
}

export interface WaitlistEntryItem {
  id: string;
  applicationId: string;
  applicationNumber: string;
  applicantName: string;
  parentMobile: string | null;
  gradeAppliedFor: string;
  rank: number;
  category: string;
  status: WaitlistDisplayStatus;
  isActive: boolean;
  offeredAt: string | null;
  offerExpiresAt: string | null;
  acceptedAt: string | null;
  createdAt: string;
  applicationStatus: string;
  entranceScore: string | null;
  interviewScore: string | null;
  preferredClassId: string | null;
  preferredSectionId: string | null;
}

export interface EligibleWaitlistCandidate {
  applicationId: string;
  applicationNumber: string;
  applicantName: string;
  gradeAppliedFor: string;
  category: string;
  status: string;
  createdAt: string;
}

export interface WaitlistConsoleData {
  academicYearId: string | null;
  waitlistOfferExpiryDays: number;
  gradeSummaries: WaitlistGradeSeatSummary[];
  entries: WaitlistEntryItem[];
  eligibleApplications: EligibleWaitlistCandidate[];
}

export function deriveWaitlistDisplayStatus(
  entry: {
    isActive: boolean;
    offeredAt: Date | string | null;
    offerExpiresAt: Date | string | null;
    acceptedAt: Date | string | null;
  },
  now: Date = new Date(),
): WaitlistDisplayStatus {
  if (entry.acceptedAt) {
    return "ACCEPTED";
  }
  if (entry.offeredAt) {
    const expiryMs = entry.offerExpiresAt
      ? new Date(entry.offerExpiresAt).getTime()
      : 0;
    if (entry.isActive && expiryMs >= now.getTime()) {
      return "OFFERED";
    }
    return "EXPIRED";
  }
  if (!entry.isActive) {
    return "EXPIRED";
  }
  return "WAITING";
}

function sanitizeAuditIp(ip?: string): string {
  if (!ip || ip === "127.0.0.1" || ip === "::1") return "0.0.0.0";
  return ip;
}

async function resolveSchoolStaffActorId(
  tx: TenantTransaction,
  schoolId: string,
): Promise<string | null> {
  const rows = await tx
    .select({
      userId: userRoles.userId,
      roleName: roles.name,
    })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(
      and(
        eq(userRoles.schoolId, schoolId),
        inArray(roles.name, ["PRINCIPAL", "SCHOOL_ADMIN"]),
      ),
    );
  const principal = rows.find((r) => r.roleName === "PRINCIPAL");
  return principal?.userId ?? rows[0]?.userId ?? null;
}

async function computeGradeSeatAvailability(
  tx: TenantTransaction,
  schoolId: string,
  academicYearId: string,
  gradeLevel: string,
  now: Date,
): Promise<WaitlistGradeSeatSummary> {
  const gradeClasses = await tx.query.classes.findMany({
    where: and(
      eq(classes.schoolId, schoolId),
      eq(classes.academicYearId, academicYearId),
      eq(classes.gradeLevel, gradeLevel as any),
      eq(classes.isActive, true),
      isNull(classes.deletedAt),
    ),
    columns: { id: true },
  });

  const classIds = gradeClasses.map((c) => c.id);
  let totalCapacity = 0;
  let activeEnrolledCount = 0;

  if (classIds.length > 0) {
    const [secRows, enrolledRow] = await Promise.all([
      tx.query.sections.findMany({
        where: and(
          eq(sections.schoolId, schoolId),
          inArray(sections.classId, classIds),
          eq(sections.isActive, true),
          isNull(sections.deletedAt),
        ),
        columns: { id: true, capacity: true },
      }),
      tx
        .select({ total: count() })
        .from(students)
        .where(
          and(
            eq(students.schoolId, schoolId),
            eq(students.academicYearId, academicYearId),
            inArray(students.currentClassId, classIds),
            eq(students.isActive, true),
            isNull(students.deletedAt),
          ),
        ),
    ]);
    totalCapacity = secRows.reduce((sum, s) => sum + (s.capacity ?? 40), 0);
    activeEnrolledCount = Number(enrolledRow[0]?.total ?? 0);
  }

  const [liveOffersRow, waitingRow] = await Promise.all([
    tx
      .select({ total: count() })
      .from(waitlist)
      .where(
        and(
          eq(waitlist.schoolId, schoolId),
          eq(waitlist.academicYearId, academicYearId),
          eq(waitlist.gradeAppliedFor, gradeLevel as any),
          eq(waitlist.isActive, true),
          isNotNull(waitlist.offeredAt),
          gte(waitlist.offerExpiresAt, now),
          isNull(waitlist.acceptedAt),
        ),
      ),
    tx
      .select({ total: count() })
      .from(waitlist)
      .where(
        and(
          eq(waitlist.schoolId, schoolId),
          eq(waitlist.academicYearId, academicYearId),
          eq(waitlist.gradeAppliedFor, gradeLevel as any),
          eq(waitlist.isActive, true),
          isNull(waitlist.offeredAt),
          isNull(waitlist.acceptedAt),
        ),
      ),
  ]);

  const liveOffersCount = Number(liveOffersRow[0]?.total ?? 0);
  const waitingCount = Number(waitingRow[0]?.total ?? 0);
  const openSeats = Math.max(
    0,
    totalCapacity - activeEnrolledCount - liveOffersCount,
  );

  return {
    gradeLevel,
    totalCapacity,
    activeEnrolledCount,
    liveOffersCount,
    waitingCount,
    openSeats,
  };
}

async function expireWaitlistEntryInternal(
  tx: TenantTransaction,
  schoolId: string,
  entry: typeof waitlist.$inferSelect,
  app: typeof admissionApplications.$inferSelect | undefined,
  actor: { userId: string; email: string; role: string },
  now: Date,
  auditCtx?: IdentityAuditContext,
): Promise<boolean> {
  if (!entry.isActive || entry.acceptedAt) {
    return false;
  }

  await tx
    .update(waitlist)
    .set({
      isActive: false,
      updatedAt: now,
    })
    .where(and(eq(waitlist.id, entry.id), eq(waitlist.schoolId, schoolId)));

  if (app && (app.status === "OFFER_LETTER" || app.status === "WAITLISTED")) {
    assertValidAdmissionTransition(app.status, "WITHDRAWN");
    const existingSteps = await tx.query.admissionWorkflowSteps.findMany({
      where: and(
        eq(admissionWorkflowSteps.applicationId, app.id),
        eq(admissionWorkflowSteps.schoolId, schoolId),
      ),
      columns: { id: true },
    });
    const nextStep = existingSteps.length + 1;

    await tx
      .update(admissionApplications)
      .set({
        status: "WITHDRAWN",
        currentWorkflowStep: nextStep,
        updatedAt: now,
      })
      .where(
        and(
          eq(admissionApplications.id, app.id),
          eq(admissionApplications.schoolId, schoolId),
        ),
      );

    await tx.insert(admissionWorkflowSteps).values({
      applicationId: app.id,
      schoolId,
      stepNumber: nextStep,
      stepName: "WITHDRAWN",
      status: "COMPLETED",
      completedAt: now,
      ...(actor.userId !== SYSTEM_WAITLIST_ACTOR_ID
        ? { completedById: actor.userId }
        : {}),
      notes: "Waitlist offer expired and application transitioned to WITHDRAWN.",
    });
  }

  await tx.insert(auditLogs).values({
    schoolId,
    userId: actor.userId,
    userEmail: actor.email,
    userRole: actor.role,
    action: "WRITE",
    tableName: "waitlist",
    recordId: entry.id,
    purposeId: "waitlist_offer_expired",
    ipAddress: sanitizeAuditIp(auditCtx?.ipAddress),
    userAgent: auditCtx?.userAgent || "WaitlistService",
    metadata: {
      applicationId: entry.applicationId,
      gradeAppliedFor: entry.gradeAppliedFor,
      rank: entry.rank,
      expiredAt: now.toISOString(),
    },
    createdAt: now,
  });

  await tx.insert(domainEvents).values({
    schoolId,
    aggregateId: entry.id,
    eventType: "WaitlistOfferExpiredEvent",
    payload: {
      waitlistId: entry.id,
      applicationId: entry.applicationId,
      gradeAppliedFor: entry.gradeAppliedFor,
      rank: entry.rank,
      expiredAt: now.toISOString(),
    },
    status: "PENDING",
  });

  return true;
}

async function promoteWaitlistEntryInternal(
  tx: TenantTransaction,
  schoolId: string,
  entry: typeof waitlist.$inferSelect,
  app: typeof admissionApplications.$inferSelect,
  offerExpiryDays: number,
  actor: { userId: string; email: string; role: string },
  staffNoticeAuthorId: string | null,
  now: Date,
  auditCtx?: IdentityAuditContext,
): Promise<{
  waitlistId: string;
  applicationId: string;
  offerExpiresAt: Date;
}> {
  if (app.status !== "OFFER_LETTER") {
    assertValidAdmissionTransition(app.status, "OFFER_LETTER");
  }

  const expiryDays = Math.max(1, Math.min(90, Math.round(offerExpiryDays || 7)));
  const offerExpiresAt = new Date(now.getTime() + expiryDays * 86_400_000);

  await tx
    .update(waitlist)
    .set({
      offeredAt: now,
      offerExpiresAt,
      isActive: true,
      updatedAt: now,
    })
    .where(and(eq(waitlist.id, entry.id), eq(waitlist.schoolId, schoolId)));

  if (app.status !== "OFFER_LETTER") {
    const existingSteps = await tx.query.admissionWorkflowSteps.findMany({
      where: and(
        eq(admissionWorkflowSteps.applicationId, app.id),
        eq(admissionWorkflowSteps.schoolId, schoolId),
      ),
      columns: { id: true },
    });
    const nextStep = existingSteps.length + 1;

    await tx
      .update(admissionApplications)
      .set({
        status: "OFFER_LETTER",
        currentWorkflowStep: nextStep,
        updatedAt: now,
      })
      .where(
        and(
          eq(admissionApplications.id, app.id),
          eq(admissionApplications.schoolId, schoolId),
        ),
      );

    await tx.insert(admissionWorkflowSteps).values({
      applicationId: app.id,
      schoolId,
      stepNumber: nextStep,
      stepName: "OFFER_LETTER",
      status: "COMPLETED",
      completedAt: now,
      ...(actor.userId !== SYSTEM_WAITLIST_ACTOR_ID
        ? { completedById: actor.userId }
        : {}),
      notes: `Waitlist seat offered (Rank #${entry.rank}); offer expires ${offerExpiresAt.toISOString().slice(0, 10)}.`,
    });
  }

  await tx.insert(smsLogs).values({
    schoolId,
    recipientUserId: null,
    templateId: "WAITLIST_OFFER",
    messageType: "NOTICE",
    status: "QUEUED",
  });

  if (staffNoticeAuthorId) {
    await tx.insert(notices).values({
      schoolId,
      title: `Seat Offered: Application ${app.applicationNumber}`,
      content: `<p>An admission seat in ${app.gradeAppliedFor} has been offered to waitlisted application ${app.applicationNumber} (Rank #${entry.rank}). Please confirm admission before ${offerExpiresAt.toISOString().slice(0, 10)}.</p>`,
      audienceType: "PARENTS",
      audienceFilter: {
        targetApplicationId: app.id,
        applicationNumber: app.applicationNumber,
        waitlistId: entry.id,
      },
      isPublished: true,
      publishedAt: now,
      createdById: staffNoticeAuthorId,
    });
  }

  await tx.insert(auditLogs).values({
    schoolId,
    userId: actor.userId,
    userEmail: actor.email,
    userRole: actor.role,
    action: "WRITE",
    tableName: "waitlist",
    recordId: entry.id,
    purposeId: "waitlist_seat_offered",
    ipAddress: sanitizeAuditIp(auditCtx?.ipAddress),
    userAgent: auditCtx?.userAgent || "WaitlistService",
    metadata: {
      applicationId: app.id,
      applicationNumber: app.applicationNumber,
      gradeAppliedFor: entry.gradeAppliedFor,
      rank: entry.rank,
      offeredAt: now.toISOString(),
      offerExpiresAt: offerExpiresAt.toISOString(),
    },
    createdAt: now,
  });

  await tx.insert(domainEvents).values({
    schoolId,
    aggregateId: entry.id,
    eventType: "WaitlistSeatOfferedEvent",
    payload: {
      waitlistId: entry.id,
      applicationId: app.id,
      applicationNumber: app.applicationNumber,
      gradeAppliedFor: entry.gradeAppliedFor,
      rank: entry.rank,
      offerExpiresAt: offerExpiresAt.toISOString(),
    },
    status: "PENDING",
  });

  return {
    waitlistId: entry.id,
    applicationId: app.id,
    offerExpiresAt,
  };
}

export async function listWaitlistByGrade(
  schoolId: string,
  options?: {
    gradeLevel?: string | undefined;
    academicYearId?: string | undefined;
  },
  now: Date = new Date(),
): Promise<WaitlistConsoleData> {
  return withTenant(schoolId, async (tx) => {
    let resolvedYearId = options?.academicYearId ?? null;
    if (!resolvedYearId) {
      const activeYear = await tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, schoolId),
          eq(academicYears.isActive, true),
        ),
        columns: { id: true },
      });
      resolvedYearId = activeYear?.id ?? null;
    }

    const settings = await getSchoolIdentitySettings(schoolId, tx);

    if (!resolvedYearId) {
      return {
        academicYearId: null,
        waitlistOfferExpiryDays: settings.waitlistOfferExpiryDays,
        gradeSummaries: [],
        entries: [],
        eligibleApplications: [],
      };
    }

    const filterGrade = options?.gradeLevel?.trim() || undefined;
    const waitlistRows = await tx.query.waitlist.findMany({
      where: and(
        eq(waitlist.schoolId, schoolId),
        eq(waitlist.academicYearId, resolvedYearId),
        ...(filterGrade ? [eq(waitlist.gradeAppliedFor, filterGrade as any)] : []),
      ),
      orderBy: [
        asc(waitlist.gradeAppliedFor),
        asc(waitlist.rank),
        asc(waitlist.createdAt),
      ],
    });

    const appIds = waitlistRows.map((w) => w.applicationId);
    const [appRows, schoolClasses, candidateApps] = await Promise.all([
      appIds.length > 0
        ? tx.query.admissionApplications.findMany({
            where: and(
              eq(admissionApplications.schoolId, schoolId),
              inArray(admissionApplications.id, appIds),
            ),
          })
        : Promise.resolve([]),
      tx.query.classes.findMany({
        where: and(
          eq(classes.schoolId, schoolId),
          eq(classes.academicYearId, resolvedYearId),
          eq(classes.isActive, true),
          isNull(classes.deletedAt),
        ),
        columns: { gradeLevel: true },
      }),
      tx.query.admissionApplications.findMany({
        where: and(
          eq(admissionApplications.schoolId, schoolId),
          eq(admissionApplications.academicYearId, resolvedYearId),
          inArray(admissionApplications.status, [
            "APPLIED",
            "SCREENING",
            "ENTRANCE_TEST",
            "INTERVIEW",
            "WAITLISTED",
          ]),
          ...(filterGrade
            ? [eq(admissionApplications.gradeAppliedFor, filterGrade as any)]
            : []),
        ),
        orderBy: [asc(admissionApplications.createdAt)],
        limit: 100,
      }),
    ]);

    const appMap = new Map(appRows.map((a) => [a.id, a]));
    const activeWaitlistedAppIds = new Set(
      waitlistRows.filter((w) => w.isActive).map((w) => w.applicationId),
    );

    const gradeSet = new Set<string>();
    for (const c of schoolClasses) {
      if (!filterGrade || c.gradeLevel === filterGrade) {
        gradeSet.add(c.gradeLevel);
      }
    }
    for (const w of waitlistRows) {
      gradeSet.add(w.gradeAppliedFor);
    }

    const gradeSummaries = await Promise.all(
      Array.from(gradeSet)
        .sort()
        .map((g) =>
          computeGradeSeatAvailability(tx, schoolId, resolvedYearId!, g, now),
        ),
    );

    const entries: WaitlistEntryItem[] = waitlistRows.map((w) => {
      const app = appMap.get(w.applicationId);
      const applicantName = app
        ? decryptData(app.applicantNameEncrypted) || "Applicant"
        : "Applicant";
      const parentMobile = app
        ? decryptData(app.primaryContactMobileEncrypted)
        : null;
      return {
        id: w.id,
        applicationId: w.applicationId,
        applicationNumber: app?.applicationNumber ?? "N/A",
        applicantName,
        parentMobile,
        gradeAppliedFor: w.gradeAppliedFor,
        rank: w.rank,
        category: w.category,
        status: deriveWaitlistDisplayStatus(w, now),
        isActive: w.isActive,
        offeredAt: w.offeredAt ? new Date(w.offeredAt).toISOString() : null,
        offerExpiresAt: w.offerExpiresAt
          ? new Date(w.offerExpiresAt).toISOString()
          : null,
        acceptedAt: w.acceptedAt ? new Date(w.acceptedAt).toISOString() : null,
        createdAt: new Date(w.createdAt).toISOString(),
        applicationStatus: app?.status ?? "WAITLISTED",
        entranceScore: app?.entranceScore ?? null,
        interviewScore: app?.interviewScore ?? null,
        preferredClassId: app?.preferredClassId ?? null,
        preferredSectionId: app?.preferredSectionId ?? null,
      };
    });

    const eligibleApplications: EligibleWaitlistCandidate[] = candidateApps
      .filter((a) => !activeWaitlistedAppIds.has(a.id))
      .map((a) => ({
        applicationId: a.id,
        applicationNumber: a.applicationNumber,
        applicantName: decryptData(a.applicantNameEncrypted) || "Applicant",
        gradeAppliedFor: a.gradeAppliedFor,
        category: a.category,
        status: a.status,
        createdAt: new Date(a.createdAt).toISOString(),
      }));

    return {
      academicYearId: resolvedYearId,
      waitlistOfferExpiryDays: settings.waitlistOfferExpiryDays,
      gradeSummaries,
      entries,
      eligibleApplications,
    };
  });
}

export async function addToWaitlist(
  schoolId: string,
  applicationId: string,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<
  | {
      success: true;
      waitlistId: string;
      rank: number;
      gradeAppliedFor: string;
      alreadyPresent: boolean;
    }
  | {
      success: false;
      errorCode: "FORBIDDEN" | "APPLICATION_NOT_FOUND" | "INVALID_STATE";
      error: string;
    }
> {
  if (!ADMIN_OR_PRINCIPAL.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Only School Admin or Principal can manage the waitlist.",
    };
  }

  return withTenant(schoolId, async (tx) => {
    const app = await tx.query.admissionApplications.findFirst({
      where: and(
        eq(admissionApplications.id, applicationId),
        eq(admissionApplications.schoolId, schoolId),
      ),
    });
    if (!app) {
      return {
        success: false,
        errorCode: "APPLICATION_NOT_FOUND",
        error: "Admission application not found in this school.",
      };
    }

    const existing = await tx.query.waitlist.findFirst({
      where: and(
        eq(waitlist.schoolId, schoolId),
        eq(waitlist.applicationId, app.id),
        eq(waitlist.isActive, true),
      ),
    });
    if (existing) {
      return {
        success: true,
        waitlistId: existing.id,
        rank: existing.rank,
        gradeAppliedFor: existing.gradeAppliedFor,
        alreadyPresent: true,
      };
    }

    const now = new Date();
    if (app.status !== "WAITLISTED") {
      try {
        assertValidAdmissionTransition(app.status, "WAITLISTED");
      } catch (err: any) {
        return {
          success: false,
          errorCode: "INVALID_STATE",
          error:
            err?.message ||
            `Application in status '${app.status}' cannot be placed on waitlist.`,
        };
      }
    }

    const lockKey = `waitlist_add:${schoolId}:${app.academicYearId}:${app.gradeAppliedFor}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const maxRankResult = await tx.execute(sql`
      SELECT COALESCE(MAX(rank), 0) AS max_rank
      FROM waitlist
      WHERE school_id = ${schoolId}
        AND academic_year_id = ${app.academicYearId}
        AND grade_applied_for = ${app.gradeAppliedFor}
    `);
    const nextRank =
      Number((maxRankResult.rows?.[0] as any)?.max_rank ?? 0) + 1;

    const [created] = await tx
      .insert(waitlist)
      .values({
        applicationId: app.id,
        schoolId,
        academicYearId: app.academicYearId,
        gradeAppliedFor: app.gradeAppliedFor,
        rank: nextRank,
        category: app.category,
        isActive: true,
        offeredAt: null,
        offerExpiresAt: null,
        acceptedAt: null,
        updatedAt: now,
      })
      .returning({
        id: waitlist.id,
        rank: waitlist.rank,
        gradeAppliedFor: waitlist.gradeAppliedFor,
      });

    if (!created) {
      throw new Error("Failed to insert waitlist entry.");
    }

    if (app.status !== "WAITLISTED") {
      const existingSteps = await tx.query.admissionWorkflowSteps.findMany({
        where: and(
          eq(admissionWorkflowSteps.applicationId, app.id),
          eq(admissionWorkflowSteps.schoolId, schoolId),
        ),
        columns: { id: true },
      });
      const nextStep = existingSteps.length + 1;

      await tx
        .update(admissionApplications)
        .set({
          status: "WAITLISTED",
          currentWorkflowStep: nextStep,
          updatedAt: now,
        })
        .where(
          and(
            eq(admissionApplications.id, app.id),
            eq(admissionApplications.schoolId, schoolId),
          ),
        );

      await tx.insert(admissionWorkflowSteps).values({
        applicationId: app.id,
        schoolId,
        stepNumber: nextStep,
        stepName: "WAITLISTED",
        status: "COMPLETED",
        completedAt: now,
        completedById: actor.userId,
        notes: `Placed on ${app.gradeAppliedFor} waitlist at Rank #${nextRank}.`,
      });
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "waitlist",
      recordId: created.id,
      purposeId: "admission_waitlist_add",
      ipAddress: sanitizeAuditIp(auditCtx?.ipAddress),
      userAgent: auditCtx?.userAgent || "WaitlistConsole",
      metadata: {
        applicationId: app.id,
        applicationNumber: app.applicationNumber,
        gradeAppliedFor: app.gradeAppliedFor,
        rank: nextRank,
      },
      createdAt: now,
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: created.id,
      eventType: "WaitlistEntryAddedEvent",
      payload: {
        waitlistId: created.id,
        applicationId: app.id,
        gradeAppliedFor: app.gradeAppliedFor,
        rank: nextRank,
      },
      status: "PENDING",
    });

    return {
      success: true,
      waitlistId: created.id,
      rank: created.rank,
      gradeAppliedFor: created.gradeAppliedFor,
      alreadyPresent: false,
    };
  });
}

export async function offerWaitlistSeat(
  schoolId: string,
  waitlistId: string,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
  now: Date = new Date(),
): Promise<
  | {
      success: true;
      waitlistId: string;
      applicationId: string;
      offerExpiresAt: string;
      seatAvailabilityWarning: boolean;
    }
  | {
      success: false;
      errorCode: "FORBIDDEN" | "NOT_FOUND" | "INVALID_STATE";
      error: string;
    }
> {
  if (!ADMIN_OR_PRINCIPAL.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Only School Admin or Principal can offer waitlist seats.",
    };
  }

  return withTenant(schoolId, async (tx) => {
    const entry = await tx.query.waitlist.findFirst({
      where: and(eq(waitlist.id, waitlistId), eq(waitlist.schoolId, schoolId)),
    });
    if (!entry) {
      return {
        success: false,
        errorCode: "NOT_FOUND",
        error: "Waitlist entry not found.",
      };
    }

    if (entry.acceptedAt || !entry.isActive) {
      return {
        success: false,
        errorCode: "INVALID_STATE",
        error: "Waitlist entry has already been accepted or closed.",
      };
    }

    const app = await tx.query.admissionApplications.findFirst({
      where: and(
        eq(admissionApplications.id, entry.applicationId),
        eq(admissionApplications.schoolId, schoolId),
      ),
    });
    if (!app) {
      return {
        success: false,
        errorCode: "NOT_FOUND",
        error: "Linked admission application not found.",
      };
    }

    const lockKey = `waitlist_grade:${schoolId}:${entry.academicYearId}:${entry.gradeAppliedFor}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const [settings, seatSummary] = await Promise.all([
      getSchoolIdentitySettings(schoolId, tx),
      computeGradeSeatAvailability(
        tx,
        schoolId,
        entry.academicYearId,
        entry.gradeAppliedFor,
        now,
      ),
    ]);

    try {
      const result = await promoteWaitlistEntryInternal(
        tx,
        schoolId,
        entry,
        app,
        settings.waitlistOfferExpiryDays,
        {
          userId: actor.userId,
          email: actor.email || "system@schoolmitra.internal",
          role: actor.role,
        },
        actor.userId,
        now,
        auditCtx,
      );

      return {
        success: true,
        waitlistId: result.waitlistId,
        applicationId: result.applicationId,
        offerExpiresAt: result.offerExpiresAt.toISOString(),
        seatAvailabilityWarning: seatSummary.openSeats <= 0,
      };
    } catch (err: any) {
      return {
        success: false,
        errorCode: "INVALID_STATE",
        error: err?.message || "Cannot offer waitlist seat for current application status.",
      };
    }
  });
}

export async function expireWaitlistOffer(
  schoolId: string,
  waitlistId: string,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
  now: Date = new Date(),
): Promise<
  | { success: true; waitlistId: string; expired: boolean }
  | { success: false; errorCode: "FORBIDDEN" | "NOT_FOUND"; error: string }
> {
  if (!ADMIN_OR_PRINCIPAL.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Only School Admin or Principal can expire waitlist offers.",
    };
  }

  return withTenant(schoolId, async (tx) => {
    const entry = await tx.query.waitlist.findFirst({
      where: and(eq(waitlist.id, waitlistId), eq(waitlist.schoolId, schoolId)),
    });
    if (!entry) {
      return {
        success: false,
        errorCode: "NOT_FOUND",
        error: "Waitlist entry not found.",
      };
    }

    const app = await tx.query.admissionApplications.findFirst({
      where: and(
        eq(admissionApplications.id, entry.applicationId),
        eq(admissionApplications.schoolId, schoolId),
      ),
    });

    const expired = await expireWaitlistEntryInternal(
      tx,
      schoolId,
      entry,
      app,
      {
        userId: actor.userId,
        email: actor.email || "system@schoolmitra.internal",
        role: actor.role,
      },
      now,
      auditCtx,
    );

    return {
      success: true,
      waitlistId: entry.id,
      expired,
    };
  });
}

export interface DailyWaitlistProcessResult {
  schoolId: string;
  expiredCount: number;
  offeredCount: number;
  expiredWaitlistIds: string[];
  offeredWaitlistIds: string[];
  skippedGrades: string[];
}

export async function processDailyWaitlistForSchool(
  schoolId: string,
  now: Date = new Date(),
): Promise<DailyWaitlistProcessResult> {
  return withTenant(schoolId, async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`waitlist_daily:${schoolId}`}))`,
    );

    const systemActor = {
      userId: SYSTEM_WAITLIST_ACTOR_ID,
      email: "[automated-waitlist]",
      role: "SUPER_ADMIN",
    };

    const staleEntries = await tx.query.waitlist.findMany({
      where: and(
        eq(waitlist.schoolId, schoolId),
        eq(waitlist.isActive, true),
        isNotNull(waitlist.offeredAt),
        lt(waitlist.offerExpiresAt, now),
        isNull(waitlist.acceptedAt),
      ),
    });

    const expiredWaitlistIds: string[] = [];
    if (staleEntries.length > 0) {
      const staleAppIds = staleEntries.map((e) => e.applicationId);
      const staleApps = await tx.query.admissionApplications.findMany({
        where: and(
          eq(admissionApplications.schoolId, schoolId),
          inArray(admissionApplications.id, staleAppIds),
        ),
      });
      const staleAppMap = new Map(staleApps.map((a) => [a.id, a]));

      for (const stale of staleEntries) {
        const changed = await expireWaitlistEntryInternal(
          tx,
          schoolId,
          stale,
          staleAppMap.get(stale.applicationId),
          systemActor,
          now,
          { userAgent: "WaitlistDailyWorker" },
        );
        if (changed) {
          expiredWaitlistIds.push(stale.id);
        }
      }
    }

    const [activeYear, settings, staffNoticeAuthorId] = await Promise.all([
      tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, schoolId),
          eq(academicYears.isActive, true),
        ),
        columns: { id: true },
      }),
      getSchoolIdentitySettings(schoolId, tx),
      resolveSchoolStaffActorId(tx, schoolId),
    ]);

    if (!activeYear) {
      return {
        schoolId,
        expiredCount: expiredWaitlistIds.length,
        offeredCount: 0,
        expiredWaitlistIds,
        offeredWaitlistIds: [],
        skippedGrades: [],
      };
    }

    const waitingEntries = await tx.query.waitlist.findMany({
      where: and(
        eq(waitlist.schoolId, schoolId),
        eq(waitlist.academicYearId, activeYear.id),
        eq(waitlist.isActive, true),
        isNull(waitlist.offeredAt),
        isNull(waitlist.acceptedAt),
      ),
      orderBy: [
        asc(waitlist.gradeAppliedFor),
        asc(waitlist.rank),
        asc(waitlist.createdAt),
      ],
    });

    const offeredWaitlistIds: string[] = [];
    const skippedGrades: string[] = [];

    if (waitingEntries.length === 0) {
      return {
        schoolId,
        expiredCount: expiredWaitlistIds.length,
        offeredCount: 0,
        expiredWaitlistIds,
        offeredWaitlistIds,
        skippedGrades,
      };
    }

    const waitingAppIds = waitingEntries.map((w) => w.applicationId);
    const waitingApps = await tx.query.admissionApplications.findMany({
      where: and(
        eq(admissionApplications.schoolId, schoolId),
        inArray(admissionApplications.id, waitingAppIds),
      ),
    });
    const waitingAppMap = new Map(waitingApps.map((a) => [a.id, a]));

    const entriesByGrade = new Map<string, typeof waitingEntries>();
    for (const entry of waitingEntries) {
      const list = entriesByGrade.get(entry.gradeAppliedFor) || [];
      list.push(entry);
      entriesByGrade.set(entry.gradeAppliedFor, list);
    }

    for (const [grade, gradeEntries] of entriesByGrade.entries()) {
      const seatSummary = await computeGradeSeatAvailability(
        tx,
        schoolId,
        activeYear.id,
        grade,
        now,
      );

      if (seatSummary.openSeats <= 0) {
        skippedGrades.push(grade);
        continue;
      }

      let remainingOpen = seatSummary.openSeats;
      for (const entry of gradeEntries) {
        if (remainingOpen <= 0) break;
        const app = waitingAppMap.get(entry.applicationId);
        if (!app) continue;
        if (
          app.status !== "WAITLISTED" &&
          app.status !== "SCREENING" &&
          app.status !== "ENTRANCE_TEST" &&
          app.status !== "INTERVIEW"
        ) {
          continue;
        }
        await promoteWaitlistEntryInternal(
          tx,
          schoolId,
          entry,
          app,
          settings.waitlistOfferExpiryDays,
          systemActor,
          staffNoticeAuthorId,
          now,
          { userAgent: "WaitlistDailyWorker" },
        );
        offeredWaitlistIds.push(entry.id);
        remainingOpen -= 1;
      }
    }

    return {
      schoolId,
      expiredCount: expiredWaitlistIds.length,
      offeredCount: offeredWaitlistIds.length,
      expiredWaitlistIds,
      offeredWaitlistIds,
      skippedGrades,
    };
  });
}

export async function processDailyWaitlistAcrossSchools(
  now: Date = new Date(),
): Promise<{
  schoolsProcessed: number;
  totalExpired: number;
  totalOffered: number;
  results: DailyWaitlistProcessResult[];
}> {
  const activeSchools = await withPlatformContext(async (tx) => {
    return await tx.query.schools.findMany({
      where: and(eq(schools.isActive, true), isNull(schools.deletedAt)),
      columns: { id: true },
    });
  });

  const results: DailyWaitlistProcessResult[] = [];
  let totalExpired = 0;
  let totalOffered = 0;

  for (const s of activeSchools) {
    const res = await processDailyWaitlistForSchool(s.id, now);
    results.push(res);
    totalExpired += res.expiredCount;
    totalOffered += res.offeredCount;
  }

  return {
    schoolsProcessed: results.length,
    totalExpired,
    totalOffered,
    results,
  };
}

export const WaitlistService = {
  deriveWaitlistDisplayStatus,
  listWaitlistByGrade,
  addToWaitlist,
  offerWaitlistSeat,
  expireWaitlistOffer,
  processDailyWaitlistForSchool,
  processDailyWaitlistAcrossSchools,
};
